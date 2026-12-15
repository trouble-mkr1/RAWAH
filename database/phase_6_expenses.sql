-- Run once after Phase 5B, with the application stopped and a backup.
BEGIN;

ALTER TABLE production_expenses
    ADD COLUMN product_id bigint REFERENCES products(id),
    ADD COLUMN material_id bigint;

-- Previous entries used grape-only categories. Keep their original amount,
-- date, category, remarks and recorded_by. Utilities become shared expenses.
UPDATE production_expenses e
SET product_id = p.id, material_id = m.id
FROM products p
JOIN product_materials m ON m.product_id = p.id
WHERE p.legacy_grape AND m.legacy_category = e.category
    AND e.category NOT IN ('water', 'gas', 'electricity');

ALTER TABLE production_expenses
    DROP CONSTRAINT production_expenses_category_check,
    ADD CONSTRAINT expense_material_fk FOREIGN KEY (product_id, material_id)
        REFERENCES product_materials(product_id, id),
    ADD CONSTRAINT production_expense_scope CHECK (
        (product_id IS NULL AND material_id IS NULL
            AND category IN ('water', 'gas', 'electricity', 'extra'))
        OR (product_id IS NOT NULL AND material_id IS NOT NULL
            AND lower(category) NOT IN ('water', 'gas', 'electricity')
            AND length(btrim(category)) BETWEEN 1 AND 100)
    );

-- Old Extra records belong to grape; do not silently treat unmapped old
-- records as shared Extra if a legacy material is missing.
DO $$ BEGIN
    IF EXISTS (
        SELECT 1 FROM production_expenses
        WHERE product_id IS NULL
          AND category NOT IN ('water', 'gas', 'electricity')
    ) THEN
        RAISE EXCEPTION 'Unmapped legacy production expense; review migration';
    END IF;
END $$;

-- Keep old material IDs and history. Stop utilities being recorded twice.
UPDATE product_materials SET is_active = FALSE
WHERE NOT is_extra AND (
    lower(name) IN ('water', 'gas', 'electricity') OR
    legacy_category IN ('water', 'gas', 'electricity')
);
ALTER TABLE product_materials ADD CONSTRAINT shared_utility_material_inactive
    CHECK (NOT is_active OR lower(name) NOT IN ('water', 'gas', 'electricity'));

CREATE INDEX production_expense_product_date
    ON production_expenses(product_id, expense_date, id);
CREATE INDEX operating_expense_employee_date
    ON operating_expenses(employee_id, expense_date, id);
CREATE UNIQUE INDEX employees_name_unique
    ON employees(lower(btrim(full_name)));
COMMIT;
