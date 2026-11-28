package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sync"
	"time"
)

// Flagsmith is a small client for the experiments API of one environment.
type Flagsmith struct {
	baseURL string
	envKey  string
	token   string
	http    *http.Client

	projectOnce sync.Once
	projectID   int
}

func NewFlagsmith(baseURL, envKey, token string) *Flagsmith {
	return &Flagsmith{baseURL: baseURL, envKey: envKey, token: token, http: &http.Client{Timeout: 15 * time.Second}}
}

type Experiment struct {
	Rollout   map[string]any `json:"experiment_rollout"`
	ID        int            `json:"id"`
	Name      string         `json:"name"`
	Status    string         `json:"status"`
	StartedAt *time.Time     `json:"started_at"`
	UpdatedAt *time.Time     `json:"updated_at"`
	Feature   struct {
		ID       int    `json:"id"`
		Name     string `json:"name"`
		Variants []struct {
			ID  int    `json:"id"`
			Key string `json:"key"`
		} `json:"multivariate_options"`
	} `json:"feature"`
}

const (
	statusRunning   = "running"
	statusPaused    = "paused"
	statusCompleted = "completed"
)

// variantID returns the multivariate option id for a variant key, which complete/ needs to ship it.
func (e Experiment) variantID(key string) (int, bool) {
	for _, v := range e.Feature.Variants {
		if v.Key == key {
			return v.ID, true
		}
	}
	return 0, false
}

type MetricLink struct {
	Metric int    `json:"metric"`
	Name   string `json:"metric_name"`
}

type VariantStats struct {
	N   float64 `json:"n"`
	Sum float64 `json:"sum"`
}

type Inference struct {
	Lift        float64 `json:"lift"`
	ChanceToWin float64 `json:"chance_to_win"`
}

type MetricResult struct {
	MetricID  int                     `json:"metric_id"`
	Variants  map[string]VariantStats `json:"variants"`
	Inference map[string]Inference    `json:"inference"`
}

type Results struct {
	AsOf    *time.Time `json:"as_of"`
	Metrics []MetricResult
}

func (f *Flagsmith) Experiments(ctx context.Context) ([]Experiment, error) {
	var page struct {
		Results []Experiment `json:"results"`
	}
	err := f.do(ctx, http.MethodGet, "experiments/", nil, &page)
	return page.Results, err
}

func (f *Flagsmith) Experiment(ctx context.Context, id int) (Experiment, error) {
	var e Experiment
	err := f.do(ctx, http.MethodGet, fmt.Sprintf("experiments/%d/", id), nil, &e)
	return e, err
}

func (f *Flagsmith) MetricLinks(ctx context.Context, id int) ([]MetricLink, error) {
	var links []MetricLink
	err := f.do(ctx, http.MethodGet, fmt.Sprintf("experiments/%d/metrics/", id), nil, &links)
	return links, err
}

func (f *Flagsmith) Results(ctx context.Context, id int) (Results, error) {
	var body struct {
		Results struct {
			AsOf    *time.Time `json:"as_of"`
			Payload *struct {
				Metrics []MetricResult `json:"metrics"`
			} `json:"payload"`
		} `json:"results"`
	}
	if err := f.do(ctx, http.MethodGet, fmt.Sprintf("experiments/%d/results/", id), nil, &body); err != nil {
		return Results{}, err
	}
	r := Results{AsOf: body.Results.AsOf}
	if body.Results.Payload != nil {
		r.Metrics = body.Results.Payload.Metrics
	}
	return r, nil
}

// Refresh asks Flagsmith to recompute exposures and results. Both run asynchronously, and Flagsmith
// rejects a refresh within 5 minutes of the last one, so a rejection is not an error for the caller.
func (f *Flagsmith) Refresh(ctx context.Context, id int) {
	for _, kind := range []string{"exposures", "results"} {
		_ = f.do(ctx, http.MethodPost, fmt.Sprintf("experiments/%d/%s/refresh/", id, kind), struct{}{}, nil)
	}
}

