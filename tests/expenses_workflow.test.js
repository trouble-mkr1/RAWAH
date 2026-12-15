const test = require('node:test');
const assert = require('node:assert/strict');
const {
    productionExpenseFields,
    operatingExpenseFields,
    employeeName,
    historyFields
} = require('../server/expense_validation');
const { materialName, productFields } = require('../server/product_catalog_validation');

const shared = {
    scope: 'shared', category: 'electricity', expense_date: '2026-12-01',
    amount: '1000.5', quantity_description: '', remarks: '', is_equipment: false
};
const product = {
    scope: 'product', product_id: '2', material_id: '20',
    expense_date: '2026-12-01', amount: '500.25',
    quantity_description: '20 kg', remarks: '', is_equipment: false
};
const salary = {
    category: 'salary', employee_id: '3', expense_date: '2026-12-01',
    amount: '2000', remarks: 'Part payment'
};

test('production expenses keep exact amounts and separate product from shared costs', () => {
    assert.equal(productionExpenseFields(shared).amount, '1000.50');
    assert.equal(productionExpenseFields(shared).productId, null);
    assert.equal(productionExpenseFields(product).productId, '2');
    assert.equal(productionExpenseFields(product).amount, '500.25');
    for (const invalid of [
        { amount: '0' }, { amount: '-1' }, { amount: '1.001' },
        { amount: 5 }, { expense_date: '2026-02-30' },
        { expense_date: '9999-01-01' }, { product_id: '1' },
        { category: 'grapes' }, { is_equipment: true },
        { category: 'extra', remarks: ' ' }, { remarks: 12 }
    ]) {
        assert.equal(productionExpenseFields({ ...shared, ...invalid }), null);
    }
    assert.equal(productionExpenseFields({
        ...shared, category: 'extra', remarks: 'Sealing machine', is_equipment: true
    }).equipment, true);
    assert.equal(productionExpenseFields({ ...product, material_id: '0' }), null);
    assert.equal(productionExpenseFields({ ...product, category: 'water' }), null);
});

test('shared utility names cannot be added to products again', () => {
    for (const name of ['Water', '  GAS  ', 'electricity', 'Extra']) {
        assert.equal(materialName(name), null);
        assert.equal(productFields({
            name: 'Test juice', bottle_ml: '220', materials: [name]
        }), null);
    }
    assert.equal(materialName('Watermelon'), 'Watermelon');
    assert.equal(materialName('Sugar'), 'Sugar');
});

test('salary requires an employee, rent and food do not', () => {
    assert.equal(operatingExpenseFields(salary).amount, '2000.00');
    assert.equal(operatingExpenseFields({ ...salary, employee_id: null }), null);
    assert.equal(operatingExpenseFields({ ...salary, category: 'food' }), null);
    for (const category of ['rent', 'food']) {
        const fields = operatingExpenseFields({ ...salary, category, employee_id: null });
        assert.equal(fields.employeeId, null);
        assert.equal(fields.category, category);
    }
    assert.equal(employeeName('  Worker   One  '), 'Worker One');
    assert.equal(employeeName(' '), null);
    assert.equal(historyFields({ month: '2026-12', page: '2' }).offset, 30);
    assert.equal(historyFields({ month: '2026-13' }), null);
    assert.equal(historyFields({ month: '2026-12', page: '0' }), null);
});

