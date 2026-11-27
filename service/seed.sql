-- Demo data for the price service: 400 SKUs in 4 categories, ~4M order lines over 28 days.
-- Seeded, so every run gets the same rows. Row count is the calibration knob for query cost.
SET statement_timeout = 0;
SELECT setseed(0.42);

DROP TABLE IF EXISTS order_lines;
DROP TABLE IF EXISTS skus;

CREATE TABLE skus (
    id         int PRIMARY KEY,
    category   int NOT NULL,
    base_cents bigint NOT NULL
);

INSERT INTO skus (id, category, base_cents)
SELECT i, i % 4, 500 + (random() * 9500)::bigint
FROM generate_series(1, 400) AS i;

CREATE TABLE order_lines (
    sku_id     int NOT NULL,
    category   int NOT NULL,
    units      int NOT NULL,
    created_at timestamptz NOT NULL
);

INSERT INTO order_lines (sku_id, category, units, created_at)
SELECT sku, sku % 4, 1 + (random() * 4)::int, now() - random() * interval '28 days'
FROM (SELECT 1 + (random() * 399)::int AS sku FROM generate_series(1, 4000000)) AS s;

-- Covering, so the price book query is an index-only scan. Without INCLUDE it does random heap reads and takes seconds.
CREATE INDEX order_lines_category_created_at ON order_lines (category, created_at) INCLUDE (sku_id, units);
-- The control path reads one SKU's 28 days through this index.
CREATE INDEX order_lines_sku_created_at ON order_lines (sku_id, created_at) INCLUDE (units);

ANALYZE skus;
VACUUM ANALYZE order_lines;
