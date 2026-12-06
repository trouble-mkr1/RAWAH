const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { requirePermission } = require('../server/middleware/auth');
const { validUsername } = require('../server/validation');

test('stock API middleware allows stock users and rejects other users', () => {
    const middleware = requirePermission('stock');
    function check(user) {
        let status = 200;
        let nextCalled = false;
        const res = {
            status(code) {
                status = code;
                return this;
            },
            json() {
            }
        };
        middleware({ user }, res, () => {
            nextCalled = true;
        });
        return {
            status,
            nextCalled
        };
    }
    assert.deepEqual(check(null), {
        status: 401,
        nextCalled: false
    });
    assert.deepEqual(check({
        is_manager: false,
        permissions: ['delivery']
    }), {
        status: 403,
        nextCalled: false
    });
    assert.deepEqual(check({
        is_manager: false,
        permissions: ['stock']
    }), {
        status: 200,
        nextCalled: true
    });
    assert.deepEqual(check({
        is_manager: true,
        permissions: []
    }), {
        status: 200,
        nextCalled: true
    });
});

test('browser API sends the session CSRF token on all mutations', async () => {
    const requests = [];
    const sandbox = {
        window: {},
        document: { addEventListener() {
            } },
        fetch: async (url, options) => {
            requests.push({
                url,
                options
            });
            return {
                status: 200,
                ok: true,
                json: async () => ({ ok: true })
            };
        }
    };
    const filename = path.join(__dirname, '../public/js/app.js');
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), sandbox);
    const api = sandbox.window.Rawah;
    api.context = { csrf: 'test-csrf-token' };
    await api.api('/api/users');
    await api.api('/api/users', {
        method: 'POST',
        body: '{}'
    });
    await api.api('/api/users/2', {
        method: 'PATCH',
        body: '{}'
    });
    await api.api('/api/auth/logout', { method: 'POST' });
    assert.equal(requests[0].options.headers['X-CSRF-Token'], undefined);
    for (const request of requests.slice(1)) {
        assert.equal(request.options.headers['X-CSRF-Token'], 'test-csrf-token');
    }
    assert.equal(requests[1].options.headers['Content-Type'], 'application/json');
});

test('username validator does not coerce non-string values', () => {
    for (const value of [null, undefined, 123, true, ['abc']]) {
        assert.equal(validUsername(value), false);
    }
});
