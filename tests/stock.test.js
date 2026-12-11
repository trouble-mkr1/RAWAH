const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const pool = require('../server/db');
const router = require('../server/routes/stock');
const {
    bottleQuantity,
    productionFields,
    adjustmentFields
} = require('../server/stock-validation');

const date = '2020-01-02';
const production = {
    product_id: '1',
    production_date: date,
    produced_qty: '500',
    rejected_qty: '10',
    remarks: 'Batch 1'
};
const adjustment = {
    product_id: '1',
    adjustment_date: date,
    kind: 'damage',
    direction: 'remove',
    quantity: '5',
    reason: 'Damaged bottles'
};

test('stock quantities must be nonnegative whole integers within the database range', () => {
    assert.equal(bottleQuantity('0'), 0);
    assert.equal(bottleQuantity('2147483647'), 2147483647);
    for (const bad of [1, null, '', '-1', '1.5', '1e2', '2147483648']) {
        assert.equal(bottleQuantity(bad), null);
    }
});

test('production validation rejects invalid dates, rejects and quantities', () => {
    assert.deepEqual(productionFields(production, date), {
        date,
        produced: 500,
        rejected: 10,
        remarks: 'Batch 1'
    });
    for (const change of [
        { produced_qty: '0' },
        { rejected_qty: '501' },
        { rejected_qty: '-1' },
        { production_date: '2020-01-03' },
        { production_date: '2020-02-30' },
        { remarks: 123 }
    ]) {
        assert.equal(productionFields({ ...production, ...change }, date), null);
    }
});

test('adjustment validation requires a reason and correct stock direction', () => {
    assert.equal(adjustmentFields(adjustment, date).change, -5);
    assert.equal(adjustmentFields({
        ...adjustment,
        kind: 'correction',
        direction: 'add'
    }, date).change, 5);
    for (const change of [
        { direction: 'add' },
        { kind: 'opening' },
        { quantity: '0' },
        { reason: '  ' },
        { kind: 'unknown' }
    ]) {
        assert.equal(adjustmentFields({ ...adjustment, ...change }, date), null);
    }
});

