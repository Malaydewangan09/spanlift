package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sync"
	"time"
)

type DecisionKind string

const (
	KindWatching         DecisionKind = "watching"
	KindPaused           DecisionKind = "paused"
	KindApproved         DecisionKind = "approved"
	KindKeptPaused       DecisionKind = "kept_paused"
	KindManualPause      DecisionKind = "manual_pause"
	KindResumed          DecisionKind = "resumed"
	KindGuardrailChanged DecisionKind = "guardrail_changed"
	KindNotified         DecisionKind = "notified"
)

type Decision struct {
	Experiment int          `json:"experiment"`
	At         time.Time    `json:"at"`
	Kind       DecisionKind `json:"kind"`
	By         string       `json:"by"`
	Risk       *float64     `json:"risk"`
	UsersMoved int          `json:"users_moved"`
	// Users is each arm's user count at a check, so a replay can show what Spanlift saw.
	Users map[string]int `json:"users,omitempty"`
	// RolloutBefore is the rollout percentage a pause replaced, which a resume restores.
	RolloutBefore *float64 `json:"rollout_before,omitempty"`
	Detail        string   `json:"detail,omitempty"`
}

// changesState reports whether a decision moves the experiment, as opposed to a check or a settings change.
func (d Decision) changesState() bool {
	return d.Kind != KindWatching && d.Kind != KindGuardrailChanged && d.Kind != KindNotified
}

// Decisions is an append-only JSON lines log, so a restart keeps every decision and the file doubles as
// the run's record. Safe for concurrent use.
type Decisions struct {
	mu   sync.Mutex
	path string
	all  []Decision
}

func OpenDecisions(path string) (*Decisions, error) {
	d := &Decisions{path: path}
	f, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return d, nil
	}
	if err != nil {
		return nil, fmt.Errorf("open decision log: %w", err)
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		var dec Decision
		if err := json.Unmarshal(sc.Bytes(), &dec); err != nil {
			return nil, fmt.Errorf("decision log %s has an unreadable line, fix or move it: %w", path, err)
		}
		d.all = append(d.all, dec)
	}
	return d, sc.Err()
}

func (d *Decisions) Append(dec Decision) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	line, err := json.Marshal(dec)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(d.path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return fmt.Errorf("write decision log: %w", err)
	}
	defer f.Close()
	if _, err := f.Write(append(line, '\n')); err != nil {
		return fmt.Errorf("write decision log: %w", err)
	}
	d.all = append(d.all, dec)
	return nil
}

// For returns an experiment's decisions, oldest first.
func (d *Decisions) For(experiment int) []Decision {
	d.mu.Lock()
	defer d.mu.Unlock()
	out := []Decision{}
	for _, dec := range d.all {
		if dec.Experiment == experiment {
			out = append(out, dec)
		}
	}
	return out
}

// Last returns the latest decision that changed the experiment's state.
func (d *Decisions) Last(experiment int) (Decision, bool) {
	all := d.For(experiment)
	for i := len(all) - 1; i >= 0; i-- {
		if all[i].changesState() {
			return all[i], true
		}
	}
	return Decision{}, false
}

// RolloutBefore returns the rollout percentage the latest pause replaced, or 100 if none was recorded.
func (d *Decisions) RolloutBefore(experiment int) float64 {
	all := d.For(experiment)
	for i := len(all) - 1; i >= 0; i-- {
		if all[i].RolloutBefore != nil {
			return *all[i].RolloutBefore
		}
	}
	return 100
}

// LastCheck returns the latest watching row, which holds the risk and user counts Spanlift last saw.
func (d *Decisions) LastCheck(experiment int) (Decision, bool) {
	all := d.For(experiment)
	for i := len(all) - 1; i >= 0; i-- {
		if all[i].Kind == KindWatching {
			return all[i], true
		}
	}
	return Decision{}, false
}

// Recent returns up to limit decisions across experiments, newest first, leaving out watching rows.
func (d *Decisions) Recent(limit int) []Decision {
	d.mu.Lock()
	defer d.mu.Unlock()
	out := []Decision{}
	for i := len(d.all) - 1; i >= 0 && len(out) < limit; i-- {
		if d.all[i].Kind != KindWatching {
			out = append(out, d.all[i])
		}
	}
	return out
}
