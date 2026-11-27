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
	KindWatching   DecisionKind = "watching"
	KindPaused     DecisionKind = "paused"
	KindApproved   DecisionKind = "approved"
	KindKeptPaused DecisionKind = "kept_paused"
)

type Decision struct {
	Experiment int          `json:"experiment"`
	At         time.Time    `json:"at"`
	Kind       DecisionKind `json:"kind"`
	By         string       `json:"by"`
	Risk       *float64     `json:"risk"`
	UsersMoved int          `json:"users_moved"`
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

// Last returns the latest decision other than a watching row.
func (d *Decisions) Last(experiment int) (Decision, bool) {
	all := d.For(experiment)
	for i := len(all) - 1; i >= 0; i-- {
		if all[i].Kind != KindWatching {
			return all[i], true
		}
	}
	return Decision{}, false
}