test('expense APIs enforce permissions, CSRF and active relationships', async () => {
    const express = require('express');
    const pool = require('../server/db');
    const originalQuery = pool.query;
    const requests = [];
    const result = rows => ({ rows, rowCount: rows.length });
    pool.query = async (sql, params = []) => {
        requests.push({ sql, params });
        if (sql.includes('INSERT INTO production_expenses')) {
            if (sql.includes('FROM product_materials')) {
                assert.ok(sql.includes('m.product_id = $7 AND m.id = $8 AND m.is_active'));
                assert.ok(sql.includes('NOT m.is_extra OR $4::text IS NOT NULL'));
                return result(params[6] === '2' && params[7] === '20' && !params[4] ?
                    [{ id: '10' }] : []);
            }
            return result([{ id: '11' }]);
        }
        if (sql.includes('INSERT INTO operating_expenses')) {
            assert.ok(sql.includes('is_active'));
            return result(params[2] === '99' ? [] : [{ id: '12' }]);
        }
        if (sql.includes('INSERT INTO employees')) {
            if (params[0] === 'Duplicate') {
                throw Object.assign(new Error('unique'), { code: '23505' });
            }
            return result([{ id: '3' }]);
        }
        if (sql.includes('UPDATE employees')) {
            return result(params[0] === '3' ? [{ id: '3' }] : []);
        }
        if (sql.includes('FROM production_expenses e')) {
            if (sql.includes('sum(e.amount)')) {
                assert.deepEqual(params, ['2026-12', 'shared', null]);
                return result([{ total: '1000.50', ordinary: '1000.50', equipment: '0' }]);
            }
            assert.deepEqual(params, ['2026-12', 'shared', null, 0]);
            return result([{ id: '11', category: 'electricity', amount: '1000.50' }]);
        }
        if (sql.includes('FROM operating_expenses e')) {
            if (sql.includes('FILTER')) {
                return result([{ total: '2000', salary: '2000', rent: '0', food: '0' }]);
            }
            if (sql.includes('GROUP BY emp.id')) {
                return result([{ id: '3', full_name: 'Worker', amount: '2000' }]);
            }
            return result([{ id: '12', category: 'salary', amount: '2000' }]);
        }
        if (sql.includes('FROM employees')) {
            return result([{ id: '3', full_name: 'Worker', is_active: true }]);
        }
        throw new Error('Unexpected SQL: ' + sql);
    };
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        if (req.get('x-test-permission')) {
            req.user = {
                id: '7', permissions: [req.get('x-test-permission')], is_manager: false
            };
        }
        req.session = { csrf: 'test-token' };
        next();
    });
    app.use('/production', require('../server/routes/production_expenses_backend'));
    app.use('/operating', require('../server/routes/operating_expenses_backend'));
    app.use((error, req, res, next) => res.status(500).json({ error: error.message }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    async function request(path, permission, method = 'GET', body, csrf = true) {
        const headers = { 'Content-Type': 'application/json' };
        if (permission) headers['x-test-permission'] = permission;
        if (csrf) headers['x-csrf-token'] = 'test-token';
        return fetch(base + path, {
            method, headers, body: body === undefined ? undefined : JSON.stringify(body)
        });
    }
    try {
        assert.equal((await request('/production', null)).status, 401);
        assert.equal((await request('/production', 'delivery', 'POST', shared)).status, 403);
        assert.equal((await request('/operating/employees', 'production_cost')).status, 403);
        assert.equal((await request('/production', 'production_cost', 'POST', shared, false)).status, 403);
        assert.equal(requests.length, 0);
        let response = await request('/production', 'production_cost', 'POST', {
            ...shared, recorded_by: '999'
        });
        assert.equal(response.status, 201);
        assert.deepEqual(requests.at(-1).params, ['2026-12-01', 'electricity', '1000.50', null, null, false, '7']);
        response = await request('/production', 'production_cost', 'POST', product);
        assert.equal(response.status, 201);
        assert.deepEqual(requests.at(-1).params.slice(-3), ['7', '2', '20']);
        assert.equal((await request('/production', 'production_cost', 'POST', {
            ...product, material_id: '99'
        })).status, 400);
        assert.equal((await request('/production', 'production_cost', 'POST', {
            ...product, is_equipment: true
        })).status, 400);
        response = await request('/production?month=2026-12&scope=shared', 'production_cost');
        assert.equal(response.status, 200);
        assert.equal((await response.json()).totals.total, '1000.50');
        assert.equal((await request('/production?month=2026-12&scope=shared&product_id=2', 'production_cost')).status, 400);
        response = await request('/operating/employees', 'salary_expenses', 'POST', { full_name: ' Worker ' });
        assert.equal(response.status, 201);
        assert.deepEqual(requests.at(-1).params, ['Worker', '7']);
        assert.equal((await request('/operating/employees', 'salary_expenses', 'POST', { full_name: 'Duplicate' })).status, 409);
        assert.equal((await request('/operating/employees/3', 'salary_expenses', 'PATCH', { is_active: false })).status, 200);
        assert.equal((await request('/operating', 'salary_expenses', 'POST', { ...salary, employee_id: '99' })).status, 400);
        assert.equal((await request('/operating', 'salary_expenses', 'POST', salary)).status, 201);
        assert.equal((await request('/operating', 'salary_expenses', 'POST', {
            ...salary, category: 'food', employee_id: null
        })).status, 201);
        response = await request('/operating?month=2026-12', 'salary_expenses');
        assert.equal(response.status, 200);
        assert.equal((await response.json()).salaries[0].amount, '2000');
    } finally {
        pool.query = originalQuery;
        await new Promise(resolve => server.close(resolve));
    }
});
