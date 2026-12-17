const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const pool = require('../server/db');
const router = require('../server/routes/customers');
const {
    moneyValue,
    validDate,
    customerFields,
    validId,
    pageNumber,
    validMonth
} = require('../server/customer-validation');

const shop = {
    shop_name: ' Test Shop ',
    phone: '',
    address: ' Mangalore ',
    default_rate: '15.5',
    opening_balance: '850.25',
    opening_date: '2026-11-01'
};

test('customer money is normalized without floating point rounding', () => {
    assert.equal(moneyValue('0012.5'), '12.50');
    assert.equal(moneyValue('9999999999.99'), '9999999999.99');
    assert.equal(moneyValue('-0.00', true), '0.00');
    assert.equal(moneyValue('-12.35', true), '-12.35');
    for (const bad of [12, '-12', '1e2', '1.001', '10000000000', '', 'NaN']) {
        assert.equal(moneyValue(bad), null);
    }
});

test('customer fields require a valid name and positive rate when supplied', () => {
    assert.deepEqual(customerFields(shop), {
        name: 'Test Shop',
        phone: null,
        address: 'Mangalore',
        rate: '15.50'
    });
    assert.equal(customerFields({ ...shop, default_rate: '' }).rate, null);
    for (const fields of [
        { shop_name: '  ' },
        { default_rate: '0' },
        { default_rate: '1.234' },
        { phone: 123 },
        { address: 'a'.repeat(501) }
    ]) {
        assert.equal(customerFields({ ...shop, ...fields }), null);
    }
});

test('dates, IDs and page parameters reject invalid values', () => {
    const today = '2026-12-06';
    assert.ok(validDate('2024-02-29', today));
    assert.ok(validDate(today, today));
    for (const bad of ['2026-02-30', '2026-12-07', '2026-1-01', '0000-01-01']) {
        assert.equal(validDate(bad, today), false);
    }
    assert.ok(validId('1'));
    assert.equal(validId('0'), false);
    assert.equal(validId('1;DROP'), false);
    assert.equal(pageNumber(undefined), 1);
    assert.equal(pageNumber('2'), 2);
    assert.equal(pageNumber('0'), null);
    assert.equal(pageNumber(['1']), null);
    assert.ok(validMonth('2026-11'));
    assert.equal(validMonth('2026-13'), false);
});

