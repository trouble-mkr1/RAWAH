const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { deliveryFields, multiDeliveryFields, toPaise } = require('../server/delivery_validation');
const { canAssignAgent, canRecordFor } = require('../server/delivery_access');
const { KEYS } = require('../server/permissions');

const basic = {
    customer_id: '1',
    agent_id: '7',
    entry_date: '2020-01-05',
    sold_qty: '30',
    sample_qty: '2',
    replacement_qty: '3',
    rate: '15',
    payment_amount: '300',
    payment_method: 'upi'
};

function entry(overrides = {}) {
    return { ...basic, request_id: randomUUID(), ...overrides };
}

test('delivery validation accepts exact decimals, payment-only and free-only entries', () => {
    const fields = deliveryFields(entry(), '2020-01-31');
    assert.equal(fields.total, 35);
    assert.equal(fields.rate, '15.00');
    assert.equal(fields.payment, '300.00');
    assert.equal(toPaise('15.01') * 30n, 45030n);

    const payment = deliveryFields(entry({
        sold_qty: '0',
        sample_qty: '0',
        replacement_qty: '0',
        rate: '',
        payment_amount: '50.25'
    }), '2020-01-31');
    assert.equal(payment.total, 0);
    assert.equal(payment.rate, null);
    assert.equal(payment.payment, '50.25');

    const free = deliveryFields(entry({
        sold_qty: '0',
        payment_amount: '0'
    }), '2020-01-31');
    assert.equal(free.total, 5);
    assert.equal(free.method, null);
});

test('delivery validation rejects invalid dates, quantities, amounts and empty entries', () => {
    const invalid = [
        { entry_date: '2020-02-01' },
        { entry_date: '2020-02-30' },
        { sold_qty: '-1' },
        { sold_qty: '1.5' },
        { sold_qty: '2147483648' },
        { sold_qty: 30 },
        { rate: '0' },
        { rate: '1.001' },
        { payment_amount: '-50' },
        { payment_amount: '1e3' },
        { payment_method: 'card' },
        { customer_id: '0' },
        { agent_id: null },
        { request_id: 'not-a-uuid' },
        { sold_qty: '2147483647', rate: '9999999999.99' },
        { sold_qty: '0', sample_qty: '0', replacement_qty: '0', payment_amount: '0' }
    ];
    for (const override of invalid) {
        assert.equal(deliveryFields(entry(override), '2020-01-31'), null);
    }
});

test('delivery identity is locked for partial-access accounts', () => {
    const driver = { id: '7', is_manager: false, permissions: ['delivery'] };
    const stockWorker = { id: '8', is_manager: false, permissions: ['stock'] };
    const partner = { id: '9', is_manager: false, permissions: KEYS };
    const manager = { id: '10', is_manager: true, permissions: [] };
    assert.equal(canAssignAgent(driver), false);
    assert.equal(canRecordFor(driver, '7'), true);
    assert.equal(canRecordFor(driver, '8'), false);
    assert.equal(canRecordFor(stockWorker, '8'), false);
    assert.equal(canRecordFor(partner, '7'), true);
    assert.equal(canRecordFor(manager, '7'), true);
});

