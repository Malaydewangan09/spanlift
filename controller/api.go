package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"
)

const maxSignerLength = 60

type API struct {
	ctl             *Controller
	timeline        *Timeline
	envKey          string
	flagsmithUIBase string
	telegram        *Telegram
}

func (a *API) routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/experiments", a.list)
	mux.HandleFunc("GET /api/experiments/{id}", a.detail)
	mux.HandleFunc("POST /api/experiments/{id}/approve", a.approve)
	mux.HandleFunc("POST /api/experiments/{id}/keep-paused", a.keepPaused)
	mux.HandleFunc("POST /api/experiments/{id}/pause", a.pause)
	mux.HandleFunc("POST /api/experiments/{id}/resume", a.resume)
	mux.HandleFunc("GET /api/experiments/{id}/guardrail", a.getGuardrail)
	mux.HandleFunc("PUT /api/experiments/{id}/guardrail", a.putGuardrail)
	mux.HandleFunc("GET /api/decisions", a.recentDecisions)
	mux.HandleFunc("GET /api/settings", a.settings)
	mux.HandleFunc("POST /api/telegram/test", a.telegramTest)
	mux.HandleFunc("GET /api/pipeline", a.pipeline)
}

type experimentView struct {
	NextCheckAt *time.Time     `json:"next_check_at"`
	Risk        *float64       `json:"risk"`
	Users       map[string]int `json:"users"`
	Verdict     *Verdict       `json:"verdict"`
	ID          int            `json:"id"`
	Name        string         `json:"name"`
	Feature     string         `json:"feature"`
	Status      string         `json:"status"`
	Guardrail   Guardrail      `json:"guardrail"`
	StartedAt   *time.Time     `json:"started_at"`
	UpdatedAt   *time.Time     `json:"updated_at"`
}

// status adds Spanlift's decisions to Flagsmith's status: a pause by Spanlift waits for a person.
func (a *API) view(e Experiment) experimentView {
	status := e.Status
	last, hasDecision := a.ctl.decisions.Last(e.ID)
	switch {
	case e.Status == statusPaused && hasDecision && last.Kind == KindPaused:
		status = "waiting"
	case e.Status == statusPaused && hasDecision && last.Kind == KindKeptPaused:
		status = "kept_paused"
	case e.Status == statusCompleted && hasDecision && last.Kind == KindApproved:
		status = "rolled_out"
	}
	return experimentView{ID: e.ID, Name: e.Name, Feature: e.Feature.Name, Status: status,
		Guardrail: a.ctl.guardrails.For(e.ID), StartedAt: e.StartedAt, UpdatedAt: e.UpdatedAt}
}

func (a *API) list(w http.ResponseWriter, r *http.Request) {
	exps, err := a.ctl.fs.Experiments(r.Context())
	if err != nil {
		writeError(w, http.StatusBadGateway, "Flagsmith did not return the experiments.", err)
		return
	}
	views := make([]experimentView, 0, len(exps))
	next := a.ctl.NextCheck()
	for _, e := range exps {
		v := a.view(e)
		if check, ok := a.ctl.decisions.LastCheck(e.ID); ok {
			v.Risk, v.Users = check.Risk, check.Users
		}
		if e.Status == statusRunning && !next.IsZero() {
			v.NextCheckAt = &next
		}
		v.Verdict = a.verdictFor(r.Context(), e)
		views = append(views, v)
	}
	writeJSON(w, http.StatusOK, map[string]any{"experiments": views})
}

