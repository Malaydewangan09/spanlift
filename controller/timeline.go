package main

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Minute struct {
	Minute    time.Time `json:"minute"`
	Arm       string    `json:"arm"`
	Requests  int       `json:"requests"`
	Errors    int       `json:"errors"`
	LatencyMs float64   `json:"latency_ms"`
}

// Timeline reads per-minute request counts per arm from Flagsmith's events table. An identity's arm comes from
// its exposures, and identities exposed to two arms are dropped, the same rule Flagsmith's results use.
type Timeline struct {
	pool *pgxpool.Pool
}

func (t *Timeline) Minutes(ctx context.Context, envKey, feature string, from time.Time) ([]Minute, error) {
	rows, err := t.pool.Query(ctx, `
		WITH exposures AS (
			SELECT identifier, min(value) AS arm
			FROM experimentation_sdkexperimentationevent
			WHERE environment_key = $1 AND event = '$flag_exposure' AND feature_name = $2 AND timestamp >= $3
			GROUP BY identifier
			HAVING count(DISTINCT value) = 1
		)
		SELECT date_trunc('minute', m.timestamp) AS minute, e.arm,
		       count(*) FILTER (WHERE m.event = 'request_latency_ms'),
		       count(*) FILTER (WHERE m.event = 'request_error'),
		       coalesce(avg(m.value::float) FILTER (WHERE m.event = 'request_latency_ms'), 0)
		FROM experimentation_sdkexperimentationevent m
		JOIN exposures e USING (identifier)
		WHERE m.environment_key = $1 AND m.event IN ('request_latency_ms', 'request_error') AND m.timestamp >= $3
		GROUP BY 1, 2
		ORDER BY 1, 2`, envKey, feature, from)
	if err != nil {
		return nil, err
	}
	out := []Minute{}
	var m Minute
	_, err = pgx.ForEachRow(rows, []any{&m.Minute, &m.Arm, &m.Requests, &m.Errors, &m.LatencyMs}, func() error {
		out = append(out, m)
		return nil
	})
	return out, err
}
