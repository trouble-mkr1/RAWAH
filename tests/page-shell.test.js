const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

function source(filename) {
    return fs.readFileSync(path.join(__dirname, '..', filename), 'utf8');
}

function makeNode(hidden = false) {
    return {
        hidden,
        value: '',
        children: [],
        textContent: '',
        className: '',
        classList: { add() {} },
        listeners: {},
        addEventListener(name, callback) {
            this.listeners[name] = callback;
        },
        setAttribute() {},
        append(...children) {
            this.children.push(...children);
        },
        replaceChildren() {
            this.children = [];
        }
    };
}

// Lightweight DOM simulation using IDs from the actual HTML template.
// Missing elements remain null, just as in the browser.
async function openPage(pagePath, permissions = null, loseFirstSave = false) {
    const html = source('server/views/app.html');
    const nodes = new Map();
    for (const match of html.matchAll(/<[^>]+\bid="([^"]+)"[^>]*>/g)) {
        assert.equal(nodes.has(match[1]), false, 'Duplicate ID: ' + match[1]);
        nodes.set(match[1], makeNode(/\bhidden\b/.test(match[0])));
    }

    const requests = [];
    const savedBodies = [];
    const storage = new Map();
    const sandbox = {
        URLSearchParams,
        crypto: webcrypto,
        sessionStorage: {
            getItem(key) { return storage.get(key) || null; },
            setItem(key, value) { storage.set(key, value); },
            removeItem(key) { storage.delete(key); }
        },
        location: {
            pathname: pagePath,
            replace(url) {
                throw new Error('Unexpected redirect: ' + url);
            }
        },
        document: {
            getElementById(id) {
                return nodes.get(id) || null;
            },
            createElement() {
                return makeNode();
            },
            createTextNode(text) {
                return text;
            },
            addEventListener() {}
        },
        async fetch(url, options = {}) {
            requests.push(url);
            let data;
            if (url === '/api/auth/me') {
                data = {
                    user: {
                        id: '7',
                        is_manager: permissions === null,
                        full_name: 'Test User',
                        permissions: permissions || []
                    },
                    permissions: [{ key: 'customers', label: 'Customers' }],
                    pages: [{ path: pagePath, label: 'Test page', allowed: true }]
                };
            } else if (url === '/api/stock/summary' ||
                url === '/api/stock/dashboard-summary') {
                data = {
                    available_bottles: '585',
                    produced: '500',
                    rejected: '10',
                    sold: '0',
                    samples: '0',
                    replacements: '0',
                    damaged: '5',
                    has_opening: true,
                    today: '2026-12-07',
                    month: '2026-12'
                };
            } else if (url.startsWith('/api/stock/history?')) {
                data = {
                    entries: [{
                        entry_type: 'production',
                        entry_date: '2026-12-07',
                        quantity_change: '490',
                        produced_qty: '500',
                        rejected_qty: '10',
                        recorded_by_name: 'Factory Worker',
                        running_stock: '590'
                    }],
                    page: 1,
                    has_more: false
                };
            } else if (url === '/api/delivery/options') {
                data = {
                    today: '2026-12-07',
                    available_bottles: '585',
                    can_assign: permissions === null,
                    agents: [{ id: '7', full_name: 'Test User' }]
                };
            } else if (url.startsWith('/api/delivery/shops?')) {
                data = {
                    shops: [{
                        id: '1',
                        shop_name: 'Test Shop',
                        phone: '12345',
                        address: 'Mangalore',
                        default_rate: '15.00',
                        is_active: true,
                        balance: '100.00'
                    }],
                    page: 1,
                    has_more: false
                };
            } else if (url === '/api/delivery' && options.method === 'POST') {
                savedBodies.push(JSON.parse(options.body));
                if (loseFirstSave && savedBodies.length === 1) {
                    throw new Error('Simulated lost connection after save');
                }
                data = {
                    delivery_id: '12',
                    payment_id: '23',
                    shop_name: 'Test Shop',
                    entry_date: '2026-12-07',
                    agent_name: 'Test User',
                    sold_qty: 30,
                    sample_qty: 2,
                    replacement_qty: 3,
                    sale_amount: '450.00',
                    payment_amount: '300.00',
                    payment_method: 'upi',
                    balance: '250.00',
                    available_bottles: '550',
                    replayed: loseFirstSave
                };
            } else if (url === '/api/users') {
                data = [];
            } else if (url.startsWith('/api/customers?')) {
                data = {
                    customers: [{
                        id: '1',
                        shop_name: 'Test Shop',
                        phone: '12345',
                        address: 'Mangalore',
                        default_rate: '15.00',
                        is_active: true,
                        balance: '100.00'
                    }],
                    page: 1,
                    has_more: false
                };
            } else {
                throw new Error('Unexpected API request: ' + url);
            }
            return { status: 200, ok: true, json: async () => data };
        }
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    for (const match of html.matchAll(/<script\b[^>]*src="(\/js\/[^"]+)"[^>]*>/g)) {
        vm.runInContext(source('public' + match[1]), sandbox);
    }
    await vm.runInContext('initialize()', sandbox);
    return { nodes, requests, savedBodies, storage };
}

test('Manage Users opens and loads the account list', async () => {
    const { nodes, requests } = await openPage('/users');
    assert.equal(nodes.get('users-section').hidden, false);
    assert.ok(requests.includes('/api/users'));
});

