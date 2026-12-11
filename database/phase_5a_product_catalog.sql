-- Run AFTER schema.sql and phase_5_delivery_migration.sql.
-- This catalog does not change existing stock, deliveries, rates or balances.
-- Run the whole file in one transaction. Safe to rerun on this schema.
BEGIN;

CREATE TABLE IF NOT EXISTS products (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
    bottle_ml INTEGER NOT NULL CHECK (bottle_ml BETWEEN 1 AND 10000),
    legacy_grape BOOLEAN NOT NULL DEFAULT FALSE,
    created_by BIGINT REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS products_name_size_unique
    ON products (lower(name), bottle_ml);

CREATE UNIQUE INDEX IF NOT EXISTS products_one_legacy_grape
    ON products (legacy_grape) WHERE legacy_grape;

CREATE TABLE IF NOT EXISTS product_materials (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    product_id BIGINT NOT NULL REFERENCES products(id),
    name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
    is_extra BOOLEAN NOT NULL DEFAULT FALSE,
    legacy_category TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by BIGINT REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (product_id, id),
    UNIQUE (product_id, legacy_category),
    CHECK (
        (is_extra AND lower(name) = 'extra' AND is_active) OR
        (NOT is_extra AND lower(name) <> 'extra')
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS product_materials_name_unique
    ON product_materials (product_id, lower(name));

CREATE UNIQUE INDEX IF NOT EXISTS product_materials_one_extra
    ON product_materials (product_id) WHERE is_extra;

-- Preserve the current product as a stable identity for the next migration.
INSERT INTO products (name, bottle_ml, legacy_grape)
SELECT 'Grape Juice', 220, TRUE
WHERE NOT EXISTS (SELECT 1 FROM products WHERE legacy_grape)
ON CONFLICT DO NOTHING;

-- Seed predefined grape materials only on the first successful migration.
-- The guard also preserves any future material renames on a rerun.
INSERT INTO product_materials (product_id, name, is_extra, legacy_category)
SELECT p.id, material.name, material.name = 'Extra', lower(material.name)
FROM products p
CROSS JOIN (VALUES
    ('Grapes'), ('Sugar'), ('Water'), ('Gas'), ('Electricity'),
    ('Pulp'), ('Preservative'), ('Bottles'), ('Packages'),
    ('Salt'), ('Stickers'), ('Extra')
) AS material(name)
WHERE p.legacy_grape
  AND NOT EXISTS (
      SELECT 1 FROM product_materials existing
      WHERE existing.product_id = p.id
  )
ON CONFLICT DO NOTHING;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM products WHERE legacy_grape) THEN
        RAISE EXCEPTION 'Legacy grape product could not be seeded';
    END IF;
END $$;

COMMIT;
