package main

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type slowRepo struct {
	delay      time.Duration
	bookCalls  atomic.Int32
	demandByID map[int]Demand
}

func (r *slowRepo) SKUDemand(_ context.Context, sku int) (Demand, error) {
	return r.demandByID[sku], nil
}

func (r *slowRepo) CategoryDemand(ctx context.Context, _ int) (map[int]Demand, error) {
	r.bookCalls.Add(1)
	select {
	case <-time.After(r.delay):
		return r.demandByID, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func newSlowRepo(delay time.Duration) *slowRepo {
	return &slowRepo{delay: delay, demandByID: map[int]Demand{
		1: {BaseCents: 1000, Units: 30, CategoryUnits: 100, Units28Days: 110},
		2: {BaseCents: 2000, Units: 70, CategoryUnits: 100, Units28Days: 260},
	}}
}

var oneCategory = map[int]int{1: 0, 2: 0}

func burst(t *testing.T, p *Pricer, n int, deadline time.Duration) {
	t.Helper()
	var wg sync.WaitGroup
	for i := range n {
		wg.Go(func() {
			ctx, cancel := context.WithTimeout(context.Background(), deadline)
			defer cancel()
			if _, err := p.Cached(ctx, 1+i%2); err != nil {
				t.Errorf("cached price: %v", err)
			}
		})
	}
	wg.Wait()
}

func TestNaiveCacheRunsOneBookQueryPerConcurrentMiss(t *testing.T) {
	repo := newSlowRepo(50 * time.Millisecond)
	burst(t, NewPricer(repo, CacheNaive, oneCategory), 12, time.Second)

	if got := repo.bookCalls.Load(); got != 12 {
		t.Fatalf("book queries = %d, want 12 (the planted stampede)", got)
	}
}

func TestSingleflightCacheRunsOneBookQueryPerCategory(t *testing.T) {
	repo := newSlowRepo(50 * time.Millisecond)
	burst(t, NewPricer(repo, CacheSingleflight, oneCategory), 12, time.Second)

	if got := repo.bookCalls.Load(); got != 1 {
		t.Fatalf("book queries = %d, want 1", got)
	}
}

func TestSingleflightFillSurvivesFirstCallerDeadline(t *testing.T) {
	repo := newSlowRepo(80 * time.Millisecond)
	p := NewPricer(repo, CacheSingleflight, oneCategory)

	short, cancelShort := context.WithTimeout(context.Background(), 10*time.Millisecond)
	defer cancelShort()
	firstErr := make(chan error, 1)
	go func() {
		_, err := p.Cached(short, 1)
		firstErr <- err
	}()
	time.Sleep(time.Millisecond)

	got, err := p.Cached(context.Background(), 2)
	if err != nil {
		t.Fatalf("second caller: %v", err)
	}
	if want := price(2, repo.demandByID[2]); got != want {
		t.Fatalf("price = %+v, want %+v", got, want)
	}
	if err := <-firstErr; err == nil {
		t.Fatal("first caller should time out on its own deadline")
	}
}

func TestPublishDropsCachedBooks(t *testing.T) {
	repo := newSlowRepo(0)
	p := NewPricer(repo, CacheNaive, oneCategory)
	ctx := context.Background()

	_, _ = p.Cached(ctx, 1)
	_, _ = p.Cached(ctx, 1)
	p.Publish()
	_, _ = p.Cached(ctx, 1)

	if got := repo.bookCalls.Load(); got != 2 {
		t.Fatalf("book queries = %d, want 2 (one fill, one after publish)", got)
	}
}

func TestBothArmsReturnTheSamePrice(t *testing.T) {
	repo := newSlowRepo(0)
	p := NewPricer(repo, CacheNaive, oneCategory)
	ctx := context.Background()
	for sku := range oneCategory {
		control, err := p.Control(ctx, sku)
		if err != nil {
			t.Fatal(err)
		}
		cached, err := p.Cached(ctx, sku)
		if err != nil {
			t.Fatal(err)
		}
		if control != cached {
			t.Fatalf("sku %d: control %+v, cached %+v", sku, control, cached)
		}
	}
}

func TestWarmBuildsOneBookPerCategoryAndServesHits(t *testing.T) {
	repo := newSlowRepo(0)
	p := NewPricer(repo, CacheNaive, map[int]int{1: 0, 2: 0, 3: 1})
	repo.demandByID[3] = Demand{BaseCents: 500}
	if err := p.Warm(context.Background()); err != nil {
		t.Fatal(err)
	}
	burst(t, p, 12, time.Second)

	if got := repo.bookCalls.Load(); got != 2 {
		t.Fatalf("book queries = %d, want 2 (one per category at warm-up, none after)", got)
	}
}