// Actual Express HTTP requests with simulated PostgreSQL. The mock tests
// route contracts and transaction handling, not PostgreSQL SQL semantics.
test('stock routes protect access and roll back invalid ledger writes', async () => {
    const originalQuery = pool.query;
    const originalConnect = pool.connect;
    const calls = [];
    let ledger = [];
    let released = 0;
    let nextId = 1;
    let failWrite = false;

    function result(rows = []) {
        return { rows, rowCount: rows.length };
    }

    pool.connect = async () => {
        let snapshot;
        return {
            async query(sql, params = []) {
                calls.push({ sql, params });
                if (sql.startsWith('BEGIN')) {
                    snapshot = ledger.map(entry => ({ ...entry }));
                    return result();
                }
                if (sql === 'ROLLBACK') {
                    ledger = snapshot;
                    return result();
                }
                if (sql === 'COMMIT' || sql.includes('pg_advisory_xact_lock')) {
                    return result();
                }
                if (sql.includes('INSERT INTO production_batches')) {
                    if (failWrite) {
                        throw new Error('Simulated insert failure');
                    }
                    const [entryDate, produced, rejected, userId, remarks, productId] = params;
                    const id = String(nextId++);
                    ledger.push({ id, entryDate, change: produced - rejected, userId, productId });
                    return result([{ id }]);
                }
                if (sql.includes('INSERT INTO stock_adjustments')) {
                    const [entryDate, kind, change, reason, userId, productId] = params;
                    if (kind === 'opening' && ledger.some(entry => entry.kind === 'opening' && entry.productId === productId)) {
                        const error = new Error('Duplicate opening stock');
                        error.code = '23505';
                        error.constraint = 'one_stock_opening';
                        throw error;
                    }
                    const id = String(nextId++);
                    ledger.push({ id, entryDate, kind, change, reason, userId, productId });
                    return result([{ id }]);
                }
                if (sql.includes('JOIN stock_adjustments a')) {
                    return result(ledger.filter(entry => ledger.some(opening =>
                        opening.kind === 'opening' && opening.productId === entry.productId &&
                        entry.entryDate < opening.entryDate)));
                }
                if (sql.includes('WITH daily AS')) {
                    assert.match(sql, /PARTITION BY product_id/);
                    for (const productId of new Set(ledger.map(entry => entry.productId))) {
                        const daily = new Map();
                        for (const entry of ledger.filter(row => row.productId === productId)) {
                            daily.set(entry.entryDate, (daily.get(entry.entryDate) || 0) + entry.change);
                        }
                        let balance = 0;
                        for (const day of [...daily.keys()].sort()) {
                            balance += daily.get(day);
                            if (balance < 0) {
                                return result([{ entry_date: day }]);
                            }
                        }
                    }
                    return result();
                }
                throw new Error('Unexpected transaction SQL: ' + sql);
            },
            release() {
                released++;
            }
        };
    };

    pool.query = async (sql, params = []) => {
        calls.push({ sql, params });
        if (sql.includes('FROM product_current_stock')) {
            const productId = params[2] || '1';
            const selected = ledger.filter(row => row.productId === productId);
            return result([{
                available_bottles: String(selected.reduce((sum, row) => sum + row.change, 0)),
                produced: '0',
                rejected: '0',
                sold: '0',
                samples: '0',
                replacements: '0',
                damaged: '0',
                has_opening: selected.some(entry => entry.kind === 'opening')
            }]);
        }
        if (sql.includes('WITH entries AS')) {
            return result([{
                entry_type: 'production',
                recorded_by_name: 'Factory Worker',
                running_stock: '490'
            }]);
        }
        throw new Error('Unexpected query: ' + sql);
    };

    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        const role = req.get('x-test-role');
        if (role) {
            req.user = {
                id: '7',
                is_manager: role === 'manager',
                permissions: role === 'manager' ? [] : [role]
            };
        }
        req.session = { csrf: 'test-token' };
        next();
    });
    app.use('/api/stock', router);
    app.use((error, req, res, next) => {
        res.status(500).json({ error: 'Test server error' });
    });

    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port + '/api/stock';

    async function request(path, role, body, csrf = true) {
        const headers = {};
        if (role) {
            headers['x-test-role'] = role;
        }
        if (csrf) {
            headers['x-csrf-token'] = 'test-token';
        }
        const options = { headers };
        if (body) {
            headers['content-type'] = 'application/json';
            options.method = 'POST';
            options.body = JSON.stringify(body);
        }
        const response = await fetch(base + path, options);
        return { status: response.status, data: await response.json() };
    }

    try {
        assert.equal((await request('/summary?product_id=1')).status, 401);
        assert.equal((await request('/summary?product_id=1', 'delivery')).status, 403);
        assert.equal((await request('/summary?product_id=1', 'dashboard')).status, 403);
        assert.equal((await request('/dashboard-summary', 'delivery')).status, 403);
        assert.equal((await request('/dashboard-summary', 'stock')).status, 403);
        assert.equal((await request('/production', 'dashboard', production)).status, 403);
        assert.equal((await request('/adjustments', 'delivery', adjustment)).status, 403);
        assert.equal((await request('/history', 'customers')).status, 403);
        assert.equal((await request('/production', 'delivery', production)).status, 403);
        assert.equal((await request('/production', 'stock', production, false)).status, 403);
        assert.equal((await request('/production', 'stock', {
            ...production,
            rejected_qty: '501'
        })).status, 400);
        assert.equal(calls.length, 0);

        const opening = {
            ...adjustment,
            adjustment_date: '2020-01-01',
            kind: 'opening',
            direction: 'add',
            quantity: '100',
            reason: 'Opening count'
        };
        assert.equal((await request('/adjustments', 'manager', opening)).status, 201);
        assert.equal((await request('/adjustments', 'stock', opening)).status, 409);
        assert.equal((await request('/production', 'stock', production)).status, 201);
        assert.equal((await request('/adjustments', 'stock', adjustment)).status, 201);
        assert.equal((await request('/summary?product_id=1', 'stock')).data.available_bottles, '585');
        assert.equal((await request('/dashboard-summary', 'dashboard')).data.products[0].available_bottles, '585');
        assert.ok(ledger.every(entry => entry.userId === '7'));

        // Current stock would remain positive, but Jan 1 would be negative.
        const historical = { ...adjustment, adjustment_date: '2020-01-01', quantity: '101' };
        const rejected = await request('/adjustments', 'stock', historical);
        assert.equal(rejected.status, 409);
        assert.match(rejected.data.error, /2020-01-01/);
        assert.equal((await request('/adjustments', 'stock', {
            ...adjustment,
            quantity: '586'
        })).status, 409);
        assert.equal((await request('/production', 'stock', {
            ...production,
            production_date: '2019-12-31'
        })).status, 409);
        failWrite = true;
        assert.equal((await request('/production', 'stock', production)).status, 500);
        assert.equal((await request('/summary?product_id=1', 'manager')).data.available_bottles, '585');
        assert.equal(ledger.length, 3);
        failWrite = false;
        assert.equal((await request('/adjustments', 'stock', { ...opening, product_id: '2' })).status, 201);
        assert.equal((await request('/adjustments', 'stock', { ...adjustment, product_id: '2', quantity: '101' })).status, 409);
        assert.equal((await request('/summary?product_id=2', 'stock')).data.available_bottles, '100');
        assert.equal((await request('/summary?product_id=1', 'stock')).data.available_bottles, '585');
        assert.equal((await request('/history?product_id=1&month=2020-13', 'stock')).status, 400);
        const history = await request('/history?product_id=1&month=2020-01&page=2', 'stock');
        assert.equal(history.status, 200);
        assert.equal(history.data.page, 2);
        assert.equal(history.data.entries[0].recorded_by_name, 'Factory Worker');
        const historyCall = calls.find(call => call.sql.includes('WITH entries AS'));
        assert.deepEqual(historyCall.params, ['2020-01', 21, 20, '1']);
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