test('Customers opens and renders a pending active shop', async () => {
    const { nodes, requests } = await openPage('/customers');
    assert.equal(nodes.get('customers-section').hidden, false);
    assert.ok(requests.some(url => url.startsWith('/api/customers?')));
    assert.equal(nodes.get('customer-list-message').hidden, true);
    const card = nodes.get('customer-list').children[0];
    assert.equal(card.className, 'customer-card pending');
    assert.ok(card.children.some(node => node.textContent === '12345'));
    assert.ok(!card.children.some(node => node.textContent === 'Inactive shop'));
});


test('stock-only page loads production without exposing the dashboard', async () => {
    const { nodes, requests } = await openPage('/stock', ['stock']);
    assert.equal(nodes.get('dashboard-section').hidden, true);
    assert.equal(nodes.get('stock-section').hidden, false);
    assert.equal(nodes.get('stock-panel').hidden, false);
    assert.equal(nodes.get('business-panel').hidden, true);
    assert.equal(nodes.get('stock-available').textContent, '585 bottles');
    assert.equal(nodes.get('stock-saleable').textContent, '490');
    assert.equal(nodes.get('production-date').value, '2026-12-07');
    assert.equal(nodes.get('stock-opening-option').disabled, true);
    assert.equal(nodes.get('stock-history-list').children.length, 1);
    assert.ok(nodes.get('stock-history-list').children[0].children.some(
        node => node.textContent === 'Recorded by: Factory Worker'
    ));
    assert.ok(requests.includes('/api/stock/summary'));
    assert.ok(requests.some(url => url.startsWith('/api/stock/history?')));
});

test('business-only dashboard shows summary, not stock controls', async () => {
    const { nodes, requests } = await openPage('/dashboard', ['dashboard']);
    assert.equal(nodes.get('stock-panel').hidden, true);
    assert.equal(nodes.get('stock-section').hidden, true);
    assert.equal(nodes.get('business-panel').hidden, false);
    assert.equal(nodes.get('dashboard-stock-available').textContent, '585 bottles');
    assert.equal(nodes.get('dashboard-stock-link').hidden, true);
    assert.ok(requests.includes('/api/stock/dashboard-summary'));
    assert.ok(!requests.includes('/api/stock/summary'));
    assert.ok(!requests.some(url => url.startsWith('/api/stock/history?')));
});

test('manager dashboard has a stock link but does not load editing controls', async () => {
    const { nodes, requests } = await openPage('/dashboard');
    assert.equal(nodes.get('dashboard-stock-link').hidden, false);
    assert.equal(nodes.get('stock-section').hidden, true);
    assert.ok(requests.includes('/api/stock/dashboard-summary'));
    assert.ok(!requests.some(url => url.startsWith('/api/stock/history?')));
});

test('delivery page computes a sale, locks the agent and retries the same entry', async () => {
    const { nodes, requests, savedBodies, storage } =
        await openPage('/delivery', ['delivery'], true);
    assert.equal(nodes.get('delivery-section').hidden, false);
    assert.equal(nodes.get('stock-section').hidden, true);
    assert.equal(nodes.get('dashboard-section').hidden, true);
    assert.ok(!requests.some(url => url.startsWith('/api/stock/')));
    assert.ok(!requests.some(url => url.startsWith('/api/customers')));
    assert.equal(nodes.get('delivery-agent').disabled, true);
    nodes.get('delivery-shop-list').children[0].listeners.click();
    assert.equal(nodes.get('delivery-entry').hidden, false);
    assert.equal(nodes.get('delivery-date').value, '2026-12-07');
    assert.equal(nodes.get('delivery-rate').value, '15.00');
    nodes.get('delivery-sold').value = '29';
    nodes.get('sold-plus').listeners.click();
    nodes.get('delivery-samples').value = '2';
    nodes.get('delivery-replacements').value = '3';
    nodes.get('delivery-paid').value = '300';
    nodes.get('delivery-upi').checked = true;
    nodes.get('delivery-paid').listeners.input();
    assert.equal(nodes.get('delivery-total-qty').textContent, '35');
    assert.equal(nodes.get('delivery-sale-amount').textContent, '₹450.00');
    assert.equal(nodes.get('delivery-balance-after').textContent, 'Pending: ₹250.00');
    assert.equal(nodes.get('delivery-stock-after').textContent, '550');
    await nodes.get('delivery-form').listeners.submit({ preventDefault() {} });
    assert.equal(nodes.get('delivery-pending-panel').hidden, false);
    assert.equal(storage.size, 1);
    assert.equal(savedBodies.length, 1);
    await nodes.get('delivery-retry').listeners.click();
    assert.equal(savedBodies.length, 2);
    assert.deepEqual(savedBodies[0], savedBodies[1]);
    assert.equal(savedBodies[0].agent_id, '7');
    assert.equal(savedBodies[0].payment_method, 'upi');
    assert.equal(storage.size, 0);
    assert.equal(nodes.get('delivery-pending-panel').hidden, true);
    assert.equal(nodes.get('delivery-result').hidden, false);
    assert.ok(nodes.get('delivery-result-details').children.some(
        item => item.textContent === 'Delivery #12'
    ));
});
