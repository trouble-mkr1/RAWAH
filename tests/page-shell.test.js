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
        querySelector() {
            return makeNode();
        },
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
    for (const match of html.matchAll(/<[^>]+\sid\s*=\s*"([^"]+)"[^>]*>/g)) {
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
            } else if (url === '/api/stock/products') {
                data = { products: [{ product_id: '1', name: 'Grape Juice', bottle_ml: 220 },
                    { product_id: '2', name: 'Watermelon Juice', bottle_ml: 220 }] };
            } else if (url.startsWith('/api/stock/summary?') ||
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
                if (url === '/api/stock/dashboard-summary') {
                    data.products = [{ ...data, product_id: '1', name: 'Grape Juice', bottle_ml: 220 }];
                }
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
                    products: [{ product_id: '1', name: 'Grape Juice', bottle_ml: 220, available_bottles: '585' },
                        { product_id: '2', name: 'Watermelon Juice', bottle_ml: 220, available_bottles: '20' }],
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
                        rates: { '1': '15.00', '2': '12.00' },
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
                    delivery_id: savedBodies.at(-1).items.length ? '12' : null,
                    payment_id: '23',
                    shop_name: 'Test Shop',
                    entry_date: '2026-12-07',
                    agent_name: 'Test User',
                    items: savedBodies.at(-1).items.length ? [{ name: 'Grape Juice',
                        bottle_ml: 220, sold_qty: 30, sample_qty: 2, replacement_qty: 3 }] : [],
                    sale_amount: savedBodies.at(-1).items.length ? '450.00' : '0.00',
                    payment_amount: savedBodies.at(-1).items.length ? '300.00' : '50.00',
                    payment_method: savedBodies.at(-1).payment_method,
                    balance: savedBodies.at(-1).items.length ? '250.00' : '50.00',
                    available_bottles: '550',
                    replayed: loseFirstSave
                };
            } else if (url.startsWith('/api/billing?')) {
                data = { page: 1, has_more: false, bills: [{
                    id: '42', bill_number: 'RW-2026-000042', delivery_date: '2026-12-01',
                    shop_name_snapshot: 'Test Shop', address_snapshot: 'Mangalore',
                    delivered_by_snapshot: 'Test User', product_count: 2,
                    total_bottles: '55', sale_amount: '690.00'
                }] };
            } else if (url === '/api/product-catalog/1' && options.method === 'PATCH') {
                savedBodies.push(JSON.parse(options.body));
                data = { id: '1' };
            } else if (url === '/api/product-catalog') {
                data = {
                    products: [{
                        id: '1',
                        name: 'Grape Juice',
                        bottle_ml: 220,
                        legacy_grape: true,
                        materials: [
                            { id: '1', name: 'Grapes', is_active: true, is_extra: false },
                            { id: '2', name: 'Extra', is_active: true, is_extra: true }
                        ]
                    }]
                };
            } else if (url === '/api/production-expenses' && options.method === 'POST') {
                savedBodies.push(JSON.parse(options.body));
                data = { id: '11' };
            } else if (url.startsWith('/api/production-expenses?')) {
                data = { totals: { total: '1000.00', ordinary: '1000.00', equipment: '0' },
                    page: 1, has_more: false, entries: [{ category: 'electricity',
                        amount: '1000.00', expense_date: '2026-12-01', recorded_by_name: 'Test User' }] };
            } else if (url === '/api/operating-expenses/employees') {
                data = { employees: [{ id: '3', full_name: 'Worker', is_active: true }] };
            } else if (url === '/api/operating-expenses' && options.method === 'POST') {
                savedBodies.push(JSON.parse(options.body));
                data = { id: '12' };
            } else if (url.startsWith('/api/operating-expenses?')) {
                data = { totals: { total: '2000', salary: '2000', rent: '0', food: '0' },
                    salaries: [{ full_name: 'Worker', amount: '2000' }],
                    page: 1, has_more: false, entries: [] };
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
                        rates: { '1': '15.00', '2': '12.00' },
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
    for (const match of html.matchAll(/<script\b[^>]*\ssrc\s*=\s*"(\/js\/[^"]+)"[^>]*>/g)) {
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
    assert.ok(requests.includes('/api/stock/summary?product_id=1'));
    assert.ok(requests.some(url => url.startsWith('/api/stock/history?')));
});

