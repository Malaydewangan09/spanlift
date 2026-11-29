package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"sync"
)

// Guardrails holds each experiment's guardrail, falling back to the default from the environment.
// Changes are written to a JSON file so they survive a restart. Safe for concurrent use.
type Guardrails struct {
	mu     sync.Mutex
	path   string
	def    Guardrail
	remote *Guardrail
	byID   map[int]Guardrail
}

func OpenGuardrails(path string, def Guardrail) (*Guardrails, error) {
	g := &Guardrails{path: path, def: def, byID: map[int]Guardrail{}}
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return g, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read guardrails: %w", err)
	}
	stored := map[string]Guardrail{}
	if err := json.Unmarshal(b, &stored); err != nil {
		return nil, fmt.Errorf("guardrails file %s is not valid JSON, fix or move it: %w", path, err)
	}
	for k, v := range stored {
		id, err := strconv.Atoi(k)
		if err != nil {
			return nil, fmt.Errorf("guardrails file %s has a non-numeric experiment id %q", path, k)
		}
		g.byID[id] = v
	}
	return g, nil
}

// For returns the experiment's guardrail: one set in the workspace, else Flagsmith's spanlift_guardrail,
// else the environment default.
func (g *Guardrails) For(experiment int) Guardrail {
	g.mu.Lock()
	defer g.mu.Unlock()
	if v, ok := g.byID[experiment]; ok {
		return v
	}
	return g.defaultLocked()
}

func (g *Guardrails) defaultLocked() Guardrail {
	if g.remote != nil {
		return *g.remote
	}
	return g.def
}

// Default is the guardrail for experiments with none of their own, and where it came from.
func (g *Guardrails) Default() (Guardrail, string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.remote != nil {
		return *g.remote, sourceFlagsmith
	}
	return g.def, sourceEnv
}

// SetRemote sets the default from Flagsmith's remote config, or clears it with nil.
func (g *Guardrails) SetRemote(v *Guardrail) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.remote = v
}

// Set stores a guardrail and returns the one it replaced.
func (g *Guardrails) Set(experiment int, v Guardrail) (Guardrail, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	old, ok := g.byID[experiment]
	if !ok {
		old = g.defaultLocked()
	}
	next := map[string]Guardrail{}
	for id, gr := range g.byID {
		next[strconv.Itoa(id)] = gr
	}
	next[strconv.Itoa(experiment)] = v
	b, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return old, err
	}
	// Write then rename, so a crash mid-write never leaves a half file that blocks the next start.
	tmp, err := os.CreateTemp(filepath.Dir(g.path), "guardrails-*.json")
	if err != nil {
		return old, fmt.Errorf("write guardrails: %w", err)
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(b); err != nil {
		tmp.Close()
		return old, fmt.Errorf("write guardrails: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return old, fmt.Errorf("write guardrails: %w", err)
	}
	if err := os.Rename(tmp.Name(), g.path); err != nil {
		return old, fmt.Errorf("write guardrails: %w", err)
	}
	g.byID[experiment] = v
	return old, nil
}

// validate checks a guardrail against the experiment's metrics. Messages are shown to the user as they are.
func (v Guardrail) validate(links []MetricLink) error {
	known := false
	for _, l := range links {
		if l.Name == v.Metric {
			known = true
		}
	}
	if !known {
		return userError(fmt.Sprintf("The metric %q is not attached to this experiment.", v.Metric))
	}
	return v.validateShape()
}

// validateShape checks the ranges that do not depend on an experiment, as for Flagsmith's remote config.
func (v Guardrail) validateShape() error {
	switch {
	case v.Metric == "":
		return userError("The metric must be set.")
	case v.Threshold < 0.5 || v.Threshold > 0.999:
		return userError("The threshold must be between 0.5 and 0.999.")
	case v.MinSample < 50:
		return userError("The minimum users per arm must be at least 50, Flagsmith's own floor.")
	}
	return nil
}
