const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const pool = require('../server/db');
const router = require('../server/routes/billing_backend');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const anchor = {
    visit_id: '42', delivery_date: '2026-12-01',
    shop_name_snapshot: 'Original Shop', address_snapshot: 'Old Address',
    delivered_by_snapshot: 'Original Agent', total_amount: '690.00',
    total_bottles: '55'
};
const lines = [
    { ...anchor, line_id: '42', product_name_snapshot: 'Grape Juice',
        bottle_ml_snapshot: 220, sold_qty: 30, sample_qty: 2,
        replacement_qty: 1, rate: '15.00', sale_amount: '450.00' },
    { ...anchor, line_id: '43', product_name_snapshot: 'Watermelon Juice',
        bottle_ml_snapshot: 220, sold_qty: 20, sample_qty: 2,
        replacement_qty: 0, rate: '12.00', sale_amount: '240.00' }
];

test('billing lists one visit and uses historical snapshots with exact totals', async () => {
    const originalQuery = pool.query;
    const calls = [];
    pool.query = async (sql, params) => {
        calls.push({ sql, params });
        let rows;
        if (sql.includes('WITH selected AS')) {
            assert.match(sql, /d\.id = d\.visit_id/);
            assert.match(sql, /JOIN deliveries l ON l\.visit_id = s\.id/);
            assert.doesNotMatch(sql, /JOIN payments/);
            rows = [{
                id: '42', delivery_date: '2026-12-01',
                shop_name_snapshot: 'Original Shop', address_snapshot: 'Old Address',
                delivered_by_snapshot: 'Original Agent', sale_amount: '690.00',
                total_bottles: '55', product_count: 2
            }];
        } else {
            assert.match(sql, /a\.visit_id = a\.id/);
            assert.match(sql, /\$2::boolean OR a\.delivered_by = \$3 OR a\.recorded_by = \$3/);
            assert.doesNotMatch(sql, /JOIN (customers|products|payments)/);
            rows = params[0] === '42' && (params[1] || params[2] === '7') ? lines : [];
        }
        return { rows, rowCount: rows.length };
    };
    const app = express();
    app.use((req, res, next) => {
        const role = req.get('x-role');
        if (role) {
            req.user = {
                id: req.get('x-user') || '7',
                is_manager: role === 'manager', permissions: [role]
            };
        }
        next();
    });
    app.use('/billing', router);
    app.use((error, req, res, next) => {
        res.status(500).json({ error: error.message });
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port + '/billing';

    async function get(url, role, id = '7') {
        const headers = role ? { 'x-role': role, 'x-user': id } : {};
        const response = await fetch(base + url, { headers });
        return { status: response.status, data: await response.json() };
    }

    try {
        assert.equal((await get('')).status, 401);
        assert.equal((await get('/42')).status, 401);
        assert.equal((await get('', 'delivery')).status, 403);
        assert.equal((await get('/42', 'stock')).status, 403);
        assert.equal((await get('/0', 'billing')).status, 400);
        assert.equal((await get('?month=2026-13', 'billing')).status, 400);
        assert.equal((await get('?month=2026-12&page=0', 'billing')).status, 400);
        assert.equal(calls.length, 0);

        const list = await get('?month=2026-12&search=Original&page=2', 'billing');
        assert.equal(list.status, 200);
        assert.equal(list.data.bills.length, 1);
        assert.equal(list.data.bills[0].bill_number, 'RW-2026-000042');
        assert.equal(list.data.bills[0].sale_amount, '690.00');
        assert.deepEqual(calls[0].params, ['2026-12', 'Original', 21, 20]);
        assert.equal((await get('', 'manager')).status, 200);
        assert.deepEqual(calls[1].params, ['', '', 21, 0]);

        const bill = await get('/42', 'billing', '99');
        assert.equal(bill.status, 200);
        assert.equal(bill.data.shop_name, 'Original Shop');
        assert.equal(bill.data.address, 'Old Address');
        assert.equal(bill.data.delivered_by, 'Original Agent');
        assert.equal(bill.data.total_amount, '690.00');
        assert.equal(bill.data.items.length, 2);
        assert.equal(bill.data.items[1].product_name, 'Watermelon Juice');
        assert.equal(bill.data.items[1].rate, '12.00');
        assert.equal(bill.data.can_list, true);
        assert.equal(Object.hasOwn(bill.data, 'balance'), false);
        assert.equal(Object.hasOwn(bill.data, 'payment_amount'), false);
        assert.equal((await get('/43', 'billing')).status, 404);
        assert.equal((await get('/999', 'billing')).status, 404);
        const own = await get('/42', 'delivery');
        assert.equal(own.status, 200);
        assert.equal(own.data.can_list, false);
        assert.equal((await get('/42', 'delivery', '99')).status, 404);
        assert.equal((await get('/42', 'manager', '99')).status, 200);
    } finally {
        await new Promise(resolve => server.close(resolve));
        pool.query = originalQuery;
    }
});

function source(filename) {
    return fs.readFileSync(path.join(__dirname, '..', filename), 'utf8');
}

test('printable bill renders all product lines without charging samples or replacements', async () => {
    function element() {
        return {
            children: [], textContent: '', hidden: false, listeners: {},
            append(...items) { this.children.push(...items); },
            replaceChildren() { this.children = []; },
            addEventListener(name, fn) { this.listeners[name] = fn; }
        };
    }
    const nodes = new Map();
    const html = source('server/views/bill.html');
    for (const match of html.matchAll(/\sid\s*=\s*"([^"]+)"/g)) {
        nodes.set(match[1], element());
    }
    let start;
    let prints = 0;
    const sandbox = {
        location: { pathname: '/bill/42' },
        document: {
            getElementById: id => nodes.get(id) || null,
            createElement: element,
            addEventListener(name, fn) { start = fn; }
        },
        print() { prints += 1; },
        async fetch(url) {
            assert.equal(url, '/api/billing/42');
            return { status: 200, ok: true, json: async () => ({
                id: '42', bill_number: 'RW-2026-000042',
                delivery_date: '2026-12-01', shop_name: 'Original Shop',
                address: 'Old Address', delivered_by: 'Original Agent',
                total_bottles: '55', total_amount: '690.00', can_list: false,
                items: lines.map(line => ({ ...line,
                    product_name: line.product_name_snapshot,
                    bottle_ml: line.bottle_ml_snapshot }))
            }) };
        }
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    for (const match of html.matchAll(/<script\b[^>]*\ssrc\s*=\s*"(\/js\/[^"]+)"/g)) {
        vm.runInContext(source('public' + match[1]), sandbox);
    }
    await start();
    assert.equal(nodes.get('bill-document').hidden, false);
    assert.equal(nodes.get('bill-total-amount').textContent, '₹690.00');
    assert.equal(nodes.get('bill-total-bottles').textContent, '55');
    assert.equal(nodes.get('bill-back').href, '/delivery');
    const rows = nodes.get('bill-items').children;
    assert.equal(rows.length, 8);
    assert.equal(rows[0].children[0].textContent, 'Grape Juice · 220 ml');
    assert.equal(rows[1].children[3].textContent, '₹450.00');
    assert.equal(rows[2].children[3].textContent, '₹0.00');
    assert.equal(rows[3].children[2].textContent, '₹0.00');
    assert.equal(rows[4].children[0].textContent, 'Watermelon Juice · 220 ml');
    assert.equal(rows[5].children[3].textContent, '₹240.00');
    assert.equal(nodes.get('bill-print').disabled, false);
    nodes.get('bill-print').listeners.click();
    assert.equal(prints, 1);
    assert.equal(sandbox.RawahBillingFormat.money('9999999999999999.99'),
        '₹9,99,99,99,99,99,99,999.99');
});
