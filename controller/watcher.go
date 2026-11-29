package main

import (
	"context"
	"log/slog"
	"strconv"
	"sync"
	"time"
)

const latencyMetric = "request_latency_ms"

// Controller watches running experiments and acts on them. act serialises every state change, so an
// approval and an automatic pause can never interleave.
type Controller struct {
	fs         *Flagsmith
	decisions  *Decisions
	guardrails *Guardrails
	interval   time.Duration
	notifier   Notifier
	remote     *RemoteConfig
	act        sync.Mutex

	clock     sync.Mutex
	nextCheck time.Time
}

func (c *Controller) Run(ctx context.Context) {
	t := time.NewTicker(c.interval)
	defer t.Stop()
	for {
		c.checkAll(ctx)
		c.clock.Lock()
		c.nextCheck = time.Now().Add(c.interval).UTC()
		c.clock.Unlock()
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

func (c *Controller) checkAll(ctx context.Context) {
	exps, err := c.fs.Experiments(ctx)
	if err != nil {
		slog.Error("list experiments", "error", err)
		return
	}
	if c.remote != nil {
		c.remote.Refresh(ctx, c.fs, c.guardrails)
	}
	for _, e := range exps {
		if e.Status == statusPaused {
			c.retryBrief(ctx, e)
		}
		if e.Status != statusRunning {
			continue
		}
		if err := c.check(ctx, e); err != nil {
			slog.Error("check experiment", "experiment", e.ID, "error", err)
		}
	}
}

// check refreshes Flagsmith's results, records the risk, and pauses the experiment if the guardrail breached.
func (c *Controller) check(ctx context.Context, e Experiment) error {
	requested := time.Now()
	c.fs.Refresh(ctx, e.ID)
	results, err := c.freshResults(ctx, e.ID, requested)
	if err != nil {
		return err
	}
	links, err := c.fs.MetricLinks(ctx, e.ID)
	if err != nil {
		return err
	}
	a := assess(c.guardrails.For(e.ID), latencyMetric, links, results.Metrics)
	autopause := true
	if c.remote != nil {
		autopause, _ = c.remote.Autopause()
	}
	check := Decision{Experiment: e.ID, At: time.Now().UTC(), Kind: KindWatching, By: "spanlift", Risk: a.Risk, Users: a.users()}
	if a.Breached && !autopause {
		check.Detail = "auto-pause is off in Flagsmith (" + autopauseFeature + ")"
	}
	if err := c.decisions.Append(check); err != nil {
		return err
	}
	slog.Info("checked experiment", "experiment", e.ID, "risk", riskText(a.Risk), "breached", a.Breached,
		"autopause", autopause, "variant_users", a.Arms[variantArm].N, "control_users", a.Arms[controlArm].N)
	if !a.Breached || !autopause {
		return nil
	}

	c.act.Lock()
	defer c.act.Unlock()
	current, err := c.fs.Experiment(ctx, e.ID)
	if err != nil {
		return err
	}
	if current.Status != statusRunning {
		return nil
	}
	if err := c.fs.Pause(ctx, current); err != nil {
		return err
	}
	slog.Warn("paused experiment", "experiment", e.ID, "risk", *a.Risk, "users_moved", a.Arms[variantArm].N)
	before := current.rolloutPercentage()
	pausedAt := time.Now().UTC()
	if err := c.decisions.Append(Decision{Experiment: e.ID, At: pausedAt, Kind: KindPaused, By: "spanlift",
		Risk: a.Risk, UsersMoved: a.Arms[variantArm].N, RolloutBefore: &before}); err != nil {
		return err
	}
	if c.notifier == nil {
		return nil
	}
	// The pause is already applied and logged. A failed message is recorded, never retried into the pause.
	nctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 20*time.Second)
	defer cancel()
	detail := c.notifier.Notify(nctx, current, pausedAt, a, a.Arms[variantArm].N)
	return c.decisions.Append(Decision{Experiment: e.ID, At: time.Now().UTC(), Kind: KindNotified, By: "spanlift", Detail: detail})
}

// Notifier tells a person about a pause and returns the detail for the decision log.
type Notifier interface {
	Notify(ctx context.Context, e Experiment, at time.Time, a Assessment, usersMoved int) string
}

// freshResults waits up to a minute for results computed after the refresh request. A refresh that
// Flagsmith rejected never lands, so after the wait it settles for the latest results it has.
func (c *Controller) freshResults(ctx context.Context, id int, requested time.Time) (Results, error) {
	deadline := time.Now().Add(time.Minute)
	for {
		r, err := c.fs.Results(ctx, id)
		if err != nil {
			return r, err
		}
		if (r.AsOf != nil && r.AsOf.After(requested)) || time.Now().After(deadline) {
			return r, nil
		}
		select {
		case <-ctx.Done():
			return r, ctx.Err()
		case <-time.After(3 * time.Second):
		}
	}
}

func riskText(risk *float64) string {
	if risk == nil {
		return "unknown"
	}
	return strconv.FormatFloat(*risk, 'f', 3, 64)
}

// retryBrief resends the morning brief for a pause that is still waiting for a person and whose brief
// never went out, for example because Telegram was down or rejected it.
func (c *Controller) retryBrief(ctx context.Context, e Experiment) {
	if c.notifier == nil {
		return
	}
	all := c.decisions.For(e.ID)
	pause := -1
	for i, d := range all {
		if d.Kind == KindPaused {
			pause = i
		}
	}
	if pause < 0 {
		return
	}
	if last, _ := c.decisions.Last(e.ID); last.Kind != KindPaused {
		return
	}
	for _, d := range all[pause+1:] {
		if d.Kind == KindNotified && d.Detail == briefSent {
			return
		}
	}
	links, err := c.fs.MetricLinks(ctx, e.ID)
	if err != nil {
		return
	}
	results, err := c.fs.Results(ctx, e.ID)
	if err != nil {
		return
	}
	a := assess(c.guardrails.For(e.ID), latencyMetric, links, results.Metrics)
	p := all[pause]
	a.Risk = p.Risk
	detail := c.notifier.Notify(ctx, e, p.At, a, p.UsersMoved)
	if err := c.decisions.Append(Decision{Experiment: e.ID, At: time.Now().UTC(), Kind: KindNotified, By: "spanlift", Detail: detail}); err != nil {
		slog.Error("log notification", "error", err)
	}
}

// NextCheck is when the watcher next reads Flagsmith's results, or zero before its first check.
func (c *Controller) NextCheck() time.Time {
	c.clock.Lock()
	defer c.clock.Unlock()
	return c.nextCheck
}
