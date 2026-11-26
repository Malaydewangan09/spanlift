package flagsmithexporter

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.opentelemetry.io/collector/component/componenttest"
	"go.opentelemetry.io/collector/config/configoptional"
	"go.opentelemetry.io/collector/consumer/consumererror"
	"go.opentelemetry.io/collector/exporter/exporterhelper"
	"go.opentelemetry.io/collector/exporter/exportertest"
	"go.opentelemetry.io/collector/pdata/pcommon"
	"go.opentelemetry.io/collector/pdata/ptrace"
)

type spanSpec struct {
	kind       ptrace.SpanKind
	duration   time.Duration
	isError    bool
	httpStatus int64
	evaluation map[string]string
}

func traces(specs ...spanSpec) ptrace.Traces {
	td := ptrace.NewTraces()
	spans := td.ResourceSpans().AppendEmpty().ScopeSpans().AppendEmpty().Spans()
	start := time.Date(2026, 11, 26, 12, 0, 0, 0, time.UTC)
	for _, s := range specs {
		span := spans.AppendEmpty()
		span.SetKind(s.kind)
		span.SetStartTimestamp(pcommon.NewTimestampFromTime(start))
		span.SetEndTimestamp(pcommon.NewTimestampFromTime(start.Add(s.duration)))
		if s.isError {
			span.Status().SetCode(ptrace.StatusCodeError)
		}
		if s.httpStatus != 0 {
			span.Attributes().PutInt(attrHTTPStatus, s.httpStatus)
		}
		if s.evaluation != nil {
			ev := span.Events().AppendEmpty()
			ev.SetName(evaluationEventName)
			for k, v := range s.evaluation {
				ev.Attributes().PutStr(k, v)
			}
		}
	}
	return td
}

func enrolled(identity string) map[string]string {
	return map[string]string{attrFlagKey: "price_cache", attrVariant: "cache", attrContextID: identity, attrExperimentID: "1"}
}

func eventNames(events []event) []string {
	names := make([]string, 0, len(events))
	for _, e := range events {
		names = append(names, e.Event+":"+e.Identifier)
	}
	return names
}

func TestBuildEvents(t *testing.T) {
	withError := enrolled("user-3")
	withError[attrErrorType] = "GENERAL"
	otherFlag := map[string]string{attrFlagKey: "other", attrVariant: "on", attrContextID: "user-4"}
	noVariant := map[string]string{attrFlagKey: "price_cache", attrContextID: "user-5", attrExperimentID: "1"}
	notInExperiment := enrolled("user-8")
	delete(notInExperiment, attrExperimentID)

	events := buildEvents(traces(
		spanSpec{kind: ptrace.SpanKindServer, duration: 40 * time.Millisecond, evaluation: enrolled("user-1")},
		spanSpec{kind: ptrace.SpanKindServer, duration: 400 * time.Millisecond, isError: true, evaluation: enrolled("user-2")},
		spanSpec{kind: ptrace.SpanKindServer, duration: 10 * time.Millisecond, evaluation: withError},
		spanSpec{kind: ptrace.SpanKindServer, duration: 10 * time.Millisecond, evaluation: otherFlag},
		spanSpec{kind: ptrace.SpanKindServer, duration: 10 * time.Millisecond, evaluation: noVariant},
		spanSpec{kind: ptrace.SpanKindClient, duration: 10 * time.Millisecond, evaluation: enrolled("user-6")},
		spanSpec{kind: ptrace.SpanKindServer, duration: 10 * time.Millisecond},
		spanSpec{kind: ptrace.SpanKindServer, duration: 10 * time.Millisecond, httpStatus: 503, evaluation: enrolled("user-7")},
		spanSpec{kind: ptrace.SpanKindServer, duration: 10 * time.Millisecond, evaluation: notInExperiment},
	), "price_cache", 300*time.Millisecond)

	assert.Equal(t, []string{
		"$flag_exposure:user-1", "request_latency_ms:user-1",
		"$flag_exposure:user-2", "request_latency_ms:user-2", "request_error:user-2", "slow_request:user-2",
		"$flag_exposure:user-7", "request_latency_ms:user-7", "request_error:user-7",
	}, eventNames(events))
	assert.Equal(t, event{
		Event: EventExposure, FeatureName: "price_cache", Identifier: "user-1",
		Timestamp: time.Date(2026, 11, 26, 12, 0, 0, 40e6, time.UTC).UnixMilli(),
		Value:     "cache", Metadata: map[string]string{"experiment_id": "1"},
	}, events[0])
	latency, ok := events[1].Value.(*float64)
	require.True(t, ok)
	assert.InDelta(t, 40.0, *latency, 0.001)
}

