package flagsmithexporter

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"go.opentelemetry.io/collector/component"
	"go.opentelemetry.io/collector/consumer/consumererror"
	"go.opentelemetry.io/collector/exporter/exporterhelper"
	"go.opentelemetry.io/collector/pdata/ptrace"
	"go.uber.org/zap"
)

const (
	eventsPath = "/api/v1/events/"
	// Flagsmith rejects bodies over 2 MiB with 413. Leave room for the envelope.
	maxBodyBytes = 2_097_152 - 1024
)

type flagsmithExporter struct {
	cfg       *Config
	telemetry component.TelemetrySettings
	client    *http.Client
	url       string
}

func newExporter(cfg *Config, telemetry component.TelemetrySettings) *flagsmithExporter {
	return &flagsmithExporter{
		cfg:       cfg,
		telemetry: telemetry,
		url:       strings.TrimRight(cfg.ClientConfig.Endpoint, "/") + eventsPath,
	}
}

func (e *flagsmithExporter) start(ctx context.Context, host component.Host) error {
	client, err := e.cfg.ClientConfig.ToClient(ctx, host.GetExtensions(), e.telemetry)
	if err != nil {
		return fmt.Errorf("failed to create the Flagsmith HTTP client: %w", err)
	}
	e.client = client
	return nil
}

func (e *flagsmithExporter) pushTraces(ctx context.Context, td ptrace.Traces) error {
	events := buildEvents(td, e.cfg.Feature, e.cfg.SlowThreshold)
	for _, body := range splitBodies(events) {
		if err := e.send(ctx, body); err != nil {
			return err
		}
	}
	return nil
}

// splitBodies encodes events into request bodies that each stay under Flagsmith's size limit.
func splitBodies(events []event) [][]byte {
	var bodies [][]byte
	var buf bytes.Buffer
	for _, ev := range events {
		item, _ := json.Marshal(ev)
		if buf.Len() > 0 && buf.Len()+len(item)+3 > maxBodyBytes {
			bodies = append(bodies, closeBody(&buf))
		}
		if buf.Len() == 0 {
			buf.WriteString(`{"events":[`)
		} else {
			buf.WriteByte(',')
		}
		buf.Write(item)
	}
	if buf.Len() > 0 {
		bodies = append(bodies, closeBody(&buf))
	}
	return bodies
}

func closeBody(buf *bytes.Buffer) []byte {
	buf.WriteString(`]}`)
	body := bytes.Clone(buf.Bytes())
	buf.Reset()
	return body
}

type batchResult struct {
	Accepted int               `json:"accepted"`
	Rejected []json.RawMessage `json:"rejected"`
}

func (e *flagsmithExporter) send(ctx context.Context, body []byte) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, e.url, bytes.NewReader(body))
	if err != nil {
		return consumererror.NewPermanent(fmt.Errorf("failed to build the Flagsmith events request: %w", err))
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Environment-Key", string(e.cfg.EnvironmentKey))

	resp, err := e.client.Do(req)
	if err != nil {
		return fmt.Errorf("failed to reach Flagsmith at %s: %w", e.url, err)
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))

	switch {
	case resp.StatusCode == http.StatusAccepted:
		var result batchResult
		if json.Unmarshal(respBody, &result) == nil && len(result.Rejected) > 0 {
			e.telemetry.Logger.Warn("Flagsmith rejected some events",
				zap.Int("accepted", result.Accepted), zap.Int("rejected", len(result.Rejected)),
				zap.ByteString("response", respBody))
		}
		return nil
	case resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500:
		err := fmt.Errorf("flagsmith returned %d: %s", resp.StatusCode, respBody)
		if after := resp.Header.Get("Retry-After"); after != "" {
			if d, parseErr := parseRetryAfter(after); parseErr == nil {
				return exporterhelper.NewThrottleRetry(err, d)
			}
		}
		return err
	case resp.StatusCode == http.StatusNotFound:
		return consumererror.NewPermanent(fmt.Errorf(
			"flagsmith returned 404: the environment must store events in the Flagsmith database (Experimentation settings): %s", respBody))
	default:
		return consumererror.NewPermanent(fmt.Errorf("flagsmith returned %d, dropping %d bytes of events: %s", resp.StatusCode, len(body), respBody))
	}
}

// parseRetryAfter handles the delay-seconds form only. An HTTP-date falls back to the normal backoff.
func parseRetryAfter(value string) (time.Duration, error) {
	seconds, err := strconv.Atoi(value)
	if err != nil || seconds < 0 {
		return 0, fmt.Errorf("invalid Retry-After %q", value)
	}
	return time.Duration(seconds) * time.Second, nil
}
