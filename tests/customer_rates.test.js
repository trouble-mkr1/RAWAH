const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const pool = require('../server/db');
const router = require('../server/routes/customer_rates_backend');

// Actual HTTP requests, with only database queries simulated.
test('customer product rates require customer access, CSRF and valid decimal prices', async () => {
    const originalQuery = pool.query;
    const calls = [];
    let grape = '15.00';
    let watermelon = null;
    pool.query = async (sql, params) => {
        calls.push({ sql, params });
        let rows;
        if (sql.includes('FROM customer_product_prices')) {
            rows = params[0] === '1' ? [
                { id: '1', legacy_grape: true, rate: grape },
                { id: '2', legacy_grape: false, rate: watermelon }
            ] : [];
        } else if (sql.includes('SELECT legacy_grape')) {
            rows = ['1', '2'].includes(params[0]) ? [{ legacy_grape: params[0] === '1' }] : [];
        } else if (sql.includes('UPDATE customers')) {
            grape = params[0];
            rows = [{ id: params[1] }];
        } else if (sql.includes('INSERT INTO customer_product_rates')) {
            watermelon = params[2];
            rows = [];
        } else {
            throw new Error('Unexpected query: ' + sql);
        }
        return { rows, rowCount: rows.length };
    };
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        const role = req.get('x-role');
        if (role) {
            req.user = { id: '7', is_manager: false, permissions: [role] };
        }
        req.session = { csrf: 'rates-token' };
        next();
    });
    app.use('/rates', router);
    app.use((error, req, res, next) => res.status(500).json({ error: error.message }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port + '/rates';

    async function request(path, role, rate, csrf = true) {
        const headers = { 'x-role': role, 'Content-Type': 'application/json' };
        if (csrf) {
            headers['X-CSRF-Token'] = 'rates-token';
        }
        const response = await fetch(base + path, {
            method: rate === undefined ? 'GET' : 'PUT',
            headers,
            ...(rate === undefined ? {} : { body: JSON.stringify({ rate }) })
        });
        return { status: response.status, data: await response.json() };
    }

    try {
        assert.equal((await request('/1', 'delivery')).status, 403);
        assert.equal((await request('/1/2', 'delivery', '12')).status, 403);
        assert.equal((await request('/1/2', 'customers', '12', false)).status, 403);
        assert.equal((await request('/1/2', 'customers', '0')).status, 400);
        assert.equal(calls.length, 0);
        assert.equal((await request('/1', 'customers')).data.products[1].rate, null);
        assert.equal((await request('/1/2', 'customers', '12.50')).status, 200);
        assert.equal((await request('/1', 'customers')).data.products[1].rate, '12.50');
        assert.equal(grape, '15.00');
        assert.equal((await request('/1/1', 'customers', '14')).status, 200);
        assert.equal(grape, '14.00');
        assert.equal(watermelon, '12.50');
        assert.equal((await request('/1/999', 'customers', '12')).status, 404);
        assert.equal((await request('/999', 'customers')).status, 404);
    } finally {
        await new Promise(resolve => server.close(resolve));
        pool.query = originalQuery;
    }
});