// The HTTP layer, permissions, CSRF and service execute normally. Only the
// PostgreSQL connection is simulated; use the guide to verify real SQL locally.
test('delivery API saves atomic ledger entries, rejects overselling and replays safely', async () => {
    const express = require('express');
    const pool = require('../server/db');
    const router = require('../server/routes/delivery_backend');
    const originalQuery = pool.query;
    const originalConnect = pool.connect;
    const shops = [
        { id: '1', shop_name: 'Test Shop', address: 'Mangalore',
            phone: null, is_active: true, default_rate: '15.00' },
        { id: '2', shop_name: 'Inactive Shop', address: null,
            phone: null, is_active: false, default_rate: '12.00' }
    ];
    let db = { deliveries: [], payments: [], requests: [] };
    let nextId = 1;
    let failPayment = false;
    const calls = [];
    let released = 0;

    function rows(data = []) {
        return { rows: data, rowCount: data.length };
    }

    function decimal(amount) {
        const sign = amount < 0n ? '-' : '';
        const positive = amount < 0n ? -amount : amount;
        return sign + String(positive / 100n) + '.' +
            String(positive % 100n).padStart(2, '0');
    }

    function balance(customerId) {
        const opening = customerId === '1' ? 10000n : 20000n;
        const sales = db.deliveries.filter(row => row.customerId === customerId)
            .reduce((sum, row) => sum + toPaise(row.sale), 0n);
        const payments = db.payments.filter(row => row.customerId === customerId)
            .reduce((sum, row) => sum + toPaise(row.amount), 0n);
        return decimal(opening + sales - payments);
    }

    function ledger(productId = '1') {
        return [
            { date: '2020-01-01', change: productId === '1' ? 100 : 20 },
            { date: '2020-01-05', change: productId === '1' ? 100 : 0 },
            ...db.deliveries.filter(row => row.productId === productId).map(row => ({ date: row.date, change: -row.total }))
        ];
    }

    function stock(productId = '1') {
        return String(ledger(productId).reduce((sum, row) => sum + row.change, 0));
    }

    pool.query = async (sql, params = []) => {
        calls.push({ sql, params });
        if (sql.includes('FROM product_current_stock')) {
            return rows(['1', '2'].map(product_id => ({ product_id, available_bottles: stock(product_id) })));
        }
        if (sql.includes('JOIN customer_balances')) {
            return rows(shops.map(shop => ({ ...shop, balance: balance(shop.id) })));
        }
        if (sql.includes('FROM users u')) {
            return rows([
                { id: '7', full_name: 'Driver' },
                { id: '9', full_name: 'Partner' }
            ]);
        }
        throw new Error('Unexpected pool query: ' + sql);
    };

    pool.connect = async () => {
        let snapshot;
        return {
            async query(sql, params = []) {
                calls.push({ sql, params });
                if (sql.startsWith('BEGIN')) {
                    snapshot = structuredClone(db);
                    return rows();
                }
                if (sql.startsWith('SELECT pg_advisory_xact_lock')) {
                    return rows();
                }
                if (sql === 'COMMIT') {
                    return rows();
                }
                if (sql === 'ROLLBACK') {
                    db = snapshot;
                    return rows();
                }
                if (sql.includes('SELECT payload_hash, response')) {
                    return rows(db.requests.filter(row =>
                        row.userId === params[0] && row.requestId === params[1]
                    ));
                }
                if (sql.includes('FROM customers WHERE id')) {
                    return rows(shops.filter(shop => shop.id === params[0]));
                }
                if (sql.includes('FROM account_adjustments')) {
                    return rows(params[1] < '2020-01-01' ? [{}] : []);
                }
                if (sql.includes('FROM users u')) {
                    return rows(['7', '9'].includes(params[0]) ? [{
                        id: params[0],
                        full_name: params[0] === '7' ? 'Driver' : 'Partner'
                    }] : []);
                }
                if (sql.includes('FROM products WHERE id')) {
                    return rows(['1', '2'].includes(params[0]) ? [{ id: params[0], name: params[0] === '1' ? 'Grape' : 'Watermelon', bottle_ml: 220 }] : []);
                }
                if (sql.includes('UPDATE deliveries SET visit_id')) {
                    db.deliveries.find(row => row.id === params[0]).visitId = params[0];
                    return rows();
                }
                if (sql.includes('INSERT INTO deliveries')) {
                    const [customerId, date, sold, samples, replacements, rate,
                        agentId, userId, shopName, address, agentName, productId, visitId] = params;
                    const sale = decimal(BigInt(sold) * toPaise(rate));
                    const id = String(nextId++);
                    db.deliveries.push({
                        id, customerId, date, sold, samples, replacements,
                        total: sold + samples + replacements, sale, agentId, userId,
                        shopName, address, agentName, productId, visitId
                    });
                    return rows([{ id, sale_amount: sale }]);
                }
                if (sql.includes('INSERT INTO payments')) {
                    if (failPayment) {
                        throw new Error('Simulated payment insert failure');
                    }
                    const [customerId, deliveryId, date, amount, method,
                        agentId, userId] = params;
                    const id = String(nextId++);
                    db.payments.push({
                        id, customerId, deliveryId, date, amount, method, agentId, userId
                    });
                    return rows([{ id }]);
                }
                if (sql.includes('FROM customer_balances')) {
                    return rows([{ balance: balance(params[0]) }]);
                }
                if (sql.includes('FROM product_current_stock')) {
                    return rows(['1', '2'].map(product_id => ({ product_id, available_bottles: stock(product_id) })));
                }
                if (sql.includes('INSERT INTO delivery_requests')) {
                    const [userId, requestId, payloadHash, response] = params;
                    db.requests.push({
                        userId, requestId, payload_hash: payloadHash,
                        response: JSON.parse(response)
                    });
                    return rows();
                }
                if (sql.includes('JOIN stock_adjustments a')) {
                    return rows(['1', '2'].flatMap(id => ledger(id).filter(row => row.date < '2020-01-01')));
                }
                if (sql.includes('WITH daily AS')) {
                    assert.match(sql, /PARTITION BY product_id/);
                    for (const id of ['1', '2']) {
                        const daily = new Map();
                        for (const row of ledger(id)) {
                            daily.set(row.date, (daily.get(row.date) || 0) + row.change);
                        }
                        let total = 0;
                        for (const date of [...daily.keys()].sort()) {
                            total += daily.get(date);
                            if (total < 0) {
                                return rows([{ entry_date: date }]);
                            }
                        }
                    }
                    return rows();
                }
                throw new Error('Unexpected transaction query: ' + sql);
            },
            release() {
                released++;
            }
        };
    };

    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        const role = req.get('x-test-role');
        if (role) {
            req.user = {
                id: role === 'manager' ? '10' : '7',
                full_name: 'Driver',
                is_manager: role === 'manager',
                permissions: role === 'manager' ? [] : [role]
            };
        }
        req.session = { csrf: 'delivery-test' };
        next();
    });
    app.use('/api/delivery', router);
    app.use((error, req, res, next) => {
        res.status(500).json({ error: error.message });
    });

    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port + '/api/delivery';

    async function request(path, role, body, csrf = true) {
        const headers = {};
        if (role) {
            headers['x-test-role'] = role;
        }
        if (csrf) {
            headers['x-csrf-token'] = 'delivery-test';
        }
        const options = { headers };
        if (body) {
            headers['content-type'] = 'application/json';
            options.method = 'POST';
            const items = body.items ?? (['sold_qty', 'sample_qty', 'replacement_qty'].every(key => body[key] === '0') ? [] : [{
                product_id: '1', sold_qty: body.sold_qty, sample_qty: body.sample_qty,
                replacement_qty: body.replacement_qty, rate: body.rate
            }]);
            options.body = JSON.stringify({ ...body, items });
        }
        const response = await fetch(base + path, options);
        return { status: response.status, data: await response.json() };
    }

    try {
        assert.equal((await request('/options')).status, 401);
        assert.equal((await request('/shops', 'stock')).status, 403);
        assert.equal((await request('', 'stock', entry())).status, 403);
        assert.equal((await request('', 'dashboard', entry())).status, 403);
        assert.equal((await request('', 'delivery', entry(), false)).status, 403);
        assert.equal((await request('', 'delivery', entry({ agent_id: '9' }))).status, 403);
        assert.equal((await request('', 'delivery', entry({ sold_qty: '-1' }))).status, 400);
        assert.equal(calls.length, 0);

        const options = await request('/options', 'delivery');
        assert.equal(options.data.can_assign, false);
        assert.deepEqual(options.data.agents, [{ id: '7', full_name: 'Driver' }]);
        assert.equal((await request('/options', 'manager')).data.can_assign, true);
        assert.equal((await request('/shops?search=Shop&page=2', 'delivery')).status, 200);
        const shopQuery = calls.find(call => call.sql.includes('JOIN customer_balances'));
        assert.deepEqual(shopQuery.params, ['Shop', 21, 20]);

        // 100 opening debt + 450 sale - 300 received = 250 pending.
        const first = entry({ recorded_by: '999' });
        const saved = await request('', 'delivery', first);
        assert.equal(saved.status, 201);
        assert.equal(saved.data.sale_amount, '450.00');
        assert.equal(saved.data.balance, '250.00');
        assert.equal(saved.data.products[0].available_bottles, '165');
        assert.equal(db.deliveries[0].userId, '7');
        assert.equal(db.deliveries[0].agentName, 'Driver');
        assert.equal(db.deliveries[0].shopName, 'Test Shop');
        assert.equal(db.payments[0].deliveryId, saved.data.delivery_id);
        assert.equal(db.payments[0].method, 'upi');

        const replay = await request('', 'delivery', first);
        assert.equal(replay.status, 200);
        assert.equal(replay.data.replayed, true);
        assert.equal(replay.data.delivery_id, saved.data.delivery_id);
        assert.equal(db.deliveries.length, 1);
        assert.equal(db.payments.length, 1);
        assert.equal((await request('', 'delivery', { ...first, sold_qty: '31' })).status, 409);

        // Backdated delivery would make Jan 1 negative despite enough stock today.
        const before = structuredClone(db);
        const historical = await request('', 'delivery', entry({
            entry_date: '2020-01-01', sold_qty: '101'
        }));
        assert.equal(historical.status, 409);
        assert.match(historical.data.error, /2020-01-01/);
        assert.deepEqual(db, before);
        assert.equal((await request('', 'delivery', entry({ sold_qty: '166' }))).status, 409);
        assert.deepEqual(db, before);
        assert.equal((await request('', 'delivery', entry({ entry_date: '2019-12-31' }))).status, 409);
        assert.deepEqual(db, before);

        failPayment = true;
        assert.equal((await request('', 'delivery', entry())).status, 500);
        assert.deepEqual(db, before);
        failPayment = false;

        const collect = await request('', 'delivery', entry({
            sold_qty: '0', sample_qty: '0', replacement_qty: '0', rate: '',
            payment_amount: '250', payment_method: 'cash'
        }));
        assert.equal(collect.status, 201);
        assert.equal(collect.data.delivery_id, null);
        assert.equal(collect.data.balance, '0.00');
        assert.equal(collect.data.products[0].available_bottles, '165');
        assert.equal(db.payments[1].deliveryId, null);

        const free = await request('', 'manager', entry({
            agent_id: '9', sold_qty: '0', payment_amount: '0'
        }));
        assert.equal(free.status, 201);
        assert.equal(free.data.sale_amount, '0.00');
        assert.equal(free.data.payment_id, null);
        assert.equal(free.data.products[0].available_bottles, '160');
        assert.equal(db.deliveries[1].userId, '10');
        assert.equal(db.deliveries[1].agentId, '9');

        assert.equal((await request('', 'delivery', entry({ customer_id: '2' }))).status, 409);
        const inactivePayment = await request('', 'delivery', entry({
            customer_id: '2', sold_qty: '0', sample_qty: '0', replacement_qty: '0',
            rate: '', payment_amount: '250', payment_method: 'cash'
        }));
        assert.equal(inactivePayment.status, 201);
        assert.equal(inactivePayment.data.balance, '-50.00');
        assert.equal(inactivePayment.data.products[0].available_bottles, '160');
        assert.equal((await request('', 'delivery', entry({ customer_id: '999' }))).status, 404);

        // One mixed visit, one payment; stock and balance remain independent.
        const line = (product_id, sold_qty) => ({ product_id, sold_qty,
            sample_qty: '0', replacement_qty: '0', rate: '12' });
        const mixed = entry({ items: [line('1', '3'), line('2', '4')], payment_amount: '20' });
        const mixedSaved = await request('', 'delivery', mixed);
        assert.equal(mixedSaved.status, 201);
        assert.equal(mixedSaved.data.sale_amount, '84.00');
        assert.equal(mixedSaved.data.balance, '64.00');
        assert.equal(mixedSaved.data.products[0].available_bottles, '157');
        assert.equal(mixedSaved.data.products[1].available_bottles, '16');
        assert.equal(db.deliveries.at(-1).visitId, mixedSaved.data.delivery_id);
        assert.equal(db.deliveries.at(-2).visitId, mixedSaved.data.delivery_id);
        assert.equal(db.payments.at(-1).deliveryId, mixedSaved.data.delivery_id);
        const mixedBefore = structuredClone(db);
        assert.equal((await request('', 'delivery', mixed)).status, 200);
        assert.deepEqual(db, mixedBefore);
        assert.equal((await request('', 'delivery', entry({ items: [line('1', '1'), line('2', '17')] }))).status, 409);
        assert.deepEqual(db, mixedBefore);
        assert.equal((await request('', 'delivery', entry({ items: [line('1', '1'), line('1', '2')] }))).status, 400);
        assert.deepEqual(db, mixedBefore);

        const begins = calls.filter(call => call.sql.startsWith('BEGIN'));
        assert.equal(released, begins.length);
        for (let index = 0; index < calls.length; index++) {
            if (calls[index].sql.startsWith('BEGIN')) {
                assert.match(calls[index + 1].sql, /pg_advisory_xact_lock/);
            }
        }
    } finally {
        await new Promise(resolve => server.close(resolve));
        pool.query = originalQuery;
        pool.connect = originalConnect;
    }
});
