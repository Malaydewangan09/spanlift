package main

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Windows start on a day boundary, so both arms read exactly the same rows.
const (
	window7Days  = "date_trunc('day', now()) - interval '7 days'"
	window28Days = "date_trunc('day', now()) - interval '28 days'"
)

type Store struct {
	pool *pgxpool.Pool
}

func (s *Store) Categories(ctx context.Context) (map[int]int, error) {
	rows, err := s.pool.Query(ctx, `SELECT id, category FROM skus`)
	if err != nil {
		return nil, fmt.Errorf("load sku categories: %w", err)
	}
	categories := map[int]int{}
	var sku, category int
	_, err = pgx.ForEachRow(rows, []any{&sku, &category}, func() error {
		categories[sku] = category
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("load sku categories: %w", err)
	}
	if len(categories) == 0 {
		return nil, errors.New("no skus found, run the seed before starting the service")
	}
	return categories, nil
}

// SKUDemand aggregates the SKU's category over 7 days on every call, which is what makes control slow,
// and reads the SKU's own 28 days through the sku index.
func (s *Store) SKUDemand(ctx context.Context, sku int) (Demand, error) {
	var d Demand
	err := s.pool.QueryRow(ctx, `
		SELECT s.base_cents,
		       coalesce(sum(o.units) FILTER (WHERE o.sku_id = s.id), 0),
		       coalesce(sum(o.units), 0),
		       coalesce((SELECT sum(units) FROM order_lines
		                 WHERE sku_id = s.id AND created_at >= `+window28Days+`), 0)
		FROM skus s
		LEFT JOIN order_lines o ON o.category = s.category AND o.created_at >= `+window7Days+`
		WHERE s.id = $1
		GROUP BY s.id, s.base_cents`, sku).Scan(&d.BaseCents, &d.Units, &d.CategoryUnits, &d.Units28Days)
	if errors.Is(err, pgx.ErrNoRows) {
		return Demand{}, ErrUnknownSKU
	}
	return d, err
}

// CategoryDemand builds the price book for every SKU of a category, 7-day and 28-day demand included.
// It reads four times the rows of a control query, which is what the naive cache runs once per concurrent miss.
func (s *Store) CategoryDemand(ctx context.Context, category int) (map[int]Demand, error) {
	rows, err := s.pool.Query(ctx, `
		WITH units AS (
			SELECT sku_id,
			       sum(units) FILTER (WHERE created_at >= `+window7Days+`) AS units,
			       sum(units) AS units_28_days
			FROM order_lines
			WHERE category = $1 AND created_at >= `+window28Days+`
			GROUP BY sku_id
		)
		SELECT s.id, s.base_cents, coalesce(u.units, 0), coalesce(sum(u.units) OVER (), 0), coalesce(u.units_28_days, 0)
		FROM skus s
		LEFT JOIN units u ON u.sku_id = s.id
		WHERE s.category = $1`, category)
	if err != nil {
		return nil, err
	}
	book := map[int]Demand{}
	var sku int
	var d Demand
	_, err = pgx.ForEachRow(rows, []any{&sku, &d.BaseCents, &d.Units, &d.CategoryUnits, &d.Units28Days}, func() error {
		book[sku] = d
		return nil
	})
	return book, err
}
