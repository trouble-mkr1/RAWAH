const express = require('express');
const pool = require('../db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { hasPermission } = require('../permissions');
const { validId, validMonth, pageNumber } = require('../customer-validation');

const router = express.Router();
const PAGE_SIZE = 20;

function billNumber(id, date) {
    return 'RW-' + date.slice(0,4) + '-' + String(id).padStart(6,'0');
}

// Each visit has one anchor row. Aggregate product lines, not payments,
// so a mixed delivery appears exactly once in the bill directory.
router.get('/', requirePermission('billing'), async (req, res, next) => {
    const month = req.query.month ?? '';
    const search = req.query.search ?? '';
    const page = pageNumber(req.query.page);
    if (!page || (month !== '' && !validMonth(month)) ||
        typeof search !== 'string' || search.length > 150) {
        return res.status(400).json({ error: 'Invalid bill search, month or page.' });
    }

    try {
        const result = await pool.query(
            `WITH selected AS (
                SELECT d.id, d.delivery_date, d.shop_name_snapshot,
                    d.address_snapshot, d.delivered_by_snapshot
                FROM deliveries d
                WHERE d.id = d.visit_id
                    AND ($1::text = '' OR (
                        d.delivery_date >= (nullif($1, '') || '-01')::date
                        AND d.delivery_date <
                            ((nullif($1, '') || '-01')::date + interval '1 month')
                    ))
                    AND (
                        strpos(lower(d.shop_name_snapshot), lower($2)) > 0
                        OR strpos(lower(coalesce(d.address_snapshot, '')), lower($2)) > 0
                        OR strpos(lower(d.delivered_by_snapshot), lower($2)) > 0
                        OR strpos(lower('RW-' || to_char(d.delivery_date, 'YYYY') || '-' ||
                            lpad(d.id::text, greatest(6, length(d.id::text)), '0')),
                            lower($2)) > 0
                    )
                ORDER BY d.delivery_date DESC, d.id DESC
                LIMIT $3 OFFSET $4
            )
            SELECT s.id, s.delivery_date::text, s.shop_name_snapshot,
                s.address_snapshot, s.delivered_by_snapshot,
                sum(l.sale_amount)::text AS sale_amount,
                sum(l.sold_qty::bigint + l.sample_qty + l.replacement_qty)::text
                    AS total_bottles,
                count(*)::integer AS product_count
            FROM selected s
            JOIN deliveries l ON l.visit_id = s.id
            GROUP BY s.id, s.delivery_date, s.shop_name_snapshot,
                s.address_snapshot, s.delivered_by_snapshot
            ORDER BY s.delivery_date DESC, s.id DESC`,
            [month, search.trim(), PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]
        );
        const bills = result.rows.slice(0, PAGE_SIZE).map(row => ({
            ...row,
            bill_number: billNumber(row.id, row.delivery_date)
        }));
        res.json({ bills, page, has_more: result.rows.length > PAGE_SIZE });
    } catch (error) {
        next(error);
    }
});

// Billing access allows any bill. Delivery-only access is limited to the
// user's own recorded or delivered visits, never the full bill directory.
router.get('/:id', requireAuth, async (req, res, next) => {
    const canList = hasPermission(req.user, 'billing');
    const canDeliver = hasPermission(req.user, 'delivery');
    if (!canList && !canDeliver) {
        return res.status(403).json({ error: 'Access restricted.' });
    }
    if (!validId(req.params.id)) {
        return res.status(400).json({ error: 'Invalid bill ID.' });
    }

    try {
        const result = await pool.query(
            `SELECT a.id AS visit_id, a.delivery_date::text,
                a.shop_name_snapshot, a.address_snapshot,
                a.delivered_by_snapshot,
                l.id AS line_id, l.product_name_snapshot,
                l.bottle_ml_snapshot, l.sold_qty, l.sample_qty,
                l.replacement_qty, l.rate::text, l.sale_amount::text,
                (sum(l.sale_amount) OVER ())::text AS total_amount,
                (sum(l.sold_qty::bigint + l.sample_qty + l.replacement_qty)
                    OVER ())::text AS total_bottles
            FROM deliveries a
            JOIN deliveries l ON l.visit_id = a.id
            WHERE a.id = $1 AND a.visit_id = a.id
                AND ($2::boolean OR a.delivered_by = $3 OR a.recorded_by = $3)
            ORDER BY l.id`,
            [req.params.id, canList, req.user.id]
        );
        if (!result.rowCount) {
            return res.status(404).json({ error: 'Bill not found or unavailable.' });
        }
        const first = result.rows[0];
        res.json({
            id: first.visit_id,
            bill_number: billNumber(first.visit_id, first.delivery_date),
            delivery_date: first.delivery_date,
            shop_name: first.shop_name_snapshot,
            address: first.address_snapshot,
            delivered_by: first.delivered_by_snapshot,
            total_amount: first.total_amount,
            total_bottles: first.total_bottles,
            can_list: canList,
            items: result.rows.map(row => ({
                product_name: row.product_name_snapshot,
                bottle_ml: row.bottle_ml_snapshot,
                sold_qty: row.sold_qty,
                sample_qty: row.sample_qty,
                replacement_qty: row.replacement_qty,
                rate: row.rate,
                sale_amount: row.sale_amount
            }))
        });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