// Pause sets the rollout to 0%, which moves every enrolled user back to control on their next evaluation,
// then stops the experiment. Pausing alone keeps enrolled users on their variant. Rollout goes first so a
// failure between the two leaves the experiment running, and the next check retries both.
func (f *Flagsmith) Pause(ctx context.Context, e Experiment) error {
	if err := f.setRollout(ctx, e, 0); err != nil {
		return err
	}
	if err := f.do(ctx, http.MethodPost, fmt.Sprintf("experiments/%d/pause/", e.ID), struct{}{}, nil); err != nil {
		return fmt.Errorf("pause experiment %d: %w", e.ID, err)
	}
	return nil
}

// Resume starts a paused experiment, then restores its rollout. Start goes first so a failure between the
// two leaves it running at 0%, with nobody exposed.
func (f *Flagsmith) Resume(ctx context.Context, e Experiment, percentage float64) error {
	if err := f.do(ctx, http.MethodPost, fmt.Sprintf("experiments/%d/start/", e.ID), struct{}{}, nil); err != nil {
		return fmt.Errorf("start experiment %d: %w", e.ID, err)
	}
	return f.setRollout(ctx, e, percentage)
}

// setRollout sends the whole rollout with a new percentage, since rollout/ rejects a partial body
// (enabled, feature_state_value and the weights are required).
func (f *Flagsmith) setRollout(ctx context.Context, e Experiment, percentage float64) error {
	rollout := map[string]any{}
	for k, v := range e.Rollout {
		if k != "audience" {
			rollout[k] = v
		}
	}
	rollout["rollout_percentage"] = percentage
	if err := f.do(ctx, http.MethodPatch, fmt.Sprintf("experiments/%d/rollout/", e.ID), rollout, nil); err != nil {
		return fmt.Errorf("set rollout of experiment %d to %g%%: %w", e.ID, percentage, err)
	}
	return nil
}

// rolloutPercentage is the experiment's current rollout, or 100 when Flagsmith did not report one.
func (e Experiment) rolloutPercentage() float64 {
	if p, ok := e.Rollout["rollout_percentage"].(float64); ok {
		return p
	}
	return 100
}

// Ship completes the experiment and makes the variant the feature's value for everyone.
func (f *Flagsmith) Ship(ctx context.Context, id, variantID int) error {
	body := map[string]any{"rollout_decision": "variant", "rollout_variant": variantID}
	if err := f.do(ctx, http.MethodPost, fmt.Sprintf("experiments/%d/complete/", id), body, nil); err != nil {
		return fmt.Errorf("complete experiment %d: %w", id, err)
	}
	return nil
}

func (f *Flagsmith) do(ctx context.Context, method, path string, in, out any) error {
	var body io.Reader
	if in != nil {
		b, err := json.Marshal(in)
		if err != nil {
			return err
		}
		body = bytes.NewReader(b)
	}
	url := fmt.Sprintf("%s/api/v1/environments/%s/%s", f.baseURL, f.envKey, path)
	req, err := http.NewRequestWithContext(ctx, method, url, body)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Token "+f.token)
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := f.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("flagsmith %s %s: %d %s", method, path, resp.StatusCode, bytes.TrimSpace(msg))
	}
	if out == nil {
		return nil
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

// variantUsers is the variant's user count on the first metric that reports it, or 0 before any results.
func (r Results) variantUsers() int {
	for _, m := range r.Metrics {
		if v, ok := m.Variants[variantArm]; ok {
			return int(v.N)
		}
	}
	return 0
}

// Project returns the environment's project id, which Flagsmith's UI puts in its URLs. Read once, 0 on failure.
func (f *Flagsmith) Project(ctx context.Context) int {
	f.projectOnce.Do(func() {
		if env, err := f.Environment(ctx); err == nil {
			f.projectID = env.Project
		}
	})
	return f.projectID
}

// get reads a Flagsmith path outside the environment's experiments, such as the environment or project.
func (f *Flagsmith) get(ctx context.Context, path string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, f.baseURL+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Token "+f.token)
	resp, err := f.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("flagsmith GET %s: %d", path, resp.StatusCode)
	}
	return json.NewDecoder(resp.Body).Decode(out)
}
