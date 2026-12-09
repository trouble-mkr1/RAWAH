const express = require('express');
const pool = require('../db');
const { requirePermission, requireCsrf } = require('../middleware/auth');
const { businessToday, validMonth, pageNumber } = require('../customer-validation');
const { productionFields, adjustmentFields } = require('../stock-validation');
const { StockError, withStockTransaction } = require('../stock-service');

const router = express.Router();
const PAGE_SIZE = 20;

async function stockSummary(req, res, next) {
    const today = businessToday();
    const monthStart = today.slice(0, 7) + '-01';

    try {
        const result = await pool.query(
            `SELECT available_bottles,
                (SELECT coalesce(sum(produced_qty), 0)
                 FROM production_batches
                 WHERE production_date BETWEEN $1::date AND $2::date)
                    AS produced,
                (SELECT coalesce(sum(rejected_qty), 0)
                 FROM production_batches
                 WHERE production_date BETWEEN $1::date AND $2::date)
                    AS rejected,
                (SELECT coalesce(sum(sold_qty), 0)
                 FROM deliveries
                 WHERE delivery_date BETWEEN $1::date AND $2::date) AS sold,
                (SELECT coalesce(sum(sample_qty), 0)
                 FROM deliveries
                 WHERE delivery_date BETWEEN $1::date AND $2::date) AS samples,
                (SELECT coalesce(sum(replacement_qty), 0)
                 FROM deliveries
                 WHERE delivery_date BETWEEN $1::date AND $2::date)
                    AS replacements,
                (SELECT coalesce(-sum(quantity_change), 0)
                 FROM stock_adjustments
                 WHERE kind = 'damage'
                   AND adjustment_date BETWEEN $1::date AND $2::date) AS damaged,
                EXISTS (SELECT 1 FROM stock_adjustments WHERE kind = 'opening')
                    AS has_opening
             FROM current_stock`,
            [monthStart, today]
        );

        res.json({ ...result.rows[0], today, month: today.slice(0, 7) });
    } catch (error) {
        next(error);
    }
}

// dashboard will only show summary, and will not alow editing stock.
router.get('/dashboard-summary', requirePermission('dashboard'), stockSummary);

// every remaining stock endpoint will require the independant stock permission
router.use(requirePermission('stock'));
router.get('/summary', stockSummary);

router.post('/production', requireCsrf, async (req, res, next) => {
    const fields = productionFields(req.body, businessToday());
    if (!fields) {
        return res.status(400).json({ error: 'Enter valid production quantities and date.' });
    }

    try {
        const id = await withStockTransaction(async client => {
            const result = await client.query(
                `INSERT INTO production_batches
                    (production_date, produced_qty, rejected_qty, recorded_by, remarks)
                 VALUES ($1, $2, $3, $4, $5)
                 RETURNING id`,
                [fields.date, 
                 fields.produced, 
                 fields.rejected, 
                 req.user.id, 
                 fields.remarks]
            );
            return result.rows[0].id;
        });
        res.status(201).json({ id });
    } catch (error) {
        if (error instanceof StockError) {
            return res.status(409).json({ error: error.message });
        }
        next(error);
    }
});

router.post('/adjustments', requireCsrf, async (req, res, next) => {
    const fields = adjustmentFields(req.body, businessToday());
    if (!fields) {
        return res.status(400).json({ error: 'Enter a valid adjustment, quantity, date and reason.' });
    }

    try {
        const id = await withStockTransaction(async client => {
            const result = await client.query(
                `INSERT INTO stock_adjustments
                    (adjustment_date, kind, quantity_change, reason, recorded_by)
                 VALUES ($1, $2, $3, $4, $5)
                 RETURNING id`,
                [fields.date, fields.kind, fields.change, fields.reason, req.user.id]
            );
            return result.rows[0].id;
        });
        res.status(201).json({ id });
    } catch (error) {
        if (error instanceof StockError) {
            return res.status(409).json({ error: error.message });
        }
        if (error.code === '23505' && error.constraint === 'one_stock_opening') {
            return res.status(409).json({ error: 'Opening stock has already been recorded.' });
        }
        next(error);
    }
});

router.get('/history', async (req, res, next) => {
    const month = req.query.month ?? '';
    const page = pageNumber(req.query.page);
    if (!page || (month !== '' && !validMonth(month))) {
        return res.status(400).json({ error: 'Invalid month or page.' });
    }

    try {
        // Calculate the running total BEFORE applying the month filter.
        // Within a business date, additions precede removals (date-level ledger).
        const result = await pool.query(
            `WITH entries AS (
                SELECT l.*,
                       CASE WHEN l.quantity_change >= 0 THEN 0 ELSE 1 END AS direction,
                       coalesce(p.recorded_by, a.recorded_by, d.recorded_by) AS user_id,
                       p.produced_qty, p.rejected_qty, p.remarks,
                       a.kind, a.reason,
                       d.sold_qty, d.sample_qty, d.replacement_qty
                FROM stock_ledger l
                LEFT JOIN production_batches p
                    ON l.entry_type = 'production' AND p.id = l.entry_id
                LEFT JOIN stock_adjustments a
                    ON l.entry_type = 'adjustment' AND a.id = l.entry_id
                LEFT JOIN deliveries d
                    ON l.entry_type = 'delivery' AND d.id = l.entry_id
             ), balances AS (
                SELECT entries.*,
                       sum(quantity_change) OVER (
                           ORDER BY entry_date, direction, entry_type, entry_id
                           ROWS UNBOUNDED PRECEDING
                       ) AS running_stock
                FROM entries
             )
             SELECT to_char(b.entry_date, 'YYYY-MM-DD') AS entry_date,
                    b.entry_type, b.entry_id, b.quantity_change, b.running_stock,
                    b.produced_qty, b.rejected_qty, b.remarks, b.kind, b.reason,
                    b.sold_qty, b.sample_qty, b.replacement_qty,
                    u.full_name AS recorded_by_name
             FROM balances b
             JOIN users u ON u.id = b.user_id
             WHERE ($1 = '' OR to_char(b.entry_date, 'YYYY-MM') = $1)
             ORDER BY b.entry_date DESC, b.direction DESC,
                      b.entry_type DESC, b.entry_id DESC
             LIMIT $2 OFFSET $3`,
            [month, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]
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