test('business-only dashboard shows summary, not stock controls', async () => {
    const { nodes, requests } = await openPage('/dashboard', ['dashboard']);
    assert.equal(nodes.get('stock-panel').hidden, true);
    assert.equal(nodes.get('stock-section').hidden, true);
    assert.equal(nodes.get('business-panel').hidden, false);
    assert.equal(nodes.get('dashboard-product-stocks').children[0].children[1].textContent, '585 bottles');
    assert.equal(nodes.get('dashboard-stock-link').hidden, true);
    assert.ok(requests.includes('/api/stock/dashboard-summary'));
    assert.ok(!requests.includes('/api/stock/summary?product_id=1'));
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
    assert.equal(nodes.get('delivery-product-cards').children.length, 0);
    nodes.get('delivery-add-product').listeners.click();
    const card = nodes.get('delivery-product-cards').children[0];
    const select = card.children[1];
    select.value = '1';
    select.listeners.change();
    assert.equal(card.children[3].value, '15.00');
    const sold = card.children[4].children[1];
    sold.children[1].value = '29';
    sold.children[2].listeners.click();
    card.children[5].children[1].children[1].value = '2';
    card.children[6].children[1].children[1].value = '3';
    nodes.get('delivery-paid').value = '300';
    nodes.get('delivery-upi').checked = true;
    nodes.get('delivery-paid').listeners.input();
    assert.equal(nodes.get('delivery-total-qty').textContent, '35');
    assert.equal(nodes.get('delivery-sale-amount').textContent, '₹450.00');
    assert.equal(nodes.get('delivery-balance-after').textContent, 'Pending: ₹250.00');
    assert.equal(nodes.get('delivery-product-summary').children[0].children[1].textContent, '585 stock · 35 out · 550 left');
    await nodes.get('delivery-form').listeners.submit({ preventDefault() {} });
    assert.equal(nodes.get('delivery-pending-panel').hidden, false);
    assert.equal(storage.size, 1);
    assert.equal(savedBodies.length, 1);
    await nodes.get('delivery-retry').listeners.click();
    assert.equal(savedBodies.length, 2);
    assert.deepEqual(savedBodies[0], savedBodies[1]);
    assert.equal(savedBodies[0].agent_id, '7');
    assert.equal(savedBodies[0].items[0].product_id, '1');
    assert.equal(savedBodies[0].payment_method, 'upi');
    assert.equal(storage.size, 0);
    assert.equal(nodes.get('delivery-pending-panel').hidden, true);
    assert.equal(nodes.get('delivery-result').hidden, false);
    assert.ok(nodes.get('delivery-result-details').children.some(
        item => item.textContent === 'Delivery #12'
    ));
    assert.ok(nodes.get('delivery-result-details').children.some(
        item => item.href === '/bill/12'
    ));
});

test('floating menu opens and closes without changing the page', async () => {
    const { nodes } = await openPage('/dashboard');
    const menu = nodes.get('navigation');
    const backdrop = nodes.get('menu-backdrop');
    assert.equal(menu.hidden, true);
    assert.equal(backdrop.hidden, true);
    nodes.get('menu-toggle').listeners.click();
    assert.equal(menu.hidden, false);
    assert.equal(backdrop.hidden, false);
    backdrop.listeners.click();
    assert.equal(menu.hidden, true);
    assert.equal(backdrop.hidden, true);
    assert.equal(nodes.get('dashboard-section').hidden, false);
});

test('production cost opens the product catalog and displays materials', async () => {
    const { nodes, requests } = await openPage('/production-cost', ['production_cost']);
    assert.equal(nodes.get('product-catalog-section').hidden, false);
    assert.ok(requests.includes('/api/product-catalog'));
    const card = nodes.get('product-cards').children[0];
    assert.equal(card.children[0].textContent, 'Grape Juice');
    assert.equal(card.children[1].textContent, '220 ml · Existing product');
    const materials = card.children.find(child =>
        child.children?.[0]?.textContent === 'Manage production materials');
    assert.ok(materials.children.some(
        item => item.children?.[0]?.textContent === 'Grapes'
    ));
    assert.ok(card.children.some(child =>
        child.children?.[0]?.textContent === 'Edit product details'));
});


