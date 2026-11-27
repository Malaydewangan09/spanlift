package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

var guardrail = Guardrail{Metric: "request_error", Threshold: 0.95, MinSample: 200}

var links = []MetricLink{{Metric: 1, Name: "request_latency_ms"}, {Metric: 2, Name: "request_error"}}

func errorResults(variantN, variantErrors, controlN, controlErrors, chanceToWin float64) []MetricResult {
	return []MetricResult{
		{MetricID: 1, Variants: map[string]VariantStats{"cache": {N: variantN, Sum: variantN * 7}, "control": {N: controlN, Sum: controlN * 25}}},
		{MetricID: 2,
			Variants:  map[string]VariantStats{"cache": {N: variantN, Sum: variantErrors}, "control": {N: controlN, Sum: controlErrors}},
			Inference: map[string]Inference{"cache": {ChanceToWin: chanceToWin}}},
	}
}

func TestAssessBreachesWhenVariantIsLikelyWorse(t *testing.T) {
	a := assess(guardrail, latencyMetric, links, errorResults(990, 90, 1010, 45, 0.01))

	if !a.Breached || a.Risk == nil || *a.Risk < 0.98 {
		t.Fatalf("breached %v risk %v, want a breach at risk 0.99", a.Breached, a.Risk)
	}
	if got := a.Arms["cache"]; got.N != 990 || got.LatencyMs != 7 || got.ErrorCI[0] >= got.ErrorRate || got.ErrorCI[1] <= got.ErrorRate {
		t.Fatalf("cache arm = %+v, want n 990, latency 7 and a CI around the rate", got)
	}
}

// Run 1 numbers: errors slightly higher on the cache, but Flagsmith gives only a 75% chance it is worse.
func TestAssessHoldsOnWeakEvidence(t *testing.T) {
	if a := assess(guardrail, latencyMetric, links, errorResults(990, 51, 1010, 45, 0.249)); a.Breached {
		t.Fatalf("breached at risk %v, want no breach below the threshold", *a.Risk)
	}
}

func TestAssessHoldsBelowMinimumSample(t *testing.T) {
	if a := assess(guardrail, latencyMetric, links, errorResults(120, 30, 130, 2, 0.001)); a.Breached {
		t.Fatal("breached with 120 users in the variant, want the minimum sample to hold it")
	}
}

func TestAssessHasNoRiskWithoutInference(t *testing.T) {
	results := errorResults(990, 90, 1010, 45, 0)
	results[1].Inference = nil
	if a := assess(guardrail, latencyMetric, links, results); a.Risk != nil || a.Breached {
		t.Fatalf("risk %v breached %v, want no risk and no breach", a.Risk, a.Breached)
	}
}

// fakeFlagsmith serves one experiment and records the calls that change it.
type fakeFlagsmith struct {
	mu     sync.Mutex
	status string
	calls  []string
	risky  bool
}

func (f *fakeFlagsmith) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	path := strings.TrimPrefix(r.URL.Path, "/api/v1/environments/env/")
	body, _ := io.ReadAll(r.Body)
	experiment := map[string]any{"id": 1, "name": "Cache the price book", "status": f.status,
		"experiment_rollout": map[string]any{"enabled": true, "rollout_percentage": 100, "audience": map[string]any{"match": "any"},
			"multivariate_feature_state_values": []any{map[string]any{"multivariate_feature_option": 9, "percentage_allocation": 50}}},
		"feature": map[string]any{"name": "price_cache", "multivariate_options": []any{map[string]any{"id": 9, "key": "cache"}}}}
	switch {
	case r.Method == http.MethodGet && path == "experiments/":
		_ = json.NewEncoder(w).Encode(map[string]any{"results": []any{experiment}})
	case r.Method == http.MethodGet && path == "experiments/1/":
		_ = json.NewEncoder(w).Encode(experiment)
	case r.Method == http.MethodGet && path == "experiments/1/metrics/":
		_ = json.NewEncoder(w).Encode(links)
	case r.Method == http.MethodGet && path == "experiments/1/results/":
		chance := 0.6
		if f.risky {
			chance = 0.01
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"results": map[string]any{"as_of": time.Now(),
			"payload": map[string]any{"metrics": errorResults(990, 90, 1010, 45, chance)}}})
	case strings.HasSuffix(path, "/refresh/"):
		w.WriteHeader(http.StatusAccepted)
	default:
		f.calls = append(f.calls, r.Method+" "+path+" "+string(body))
		switch path {
		case "experiments/1/pause/":
			f.status = statusPaused
		case "experiments/1/complete/":
			f.status = statusCompleted
		}
	}
}

