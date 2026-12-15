const express = require('express');
const pool = require('../db');
const { requirePermission, requireCsrf } = require('../middleware/auth');
const { validId, businessToday } = require('../customer-validation');
const { productionExpenseFields, historyFields } =
    require('../expense_validation');

const router = express.Router();
router.use(requirePermission('production_cost'));

router.post('/', requireCsrf, async (req, res, next) => {
    const fields = productionExpenseFields(req.body);
    if (!fields) {
        return res.status(400).json({ error: 'Check the expense date, amount and category.' });
    }
    try {
        let result;
        if (fields.shared) {
            result = await pool.query(
                `INSERT INTO production_expenses
                    (expense_date, category, amount, quantity_description,
                     remarks, is_equipment, recorded_by)
                 VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
                [fields.date, fields.category, fields.amount, fields.quantity,
                    fields.remarks, fields.equipment, req.user.id]
            );
        } else {
            // Validate the product/material relationship and active status
            // in the same statement that inserts the expense.
            result = await pool.query(
                `INSERT INTO production_expenses
                    (expense_date, category, amount, quantity_description,
                     remarks, is_equipment, recorded_by, product_id, material_id)
                 SELECT $1, CASE WHEN m.is_extra THEN 'extra' ELSE m.name END,
                    $2, $3, $4, $5, $6, m.product_id, m.id
                 FROM product_materials m
                 WHERE m.product_id = $7 AND m.id = $8 AND m.is_active
                    AND (NOT m.is_extra OR $4::text IS NOT NULL)
                    AND (NOT $5::boolean OR m.is_extra)
                    AND lower(m.name) NOT IN ('water', 'gas', 'electricity')
                 RETURNING id`,
                [fields.date, fields.amount, fields.quantity, fields.remarks,
                    fields.equipment, req.user.id, fields.productId, fields.materialId]
            );
        }
        if (!result.rowCount) {
            return res.status(400).json({
                error: 'Choose an active material for this product. Extra needs remarks; equipment is Extra only.'
            });
        }
        res.status(201).json({ id: result.rows[0].id });
    } catch (error) {
        next(error);
    }
});

router.get('/', async (req, res, next) => {
    const fields = historyFields(req.query);
    const scope = req.query.scope || 'all';
    if (!fields || !['all', 'shared', 'product'].includes(scope) ||
        (scope === 'product' ? !validId(req.query.product_id) : req.query.product_id !== undefined)) {
        return res.status(400).json({ error: 'Select a valid month and product.' });
    }
    const productId = scope === 'product' ? req.query.product_id : null;
    const filter = `e.expense_date >= ($1 || '-01')::date
        AND e.expense_date < (($1 || '-01')::date + interval '1 month')
        AND ($2::text = 'all' OR ($2 = 'shared' AND e.product_id IS NULL)
            OR ($2 = 'product' AND e.product_id = $3::bigint))`;
    const params = [fields.month, scope, productId];
    try {
        const totals = await pool.query(
            `SELECT COALESCE(sum(e.amount), 0)::text AS total,
                COALESCE(sum(e.amount) FILTER (WHERE e.is_equipment), 0)::text AS equipment,
                COALESCE(sum(e.amount) FILTER (WHERE NOT e.is_equipment), 0)::text AS ordinary
             FROM production_expenses e WHERE ${filter}`,
            params
        );
        const entries = await pool.query(
            `SELECT e.id, e.expense_date::text, e.category, e.amount::text,
                e.quantity_description, e.remarks, e.is_equipment, e.product_id,
                p.name AS product_name, p.bottle_ml, u.full_name AS recorded_by_name
             FROM production_expenses e
             LEFT JOIN products p ON p.id = e.product_id
             JOIN users u ON u.id = e.recorded_by
             WHERE ${filter}
             ORDER BY e.expense_date DESC, e.id DESC LIMIT 31 OFFSET $4`,
            [...params, fields.offset]
        );
        res.json({
            today: businessToday(),
            totals: totals.rows[0],
            entries: entries.rows.slice(0, 30),
            page: fields.page,
            has_more: entries.rows.length > 30
        });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
