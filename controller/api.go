package main

import (
	"context"
	"encoding/json"
	"errors"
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
	ctl      *Controller
	timeline *Timeline
	envKey   string
}

func (a *API) routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/experiments", a.list)
	mux.HandleFunc("GET /api/experiments/{id}", a.detail)
	mux.HandleFunc("POST /api/experiments/{id}/approve", a.approve)
	mux.HandleFunc("POST /api/experiments/{id}/keep-paused", a.keepPaused)
}

type experimentView struct {
	ID        int        `json:"id"`
	Name      string     `json:"name"`
	Feature   string     `json:"feature"`
	Status    string     `json:"status"`
	Guardrail Guardrail  `json:"guardrail"`
	StartedAt *time.Time `json:"started_at"`
	UpdatedAt *time.Time `json:"updated_at"`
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
		Guardrail: a.ctl.guardrail, StartedAt: e.StartedAt, UpdatedAt: e.UpdatedAt}
}

func (a *API) list(w http.ResponseWriter, r *http.Request) {
	exps, err := a.ctl.fs.Experiments(r.Context())
	if err != nil {
		writeError(w, http.StatusBadGateway, "Flagsmith did not return the experiments.", err)
		return
	}
	views := make([]experimentView, 0, len(exps))
	for _, e := range exps {
		views = append(views, a.view(e))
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
	assessment := assess(a.ctl.guardrail, latencyMetric, links, results.Metrics)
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
		"results_as_of": results.AsOf,
		"timeline":      minutes,
		"decisions":     a.ctl.decisions.For(e.ID),
	})
}

func (a *API) approve(w http.ResponseWriter, r *http.Request) {
	a.decide(w, r, KindApproved, func(ctx context.Context, e Experiment) error {
		variant, ok := e.variantID(variantArm)
		if !ok {
			return errors.New("the feature has no variant with key " + variantArm)
		}
		return a.ctl.fs.Ship(ctx, e.ID, variant)
	})
}

func (a *API) keepPaused(w http.ResponseWriter, r *http.Request) {
	a.decide(w, r, KindKeptPaused, nil)
}

// decide records a person's decision on an experiment Spanlift paused. Only a waiting experiment can be
// decided, and keep-paused can later be changed to an approval.
func (a *API) decide(w http.ResponseWriter, r *http.Request, kind DecisionKind, apply func(context.Context, Experiment) error) {
	by, err := signer(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error(), nil)
		return
	}
	a.ctl.act.Lock()
	defer a.ctl.act.Unlock()
	e, ok := a.experiment(w, r)
	if !ok {
		return
	}
	status := a.view(e).Status
	allowed := status == "waiting" || (kind == KindApproved && status == "kept_paused")
	if !allowed {
		writeError(w, http.StatusConflict, "This experiment is "+status+", so there is nothing to decide.", nil)
		return
	}
	if apply != nil {
		if err := apply(r.Context(), e); err != nil {
			writeError(w, http.StatusBadGateway, "Flagsmith did not apply the decision. Nothing was recorded.", err)
			return
		}
	}
	dec := Decision{Experiment: e.ID, At: time.Now().UTC(), Kind: kind, By: by}
	if err := a.ctl.decisions.Append(dec); err != nil {
		writeError(w, http.StatusInternalServerError, "The decision was applied but could not be written to the log.", err)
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
		return "", errors.New("The body must be JSON like {\"by\": \"your name\"}.")
	}
	by := strings.TrimSpace(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, body.By))
	if by == "" {
		by = "you"
	}
	if runes := []rune(by); len(runes) > maxSignerLength {
		by = string(runes[:maxSignerLength])
	}
	return by, nil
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
