const express = require('express');
const pool = require('../db');
const { requirePermission, requireCsrf } = require('../middleware/auth');
const { businessToday, pageNumber } = require('../customer-validation');
const { multiDeliveryFields } = require('../delivery_validation');
const { canAssignAgent, canRecordFor } = require('../delivery_access');
const { DeliveryError, recordDelivery } = require('../delivery_service');
const { StockError } = require('../stock-service');

const router = express.Router();
const PAGE_SIZE = 20;

// A delivery account cannot use the customer management or stock write APIs.
router.use(requirePermission('delivery'));

router.get('/options', async (req, res, next) => {
    try {
        const stock = await pool.query('SELECT * FROM product_current_stock ORDER BY legacy_grape DESC, name, product_id');
        const assign = canAssignAgent(req.user);
        let agents = [{ id: req.user.id, full_name: req.user.full_name }];

        if (assign) {
            const result = await pool.query(
                `SELECT u.id, u.full_name
                 FROM users u
                 WHERE u.is_active AND (
                     u.is_manager OR EXISTS (
                         SELECT 1 FROM user_permissions p
                         WHERE p.user_id = u.id AND p.permission = 'delivery'
                     )
                 )
                 ORDER BY lower(u.full_name), u.id`
            );
            agents = result.rows;
        }

        res.json({
            today: businessToday(),
            products: stock.rows,
            agents,
            can_assign: assign
        });
    } catch (error) {
        next(error);
    }
});

router.get('/shops', async (req, res, next) => {
    const search = req.query.search ?? '';
    const page = pageNumber(req.query.page);

    if (typeof search !== 'string' || search.length > 150 || !page) {
        return res.status(400).json({ error: 'Invalid search or page.' });
    }

    try {
        // Only the fields needed to make a delivery or collect a payment.
        const result = await pool.query(
            `SELECT c.id, c.shop_name, c.phone, c.address,
                    c.default_rate, c.is_active, b.balance,
                    (SELECT jsonb_object_agg(r.product_id::text, r.rate::text)
                     FROM customer_product_prices r
                     WHERE r.customer_id = c.id AND r.rate IS NOT NULL) AS rates
             FROM customers c
             JOIN customer_balances b ON b.customer_id = c.id
             WHERE strpos(lower(c.shop_name), lower($1)) > 0
                OR strpos(lower(coalesce(c.phone, '')), lower($1)) > 0
                OR strpos(lower(coalesce(c.address, '')), lower($1)) > 0
             ORDER BY c.is_active DESC, lower(c.shop_name), c.id
             LIMIT $2 OFFSET $3`,
            [search.trim(), PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]
        );

        res.json({
            shops: result.rows.slice(0, PAGE_SIZE),
            page,
            has_more: result.rows.length > PAGE_SIZE
        });
    } catch (error) {
        next(error);
    }
});

router.post('/', requireCsrf, async (req, res, next) => {
    const fields = multiDeliveryFields(req.body, businessToday());

    if (!fields) {
        return res.status(400).json({
            error: 'Check the date, bottle quantities, rate and payment. ' +
                'Enter at least one bottle or a positive payment.'
        });
    }
    if (!canRecordFor(req.user, fields.agentId)) {
        return res.status(403).json({ error: 'You can only record your own work.' });
    }

    try {
        const result = await recordDelivery(fields, req.user);
        res.status(result.replayed ? 200 : 201).json(result);
    } catch (error) {
        if (error instanceof DeliveryError) {
            return res.status(error.status).json({ error: error.message });
        }
        if (error instanceof StockError) {
            return res.status(409).json({ error: error.message });
        }
        next(error);
    }
});

module.exports = router;
