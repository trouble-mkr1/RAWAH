const { createHash } = require('node:crypto');
const { withStockTransaction } = require('./stock-service');
const { toPaise } = require('./delivery_validation');
const { canRecordFor } = require('./delivery_access');

class DeliveryError extends Error {
    constructor(status, message) {
        super(message);
        this.name = 'DeliveryError';
        this.status = status;
    }
}

async function recordDelivery(fields, user) {
    if(!canRecordFor(user, fields.agentId)) {
        throw new DeliveryError(403, 'You can only record your own work.');
    }

    const payloadHash = createHash('sha256')
        .update(JSON.stringify(fields))
        .digest('hex');

    // The same lock is used for production, stock adjustments and deliveries.
    // If any step fails, BOTH the delivery and payment are rolled back.
    return withStockTransaction(async client => {
        const previous = await client.query(
            `SELECT payload_hash, response 
            FROM delivery_requests WHERE recorded_by = $1 and request_id = $2`,
            [user.id, fields.requestId]
        );

        if(previous.rowCount) {
            const saved = previous.rows[0];
            if(saved.payload_hash !== payloadHash) {
                throw new DeliveryError(409, 'This request ID has different data.');
            }
            return {...saved.response, replayed: true};
        }

        const shopResult = await client.query(
            `SELECT id, shop_name, address, is_active
            FROM customers WHERE id = $1 FOR UPDATE` ,
            [fields.customerId]
        );
        const shop = shopResult.rows[0];

        if(!shop) {
            throw new DeliveryError(404, 'Shop not found.');
        }
        if(fields.total > 0 && !shop.is_active) {
            throw new DeliveryError(409, 'Inactive shops can receive payments only.');
        }

        // Opening debt represents the balance at the start of the account.
        // Do not count old debt a second time by inserting before that date.
        const opening = await client.query(
            `SELECT 1 FROM account_adjustments
             WHERE customer_id = $1 AND kind = 'opening'
             AND adjustment_date > $2::date` ,
             [shop.id, fields.date]
        );
        if(opening.rowCount) {
            throw new DeliveryError(409, 'Entry date precedes the shop opening balance.');
        }
        const agentResult = await client.query(
            `SELECT u.id, u.full_name FROM users u
             WHERE u.id = $1 AND u.is_active AND (
                 u.is_manager OR EXISTS (
                     SELECT 1 FROM user_permissions p
                     WHERE p.user_id = u.id AND p.permission = 'delivery'
                 )
             ) FOR SHARE OF u`,
            [fields.agentId]
        );
        const agent = agentResult.rows[0];
        if (!agent) {
            throw new DeliveryError(409, 'Selected delivery agent is no longer available.');
        }

        let deliveryId = null;
        let paymentId = null;
        let salePaise = 0n;
        const lines = [];

        for (const item of fields.items) {
            const productResult = await client.query(
                'SELECT id, name, bottle_ml FROM products WHERE id = $1',
                [item.productId]
            );
            const product = productResult.rows[0];
            if (!product) {
                throw new DeliveryError(400, 'Selected product not found.');
            }
            const result = await client.query(
                `INSERT INTO deliveries (
                    customer_id, delivery_date, sold_qty, sample_qty,
                    replacement_qty, rate, delivered_by, recorded_by,
                    shop_name_snapshot, address_snapshot, delivered_by_snapshot,
                    product_id, visit_id, product_name_snapshot, bottle_ml_snapshot
                 ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
                 RETURNING id, sale_amount`,
                [shop.id, fields.date, item.sold, item.samples, item.replacements,
                    item.rate, agent.id, user.id, shop.shop_name, shop.address,
                    agent.full_name, product.id, deliveryId, product.name, product.bottle_ml]
            );
            const line = result.rows[0];
            if (deliveryId === null) {
                deliveryId = line.id;
                await client.query('UPDATE deliveries SET visit_id = id WHERE id = $1', [deliveryId]);
            }
            salePaise += toPaise(line.sale_amount);
            lines.push({
                id: line.id,
                product_id: product.id,
                name: product.name,
                bottle_ml: product.bottle_ml,
                sold_qty: item.sold,
                sample_qty: item.samples,
                replacement_qty: item.replacements,
                rate: item.rate,
                sale_amount: line.sale_amount
            });
        }
        const saleAmount = String(salePaise / 100n) + '.' +
            String(salePaise % 100n).padStart(2, '0');

        if (fields.payment !== '0.00') {
            const result = await client.query(
                `INSERT INTO payments (
                    customer_id, delivery_id, payment_date, amount,
                    method, collected_by, recorded_by
                 ) VALUES ($1, $2, $3, $4, $5, $6, $7)
                 RETURNING id`,
                [
                    shop.id,
                    deliveryId,
                    fields.date,
                    fields.payment,
                    fields.method,
                    agent.id,
                    user.id
                ]
            );
            paymentId = result.rows[0].id;
        }

        const balance = await client.query(
            'SELECT balance FROM customer_balances WHERE customer_id = $1',
            [shop.id]
        );
        const stock = await client.query('SELECT * FROM product_current_stock ORDER BY product_id');

        const response = {
            delivery_id: deliveryId,
            payment_id: paymentId,
            shop_name: shop.shop_name,
            entry_date: fields.date,
            agent_name: agent.full_name,
            items: lines,
            sale_amount: saleAmount,
            payment_amount: fields.payment,
            payment_method: fields.method,
            balance: balance.rows[0].balance,
            products: stock.rows
        };

        // Saved in the SAME transaction. A lost HTTP response can be retried
        // with the original request ID and payload without duplicating records.
        await client.query(
            `INSERT INTO delivery_requests (recorded_by, request_id, payload_hash, response)
             VALUES ($1, $2, $3, $4::jsonb)`,
            [user.id, fields.requestId, payloadHash, JSON.stringify(response)]
        );

        // withStockTransaction validates all daily balances before committing.
        return { ...response, replayed: false };
    });
}

module.exports = {
    DeliveryError,
    recordDelivery
};


 
