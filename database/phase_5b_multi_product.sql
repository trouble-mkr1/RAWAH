-- Run once after Phase 5A, with all app instances stopped and a backup.
BEGIN;
DO $$ BEGIN
    IF (SELECT count(*) FROM products WHERE legacy_grape) <> 1 THEN
        RAISE EXCEPTION 'Exactly one legacy grape product is required';
    END IF;
END $$;
ALTER TABLE production_batches ADD COLUMN product_id bigint REFERENCES products(id);
ALTER TABLE stock_adjustments ADD COLUMN product_id bigint REFERENCES products(id);
ALTER TABLE deliveries ADD COLUMN product_id bigint REFERENCES products(id);
ALTER TABLE deliveries ADD COLUMN product_name_snapshot text;
ALTER TABLE deliveries ADD COLUMN bottle_ml_snapshot integer CHECK (bottle_ml_snapshot > 0);
UPDATE production_batches SET product_id = (SELECT id FROM products WHERE legacy_grape);
UPDATE stock_adjustments SET product_id = (SELECT id FROM products WHERE legacy_grape);
UPDATE deliveries d SET product_id = p.id,
    product_name_snapshot = p.name, bottle_ml_snapshot = p.bottle_ml
FROM products p WHERE p.legacy_grape;
ALTER TABLE production_batches ALTER COLUMN product_id SET NOT NULL;
ALTER TABLE stock_adjustments ALTER COLUMN product_id SET NOT NULL;
ALTER TABLE deliveries ALTER COLUMN product_id SET NOT NULL;
ALTER TABLE deliveries ALTER COLUMN product_name_snapshot SET NOT NULL;
ALTER TABLE deliveries ALTER COLUMN bottle_ml_snapshot SET NOT NULL;
-- Each delivery row remains a product line. The first row anchors a visit.
ALTER TABLE deliveries ADD COLUMN visit_id bigint;
UPDATE deliveries SET visit_id = id;
ALTER TABLE deliveries ADD CONSTRAINT delivery_visit_fk
    FOREIGN KEY (visit_id, customer_id) REFERENCES deliveries(id, customer_id);
CREATE UNIQUE INDEX delivery_visit_product ON deliveries(visit_id, product_id);
DROP INDEX one_stock_opening;
CREATE UNIQUE INDEX one_stock_opening ON stock_adjustments(product_id) WHERE kind = 'opening';
CREATE INDEX production_product_date ON production_batches(product_id, production_date);
CREATE INDEX adjustment_product_date ON stock_adjustments(product_id, adjustment_date);
CREATE INDEX delivery_product_date ON deliveries(product_id, delivery_date);
-- Existing customers.default_rate stays authoritative for Grape Juice.
-- Other products have explicit per-shop rates; no guessed prices.
ALTER TABLE customers ALTER COLUMN default_rate DROP NOT NULL;
CREATE TABLE customer_product_rates (
    customer_id bigint NOT NULL REFERENCES customers(id),
    product_id bigint NOT NULL REFERENCES products(id),
    rate numeric(12,2) NOT NULL CHECK (rate > 0),
    PRIMARY KEY (customer_id, product_id)
);
CREATE VIEW customer_product_prices AS
    SELECT c.id AS customer_id, p.id AS product_id,
        CASE WHEN p.legacy_grape THEN c.default_rate ELSE r.rate END AS rate
    FROM customers c CROSS JOIN products p
    LEFT JOIN customer_product_rates r
        ON r.customer_id = c.id AND r.product_id = p.id;
CREATE OR REPLACE VIEW stock_ledger AS
    SELECT production_date AS entry_date, 'production'::text AS entry_type,
        id AS entry_id, saleable_qty::bigint AS quantity_change, product_id
    FROM production_batches
    UNION ALL
    SELECT delivery_date, 'delivery', id,
        -(sold_qty::bigint + sample_qty + replacement_qty), product_id FROM deliveries
    UNION ALL
    SELECT adjustment_date, 'adjustment', id, quantity_change::bigint, product_id
    FROM stock_adjustments;
CREATE VIEW product_current_stock AS
    SELECT p.id AS product_id, p.name, p.bottle_ml, p.legacy_grape,
        coalesce(sum(l.quantity_change), 0)::bigint AS available_bottles
    FROM products p LEFT JOIN stock_ledger l ON l.product_id = p.id
    GROUP BY p.id;
COMMIT;