func (a *API) detail(w http.ResponseWriter, r *http.Request) {
	e, ok := a.experiment(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	results, err := a.ctl.fs.Results(ctx, e.ID)
	if err != nil {
		writeError(w, http.StatusBadGateway, "Flagsmith did not return the results.", err)
		return
	}
	links, err := a.ctl.fs.MetricLinks(ctx, e.ID)
	if err != nil {
		writeError(w, http.StatusBadGateway, "Flagsmith did not return the experiment metrics.", err)
		return
	}
	assessment := assess(a.ctl.guardrails.For(e.ID), latencyMetric, links, results.Metrics)
	minutes := []Minute{}
	if e.StartedAt != nil {
		minutes, err = a.timeline.Minutes(ctx, a.envKey, e.Feature.Name, *e.StartedAt)
		if err != nil {
			writeError(w, http.StatusBadGateway, "The events database did not return the timeline.", err)
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"experiment":    a.view(e),
		"arms":          assessment.Arms,
		"risk":          assessment.Risk,
		"verdict":       assessment.Verdict,
		"results_as_of": results.AsOf,
		"timeline":      minutes,
		"decisions":     a.ctl.decisions.For(e.ID),
		"flagsmith":     a.flagsmithProof(r.Context(), e),
	})
}

// flagsmithProof is the experiment's state as Flagsmith holds it, with a link to its page in Flagsmith's UI,
// so a pause can be checked where it was applied.
func (a *API) flagsmithProof(ctx context.Context, e Experiment) map[string]any {
	proof := map[string]any{"rollout_percentage": e.rolloutPercentage(), "experiment_status": e.Status, "url": nil}
	if project := a.ctl.fs.Project(ctx); project != 0 && a.flagsmithUIBase != "" {
		proof["url"] = fmt.Sprintf("%s/project/%d/environment/%s/experiments/%d", strings.TrimRight(a.flagsmithUIBase, "/"), project, a.envKey, e.ID)
	}
	return proof
}

func (a *API) approveAction() action {
	return action{isOneOf("waiting", "kept_paused"), func(ctx context.Context, e Experiment, _ *Decision) error {
		variant, ok := e.variantID(variantArm)
		if !ok {
			return errors.New("the feature has no variant with key " + variantArm)
		}
		return a.ctl.fs.Ship(ctx, e.ID, variant)
	}}
}

func (a *API) keepPausedAction() action {
	return action{isOneOf("waiting"), nil}
}

func (a *API) approve(w http.ResponseWriter, r *http.Request) {
	ac := a.approveAction()
	a.decide(w, r, KindApproved, ac.allowed, ac.apply)
}

func (a *API) keepPaused(w http.ResponseWriter, r *http.Request) {
	ac := a.keepPausedAction()
	a.decide(w, r, KindKeptPaused, ac.allowed, ac.apply)
}

// pause is a person's own hand on the switch: the same rollout 0% and pause the guardrail does.
func (a *API) pause(w http.ResponseWriter, r *http.Request) {
	a.decide(w, r, KindManualPause, isOneOf(statusRunning), func(ctx context.Context, e Experiment, d *Decision) error {
		if results, err := a.ctl.fs.Results(ctx, e.ID); err == nil {
			d.UsersMoved = results.variantUsers()
		}
		before := e.rolloutPercentage()
		d.RolloutBefore = &before
		return a.ctl.fs.Pause(ctx, e)
	})
}

func (a *API) resume(w http.ResponseWriter, r *http.Request) {
	a.decide(w, r, KindResumed, isOneOf(statusPaused, "waiting", "kept_paused"), func(ctx context.Context, e Experiment, d *Decision) error {
		percentage := a.ctl.decisions.RolloutBefore(e.ID)
		d.Detail = "rollout " + strconv.FormatFloat(percentage, 'f', -1, 64) + "%"
		return a.ctl.fs.Resume(ctx, e, percentage)
	})
}

func (a *API) getGuardrail(w http.ResponseWriter, r *http.Request) {
	e, ok := a.experiment(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, a.ctl.guardrails.For(e.ID))
}

func (a *API) putGuardrail(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Guardrail
		By string `json:"by"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "The body must be JSON like {\"metric\": \"request_error\", \"threshold\": 0.95, \"min_sample\": 200}.", nil)
		return
	}
	e, ok := a.experiment(w, r)
	if !ok {
		return
	}
	links, err := a.ctl.fs.MetricLinks(r.Context(), e.ID)
	if err != nil {
		writeError(w, http.StatusBadGateway, "Flagsmith did not return the experiment metrics.", err)
		return
	}
	if err := body.Guardrail.validate(links); err != nil {
		writeError(w, http.StatusBadRequest, err.Error(), nil)
		return
	}
	a.ctl.act.Lock()
	defer a.ctl.act.Unlock()
	old, err := a.ctl.guardrails.Set(e.ID, body.Guardrail)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "The guardrail could not be saved.", err)
		return
	}
	dec := Decision{Experiment: e.ID, At: time.Now().UTC(), Kind: KindGuardrailChanged, By: cleanSigner(body.By),
		Detail: describeChange(old, body.Guardrail)}
	if err := a.ctl.decisions.Append(dec); err != nil {
		writeError(w, http.StatusInternalServerError, "The guardrail was saved but the change could not be written to the log.", err)
		return
	}
	writeJSON(w, http.StatusOK, body.Guardrail)
}

type decisionView struct {
	Decision
	ExperimentName string `json:"experiment_name"`
}

func (a *API) recentDecisions(w http.ResponseWriter, r *http.Request) {
	limit := 50
	if v := r.URL.Query().Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > 200 {
			writeError(w, http.StatusBadRequest, "The limit must be a number from 1 to 200.", nil)
			return
		}
		limit = n
	}
	names := map[int]string{}
	if exps, err := a.ctl.fs.Experiments(r.Context()); err == nil {
		for _, e := range exps {
			names[e.ID] = e.Name
		}
	}
	recent := a.ctl.decisions.Recent(limit)
	out := make([]decisionView, 0, len(recent))
	for _, d := range recent {
		out = append(out, decisionView{Decision: d, ExperimentName: names[d.Experiment]})
	}
	writeJSON(w, http.StatusOK, map[string]any{"decisions": out})
}

func isOneOf(statuses ...string) func(string) bool {
	return func(status string) bool {
		for _, s := range statuses {
			if s == status {
				return true
			}
		}
		return false
	}
}

func describeChange(old, next Guardrail) string {
	return fmt.Sprintf("%s threshold %g -> %g, min users %d -> %d", next.Metric, old.Threshold, next.Threshold, old.MinSample, next.MinSample)
}

// actionError is a refused or failed action, with the message a person sees.
type actionError struct {
	status int
	msg    string
	cause  error
}

func (e *actionError) Error() string { return e.msg }

type action struct {
	allowed func(status string) bool
	apply   func(context.Context, Experiment, *Decision) error
}

// act applies and records a person's action on an experiment. It is the one path for the workspace and
// Telegram: the experiment must be in an allowed status, and the decision is recorded only once Flagsmith
// has applied it.
func (a *API) act(ctx context.Context, id int, kind DecisionKind, by string, ac action) (Decision, *actionError) {
	a.ctl.act.Lock()
	defer a.ctl.act.Unlock()
	e, err := a.ctl.fs.Experiment(ctx, id)
	if err != nil {
		return Decision{}, &actionError{http.StatusNotFound, "No experiment with that id in this environment.", err}
	}
	if status := a.view(e).Status; !ac.allowed(status) {
		return Decision{}, &actionError{http.StatusConflict, "This experiment is " + human(status) + ", so it cannot be " + human(string(kind)) + ".", nil}
	}
	dec := Decision{Experiment: e.ID, At: time.Now().UTC(), Kind: kind, By: by}
	if ac.apply != nil {
		if err := ac.apply(ctx, e, &dec); err != nil {
			return Decision{}, &actionError{http.StatusBadGateway, "Flagsmith did not apply the decision. Nothing was recorded.", err}
		}
	}
	if err := a.ctl.decisions.Append(dec); err != nil {
		return Decision{}, &actionError{http.StatusInternalServerError, "The decision was applied but could not be written to the log.", err}
	}
	return dec, nil
}

func (a *API) decide(w http.ResponseWriter, r *http.Request, kind DecisionKind, allowed func(string) bool,
	apply func(context.Context, Experiment, *Decision) error) {
	by, err := signer(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error(), nil)
		return
	}
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "The experiment id must be a positive number.", nil)
		return
	}
	dec, aerr := a.act(r.Context(), id, kind, by, action{allowed, apply})
	if aerr != nil {
		writeError(w, aerr.status, aerr.msg, aerr.cause)
		return
	}
	writeJSON(w, http.StatusOK, dec)
}

func (a *API) experiment(w http.ResponseWriter, r *http.Request) (Experiment, bool) {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "The experiment id must be a positive number.", nil)
		return Experiment{}, false
	}
	e, err := a.ctl.fs.Experiment(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusNotFound, "No experiment with that id in this environment.", err)
		return Experiment{}, false
	}
	return e, true
}

// signer reads the typed name that signs a decision. There are no accounts, so it is only trimmed,
// stripped of control characters and capped.
func signer(r *http.Request) (string, error) {
	var body struct {
		By string `json:"by"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&body); err != nil && !errors.Is(err, io.EOF) {
		return "", userError(`The body must be JSON like {"by": "your name"}.`)
	}
	return cleanSigner(body.By), nil
}

func cleanSigner(raw string) string {
	by := strings.TrimSpace(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, raw))
	if by == "" {
		by = "you"
	}
	if runes := []rune(by); len(runes) > maxSignerLength {
		by = string(runes[:maxSignerLength])
	}
	return by
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string, cause error) {
	if cause != nil {
		slog.Error(msg, "error", cause)
	}
	writeJSON(w, status, map[string]string{"error": msg})
}

func human(code string) string {
	return strings.ReplaceAll(strings.TrimPrefix(code, "manual_"), "_", " ")
}

// verdictFor reads Flagsmith's verdict for the inbox, or nil if Flagsmith has no results or does not answer.
func (a *API) verdictFor(ctx context.Context, e Experiment) *Verdict {
	if e.StartedAt == nil {
		return nil
	}
	results, err := a.ctl.fs.Results(ctx, e.ID)
	if err != nil || len(results.Metrics) == 0 {
		return nil
	}
	links, err := a.ctl.fs.MetricLinks(ctx, e.ID)
	if err != nil {
		return nil
	}
	v := verdict(links, results.Metrics)
	return &v
}

// userError is a message written for the person using the workspace and shown to them as is.
type userError string

func (e userError) Error() string { return string(e) }
