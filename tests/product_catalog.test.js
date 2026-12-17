const test = require('node:test');
const assert = require('node:assert/strict');
const {
    productFields,
    productDetailsFields,
    materialFields
} = require('../server/product_catalog_validation');
const { canRecordFor } = require('../server/delivery_access');

test('product catalog validates sizes, material names and duplicate materials', () => {
    const body = {
        name: ' Watermelon   Juice ',
        bottle_ml: '220',
        materials: ['Watermelon', 'Sugar', 'Bottles']
    };

    assert.deepEqual(productFields(body), {
        name: 'Watermelon Juice',
        bottleMl: 220,
        materials: ['Watermelon', 'Sugar', 'Bottles']
    });

    for (const invalid of [
        { bottle_ml: '0' },
        { bottle_ml: '220.5' },
        { bottle_ml: 220 },
        { name: ' ' },
        { materials: [] },
        { materials: ['Sugar', ' sugar '] },
        { materials: ['Extra'] },
        { materials: [123] }
    ]) {
        assert.equal(productFields({ ...body, ...invalid }), null);
    }

    assert.deepEqual(materialFields({
        name: 'Sugar',
        is_active: false
    }), {
        name: 'Sugar',
        isActive: false
    });

    assert.equal(materialFields({ name: 'Extra', is_active: true }), null);
    assert.equal(materialFields({ name: 'Sugar', is_active: 'false' }), null);
});

test('delivery access returns actual booleans and denies another agent', () => {
    const driver = {
        id: '7',
        is_manager: false,
        permissions: ['delivery']
    };

    assert.strictEqual(canRecordFor(driver, '7'), true);
    assert.strictEqual(canRecordFor(driver, '8'), false);
    assert.strictEqual(canRecordFor(null, '7'), false);
});

test('catalog API rejects delivery-only accounts and validates input', async () => {
    const express = require('express');
    const pool = require('../server/db');
    const router = require('../server/routes/product_catalog_backend');
    const originalQuery = pool.query;
    const originalConnect = pool.connect;
    const rows = data => ({ rows: data, rowCount: data.length });

    const products = [{
        id: '1', name: 'Grape Juice', bottle_ml: 220, legacy_grape: true
    }];
    const materials = [{
        id: '1', product_id: '1', name: 'Grapes',
        is_active: true, is_extra: false
    }];
    const statements = [];
    let released = false;

    pool.query = async (sql, params = []) => {
        statements.push({ sql, params });

        if (sql.includes('UPDATE products')) {
            if (params[1] === 'Duplicate') {
                throw Object.assign(new Error('duplicate'), { code: '23505' });
            }
            return rows(params[0] === '1' ? [{ id: '1' }] : []);
        }

        if (sql.includes('FROM products')) {
            return rows(products);
        }

        if (sql.includes('FROM product_materials')) {
            return rows(materials);
        }

        if (sql.includes('UPDATE product_materials')) {
            return rows([{ id: params[1] }]);
        }

        throw new Error('Unexpected query: ' + sql);
    };

    pool.connect = async () => ({
        async query(sql, params = []) {
            statements.push({ sql, params });
            if (sql.includes('INSERT INTO products')) {
                return rows([{ id: '2' }]);
            }
            return rows([]);
        },
        release() {
            released = true;
        }
    });

    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        req.user = {
            id: '7',
            is_manager: false,
            permissions: [req.get('x-test-permission')]
        };
        req.session = { csrf: 'test-token' };
        next();
    });
    app.use('/catalog', router);
    app.use((error, req, res, next) => {
        res.status(500).json({ error: error.message });
    });

    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port + '/catalog';

    async function request(path, permission, method = 'GET', body, csrf = true) {
        const headers = {
            'x-test-permission': permission,
            'Content-Type': 'application/json'
        };
        if (csrf) {
            headers['x-csrf-token'] = 'test-token';
        }
        return fetch(base + path, {
            method,
            headers,
            body: body === undefined ? undefined : JSON.stringify(body)
        });
    }

    try {
        let response = await request('', 'delivery');
        assert.equal(response.status, 403);
        assert.equal(statements.length, 0);

        response = await request('', 'production_cost');
        assert.equal(response.status, 200);
        assert.equal((await response.json()).products[0].materials[0].name, 'Grapes');

        const body = {
            name: 'Watermelon Juice',
            bottle_ml: '220',
            materials: ['Watermelon', 'Bottles']
        };

        response = await request('', 'production_cost', 'POST', body, false);
        assert.equal(response.status, 403);
        response = await request('', 'delivery', 'POST', body);
        assert.equal(response.status, 403);
        response = await request('', 'production_cost', 'POST', { ...body, materials: [] });
        assert.equal(response.status, 400);
        response = await request('', 'production_cost', 'POST', body);
        assert.equal(response.status, 201);
        assert.equal((await response.json()).id, '2');
        assert.ok(statements.some(item => item.sql === 'BEGIN'));
        assert.ok(statements.some(item => item.sql === 'COMMIT'));
        assert.ok(statements.some(item => item.sql.includes("'Extra'")));
        assert.equal(released, true);

        response = await request(
            '/1/materials/1', 'production_cost', 'PATCH',
            { name: 'Fresh grapes', is_active: true }
        );
        assert.equal(response.status, 200);

        const details = { name: 'Grape Juice corrected', bottle_ml: '200' };
        const before = statements.length;
        assert.equal((await request('/1', 'delivery', 'PATCH', details)).status, 403);
        assert.equal((await request('/1', 'production_cost', 'PATCH', details, false)).status, 403);
        assert.equal((await request('/1', 'production_cost', 'PATCH', { ...details, bottle_ml: '0' })).status, 400);
        assert.equal(statements.length, before);
        assert.equal((await request('/1', 'production_cost', 'PATCH', details)).status, 200);
        assert.deepEqual(statements.at(-1).params, ['1', details.name, 200]);
        assert.match(statements.at(-1).sql, /UPDATE products SET name = \$2, bottle_ml = \$3/);
        assert.equal((await request('/99', 'production_cost', 'PATCH', details)).status, 404);
        assert.equal((await request('/1', 'production_cost', 'PATCH', { ...details, name: 'Duplicate' })).status, 409);
    } finally {
        pool.query = originalQuery;
        pool.connect = originalConnect;
        await new Promise(resolve => server.close(resolve));
    }
});


test('product details validation is independent of materials', () => {
    assert.deepEqual(productDetailsFields({ name: '  Grape Juice  ', bottle_ml: '200' }),
        { name: 'Grape Juice', bottleMl: 200 });
    for (const body of [
        { name: '', bottle_ml: '220' },
        { name: 'Juice', bottle_ml: '0' },
        { name: 'Juice', bottle_ml: '220.5' },
        { name: 'Juice', bottle_ml: '10001' }
    ]) {
        assert.equal(productDetailsFields(body), null);
    }
});
