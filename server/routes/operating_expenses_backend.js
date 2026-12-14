const express = require('express');
const pool = require('../db');
const { requirePermission, requireCsrf } = require('../middleware/auth');
const { validId, businessToday } = require('../customer-validation');
const { operatingExpenseFields, employeeName, historyFields } =
    require('../expense_validation');

const router = express.Router();
router.use(requirePermission('salary_expenses'));

router.get('/employees', async (req, res, next) => {
    try {
        const result = await pool.query(
            `SELECT id, full_name, is_active FROM employees
             ORDER BY is_active DESC, lower(full_name), id`
        );
        res.json({ today: businessToday(), employees: result.rows });
    } catch (error) {
        next(error);
    }
});

router.post('/employees', requireCsrf, async (req, res, next) => {
    const name = employeeName(req.body?.full_name);
    if (!name) {
        return res.status(400).json({ error: 'Enter an employee name.' });
    }
    try {
        const result = await pool.query(
            `INSERT INTO employees (full_name, created_by) VALUES ($1, $2) RETURNING id`,
            [name, req.user.id]
        );
        res.status(201).json({ id: result.rows[0].id });
    } catch (error) {
        if (error.code === '23505') {
            return res.status(409).json({ error: 'Employee already exists. Reactivate them if needed.' });
        }
        next(error);
    }
});

router.patch('/employees/:id', requireCsrf, async (req, res, next) => {
    const id = req.params.id;
    if (!validId(id) || typeof req.body?.is_active !== 'boolean') {
        return res.status(400).json({ error: 'Invalid employee or status.' });
    }
    try {
        const result = await pool.query(
            `UPDATE employees SET is_active = $2 WHERE id = $1 RETURNING id`,
            [id, req.body.is_active]
        );
        if (!result.rowCount) {
            return res.status(404).json({ error: 'Employee not found.' });
        }
        res.json({ id });
    } catch (error) {
        next(error);
    }
});

router.post('/', requireCsrf, async (req, res, next) => {
    const fields = operatingExpenseFields(req.body);
    if (!fields) {
        return res.status(400).json({ error: 'Check the date, category, amount and employee.' });
    }
    try {
        const result = await pool.query(
            `INSERT INTO operating_expenses
                (expense_date, category, employee_id, amount, remarks, recorded_by)
             SELECT $1, $2, $3::bigint, $4, $5, $6
             WHERE $3::bigint IS NULL OR EXISTS (
                SELECT 1 FROM employees WHERE id = $3 AND is_active
             ) RETURNING id`,
            [fields.date, fields.category, fields.employeeId, fields.amount,
                fields.remarks, req.user.id]
        );
        if (!result.rowCount) {
            return res.status(400).json({ error: 'Select an active employee.' });
        }
        res.status(201).json({ id: result.rows[0].id });
    } catch (error) {
        next(error);
    }
});

router.get('/', async (req, res, next) => {
    const fields = historyFields(req.query);
    if (!fields) {
        return res.status(400).json({ error: 'Select a valid month.' });
    }
    const filter = `e.expense_date >= ($1 || '-01')::date
        AND e.expense_date < (($1 || '-01')::date + interval '1 month')`;
    try {
        const totals = await pool.query(
            `SELECT COALESCE(sum(amount), 0)::text AS total,
                COALESCE(sum(amount) FILTER (WHERE category = 'salary'), 0)::text AS salary,
                COALESCE(sum(amount) FILTER (WHERE category = 'rent'), 0)::text AS rent,
                COALESCE(sum(amount) FILTER (WHERE category = 'food'), 0)::text AS food
             FROM operating_expenses e WHERE ${filter}`,
            [fields.month]
        );
        const salaries = await pool.query(
            `SELECT emp.id, emp.full_name, sum(e.amount)::text AS amount
             FROM operating_expenses e JOIN employees emp ON emp.id = e.employee_id
             WHERE ${filter} AND e.category = 'salary'
             GROUP BY emp.id ORDER BY lower(emp.full_name), emp.id`,
            [fields.month]
        );
        const entries = await pool.query(
            `SELECT e.id, e.expense_date::text, e.category, e.amount::text,
                e.remarks, emp.full_name AS employee_name, u.full_name AS recorded_by_name
             FROM operating_expenses e
             LEFT JOIN employees emp ON emp.id = e.employee_id
             JOIN users u ON u.id = e.recorded_by
             WHERE ${filter}
             ORDER BY e.expense_date DESC, e.id DESC LIMIT 31 OFFSET $2`,
            [fields.month, fields.offset]
        );
        res.json({
            totals: totals.rows[0],
            salaries: salaries.rows,
            entries: entries.rows.slice(0, 30),
            page: fields.page,
            has_more: entries.rows.length > 30
        });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
