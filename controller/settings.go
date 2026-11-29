package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

const version = "0.1.0"

type flagsmithEnvironment struct {
	Name    string `json:"name"`
	Project int    `json:"project"`
}

func (f *Flagsmith) Environment(ctx context.Context) (flagsmithEnvironment, error) {
	var env flagsmithEnvironment
	err := f.get(ctx, fmt.Sprintf("/api/v1/environments/%s/", f.envKey), &env)
	return env, err
}

func (f *Flagsmith) ProjectName(ctx context.Context, project int) (string, error) {
	var p struct {
		Name string `json:"name"`
	}
	err := f.get(ctx, fmt.Sprintf("/api/v1/projects/%d/", project), &p)
	return p.Name, err
}

func (a *API) settings(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	fsView := map[string]any{"url": a.flagsmithUIBase, "project_name": nil, "environment_name": nil, "connected": false, "results_refreshed_at": nil}
	if env, err := a.ctl.fs.Environment(ctx); err == nil {
		fsView["connected"] = true
		fsView["environment_name"] = env.Name
		if name, err := a.ctl.fs.ProjectName(ctx, env.Project); err == nil {
			fsView["project_name"] = name
		}
		if exps, err := a.ctl.fs.Experiments(ctx); err == nil {
			var latest *time.Time
			for _, e := range exps {
				if res, err := a.ctl.fs.Results(ctx, e.ID); err == nil && res.AsOf != nil && (latest == nil || res.AsOf.After(*latest)) {
					latest = res.AsOf
				}
			}
			fsView["results_refreshed_at"] = latest
		}
	}
	tg := map[string]bool{"configured": a.telegram != nil, "linked": a.telegram != nil && a.telegram.linkedChat() != 0}
	def, defSource := a.ctl.guardrails.Default()
	autopause, autopauseSource := true, sourceEnv
	if a.ctl.remote != nil {
		autopause, autopauseSource = a.ctl.remote.Autopause()
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"flagsmith": fsView,
		"telegram":  tg,
		"autopause": map[string]any{"enabled": autopause, "source": autopauseSource},
		"defaults": map[string]any{"metric": def.Metric, "threshold": def.Threshold, "min_sample": def.MinSample,
			"poll_interval_seconds": int(a.ctl.interval.Seconds()), "source": defSource},
		"version": version,
	})
}

const testMessage = "Spanlift is connected. Morning briefs will arrive here."

func (a *API) telegramTest(w http.ResponseWriter, r *http.Request) {
	if _, err := signer(r); err != nil {
		writeError(w, http.StatusBadRequest, err.Error(), nil)
		return
	}
	if a.telegram == nil || a.telegram.linkedChat() == 0 {
		writeError(w, http.StatusConflict, "Telegram is not linked. Send the /link code from the controller log to the bot first.", nil)
		return
	}
	if err := a.telegram.SendText(r.Context(), testMessage); err != nil {
		writeError(w, http.StatusBadGateway, "Telegram did not accept the test message: "+err.Error(), nil)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"sent": true})
}

const pipelineWindow = 30 * time.Minute

type pipelineMinute struct {
	Minute    time.Time `json:"minute"`
	Exposures int       `json:"exposures"`
	Requests  int       `json:"requests"`
	Errors    int       `json:"errors"`
}

// pipeline reports what the exporter delivered to Flagsmith over the last 30 minutes, so a person can see
// that events are flowing before trusting a verdict built on them.
func (a *API) pipeline(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	since := time.Now().Add(-pipelineWindow).UTC()
	rows, err := a.timeline.pool.Query(ctx, `
		SELECT date_trunc('minute', timestamp),
		       count(*) FILTER (WHERE event = '$flag_exposure'),
		       count(*) FILTER (WHERE event = 'request_latency_ms'),
		       count(*) FILTER (WHERE event = 'request_error')
		FROM experimentation_sdkexperimentationevent
		WHERE environment_key = $1 AND event IN ('$flag_exposure', 'request_latency_ms', 'request_error') AND timestamp >= $2
		GROUP BY 1 ORDER BY 1`, a.envKey, since)
	if err != nil {
		writeError(w, http.StatusBadGateway, "The events database did not answer.", err)
		return
	}
	minutes := []pipelineMinute{}
	var m pipelineMinute
	if _, err := pgx.ForEachRow(rows, []any{&m.Minute, &m.Exposures, &m.Requests, &m.Errors}, func() error {
		minutes = append(minutes, m)
		return nil
	}); err != nil {
		writeError(w, http.StatusBadGateway, "The events database did not answer.", err)
		return
	}

	var lastEvent *time.Time
	if err := a.timeline.pool.QueryRow(ctx, `
		SELECT max(timestamp) FROM experimentation_sdkexperimentationevent
		WHERE environment_key = $1 AND timestamp >= $2`, a.envKey, since).Scan(&lastEvent); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusBadGateway, "The events database did not answer.", err)
		return
	}

	type source struct {
		Event string `json:"event"`
		Count int    `json:"count_last_minute"`
	}
	sources := []source{}
	srcRows, err := a.timeline.pool.Query(ctx, `
		SELECT event, count(*) FROM experimentation_sdkexperimentationevent
		WHERE environment_key = $1 AND timestamp >= now() - interval '1 minute'
		GROUP BY 1 ORDER BY 2 DESC`, a.envKey)
	if err == nil {
		var s source
		_, err = pgx.ForEachRow(srcRows, []any{&s.Event, &s.Count}, func() error {
			sources = append(sources, s)
			return nil
		})
	}
	if err != nil {
		writeError(w, http.StatusBadGateway, "The events database did not answer.", err)
		return
	}

	// The last complete minute, since the current one is still filling.
	last := pipelineMinute{}
	cut := time.Now().UTC().Truncate(time.Minute).Add(-time.Minute)
	for _, pm := range minutes {
		if pm.Minute.Equal(cut) {
			last = pm
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"window_minutes":     int(pipelineWindow.Minutes()),
		"last_event_at":      lastEvent,
		"per_minute":         minutes,
		"totals_last_minute": map[string]int{"exposures": last.Exposures, "requests": last.Requests, "errors": last.Errors},
		"sources":            sources,
	})
}
