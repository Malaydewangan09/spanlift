package flagsmithexporter

import (
	"time"

	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/ptrace"
)

const (
	evaluationEventName = "feature_flag.evaluation"
	attrFlagKey         = "feature_flag.key"
	attrVariant         = "feature_flag.result.variant"
	attrContextID       = "feature_flag.context.id"
	attrErrorType       = "error.type"
	attrHTTPStatus      = "http.response.status_code"

	EventLatency = "request_latency_ms"
	EventError   = "request_error"
	EventSlow    = "slow_request"
)

// event is one item of Flagsmith's POST /api/v1/events/ body.
type event struct {
	Event      string   `json:"event"`
	Identifier string   `json:"identifier"`
	Timestamp  int64    `json:"timestamp"`
	Value      *float64 `json:"value,omitempty"`
}

// buildEvents turns each server span that carries a successful flag evaluation into metric events
// for the evaluated identity. Spans without one are skipped, since Flagsmith cannot attribute them to a variant.
func buildEvents(td ptrace.Traces, feature string, slowThreshold time.Duration) []event {
	var events []event
	for _, rs := range td.ResourceSpans().All() {
		for _, ss := range rs.ScopeSpans().All() {
			for _, span := range ss.Spans().All() {
				if span.Kind() != ptrace.SpanKindServer {
					continue
				}
				identity, isEnrolled := evaluatedIdentity(span, feature)
				if !isEnrolled || span.EndTimestamp() < span.StartTimestamp() {
					continue
				}
				duration := time.Duration(span.EndTimestamp() - span.StartTimestamp())
				latencyMs := float64(duration) / float64(time.Millisecond)
				timestamp := span.EndTimestamp().AsTime().UnixMilli()

				events = append(events, event{Event: EventLatency, Identifier: identity, Timestamp: timestamp, Value: &latencyMs})
				if isFailed(span) {
					events = append(events, event{Event: EventError, Identifier: identity, Timestamp: timestamp})
				}
				if duration > slowThreshold {
					events = append(events, event{Event: EventSlow, Identifier: identity, Timestamp: timestamp})
				}
			}
		}
	}
	return events
}

// evaluatedIdentity returns the identity of the first matching evaluation that resolved a variant.
// Evaluations with error.type are skipped: the user got the default, so counting them would mix arms.
func evaluatedIdentity(span ptrace.Span, feature string) (string, bool) {
	for _, ev := range span.Events().All() {
		if ev.Name() != evaluationEventName {
			continue
		}
		attrs := ev.Attributes()
		if _, hasError := attrs.Get(attrErrorType); hasError {
			continue
		}
		if feature != "" && stringAttr(attrs, attrFlagKey) != feature {
			continue
		}
		identity := stringAttr(attrs, attrContextID)
		if identity == "" || stringAttr(attrs, attrVariant) == "" {
			continue
		}
		return identity, true
	}
	return "", false
}

func isFailed(span ptrace.Span) bool {
	if span.Status().Code() == ptrace.StatusCodeError {
		return true
	}
	status, ok := span.Attributes().Get(attrHTTPStatus)
	return ok && status.Type() == pcommon.ValueTypeInt && status.Int() >= 500
}

func stringAttr(attrs pcommon.Map, key string) string {
	v, ok := attrs.Get(key)
	if !ok {
		return ""
	}
	return v.AsString()
}