func newTestController(t *testing.T, f *fakeFlagsmith) (*Controller, *httptest.Server) {
	t.Helper()
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	decisions, err := OpenDecisions(filepath.Join(t.TempDir(), "decisions.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	return &Controller{fs: NewFlagsmith(srv.URL, "env", "token"), decisions: decisions, guardrail: guardrail, interval: time.Minute}, srv
}

func TestBreachPausesAndMovesEveryoneToControl(t *testing.T) {
	f := &fakeFlagsmith{status: statusRunning, risky: true}
	ctl, _ := newTestController(t, f)

	ctl.checkAll(context.Background())

	want := []string{
		`PATCH experiments/1/rollout/ {"enabled":true,"multivariate_feature_state_values":[{"multivariate_feature_option":9,"percentage_allocation":50}],"rollout_percentage":0}`,
		"POST experiments/1/pause/ {}",
	}
	if strings.Join(f.calls, "\n") != strings.Join(want, "\n") {
		t.Fatalf("calls = %q, want %q", f.calls, want)
	}
	last, _ := ctl.decisions.Last(1)
	if last.Kind != KindPaused || last.UsersMoved != 990 {
		t.Fatalf("last decision = %+v, want paused with 990 users moved", last)
	}
}

func TestHealthyExperimentIsOnlyWatched(t *testing.T) {
	f := &fakeFlagsmith{status: statusRunning}
	ctl, _ := newTestController(t, f)

	ctl.checkAll(context.Background())

	if len(f.calls) != 0 {
		t.Fatalf("calls = %q, want none", f.calls)
	}
	if all := ctl.decisions.For(1); len(all) != 1 || all[0].Kind != KindWatching {
		t.Fatalf("decisions = %+v, want one watching row", all)
	}
}

func post(t *testing.T, h http.Handler, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, path, strings.NewReader(body)))
	return rec
}

func TestApproveShipsTheVariantOnceAndSignsTheDecision(t *testing.T) {
	f := &fakeFlagsmith{status: statusRunning, risky: true}
	ctl, _ := newTestController(t, f)
	ctl.checkAll(context.Background())
	mux := http.NewServeMux()
	(&API{ctl: ctl, envKey: "env"}).routes(mux)

	rec := post(t, mux, "/api/experiments/1/approve", `{"by":"Priya\u0007 `+strings.Repeat("x", 80)+`"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("approve status %d %s, want 200", rec.Code, rec.Body)
	}
	if got := f.calls[len(f.calls)-1]; got != `POST experiments/1/complete/ {"rollout_decision":"variant","rollout_variant":9}` {
		t.Fatalf("last call = %q, want complete with variant 9", got)
	}
	last, _ := ctl.decisions.Last(1)
	if last.Kind != KindApproved || !strings.HasPrefix(last.By, "Priya x") || len([]rune(last.By)) != maxSignerLength {
		t.Fatalf("decision = %+v, want approved, signed without control characters and capped", last)
	}

	if rec := post(t, mux, "/api/experiments/1/approve", `{}`); rec.Code != http.StatusConflict {
		t.Fatalf("second approve status %d, want 409", rec.Code)
	}
}

func TestDecisionsNeedAPauseBySpanlift(t *testing.T) {
	f := &fakeFlagsmith{status: statusRunning}
	ctl, _ := newTestController(t, f)
	mux := http.NewServeMux()
	(&API{ctl: ctl, envKey: "env"}).routes(mux)

	for _, action := range []string{"approve", "keep-paused"} {
		if rec := post(t, mux, "/api/experiments/1/"+action, `{}`); rec.Code != http.StatusConflict {
			t.Fatalf("%s on a running experiment: status %d, want 409", action, rec.Code)
		}
	}
	if len(f.calls) != 0 {
		t.Fatalf("calls = %q, want none", f.calls)
	}
}
