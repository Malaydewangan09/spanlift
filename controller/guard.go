package main

import "math"

const (
	controlArm = "control"
	variantArm = "cache"
)

type Guardrail struct {
	Metric    string  `json:"metric"`
	Threshold float64 `json:"threshold"`
	MinSample int     `json:"min_sample"`
}

type Arm struct {
	N         int        `json:"n"`
	ErrorRate float64    `json:"error_rate"`
	ErrorCI   [2]float64 `json:"error_ci"`
	LatencyMs float64    `json:"latency_ms"`
}

// Assessment is one read of Flagsmith's results against the guardrail.
// Risk is nil until Flagsmith reports inference for the guardrail metric.
type Assessment struct {
	Arms     map[string]Arm `json:"arms"`
	Risk     *float64       `json:"risk"`
	Breached bool           `json:"breached"`
	Verdict  Verdict        `json:"verdict"`
}

// Verdict is Flagsmith's call on the experiment's primary metric, its first one: the arm with at least a
// 95% chance to be best, or no winner yet.
type Verdict struct {
	Metric string   `json:"metric"`
	Winner *string  `json:"winner"`
	Chance *float64 `json:"chance"`
}

const verdictBar = 0.95

func verdict(links []MetricLink, results []MetricResult) Verdict {
	if len(links) == 0 {
		return Verdict{}
	}
	v := Verdict{Metric: links[0].Name}
	for _, m := range results {
		if m.MetricID != links[0].Metric {
			continue
		}
		inf, ok := m.Inference[variantArm]
		if !ok {
			return v
		}
		p := inf.ChanceToWin
		chance := math.Max(p, 1-p)
		v.Chance = &chance
		switch {
		case p >= verdictBar:
			w := variantArm
			v.Winner = &w
		case 1-p >= verdictBar:
			w := controlArm
			v.Winner = &w
		}
	}
	return v
}

// assess reads the guardrail metric's per-identity rate for each arm. Risk is Flagsmith's chance that the
// variant is worse, which for a lower-is-better metric is 1 - chance_to_win. It breaches only when both arms
// have the minimum sample, so an early streak on a few users cannot pause the experiment.
func assess(g Guardrail, latencyMetric string, links []MetricLink, results []MetricResult) Assessment {
	names := map[int]string{}
	for _, l := range links {
		names[l.Metric] = l.Name
	}
	a := Assessment{Arms: map[string]Arm{}}
	for _, m := range results {
		for arm, s := range m.Variants {
			cur := a.Arms[arm]
			switch names[m.MetricID] {
			case g.Metric:
				cur.N = int(s.N)
				if s.N > 0 {
					cur.ErrorRate = s.Sum / s.N
				}
				cur.ErrorCI = wilson(s.Sum, s.N)
			case latencyMetric:
				if s.N > 0 {
					cur.LatencyMs = s.Sum / s.N
				}
			}
			a.Arms[arm] = cur
		}
		if names[m.MetricID] == g.Metric {
			if inf, ok := m.Inference[variantArm]; ok {
				risk := 1 - inf.ChanceToWin
				a.Risk = &risk
			}
		}
	}
	a.Verdict = verdict(links, results)
	v, c := a.Arms[variantArm], a.Arms[controlArm]
	hasSample := v.N >= g.MinSample && c.N >= g.MinSample
	a.Breached = hasSample && a.Risk != nil && *a.Risk >= g.Threshold
	return a
}

// wilson is the 95% Wilson score interval for a proportion, which stays inside [0, 1] for small counts.
func wilson(successes, n float64) [2]float64 {
	if n == 0 {
		return [2]float64{0, 0}
	}
	const z = 1.96
	p := successes / n
	denom := 1 + z*z/n
	centre := (p + z*z/(2*n)) / denom
	half := z * math.Sqrt(p*(1-p)/n+z*z/(4*n*n)) / denom
	return [2]float64{math.Max(0, centre-half), math.Min(1, centre+half)}
}

func (a Assessment) users() map[string]int {
	users := map[string]int{}
	for arm, v := range a.Arms {
		users[arm] = v.N
	}
	return users
}
