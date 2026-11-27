package main

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
)

// Price is in cents, with the SKU's units sold over 28 days for the product page.
type Price struct {
	SKU         int   `json:"sku"`
	Cents       int64 `json:"cents"`
	Units28Days int64 `json:"units_28_days"`
}

// Demand is one SKU's base price, its 7-day units against its category's 7-day total, and its 28-day units.
type Demand struct {
	BaseCents     int64
	Units         int64
	CategoryUnits int64
	Units28Days   int64
}

// price adds up to 50% to the base price by the SKU's share of category demand.
// Both arms use it, so the experiment compares speed only.
func price(sku int, d Demand) Price {
	cents := d.BaseCents
	if d.CategoryUnits > 0 {
		cents += d.BaseCents * d.Units / d.CategoryUnits / 2
	}
	return Price{SKU: sku, Cents: cents, Units28Days: d.Units28Days}
}

var ErrUnknownSKU = errors.New("unknown sku")

type Repo interface {
	SKUDemand(ctx context.Context, sku int) (Demand, error)
	CategoryDemand(ctx context.Context, category int) (map[int]Demand, error)
}

type CacheMode string

const (
	CacheNaive        CacheMode = "naive"
	CacheSingleflight CacheMode = "singleflight"
)

// Pricer serves prices directly from the database (control) or from a per-category price book (cache).
type Pricer struct {
	repo       Repo
	mode       CacheMode
	categories map[int]int // sku to category, fixed at startup
	group      singleflight.Group

	mu    sync.RWMutex
	books map[int]map[int]Demand
}

func NewPricer(repo Repo, mode CacheMode, categories map[int]int) *Pricer {
	return &Pricer{repo: repo, mode: mode, categories: categories, books: map[int]map[int]Demand{}}
}

func (p *Pricer) Control(ctx context.Context, sku int) (Price, error) {
	if _, ok := p.categories[sku]; !ok {
		return Price{}, ErrUnknownSKU
	}
	d, err := p.repo.SKUDemand(ctx, sku)
	if err != nil {
		return Price{}, err
	}
	return price(sku, d), nil
}

func (p *Pricer) Cached(ctx context.Context, sku int) (Price, error) {
	category, ok := p.categories[sku]
	if !ok {
		return Price{}, ErrUnknownSKU
	}
	if b, ok := p.book(category); ok {
		return priceFromBook(sku, b)
	}
	var b map[int]Demand
	var err error
	if p.mode == CacheSingleflight {
		b, err = p.fillShared(ctx, category)
	} else {
		b, err = p.fill(ctx, category)
	}
	if err != nil {
		return Price{}, err
	}
	return priceFromBook(sku, b)
}

// Warm builds every category's book one at a time, as a deploy would before taking traffic.
func (p *Pricer) Warm(ctx context.Context) error {
	seen := map[int]bool{}
	for _, category := range p.categories {
		if seen[category] {
			continue
		}
		seen[category] = true
		if _, err := p.fill(ctx, category); err != nil {
			return fmt.Errorf("warm price book for category %d: %w", category, err)
		}
	}
	return nil
}

// Publish drops every price book, as a pricing release would. Books have no expiry, so a publish is the
// only thing that empties them.
func (p *Pricer) Publish() {
	p.mu.Lock()
	p.books = map[int]map[int]Demand{}
	p.mu.Unlock()
}

func (p *Pricer) book(category int) (map[int]Demand, bool) {
	p.mu.RLock()
	b, ok := p.books[category]
	p.mu.RUnlock()
	return b, ok
}

// fill is the planted bug: every concurrent miss on a category runs its own book query.
func (p *Pricer) fill(ctx context.Context, category int) (map[int]Demand, error) {
	demand, err := p.repo.CategoryDemand(ctx, category)
	if err != nil {
		return nil, err
	}
	p.store(category, demand)
	return demand, nil
}

// fillShared runs one book query per category. The query is detached from the first caller's
// deadline so one timed-out request cannot fail the fill for every waiter.
func (p *Pricer) fillShared(ctx context.Context, category int) (map[int]Demand, error) {
	ch := p.group.DoChan(strconv.Itoa(category), func() (any, error) {
		fctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
		defer cancel()
		return p.fill(fctx, category)
	})
	select {
	case r := <-ch:
		if r.Err != nil {
			return nil, r.Err
		}
		return r.Val.(map[int]Demand), nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (p *Pricer) store(category int, demand map[int]Demand) {
	p.mu.Lock()
	p.books[category] = demand
	p.mu.Unlock()
}

func priceFromBook(sku int, b map[int]Demand) (Price, error) {
	d, ok := b[sku]
	if !ok {
		return Price{}, ErrUnknownSKU
	}
	return price(sku, d), nil
}