test('payment-only visit starts with no products and submits an empty item array', async () => {
    const { nodes, savedBodies } = await openPage('/delivery', ['delivery']);
    nodes.get('delivery-shop-list').children[0].listeners.click();
    assert.equal(nodes.get('delivery-product-cards').children.length, 0);
    nodes.get('delivery-paid').value = '50';
    nodes.get('delivery-paid').listeners.input();
    assert.equal(nodes.get('delivery-sale-amount').textContent, '₹0.00');
    assert.equal(nodes.get('delivery-balance-after').textContent, 'Pending: ₹50.00');
    await nodes.get('delivery-form').listeners.submit({ preventDefault() {} });
    assert.deepEqual(savedBodies[0].items, []);
    assert.equal(savedBodies[0].payment_amount, '50');
    assert.ok(!nodes.get('delivery-result-details').children.some(item => item.href));
    assert.ok(nodes.get('delivery-result-details').children.some(
        item => item.textContent === 'Payment-only entry. No goods bill created.'
    ));
});


test('production cost records shared utilities and product materials separately', async () => {
    const { nodes, savedBodies, requests } = await openPage('/production-cost', ['production_cost']);
    assert.ok(requests.some(url => url.startsWith('/api/production-expenses?')));
    const sharedForm = nodes.get('shared-expense-form').children[0].children[1];
    assert.equal(sharedForm.children[0].children[0].value, 'electricity');
    sharedForm.children[2].children[0].value = '1000.00';
    await sharedForm.listeners.submit({ preventDefault() {} });
    assert.equal(savedBodies[0].scope, 'shared');
    assert.equal(savedBodies[0].category, 'electricity');
    assert.equal(savedBodies[0].amount, '1000.00');
    const card = nodes.get('product-cards').children[0];
    const productForm = card.children.find(child =>
        child.children?.[0]?.textContent === '+ Record expense').children[1];
    productForm.children[2].children[0].value = '50.00';
    await productForm.listeners.submit({ preventDefault() {} });
    assert.equal(savedBodies[1].scope, 'product');
    assert.equal(savedBodies[1].product_id, '1');
    assert.equal(savedBodies[1].material_id, '1');
    assert.equal(nodes.get('production-expense-filter').value, '1');
});

test('operating expense page saves salary and rent with correct employee rules', async () => {
    const { nodes, savedBodies } = await openPage('/salary-expenses', ['salary_expenses']);
    assert.equal(nodes.get('operating-expense-section').hidden, false);
    assert.equal(nodes.get('product-catalog-section').hidden, true);
    const form = nodes.get('operating-expense-form');
    form.children[1].children[0].value = '3';
    form.children[3].children[0].value = '2000';
    await form.listeners.submit({ preventDefault() {} });
    assert.equal(savedBodies[0].category, 'salary');
    assert.equal(savedBodies[0].employee_id, '3');
    form.children[0].children[0].value = 'rent';
    form.children[0].children[0].listeners.change();
    assert.equal(form.children[1].hidden, true);
    form.children[3].children[0].value = '3000';
    await form.listeners.submit({ preventDefault() {} });
    assert.equal(savedBodies[1].category, 'rent');
    assert.equal(savedBodies[1].employee_id, null);
});


test('billing page lists saved visits with the original bill links', async () => {
    const { nodes, requests } = await openPage('/billing', ['billing']);
    assert.equal(nodes.get('billing-section').hidden, false);
    assert.ok(requests.some(url => url.startsWith('/api/billing?month=')));
    const card = nodes.get('billing-list').children[0];
    assert.ok(card.children.some(item => item.textContent === '₹690.00'));
    assert.ok(card.children.some(item => item.href === '/bill/42'));
    assert.equal(nodes.get('billing-next').disabled, true);
});


test('product details editor sends only name and bottle size', async () => {
    const { nodes, savedBodies } = await openPage('/production-cost', ['production_cost']);
    const card = nodes.get('product-cards').children[0];
    const details = card.children.find(child =>
        child.children?.[0]?.textContent === 'Edit product details');
    const form = details.children[1];
    form.children[0].children[0].value = 'Fresh Grape Juice';
    form.children[1].children[0].value = '200';
    await form.listeners.submit({ preventDefault() {} });
    assert.deepEqual(savedBodies[0], { name: 'Fresh Grape Juice', bottle_ml: '200' });
});
