-- RAWAH Phase 2: run ONCE in rawah_enterprises, an empty database.
BEGIN;
CREATE TABLE users (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    full_name TEXT NOT NULL CHECK (length(btrim(full_name)) BETWEEN 1 AND 100),
    username TEXT NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9_.-]{3,40}$'),
    password_hash TEXT NOT NULL,
    is_manager BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by BIGINT REFERENCES users(id)
);
CREATE UNIQUE INDEX one_manager ON users (is_manager) WHERE is_manager;
CREATE TABLE user_permissions (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    permission TEXT NOT NULL CHECK (permission IN ('dashboard','stock','delivery','customers','production_cost','salary_expenses','billing','analysis')),
    PRIMARY KEY (user_id, permission)
);
CREATE TABLE customers (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    shop_name TEXT NOT NULL CHECK (length(btrim(shop_name)) > 0),
    phone TEXT, address TEXT,
    default_rate NUMERIC(12,2) NOT NULL CHECK (default_rate > 0),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by BIGINT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE deliveries (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id BIGINT NOT NULL REFERENCES customers(id),
    delivery_date DATE NOT NULL,
    sold_qty INTEGER NOT NULL DEFAULT 0 CHECK (sold_qty >= 0),
    sample_qty INTEGER NOT NULL DEFAULT 0 CHECK (sample_qty >= 0),
    replacement_qty INTEGER NOT NULL DEFAULT 0 CHECK (replacement_qty >= 0),
    rate NUMERIC(12,2) NOT NULL CHECK (rate > 0),
    sale_amount NUMERIC(16,2) GENERATED ALWAYS AS (sold_qty * rate) STORED,
    delivered_by BIGINT NOT NULL REFERENCES users(id),
    recorded_by BIGINT NOT NULL REFERENCES users(id),
    -- Snapshot bill details at the moment a delivery is saved.
    shop_name_snapshot TEXT NOT NULL, address_snapshot TEXT,
    delivered_by_snapshot TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (sold_qty::bigint + sample_qty + replacement_qty > 0),
    UNIQUE (id, customer_id)
);
CREATE TABLE payments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id BIGINT NOT NULL REFERENCES customers(id),
    delivery_id BIGINT,
    payment_date DATE NOT NULL,
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    method TEXT NOT NULL CHECK (method IN ('cash','upi')),
    collected_by BIGINT NOT NULL REFERENCES users(id),
    recorded_by BIGINT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (delivery_id, customer_id) REFERENCES deliveries(id, customer_id)
);
CREATE TABLE account_adjustments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id BIGINT NOT NULL REFERENCES customers(id),
    adjustment_date DATE NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('opening','correction','credit')),
    amount NUMERIC(12,2) NOT NULL CHECK (amount <> 0),
    reason TEXT NOT NULL CHECK (length(btrim(reason)) > 0),
    recorded_by BIGINT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (kind <> 'credit' OR amount < 0)
);
CREATE UNIQUE INDEX one_customer_opening ON account_adjustments(customer_id) WHERE kind='opening';
CREATE TABLE production_expenses (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    expense_date DATE NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('grapes','sugar','water','gas','electricity','pulp','preservative','bottles','packages','salt','stickers','extra')),
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    quantity_description TEXT, remarks TEXT,
    is_equipment BOOLEAN NOT NULL DEFAULT FALSE,
    recorded_by BIGINT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (category <> 'extra' OR nullif(btrim(remarks),'') IS NOT NULL),
    CHECK (NOT is_equipment OR category='extra')
);
CREATE TABLE employees (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    full_name TEXT NOT NULL CHECK (length(btrim(full_name)) > 0),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by BIGINT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE operating_expenses (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    expense_date DATE NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('salary','rent','food')),
    employee_id BIGINT REFERENCES employees(id),
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    remarks TEXT,
    recorded_by BIGINT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((category='salary') = (employee_id IS NOT NULL))
);
CREATE TABLE production_batches (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    production_date DATE NOT NULL,
    produced_qty INTEGER NOT NULL CHECK (produced_qty > 0),
    rejected_qty INTEGER NOT NULL DEFAULT 0 CHECK (rejected_qty >= 0 AND rejected_qty <= produced_qty),
    saleable_qty INTEGER GENERATED ALWAYS AS (produced_qty - rejected_qty) STORED,
    recorded_by BIGINT NOT NULL REFERENCES users(id),
    remarks TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE stock_adjustments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    adjustment_date DATE NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('opening','damage','correction')),
    quantity_change INTEGER NOT NULL CHECK (quantity_change <> 0),
    reason TEXT NOT NULL CHECK (length(btrim(reason)) > 0),
    recorded_by BIGINT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (kind <> 'damage' OR quantity_change < 0),
    CHECK (kind <> 'opening' OR quantity_change > 0)
);
CREATE UNIQUE INDEX one_stock_opening ON stock_adjustments(kind) WHERE kind='opening';
-- Session storage used by connect-pg-simple (standard column layout).
CREATE TABLE user_sessions (sid VARCHAR NOT NULL PRIMARY KEY, sess JSON NOT NULL, expire TIMESTAMP(6) NOT NULL);
CREATE INDEX user_sessions_expire_idx ON user_sessions(expire);
CREATE INDEX deliveries_customer_date_idx ON deliveries(customer_id,delivery_date,id);
CREATE INDEX payments_customer_date_idx ON payments(customer_id,payment_date,id);
CREATE INDEX adjustments_customer_date_idx ON account_adjustments(customer_id,adjustment_date,id);
CREATE INDEX deliveries_date_idx ON deliveries(delivery_date);
CREATE INDEX payments_date_idx ON payments(payment_date);
CREATE INDEX production_expenses_date_idx ON production_expenses(expense_date);
CREATE INDEX operating_expenses_date_idx ON operating_expenses(expense_date);
CREATE INDEX production_batches_date_idx ON production_batches(production_date);
CREATE INDEX stock_adjustments_date_idx ON stock_adjustments(adjustment_date);
-- Ledger views avoid duplicating or manually updating balances.
CREATE VIEW customer_ledger AS
    SELECT customer_id, delivery_date AS entry_date, 'delivery'::text AS entry_type, id AS entry_id, sale_amount AS change_amount FROM deliveries
    UNION ALL SELECT customer_id, payment_date, 'payment', id, -amount FROM payments
    UNION ALL SELECT customer_id, adjustment_date, 'adjustment', id, amount FROM account_adjustments;
CREATE VIEW customer_balances AS
    SELECT c.id AS customer_id, COALESCE(sum(l.change_amount),0)::numeric AS balance
    FROM customers c LEFT JOIN customer_ledger l ON c.id=l.customer_id GROUP BY c.id;
CREATE VIEW stock_ledger AS
    SELECT production_date AS entry_date, 'production'::text AS entry_type, id AS entry_id, saleable_qty::bigint AS quantity_change FROM production_batches
    UNION ALL SELECT delivery_date,'delivery',id,-(sold_qty::bigint + sample_qty + replacement_qty) FROM deliveries
    UNION ALL SELECT adjustment_date,'adjustment',id,quantity_change::bigint FROM stock_adjustments;
CREATE VIEW current_stock AS SELECT COALESCE(sum(quantity_change),0)::bigint AS available_bottles FROM stock_ledger;
COMMIT;
