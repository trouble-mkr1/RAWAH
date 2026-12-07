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
async function openPage(pagePath) {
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
                    user: { is_manager: true, full_name: 'Test Manager' },
                    permissions: [{ key: 'customers', label: 'Customers' }],
                    pages: [{ path: pagePath, label: 'Test page', allowed: true }]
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