func TestBuildEventsSendsOneExposurePerIdentityAtItsFirstRequest(t *testing.T) {
	events := buildEvents(traces(
		spanSpec{kind: ptrace.SpanKindServer, duration: 50 * time.Millisecond, evaluation: enrolled("user-1")},
		spanSpec{kind: ptrace.SpanKindServer, duration: 20 * time.Millisecond, evaluation: enrolled("user-1")},
	), "price_cache", 300*time.Millisecond)

	assert.Equal(t, []string{"$flag_exposure:user-1", "request_latency_ms:user-1", "request_latency_ms:user-1"}, eventNames(events))
	assert.Equal(t, time.Date(2026, 11, 26, 12, 0, 0, 20e6, time.UTC).UnixMilli(), events[0].Timestamp)
}

func TestBuildEventsSkipsUnsetEndTimestamp(t *testing.T) {
	td := traces(spanSpec{kind: ptrace.SpanKindServer, evaluation: enrolled("user-1")})
	td.ResourceSpans().At(0).ScopeSpans().At(0).Spans().At(0).SetEndTimestamp(0)
	assert.Empty(t, buildEvents(td, "", 300*time.Millisecond))
}

func TestSplitBodiesStaysUnderLimit(t *testing.T) {
	value := 1.0
	events := make([]event, 40_000)
	for i := range events {
		events[i] = event{Event: EventLatency, Identifier: strings.Repeat("u", 40), Timestamp: 1795262400000, Value: &value}
	}
	bodies := splitBodies(events)
	require.Greater(t, len(bodies), 1)
	total := 0
	for _, b := range bodies {
		assert.LessOrEqual(t, len(b), maxBodyBytes)
		var parsed struct{ Events []event }
		require.NoError(t, json.Unmarshal(b, &parsed))
		total += len(parsed.Events)
	}
	assert.Equal(t, len(events), total)
}

func newTestExporter(t *testing.T, handler http.HandlerFunc) func(ptrace.Traces) error {
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)

	f := NewFactory()
	cfg := f.CreateDefaultConfig().(*Config)
	cfg.ClientConfig.Endpoint = srv.URL
	cfg.EnvironmentKey = "ser.test"
	cfg.QueueConfig = configoptional.None[exporterhelper.QueueBatchConfig]()
	cfg.RetryConfig.Enabled = false
	require.NoError(t, cfg.Validate())

	exp, err := f.CreateTraces(t.Context(), exportertest.NewNopSettings(f.Type()), cfg)
	require.NoError(t, err)
	require.NoError(t, exp.Start(t.Context(), componenttest.NewNopHost()))
	t.Cleanup(func() { require.NoError(t, exp.Shutdown(t.Context())) })
	return func(td ptrace.Traces) error { return exp.ConsumeTraces(t.Context(), td) }
}

func TestPostsEventsWithEnvironmentKey(t *testing.T) {
	var mu sync.Mutex
	var got struct{ Events []event }
	consume := newTestExporter(t, func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/events/", r.URL.Path)
		assert.Equal(t, "ser.test", r.Header.Get("X-Environment-Key"))
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		defer mu.Unlock()
		assert.NoError(t, json.Unmarshal(body, &got))
		w.WriteHeader(http.StatusAccepted)
		_, _ = w.Write([]byte(`{"accepted":1,"rejected":[]}`))
	})

	require.NoError(t, consume(traces(spanSpec{kind: ptrace.SpanKindServer, duration: time.Millisecond, evaluation: enrolled("user-1")})))
	mu.Lock()
	defer mu.Unlock()
	assert.Equal(t, []string{"$flag_exposure:user-1", "request_latency_ms:user-1"}, eventNames(got.Events))
}

func TestStatusMapping(t *testing.T) {
	for _, tc := range []struct {
		status      int
		isPermanent bool
	}{
		{http.StatusBadRequest, true},
		{http.StatusNotFound, true},
		{http.StatusRequestEntityTooLarge, true},
		{http.StatusTooManyRequests, false},
		{http.StatusBadGateway, false},
		{http.StatusServiceUnavailable, false},
	} {
		t.Run(http.StatusText(tc.status), func(t *testing.T) {
			consume := newTestExporter(t, func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(tc.status) })
			err := consume(traces(spanSpec{kind: ptrace.SpanKindServer, duration: time.Millisecond, evaluation: enrolled("user-1")}))
			require.Error(t, err)
			assert.Equal(t, tc.isPermanent, consumererror.IsPermanent(err))
		})
	}
}

func TestNoRequestWithoutEnrolledSpans(t *testing.T) {
	consume := newTestExporter(t, func(w http.ResponseWriter, _ *http.Request) {
		t.Error("no request expected for spans without a flag evaluation")
	})
	require.NoError(t, consume(traces(spanSpec{kind: ptrace.SpanKindServer, duration: time.Millisecond})))
}
