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
	attrExperimentID    = "experiment.id"
	attrErrorType       = "error.type"
	attrHTTPStatus      = "http.response.status_code"

	EventLatency = "request_latency_ms"
	EventError   = "request_error"
	EventSlow    = "slow_request"
	// EventExposure is the only reserved name Flagsmith accepts. Results take each identity's arm from its value.
	EventExposure = "$flag_exposure"
)

// event is one item of Flagsmith's POST /api/v1/events/ body.
type event struct {
	Event       string            `json:"event"`
	FeatureName string            `json:"feature_name,omitempty"`
	Identifier  string            `json:"identifier"`
	Timestamp   int64             `json:"timestamp"`
	Value       any               `json:"value,omitempty"`
	Metadata    map[string]string `json:"metadata,omitempty"`
}

type evaluation struct {
	identity, feature, variant, experimentID string
}

// buildEvents turns each server span whose flag evaluation enrolled the identity in an experiment into
// one exposure per identity and metric events per span. Other spans are skipped: after a pause or rollback
// the identity is served control, and counting those requests would credit control code to its old arm.
func buildEvents(td ptrace.Traces, feature string, slowThreshold time.Duration) []event {
	var events []event
	exposureAt := map[string]int{}
	for _, rs := range td.ResourceSpans().All() {
		for _, ss := range rs.ScopeSpans().All() {
			for _, span := range ss.Spans().All() {
				if span.Kind() != ptrace.SpanKindServer {
					continue
				}
				eval, isEnrolled := enrolledEvaluation(span, feature)
				if !isEnrolled || span.EndTimestamp() < span.StartTimestamp() {
					continue
				}
				identity := eval.identity
				duration := time.Duration(span.EndTimestamp() - span.StartTimestamp())
				latencyMs := float64(duration) / float64(time.Millisecond)
				timestamp := span.EndTimestamp().AsTime().UnixMilli()

				// Flagsmith dedups exposures too, one per identity per batch keeps the body small.
				if i, seen := exposureAt[identity]; seen {
					events[i].Timestamp = min(events[i].Timestamp, timestamp)
				} else {
					exposureAt[identity] = len(events)
					events = append(events, event{
						Event: EventExposure, FeatureName: eval.feature, Identifier: identity, Timestamp: timestamp,
						Value: eval.variant, Metadata: map[string]string{"experiment_id": eval.experimentID},
					})
				}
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

// enrolledEvaluation returns the first matching evaluation that resolved a variant inside an experiment.
// Evaluations with error.type are skipped: the user got the default, so counting them would mix arms.
func enrolledEvaluation(span ptrace.Span, feature string) (evaluation, bool) {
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
		eval := evaluation{
			identity:     stringAttr(attrs, attrContextID),
			feature:      stringAttr(attrs, attrFlagKey),
			variant:      stringAttr(attrs, attrVariant),
			experimentID: stringAttr(attrs, attrExperimentID),
		}
		if eval.identity == "" || eval.feature == "" || eval.variant == "" || eval.experimentID == "" {
			continue
		}
		return eval, true
	}
	return evaluation{}, false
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