// Real HTTP calls to the customer router with an injected test user/session.
// PostgreSQL is simulated: these tests verify route behavior and parameters.
test('customer routes enforce permissions and preserve ledger records', async () => {
    const originalConnect = pool.connect;
    const originalQuery = pool.query;
    const queries = [];
    let failOpening = false;
    let released = 0;

    pool.connect = async () => ({
        async query(sql, params = []) {
            queries.push({ sql, params });
            if (sql.includes('INSERT INTO customers')) {
                return { rows: [{ id: '42' }], rowCount: 1 };
            }
            if (sql.includes('INSERT INTO account_adjustments') && failOpening) {
                throw new Error('Simulated opening balance failure');
            }
            return { rows: [], rowCount: 0 };
        },
        release() {
            released++;
        }
    });

    const customer = {
        id: '42',
        shop_name: 'Test Shop',
        default_rate: '15.50',
        balance: '850.25',
        is_active: true
    };

    pool.query = async (sql, params = []) => {
        queries.push({ sql, params });
        if (sql.includes('WITH entries AS')) {
            return {
                rows: [{
                    entry_type: 'adjustment',
                    running_balance: '850.25'
                }],
                rowCount: 1
            };
        }
        if (sql.includes('SELECT id FROM customers')) {
            return params[0] === '42'
                ? { rows: [{ id: '42' }], rowCount: 1 }
                : { rows: [], rowCount: 0 };
        }
        if (sql.includes('UPDATE customers')) {
            return params[5] === '42'
                ? { rows: [{ id: '42' }], rowCount: 1 }
                : { rows: [], rowCount: 0 };
        }
        if (sql.includes('JOIN customer_balances')) {
            return { rows: [customer], rowCount: 1 };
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
                permissions: [role]
            };
        }
        req.session = { csrf: 'test-token' };
        next();
    });
    app.use('/api/customers', router);
    app.use((error, req, res, next) => {
        res.status(500).json({ error: 'Test request failed.' });
    });

    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port + '/api/customers';

    function request(path = '', options = {}) {
        const headers = { 'Content-Type': 'application/json' };
        if (options.role !== null) {
            headers['x-test-role'] = options.role || 'customers';
        }
        if (options.csrf !== false) {
            headers['x-csrf-token'] = 'test-token';
        }
        return fetch(base + path, {
            method: options.method || 'GET',
            headers,
            body: options.body ? JSON.stringify(options.body) : undefined
        });
    }

    try {
        assert.equal((await request('', { role: null })).status, 401);
        assert.equal((await request('', { role: 'delivery' })).status, 403);
        assert.equal((await request('/42/history', { role: 'stock' })).status, 403);
        assert.equal((await request('', { method: 'POST', body: shop, csrf: false })).status, 403);
        assert.equal((await request('', { method: 'POST', body: shop, role: 'delivery' })).status, 403);
        assert.equal(queries.length, 0);

        const invalid = await request('', {
            method: 'POST',
            body: { ...shop, default_rate: '0' }
        });
        assert.equal(invalid.status, 400);
        assert.equal(queries.length, 0);

        const created = await request('', { method: 'POST', body: shop });
        assert.equal(created.status, 201);
        assert.deepEqual(await created.json(), { id: '42' });
        assert.equal(queries[0].sql, 'BEGIN');
        assert.deepEqual(queries[1].params, ['Test Shop', null, 'Mangalore', '15.50', '7']);
        assert.deepEqual(queries[2].params, [
            '42', '2026-11-01', '850.25', 'Opening balance from previous records', '7'
        ]);
        assert.equal(queries[3].sql, 'COMMIT');
        assert.equal(released, 1);

        queries.length = 0;
        failOpening = true;
        const failed = await request('', { method: 'POST', body: shop });
        assert.equal(failed.status, 500);
        assert.equal(queries.at(-1).sql, 'ROLLBACK');
        assert.equal(released, 2);
        failOpening = false;

        queries.length = 0;
        const zero = await request('', {
            method: 'POST',
            body: { ...shop, opening_balance: '0' }
        });
        assert.equal(zero.status, 201);
        assert.equal(queries.length, 3);
        assert.equal(queries.at(-1).sql, 'COMMIT');

        const list = await request('?filter=pending&search=Test&page=2', { role: 'manager' });
        assert.equal(list.status, 200);
        assert.equal((await list.json()).customers[0].balance, '850.25');
        assert.deepEqual(queries.at(-1).params, ['Test', 'pending', 31, 30]);
        assert.equal((await request('?page=0')).status, 400);
        assert.equal((await request('/abc')).status, 400);
        assert.equal((await request('/42')).status, 200);

        const update = await request('/42', {
            method: 'PATCH',
            body: {
                shop_name: 'Updated Shop',
                default_rate: '16',
                is_active: false
            }
        });
        assert.equal(update.status, 200);
        assert.deepEqual(queries.at(-1).params, ['Updated Shop', null, null, '16.00', false, '42', true]);
        const detailsOnly = await request('/42', {
            method: 'PATCH',
            body: { shop_name: 'Updated Shop', is_active: true }
        });
        assert.equal(detailsOnly.status, 200);
        assert.deepEqual(queries.at(-1).params,
            ['Updated Shop', null, null, null, true, '42', false]);
        assert.match(queries.at(-1).sql, /ELSE default_rate END/);
        const badUpdate = await request('/42', {
            method: 'PATCH',
            body: { ...shop, is_active: true }
        });
        assert.equal(badUpdate.status, 400);

        const history = await request('/42/history?month=2026-11&page=2');
        assert.equal(history.status, 200);
        assert.equal((await history.json()).entries[0].running_balance, '850.25');
        assert.deepEqual(queries.at(-1).params, ['42', '2026-11', 31, 30]);
        assert.ok(queries.at(-1).sql.indexOf('sum(change_amount) OVER') <
            queries.at(-1).sql.indexOf('WHERE ($2'));
        assert.equal((await request('/99/history')).status, 404);
        assert.equal((await request('/42/history?month=2026-13')).status, 400);
    } finally {
        await new Promise(resolve => server.close(resolve));
        pool.connect = originalConnect;
        pool.query = originalQuery;
    }
});
