const express = require('express');
const pool = require('../db');
const { requirePermission, requireCsrf } = require('../middleware/auth');
const {
    moneyValue,
    businessToday,
    validDate,
    customerFields,
    validId,
    pageNumber,
    validMonth
} = require('../customer-validation');

const router = express.Router();
const PAGE_SIZE = 30;

// Delivery-only access will use a separate, limited API in Phase 5.
router.use(requirePermission('customers'));

router.get('/', async (req, res, next) => {
    const page = pageNumber(req.query.page);
    const search = req.query.search ?? '';
    const filter = req.query.filter ?? 'all';

    if (!page || typeof search !== 'string' || search.length > 150 ||
        !['all', 'pending', 'settled', 'credit', 'inactive'].includes(filter)) {
        return res.status(400).json({ error: 'Invalid search or filter.' });
    }

    try {
        const result = await pool.query(
            `SELECT c.id, c.shop_name, c.phone, c.address,
                    c.default_rate, c.is_active, b.balance
             FROM customers c
             JOIN customer_balances b ON b.customer_id = c.id
             WHERE (
                 strpos(lower(c.shop_name), lower($1)) > 0 OR
                 strpos(lower(coalesce(c.phone, '')), lower($1)) > 0 OR
                 strpos(lower(coalesce(c.address, '')), lower($1)) > 0
             ) AND (
                 $2 = 'all' OR
                 ($2 = 'pending' AND b.balance > 0) OR
                 ($2 = 'settled' AND b.balance = 0) OR
                 ($2 = 'credit' AND b.balance < 0) OR
                 ($2 = 'inactive' AND NOT c.is_active)
             )
             ORDER BY (b.balance > 0) DESC, lower(c.shop_name), c.id
             LIMIT $3 OFFSET $4`,
            [search.trim(), filter, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]
        );

        res.json({
            customers: result.rows.slice(0, PAGE_SIZE),
            page,
            has_more: result.rows.length > PAGE_SIZE
        });
    } catch (error) {
        next(error);
    }
});

router.post('/', requireCsrf, async (req, res, next) => {
    const fields = customerFields(req.body);
    const opening = moneyValue(req.body?.opening_balance ?? '0', true);
    const today = businessToday();
    const date = req.body?.opening_date ?? today;

    if (!fields || opening === null || !validDate(date, today)) {
        return res.status(400).json({
            error: 'Enter a valid shop name, opening balance and date.'
        });
    }

    let client;

    try {
        // A customer and its opening balance must be saved together.
        client = await pool.connect();
        await client.query('BEGIN');

        const result = await client.query(
            `INSERT INTO customers
                (shop_name, phone, address, default_rate, created_by)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id`,
            [fields.name, fields.phone, fields.address, fields.rate, req.user.id]
        );
        const id = result.rows[0].id;

        if (opening !== '0.00') {
            await client.query(
                `INSERT INTO account_adjustments
                    (customer_id, adjustment_date, kind, amount, reason, recorded_by)
                 VALUES ($1, $2, 'opening', $3, $4, $5)`,
                [id, date, opening, 'Opening balance from previous records', req.user.id]
            );
        }

        await client.query('COMMIT');
        res.status(201).json({ id });
    } catch (error) {
        if (client) {
            await client.query('ROLLBACK').catch(() => {});
        }
        next(error);
    } finally {
        if (client) {
            client.release();
        }
    }
});

router.get('/:id', async (req, res, next) => {
    if (!validId(req.params.id)) {
        return res.status(400).json({ error: 'Invalid customer ID.' });
    }

    try {
        const result = await pool.query(
            `SELECT c.id, c.shop_name, c.phone, c.address, c.default_rate,
                    c.is_active, b.balance, u.full_name AS added_by,
                    coalesce((SELECT sum(sale_amount) FROM deliveries
                        WHERE customer_id = c.id), 0) AS total_sales,
                    coalesce((SELECT sum(amount) FROM payments
                        WHERE customer_id = c.id), 0) AS total_payments
             FROM customers c
             JOIN customer_balances b ON b.customer_id = c.id
             JOIN users u ON u.id = c.created_by
             WHERE c.id = $1`,
            [req.params.id]
        );

        if (!result.rowCount) {
            return res.status(404).json({ error: 'Customer not found.' });
        }

        res.json(result.rows[0]);
    } catch (error) {
        next(error);
    }
});

