const test = require('node:test');
const assert = require('node:assert/strict');
const { KEYS, PAGES, hasPermission, canOpen, landingPage, validPermissions } = require('../server/permissions');
const { validPassword, validUsername, normalizeUsername } = require('../server/validation');
const user = permissions => ({
    is_manager: false,
    permissions
});
const page = path => PAGES.find(p => p.path === path);

test('manager has every permission', () => {
    const manager = {
        is_manager: true,
        permissions: []
    };
    for (const key of KEYS) {
        assert.ok(hasPermission(manager, key));
    }
    for (const p of PAGES) {
        assert.ok(canOpen(manager, p));
    }
});

test('delivery employee only opens delivery', () => {
    const agent = user(['delivery']);
    assert.equal(landingPage(agent), '/delivery');
    for (const p of PAGES) {
        assert.equal(canOpen(agent, p), p.path === '/delivery');
    }
});

test('stock worker opens stock page but not dashboard', () => {
    const worker = user(['stock']);
    assert.equal(canOpen(worker, page('/dashboard')), false);
    assert.ok(canOpen(worker, page('/stock')));
    assert.equal(landingPage(worker), '/stock');
    assert.ok(hasPermission(worker, 'stock'));
    assert.equal(hasPermission(worker, 'dashboard'), false);
    assert.equal(canOpen(worker, page('/analysis')), false);
});

test('partner with all business permissions cannot manage users', () => {
    const partner = user(KEYS);
    assert.equal(canOpen(partner, page('/users')), false);
    assert.equal(landingPage(partner), '/dashboard');
});

test('permission validation rejects empty, unknown and duplicate keys', () => {
    for (const bad of [[], ['manager'], ['stock', 'stock'], null, 'stock']) {
        assert.equal(validPermissions(bad), false);
    }
    assert.ok(validPermissions(['stock', 'delivery']));
});

test('credential validation and bcrypt byte limit', () => {
    assert.equal(normalizeUsername('  PARTNER_1 '), 'partner_1');
    assert.ok(validUsername('partner_1'));
    assert.equal(validUsername('a'), false);
    assert.equal(validPassword('1234567'), false);
    assert.ok(validPassword('12345678'));
    assert.ok(validPassword('12345678901'));
    assert.ok(validPassword('example-password'));
    assert.equal(validPassword('é'.repeat(37)), false);
});
