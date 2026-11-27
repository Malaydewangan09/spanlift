// Command service is the demo price API: one flag splits requests between a per-request database
// query (control) and an in-process price book cache (variant).
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	flagsmith "github.com/Flagsmith/flagsmith-go-client/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgconn/ctxwatch"
	"github.com/jackc/pgx/v5/pgxpool"
	otelhook "github.com/open-feature/go-sdk-contrib/hooks/open-telemetry/pkg"
	"github.com/open-feature/go-sdk/openfeature"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.37.0"
)

const (
	flagKey              = "price_cache"
	controlValue         = "control"
	cacheValue           = "cache"
	requestDeadline      = 500 * time.Millisecond
	flagsRefreshInterval = 10 * time.Second
)

type config struct {
	addr              string
	databaseURL       string
	flagsmithKey      string
	flagsmithURL      string
	cacheMode         CacheMode
	injectedErrorRate float64
}

func loadConfig() (config, error) {
	c := config{
		addr:         envOr("ADDR", ":8080"),
		databaseURL:  os.Getenv("DATABASE_URL"),
		flagsmithKey: os.Getenv("FLAGSMITH_SERVER_KEY"),
		flagsmithURL: envOr("FLAGSMITH_API_URL", "http://localhost:8000/api/v1/"),
		cacheMode:    CacheMode(envOr("CACHE_MODE", string(CacheNaive))),
	}
	if c.databaseURL == "" || c.flagsmithKey == "" {
		return c, errors.New("DATABASE_URL and FLAGSMITH_SERVER_KEY must be set")
	}
	if c.cacheMode != CacheNaive && c.cacheMode != CacheSingleflight {
		return c, fmt.Errorf("CACHE_MODE must be %q or %q, got %q", CacheNaive, CacheSingleflight, c.cacheMode)
	}
	rate, err := strconv.ParseFloat(envOr("INJECTED_ERROR_RATE", "0.005"), 64)
	if err != nil || rate < 0 || rate > 1 {
		return c, errors.New("INJECTED_ERROR_RATE must be a number between 0 and 1")
	}
	c.injectedErrorRate = rate
	return c, nil
}

