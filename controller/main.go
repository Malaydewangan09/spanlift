// Command controller watches Flagsmith experiments, pauses one when its guardrail metric is likely worse
// for the variant, and serves the workspace where a person approves or keeps the pause.
package main

import (
	"context"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	// The image is distroless, so the time zone for message times (TZ) needs the embedded database.
	_ "time/tzdata"
)

//go:embed web
var web embed.FS

func main() {
	if err := run(); err != nil {
		slog.Error("controller stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	// Just over 5m: Flagsmith refuses a refresh within 5 minutes of the last one, and a refused check sees stale results.
	interval, err := time.ParseDuration(envOr("POLL_INTERVAL", "5m10s"))
	if err != nil || interval < time.Minute {
		return errors.New("POLL_INTERVAL must be a duration of at least 1m, Flagsmith refreshes results every 5m at most")
	}
	threshold, err := strconv.ParseFloat(envOr("RISK_THRESHOLD", "0.95"), 64)
	if err != nil || threshold <= 0.5 || threshold >= 1 {
		return errors.New("RISK_THRESHOLD must be a number between 0.5 and 1")
	}
	minSample, err := strconv.Atoi(envOr("MIN_USERS_PER_ARM", "200"))
	if err != nil || minSample < 50 {
		return errors.New("MIN_USERS_PER_ARM must be a whole number of at least 50, Flagsmith's own floor")
	}
	envKey, token, eventsURL := os.Getenv("FLAGSMITH_ENVIRONMENT_KEY"), os.Getenv("FLAGSMITH_ADMIN_TOKEN"), os.Getenv("EVENTS_DATABASE_URL")
	if envKey == "" || token == "" || eventsURL == "" {
		return errors.New("FLAGSMITH_ENVIRONMENT_KEY, FLAGSMITH_ADMIN_TOKEN and EVENTS_DATABASE_URL must be set")
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := pgxpool.New(ctx, eventsURL)
	if err != nil {
		return fmt.Errorf("connect to the events database: %w", err)
	}
	defer pool.Close()
	decisions, err := OpenDecisions(envOr("DECISIONS_FILE", "decisions.jsonl"))
	if err != nil {
		return err
	}
	guardrails, err := OpenGuardrails(envOr("GUARDRAILS_FILE", "guardrails.json"),
		Guardrail{Metric: envOr("GUARDRAIL_METRIC", "request_error"), Threshold: threshold, MinSample: minSample})
	if err != nil {
		return err
	}
	ctl := &Controller{
		fs:         NewFlagsmith(envOr("FLAGSMITH_URL", "http://localhost:8000"), envKey, token),
		decisions:  decisions,
		guardrails: guardrails,
		interval:   interval,
		remote:     NewRemoteConfig(),
	}

	site, err := fs.Sub(web, "web")
	if err != nil {
		return err
	}
	api := &API{ctl: ctl, timeline: &Timeline{pool: pool}, envKey: envKey,
		flagsmithUIBase: envOr("FLAGSMITH_PUBLIC_URL", "http://localhost:8000")}
	if token := os.Getenv("TELEGRAM_BOT_TOKEN"); token != "" {
		chatID, err := strconv.ParseInt(envOr("TELEGRAM_CHAT_ID", "0"), 10, 64)
		if err != nil {
			return errors.New("TELEGRAM_CHAT_ID must be a number")
		}
		tg, err := NewTelegram(token, envOr("TELEGRAM_API_URL", "https://api.telegram.org"),
			envOr("SPANLIFT_PUBLIC_URL", "http://localhost:8090"), envOr("TELEGRAM_FILE", "telegram.json"), chatID, api)
		if err != nil {
			return err
		}
		ctl.notifier = tg
		api.telegram = tg
		go tg.Run(ctx)
	}
	mux := http.NewServeMux()
	api.routes(mux)
	mux.Handle("/", http.FileServer(http.FS(site)))
	srv := &http.Server{Addr: envOr("ADDR", ":8090"), Handler: mux, ReadHeaderTimeout: 5 * time.Second}

	go ctl.Run(ctx)
	errc := make(chan error, 1)
	go func() { errc <- srv.ListenAndServe() }()
	slog.Info("listening", "addr", srv.Addr, "poll_interval", interval, "default_guardrail", guardrails.def)

	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return srv.Shutdown(shutdownCtx)
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
