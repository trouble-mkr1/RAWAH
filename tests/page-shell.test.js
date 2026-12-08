const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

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
        addEventListener() {},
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
async function openPage(pagePath, permissions = null) {
    const html = source('server/views/app.html');
    const nodes = new Map();
    for (const match of html.matchAll(/<[^>]+\bid="([^"]+)"[^>]*>/g)) {
        assert.equal(nodes.has(match[1]), false, 'Duplicate ID: ' + match[1]);
        nodes.set(match[1], makeNode(/\bhidden\b/.test(match[0])));
    }

    const requests = [];
    const sandbox = {
        URLSearchParams,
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
        async fetch(url) {
            requests.push(url);
            let data;
            if (url === '/api/auth/me') {
                data = {
                    user: {
                        is_manager: permissions === null,
                        full_name: 'Test User',
                        permissions: permissions || []
                    },
                    permissions: [{ key: 'customers', label: 'Customers' }],
                    pages: [{ path: pagePath, label: 'Test page', allowed: true }]
                };
            } else if (url === '/api/stock/summary') {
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
    return { nodes, requests };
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


test('stock-only dashboard loads production and stock without business overview', async () => {
    const { nodes, requests } = await openPage('/dashboard', ['stock']);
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

test('business-only dashboard never requests stock data', async () => {
    const { nodes, requests } = await openPage('/dashboard', ['dashboard']);
    assert.equal(nodes.get('stock-panel').hidden, true);
    assert.equal(nodes.get('business-panel').hidden, false);
    assert.ok(!requests.some(url => url.startsWith('/api/stock/')));
});