func main() {
	if err := run(); err != nil {
		slog.Error("service stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := loadConfig()
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	tp, err := newTracerProvider(ctx)
	if err != nil {
		return err
	}
	defer shutdown("tracer provider", tp.Shutdown)

	pool, err := newPool(ctx, cfg.databaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()
	store := &Store{pool: pool}
	categories, err := store.Categories(ctx)
	if err != nil {
		return err
	}

	// Local evaluation keeps Flagsmith off the request path, so its latency never lands in request_latency_ms.
	// The refresh interval bounds how long a pause takes to reach this service.
	fs := flagsmith.NewClient(cfg.flagsmithKey,
		flagsmith.WithBaseURL(cfg.flagsmithURL),
		flagsmith.WithLocalEvaluation(ctx),
		flagsmith.WithEnvironmentRefreshInterval(flagsRefreshInterval))
	defer shutdown("flagsmith client", func(ctx context.Context) error { fs.Close(ctx); return nil })
	// A pointer, since go-sdk matches the ready event to a non-pointer provider with reflect.DeepEqual,
	// which is always false for a struct holding a func, and every evaluation then fails as not ready.
	if err := openfeature.SetProviderAndWait(&experimentProvider{lookup: flagsmithLookup(fs)}); err != nil {
		return fmt.Errorf("set openfeature provider: %w", err)
	}
	openfeature.AddHooks(otelhook.NewTracesHook(otelhook.WithTracesAttributeSetter(experimentID)))

	pricer := NewPricer(store, cfg.cacheMode, categories)
	if err := pricer.Warm(ctx); err != nil {
		return err
	}
	api := &API{
		flags:             openfeature.NewClient("price-api"),
		pricer:            pricer,
		injectedErrorRate: cfg.injectedErrorRate,
	}
	srv := &http.Server{
		Addr:              cfg.addr,
		Handler:           otelhttp.NewHandler(api.routes(), "price-api", otelhttp.WithSpanNameFormatter(routeName)),
		ReadHeaderTimeout: 5 * time.Second,
	}
	errc := make(chan error, 1)
	go func() { errc <- srv.ListenAndServe() }()
	slog.Info("listening", "addr", cfg.addr, "cache_mode", cfg.cacheMode, "skus", len(categories))

	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return srv.Shutdown(shutdownCtx)
}

// experimentID copies the provider's experiment.id onto the span event, so the exporter can tell
// enrolled identities from the rest without reading flag metadata.
func experimentID(m openfeature.FlagMetadata) []attribute.KeyValue {
	id, err := m.GetInt("experiment.id")
	if err != nil {
		return nil
	}
	return []attribute.KeyValue{attribute.Int64("experiment.id", id)}
}

func routeName(_ string, r *http.Request) string {
	if r.Pattern != "" {
		return r.Pattern
	}
	return r.Method
}

func newTracerProvider(ctx context.Context) (*sdktrace.TracerProvider, error) {
	exp, err := otlptracehttp.New(ctx)
	if err != nil {
		return nil, fmt.Errorf("create otlp exporter: %w", err)
	}
	res, err := resource.Merge(resource.Default(), resource.NewSchemaless(semconv.ServiceName("price-api")))
	if err != nil {
		return nil, fmt.Errorf("build resource: %w", err)
	}
	tp := sdktrace.NewTracerProvider(sdktrace.WithBatcher(exp), sdktrace.WithResource(res))
	otel.SetTracerProvider(tp)
	return tp, nil
}

func newPool(ctx context.Context, url string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, fmt.Errorf("parse DATABASE_URL: %w", err)
	}
	// A small pool would queue control requests behind book queries, and errors would hit both arms.
	cfg.MaxConns = 32
	// Cancel the query on the server when the request deadline passes, so abandoned queries stop using CPU.
	cfg.ConnConfig.BuildContextWatcherHandler = func(c *pgconn.PgConn) ctxwatch.Handler {
		return &pgconn.CancelRequestContextWatcherHandler{Conn: c}
	}
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("connect to postgres: %w", err)
	}
	return pool, nil
}

type API struct {
	flags             *openfeature.Client
	pricer            *Pricer
	injectedErrorRate float64
}

func (a *API) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /prices/{sku}", a.getPrice)
	mux.HandleFunc("POST /admin/prices/publish", a.publish)
	return mux
}

func (a *API) getPrice(w http.ResponseWriter, r *http.Request) {
	user := r.Header.Get("X-User-Id")
	if user == "" {
		http.Error(w, "The X-User-Id header is required.", http.StatusBadRequest)
		return
	}
	sku, err := strconv.Atoi(r.PathValue("sku"))
	if err != nil {
		http.Error(w, "The SKU must be a number.", http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), requestDeadline)
	defer cancel()

	// On an evaluation error the client returns the default, so the request is served by control.
	arm := a.flags.String(ctx, flagKey, controlValue, openfeature.NewEvaluationContext(user, nil))

	// Injected after the split and independent of the arm, so both arms reach the guardrail's minimum error count.
	if rand.Float64() < a.injectedErrorRate {
		http.Error(w, "Injected failure for the demo baseline.", http.StatusServiceUnavailable)
		return
	}

	var p Price
	if arm == cacheValue {
		p, err = a.pricer.Cached(ctx, sku)
	} else {
		p, err = a.pricer.Control(ctx, sku)
	}
	switch {
	case errors.Is(err, ErrUnknownSKU):
		http.Error(w, "No SKU with that id.", http.StatusNotFound)
	case errors.Is(err, context.DeadlineExceeded):
		http.Error(w, "The price lookup took longer than 500 ms.", http.StatusGatewayTimeout)
	case err != nil:
		slog.ErrorContext(ctx, "price lookup failed", "sku", sku, "error", err)
		http.Error(w, "The price lookup failed.", http.StatusInternalServerError)
	default:
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(p)
	}
}

func (a *API) publish(w http.ResponseWriter, _ *http.Request) {
	a.pricer.Publish()
	w.WriteHeader(http.StatusNoContent)
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func shutdown(name string, fn func(context.Context) error) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := fn(ctx); err != nil {
		slog.Error("shutdown failed", "component", name, "error", err)
	}
}
