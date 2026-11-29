package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"sync"
)

// Spanlift's own settings live in Flagsmith: auto-pause is a feature flag and the default guardrail is
// remote config, read with the environment key like any other client.
const (
	autopauseFeature = "spanlift_autopause"
	guardrailFeature = "spanlift_guardrail"
	sourceFlagsmith  = "flagsmith"
	sourceEnv        = "env"
)

type environmentFlag struct {
	Enabled bool `json:"enabled"`
	Feature struct {
		Name string `json:"name"`
	} `json:"feature"`
	Value any `json:"feature_state_value"`
}

// EnvironmentFlags reads the environment's flags the way an SDK does, with the environment key.
func (f *Flagsmith) EnvironmentFlags(ctx context.Context) ([]environmentFlag, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, f.baseURL+"/api/v1/flags/", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("X-Environment-Key", f.envKey)
	resp, err := f.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("flagsmith GET /api/v1/flags/: %d", resp.StatusCode)
	}
	var flags []environmentFlag
	return flags, json.NewDecoder(resp.Body).Decode(&flags)
}

// RemoteConfig holds the last values read from Flagsmith. If Flagsmith cannot be reached the last known
// values stay, and before the first read auto-pause is on. Safe for concurrent use.
type RemoteConfig struct {
	mu              sync.Mutex
	autopause       bool
	autopauseSource string
}

func NewRemoteConfig() *RemoteConfig {
	return &RemoteConfig{autopause: true, autopauseSource: sourceEnv}
}

func (r *RemoteConfig) Autopause() (enabled bool, source string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.autopause, r.autopauseSource
}

// Refresh reads both features. A missing autopause feature means on. A missing, disabled or invalid
// guardrail value clears the remote guardrail, so the environment default applies.
func (r *RemoteConfig) Refresh(ctx context.Context, fs *Flagsmith, g *Guardrails) {
	flags, err := fs.EnvironmentFlags(ctx)
	if err != nil {
		slog.Warn("could not read spanlift settings from flagsmith, keeping the last known values", "error", err)
		return
	}
	autopause, autopauseSource := true, sourceEnv
	var remote *Guardrail
	for _, fl := range flags {
		switch fl.Feature.Name {
		case autopauseFeature:
			autopause, autopauseSource = fl.Enabled, sourceFlagsmith
		case guardrailFeature:
			if !fl.Enabled {
				continue
			}
			raw, _ := fl.Value.(string)
			var v Guardrail
			if err := json.Unmarshal([]byte(raw), &v); err != nil {
				slog.Warn("spanlift_guardrail in flagsmith is not valid JSON, using the default guardrail", "error", err)
				continue
			}
			if err := v.validateShape(); err != nil {
				slog.Warn("spanlift_guardrail in flagsmith is out of range, using the default guardrail", "error", err)
				continue
			}
			remote = &v
		}
	}
	r.mu.Lock()
	r.autopause, r.autopauseSource = autopause, autopauseSource
	r.mu.Unlock()
	g.SetRemote(remote)
}