router.patch('/:id', requireCsrf, async (req, res, next) => {
    const fields = customerFields(req.body);
    const active = req.body?.is_active;

    if (!validId(req.params.id) || !fields || typeof active !== 'boolean') {
        return res.status(400).json({ error: 'Invalid customer details.' });
    }

    // Opening balances and historic deliveries are never overwritten here.
    if ('opening_balance' in req.body || 'opening_date' in req.body) {
        return res.status(400).json({ error: 'Opening balance cannot be edited here.' });
    }

    try {
        const result = await pool.query(
            `UPDATE customers
             SET shop_name = $1, phone = $2, address = $3,
                 default_rate = CASE WHEN $7::boolean THEN $4 ELSE default_rate END,
                 is_active = $5
             WHERE id = $6
             RETURNING id`,
            [fields.name, fields.phone, fields.address,
                fields.rate, active, req.params.id, Object.hasOwn(req.body, 'default_rate')]
        );

        if (!result.rowCount) {
            return res.status(404).json({ error: 'Customer not found.' });
        }

        res.json({ ok: true });
    } catch (error) {
        next(error);
    }
});

router.get('/:id/history', async (req, res, next) => {
    const id = req.params.id;
    const page = pageNumber(req.query.page);
    const month = req.query.month ?? '';

    if (!validId(id) || !page || (month !== '' && !validMonth(month))) {
        return res.status(400).json({ error: 'Invalid history filter.' });
    }

    try {
        const exists = await pool.query('SELECT id FROM customers WHERE id = $1', [id]);

        if (!exists.rowCount) {
            return res.status(404).json({ error: 'Customer not found.' });
        }

        // Compute the balance across ALL dates before filtering the month.
        // The opening amount sorts first on its date; subsequent entries use
        // creation time, type and ID to establish a stable order.
        const result = await pool.query(
            `WITH entries AS (
                 SELECT l.*, d.created_at, ('Sale — ' || d.product_name_snapshot || ' · ' || d.bottle_ml_snapshot || ' ml') AS description,
                        d.delivered_by_snapshot AS person,
                        d.sold_qty, d.sample_qty, d.replacement_qty, d.rate,
                        NULL::text AS method, NULL::text AS reason,
                        1 AS entry_order
                 FROM customer_ledger l
                 JOIN deliveries d ON l.entry_type = 'delivery'
                     AND d.id = l.entry_id
                 WHERE l.customer_id = $1
                 UNION ALL
                 SELECT l.*, p.created_at, 'Payment', u.full_name,
                        NULL, NULL, NULL, NULL, p.method, NULL, 2
                 FROM customer_ledger l
                 JOIN payments p ON l.entry_type = 'payment'
                     AND p.id = l.entry_id
                 JOIN users u ON u.id = p.collected_by
                 WHERE l.customer_id = $1
                 UNION ALL
                 SELECT l.*, a.created_at,
                        CASE a.kind WHEN 'opening' THEN 'Opening balance'
                            WHEN 'credit' THEN 'Credit' ELSE 'Correction' END,
                        u.full_name, NULL, NULL, NULL, NULL, NULL, a.reason,
                        CASE WHEN a.kind = 'opening' THEN 0 ELSE 3 END
                 FROM customer_ledger l
                 JOIN account_adjustments a ON l.entry_type = 'adjustment'
                     AND a.id = l.entry_id
                 JOIN users u ON u.id = a.recorded_by
                 WHERE l.customer_id = $1
             ), balances AS (
                 SELECT *, sum(change_amount) OVER (
                     ORDER BY entry_date, (entry_order <> 0), created_at,
                         entry_order, entry_id ROWS UNBOUNDED PRECEDING
                 ) AS running_balance
                 FROM entries
             )
             SELECT entry_date::text AS entry_date, entry_type, entry_id,
                    description, person, sold_qty, sample_qty, replacement_qty,
                    rate, method, reason, change_amount, running_balance
             FROM balances
             WHERE ($2 = '' OR to_char(entry_date, 'YYYY-MM') = $2)
             ORDER BY entry_date DESC, (entry_order <> 0) DESC,
                      created_at DESC, entry_order DESC, entry_id DESC
             LIMIT $3 OFFSET $4`,
            [id, month, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]
        );

        res.json({
            entries: result.rows.slice(0, PAGE_SIZE),
            page,
            has_more: result.rows.length > PAGE_SIZE
        });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
