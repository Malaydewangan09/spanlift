package main

import (
	"fmt"
	"html"
	"math"
	"strconv"
	"strings"
	"time"
)

// morningBrief is the message for an automatic pause, in Telegram HTML, from the same numbers the workspace shows.
func morningBrief(e Experiment, at time.Time, a Assessment, usersMoved int, workspace string) string {
	v, c := a.Arms[variantArm], a.Arms[controlArm]
	return fmt.Sprintf("<b>Spanlift paused %s</b> at %s.\n\nFlagsmith was %s sure the new code made things worse: %s of its users hit an error, against %s on the old code. %s users are back on the old code. Nobody was paged.\n\n%s\n\n%s\n\nIt stays paused until you decide, here or in the workspace: %s",
		html.EscapeString(e.Name), at.Local().Format("15:04"), certainty(a.Risk), percent(v.ErrorRate), percent(c.ErrorRate),
		thousands(usersMoved), speed(v.LatencyMs, c.LatencyMs), verdictLine(a.Verdict), html.EscapeString(workspace))
}

func workspaceLink(publicURL string, experiment int) string {
	return fmt.Sprintf("%s/#/experiments/%d", strings.TrimRight(publicURL, "/"), experiment)
}

// certainty never prints 100%: Flagsmith's chance is an estimate, and "over 99%" is what it supports.
func certainty(risk *float64) string {
	switch {
	case risk == nil:
		return "not yet"
	case *risk >= 0.995:
		return "over 99%"
	default:
		return strconv.Itoa(int(math.Round(*risk*100))) + "%"
	}
}

func percent(rate float64) string {
	return strconv.FormatFloat(rate*100, 'f', 1, 64) + "%"
}

func speed(variantMs, controlMs float64) string {
	if variantMs <= 0 || controlMs <= 0 {
		return "Speed is not measured yet."
	}
	change := int(math.Round((1 - variantMs/controlMs) * 100))
	if change >= 0 {
		return fmt.Sprintf("The new code is %d%% faster.", change)
	}
	return fmt.Sprintf("The new code is %d%% slower.", -change)
}

func thousands(n int) string {
	s := strconv.Itoa(n)
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "," + s[i:]
	}
	return s
}

func verdictLine(v Verdict) string {
	if v.Metric == "" {
		return "Flagsmith has no verdict yet."
	}
	prefix := "Flagsmith's verdict on " + html.EscapeString(v.Metric) + ": "
	if v.Winner == nil || v.Chance == nil {
		return prefix + "no winner yet."
	}
	who := "the new code wins"
	if *v.Winner == controlArm {
		who = "the old code wins"
	}
	return prefix + who + " (" + certainty(v.Chance) + " chance to be best)."
}
