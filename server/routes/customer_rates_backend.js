const express = require('express');
const pool = require('../db');
const { requirePermission, requireCsrf } = require('../middleware/auth');
const { validId, moneyValue } = require('../customer-validation');

const router = express.Router();
router.use(requirePermission('customers'));

router.get('/:id', async (req, res, next) => {
    if (!validId(req.params.id)) {
        return res.status(400).json({ error: 'Invalid customer.' });
    }
    try {
        const result = await pool.query(`
            SELECT p.id, p.name, p.bottle_ml, p.legacy_grape, r.rate
            FROM customer_product_prices r
            JOIN products p ON p.id = r.product_id
            WHERE r.customer_id = $1
            ORDER BY p.legacy_grape DESC, p.name, p.id`, [req.params.id]);
        if (!result.rowCount) {
            return res.status(404).json({ error: 'Customer not found.' });
        }
        res.json({ products: result.rows });
    } catch (error) {
        next(error);
    }
});

router.put('/:id/:productId', requireCsrf, async (req, res, next) => {
    const { id, productId } = req.params;
    const rate = moneyValue(req.body?.rate);
    if (!validId(id) || !validId(productId) || !rate || rate === '0.00') {
        return res.status(400).json({ error: 'Enter a positive selling rate.' });
    }
    try {
        const product = await pool.query('SELECT legacy_grape FROM products WHERE id = $1', [productId]);
        if (!product.rowCount) {
            return res.status(404).json({ error: 'Product not found.' });
        }
        if (product.rows[0].legacy_grape) {
            const result = await pool.query(
                'UPDATE customers SET default_rate = $1 WHERE id = $2 RETURNING id', [rate, id]);
            if (!result.rowCount) {
                return res.status(404).json({ error: 'Customer not found.' });
            }
        } else {
            await pool.query(`INSERT INTO customer_product_rates (customer_id, product_id, rate)
                VALUES ($1, $2, $3)
                ON CONFLICT (customer_id, product_id) DO UPDATE SET rate = EXCLUDED.rate`,
                [id, productId, rate]);
        }
        res.json({ ok: true });
    } catch (error) {
        if (error.code === '23503') {
            return res.status(404).json({ error: 'Customer or product not found.' });
        }
        next(error);
    }
});

module.exports = router;
