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
	flags  []map[string]any // what GET /api/v1/flags/ returns
}

func (f *fakeFlagsmith) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	path := strings.TrimPrefix(r.URL.Path, "/api/v1/environments/env/")
	body, _ := io.ReadAll(r.Body)
	experiment := map[string]any{"id": 1, "name": "Cache the price book", "status": f.status, "started_at": "2026-11-27T18:41:22Z",
		"experiment_rollout": map[string]any{"enabled": true, "rollout_percentage": 100, "audience": map[string]any{"match": "any"},
			"multivariate_feature_state_values": []any{map[string]any{"multivariate_feature_option": 9, "percentage_allocation": 50}}},
		"feature": map[string]any{"name": "price_cache", "multivariate_options": []any{map[string]any{"id": 9, "key": "cache"}}}}
	switch {
	case r.Method == http.MethodGet && r.URL.Path == "/api/v1/flags/":
		_ = json.NewEncoder(w).Encode(append([]map[string]any{}, f.flags...))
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
		case "experiments/1/start/":
			f.status = statusRunning
		}
	}
}

func newTestController(t *testing.T, f *fakeFlagsmith) (*Controller, *httptest.Server) {
	t.Helper()
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	dir := t.TempDir()
	decisions, err := OpenDecisions(filepath.Join(dir, "decisions.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	guardrails, err := OpenGuardrails(filepath.Join(dir, "guardrails.json"), guardrail)
	if err != nil {
		t.Fatal(err)
	}
	return &Controller{fs: NewFlagsmith(srv.URL, "env", "token"), decisions: decisions, guardrails: guardrails, interval: time.Minute}, srv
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

func newTestAPI(t *testing.T, f *fakeFlagsmith) (*Controller, http.Handler) {
	t.Helper()
	ctl, _ := newTestController(t, f)
	mux := http.NewServeMux()
	(&API{ctl: ctl, envKey: "env"}).routes(mux)
	return ctl, mux
}

func TestManualPauseThenResumeRestoresTheRollout(t *testing.T) {
	f := &fakeFlagsmith{status: statusRunning}
	ctl, mux := newTestAPI(t, f)

	if rec := post(t, mux, "/api/experiments/1/pause", `{"by":"Priya"}`); rec.Code != http.StatusOK {
		t.Fatalf("pause status %d %s, want 200", rec.Code, rec.Body)
	}
	if rec := post(t, mux, "/api/experiments/1/pause", `{}`); rec.Code != http.StatusConflict {
		t.Fatalf("second pause status %d, want 409", rec.Code)
	}
	if rec := post(t, mux, "/api/experiments/1/resume", `{"by":"Priya"}`); rec.Code != http.StatusOK {
		t.Fatalf("resume status %d %s, want 200", rec.Code, rec.Body)
	}

	want := []string{
		`PATCH experiments/1/rollout/ {"enabled":true,"multivariate_feature_state_values":[{"multivariate_feature_option":9,"percentage_allocation":50}],"rollout_percentage":0}`,
		"POST experiments/1/pause/ {}",
		"POST experiments/1/start/ {}",
		`PATCH experiments/1/rollout/ {"enabled":true,"multivariate_feature_state_values":[{"multivariate_feature_option":9,"percentage_allocation":50}],"rollout_percentage":100}`,
	}
	if strings.Join(f.calls, "\n") != strings.Join(want, "\n") {
		t.Fatalf("calls =\n%s\nwant\n%s", strings.Join(f.calls, "\n"), strings.Join(want, "\n"))
	}
	all := ctl.decisions.For(1)
	if len(all) != 2 || all[0].Kind != KindManualPause || all[0].UsersMoved != 990 || all[1].Kind != KindResumed {
		t.Fatalf("decisions = %+v, want manual_pause moving 990 users, then resumed", all)
	}
}

func put(t *testing.T, h http.Handler, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPut, path, strings.NewReader(body)))
	return rec
}

func TestGuardrailChangeIsValidatedPersistedAndUsed(t *testing.T) {
	f := &fakeFlagsmith{status: statusRunning}
	ctl, mux := newTestAPI(t, f)

	for _, bad := range []string{
		`{"metric":"slow_request","threshold":0.9,"min_sample":100}`,
		`{"metric":"request_error","threshold":1,"min_sample":100}`,
		`{"metric":"request_error","threshold":0.9,"min_sample":10}`,
	} {
		if rec := put(t, mux, "/api/experiments/1/guardrail", bad); rec.Code != http.StatusBadRequest {
			t.Fatalf("PUT %s: status %d, want 400", bad, rec.Code)
		}
	}
	if rec := put(t, mux, "/api/experiments/1/guardrail", `{"metric":"request_error","threshold":0.9,"min_sample":100,"by":"Priya"}`); rec.Code != http.StatusOK {
		t.Fatalf("PUT status %d %s, want 200", rec.Code, rec.Body)
	}

	reopened, err := OpenGuardrails(ctl.guardrails.path, guardrail)
	if err != nil {
		t.Fatal(err)
	}
	if got := reopened.For(1); got.Threshold != 0.9 || got.MinSample != 100 {
		t.Fatalf("guardrail after reopen = %+v, want threshold 0.9 and 100 users", got)
	}
	last := ctl.decisions.For(1)[0]
	if last.Kind != KindGuardrailChanged || last.Detail != "request_error threshold 0.95 -> 0.9, min users 200 -> 100" {
		t.Fatalf("decision = %+v, want the change logged", last)
	}
	// A settings change is not a state change, so a later pause still reads as waiting for a person.
	if _, ok := ctl.decisions.Last(1); ok {
		t.Fatal("a guardrail change counted as a state change")
	}
}

func TestInboxCarriesTheLatestCheckWithoutDetailCalls(t *testing.T) {
	f := &fakeFlagsmith{status: statusRunning}
	ctl, mux := newTestAPI(t, f)
	ctl.checkAll(context.Background())

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/experiments", nil))
	var body struct {
		Experiments []experimentView `json:"experiments"`
	}
	if err := json.NewDecoder(rec.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	e := body.Experiments[0]
	if e.Risk == nil || e.Users["cache"] != 990 || e.Users["control"] != 1010 || e.Verdict == nil || e.Verdict.Metric != "request_latency_ms" {
		t.Fatalf("inbox row = %+v, want the latest risk, users and verdict", e)
	}
}

func flag(name string, enabled bool, value any) map[string]any {
	return map[string]any{"enabled": enabled, "feature": map[string]any{"name": name}, "feature_state_value": value}
}

func TestAutopauseOffInFlagsmithWatchesButDoesNotPause(t *testing.T) {
	f := &fakeFlagsmith{status: statusRunning, risky: true, flags: []map[string]any{flag(autopauseFeature, false, nil)}}
	ctl, _ := newTestController(t, f)
	ctl.remote = NewRemoteConfig()

	ctl.checkAll(context.Background())

	if len(f.calls) != 0 {
		t.Fatalf("calls = %q, want no pause while auto-pause is off", f.calls)
	}
	all := ctl.decisions.For(1)
	if len(all) != 1 || all[0].Detail != "auto-pause is off in Flagsmith (spanlift_autopause)" {
		t.Fatalf("decisions = %+v, want one watching row saying auto-pause is off", all)
	}
	if on, src := ctl.remote.Autopause(); on || src != sourceFlagsmith {
		t.Fatalf("autopause = %v from %s, want off from flagsmith", on, src)
	}
}

func TestGuardrailPrecedenceWorkspaceThenFlagsmithThenEnv(t *testing.T) {
	remote := `{"metric":"request_error","threshold":0.9,"min_sample":120}`
	f := &fakeFlagsmith{status: statusRunning, flags: []map[string]any{flag(guardrailFeature, true, remote)}}
	ctl, _ := newTestController(t, f)
	ctl.remote = NewRemoteConfig()

	ctl.remote.Refresh(context.Background(), ctl.fs, ctl.guardrails)
	if g, src := ctl.guardrails.Default(); g.Threshold != 0.9 || g.MinSample != 120 || src != sourceFlagsmith {
		t.Fatalf("default = %+v from %s, want flagsmith's 0.9 and 120", g, src)
	}
	if _, err := ctl.guardrails.Set(1, Guardrail{Metric: "request_error", Threshold: 0.99, MinSample: 300}); err != nil {
		t.Fatal(err)
	}
	if got := ctl.guardrails.For(1); got.Threshold != 0.99 {
		t.Fatalf("experiment 1 guardrail = %+v, want the workspace setting to win", got)
	}
	if got := ctl.guardrails.For(2); got.Threshold != 0.9 {
		t.Fatalf("experiment 2 guardrail = %+v, want flagsmith's default", got)
	}

	f.mu.Lock()
	f.flags = nil
	f.mu.Unlock()
	ctl.remote.Refresh(context.Background(), ctl.fs, ctl.guardrails)
	if g, src := ctl.guardrails.Default(); g != guardrail || src != sourceEnv {
		t.Fatalf("default after removing the feature = %+v from %s, want the env default", g, src)
	}
}

func TestBadRemoteGuardrailFallsBackToTheEnvDefault(t *testing.T) {
	for _, value := range []string{`{not json`, `{"metric":"request_error","threshold":2,"min_sample":200}`} {
		f := &fakeFlagsmith{status: statusRunning, flags: []map[string]any{flag(guardrailFeature, true, value)}}
		ctl, _ := newTestController(t, f)
		ctl.remote = NewRemoteConfig()

		ctl.remote.Refresh(context.Background(), ctl.fs, ctl.guardrails)

		if g, src := ctl.guardrails.Default(); g != guardrail || src != sourceEnv {
			t.Fatalf("value %s: default = %+v from %s, want the env default", value, g, src)
		}
	}
}

func TestUnreachableFlagsmithKeepsTheLastKnownSettings(t *testing.T) {
	f := &fakeFlagsmith{status: statusRunning, flags: []map[string]any{flag(autopauseFeature, false, nil)}}
	ctl, srv := newTestController(t, f)
	ctl.remote = NewRemoteConfig()
	ctl.remote.Refresh(context.Background(), ctl.fs, ctl.guardrails)

	srv.Close()
	ctl.remote.Refresh(context.Background(), ctl.fs, ctl.guardrails)

	if on, _ := ctl.remote.Autopause(); on {
		t.Fatal("autopause turned back on when Flagsmith was unreachable, want the last known value kept")
	}
}
