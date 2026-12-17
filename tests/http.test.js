// Real Express/session middleware with a simulated PostgreSQL pool.
// This does NOT test actual SQL or a real PostgreSQL installation.
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const pool = require('../server/db');
const crypto = require('node:crypto');
process.env.SESSION_SECRET = crypto.randomBytes(32).toString('hex');
process.env.NODE_ENV = 'test';
process.env.APP_ORIGIN = '';
const { app, configure } = require('../server/server');

test('HTTP authentication and page restrictions with simulated database', async () => {
    const hash = await bcrypt.hash('test-only-password', 12);
    const users = [
        {
            id: '1',
            username: 'manager',
            full_name: 'Manager',
            is_manager: true,
            permissions: [],
            password_hash: hash
        },
        {
            id: '2',
            username: 'driver',
            full_name: 'Driver',
            is_manager: false,
            permissions: ['delivery'],
            password_hash: hash
        },
        {
            id: '3',
            username: 'factory',
            full_name: 'Factory',
            is_manager: false,
            permissions: ['stock'],
            password_hash: hash
        }
    ];
    const sessions = new Map();
    const originalQuery = pool.query;
    const originalConnect = pool.connect;
    // The transaction mock exercises route behavior, not SQL semantics.
    pool.connect = async () => ({
        async query(sql, params = []) {
            let rows = [];
            if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) {
                return {
                    rows,
                    rowCount: 0
                };
            }
            if (sql.startsWith('INSERT INTO users(')) {
                const [full_name, username, password_hash] = params;
                if (users.some(user => user.username === username)) {
                    const error = new Error('Duplicate username');
                    error.code = '23505';
                    throw error;
                }
                const id = String(users.length + 1);
                users.push({
                    id,
                    full_name,
                    username,
                    password_hash,
                    is_manager: false,
                    is_active: true,
                    permissions: []
                });
                rows = [
                    { id }
                ];
            } else if (sql.startsWith('UPDATE users SET is_active')) {
                const user = users.find(item => item.id === params[1] && !item.is_manager);
                if (user) {
                    user.is_active = params[0];
                    rows = [
                        { id: user.id }
                    ];
                }
            } else if (sql.startsWith('DELETE FROM user_permissions')) {
                users.find(user => user.id === params[0]).permissions = [];
            } else if (sql.startsWith('INSERT INTO user_permissions')) {
                users.find(user => user.id === params[0]).permissions = [...params[1]];
            } else if (sql.startsWith('DELETE FROM user_sessions')) {
                for (const [sid, session] of sessions) {
                    if (session.userId === params[0]) {
                        sessions.delete(sid);
                    }
                }
            } else {
                throw new Error('Unexpected transaction SQL: ' + sql);
            }
            return {
                rows,
                rowCount: rows.length
            };
        },
        release() {
        }
    });
    pool.query = async (sql, params = []) => {
        let rows = [];
        if (sql.includes('u.username=$1')) {
            rows = users.filter(u => u.username === params[0] && u.is_active !== false);
        } else if (sql.includes('u.id=$1 AND u.is_active')) {
            rows = users.filter(u => u.id === params[0] && u.is_active !== false).map(({ password_hash, ...user }) => user);
        } else if (sql.startsWith('SELECT sess FROM')) {
            rows = sessions.has(params[0]) ? [
                { sess: sessions.get(params[0]) }
            ] : [];
        } else if (sql.startsWith('INSERT INTO') && sql.includes('user_sessions')) {
            sessions.set(params[2], structuredClone(params[0]));
            rows = [
                { sid: params[2] }
            ];
        } else if (sql.startsWith('DELETE FROM') && sql.includes('user_sessions')) {
            sessions.delete(params[0]);
        } else if (sql.startsWith('UPDATE') && sql.includes('user_sessions')) {
            rows = [
                { sid: params[1] }
            ];
        } else if (sql.includes('FROM users u ORDER BY')) {
            rows = users.map(({ password_hash, ...user }) => ({
                ...user,
                is_active: user.is_active !== false
            }));
        } else {
            throw Error('Unexpected test SQL: ' + sql);
        }
        return {
            rows,
            rowCount: rows.length
        };
    };
    configure();
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    const get = (path, cookie) => fetch(base + path, {
        redirect: 'manual',
        headers: cookie ? { cookie } : {}
    });
    const post = (path, body, cookie, csrf, method = 'POST') => fetch(base + path, {
        method,
        headers: {
            'Content-Type': 'application/json',
            ...(cookie ? { cookie } : {}),
            ...(csrf ? { 'X-CSRF-Token': csrf } : {})
        },
        body: JSON.stringify(body),
        redirect: 'manual'
    });
    try {
        assert.equal((await get('/login')).status, 200);
        assert.equal((await get('/dashboard')).status, 302);
        assert.equal((await get('/bill/42')).status, 302);
        assert.equal((await get('/api/billing')).status, 401);
        assert.equal((await get('/api/users')).status, 401);
        assert.equal((await post('/api/auth/login', {
            username: 'driver',
            password: 'incorrect'
        })).status, 401);
        const login = await post('/api/auth/login', {
            username: 'driver',
            password: 'test-only-password'
        });
        assert.equal(login.status, 200);
        assert.equal((await login.json()).redirect, '/delivery');
        const driverCookie = login.headers.get('set-cookie').split(';')[0];
        const me = await (await get('/api/auth/me', driverCookie)).json();
        assert.deepEqual(me.user.permissions, ['delivery']);
        assert.equal((await get('/delivery', driverCookie)).status, 200);
        assert.equal((await get('/billing', driverCookie)).status, 403);
        assert.equal((await get('/api/billing', driverCookie)).status, 403);
        assert.equal((await get('/bill/42', driverCookie)).status, 200);
        assert.equal((await get('/dashboard', driverCookie)).status, 403);
        assert.equal((await get('/stock', driverCookie)).status, 403);
        assert.equal((await get('/api/stock/dashboard-summary', driverCookie)).status, 403);
        assert.equal((await post('/api/stock/production', {}, driverCookie, me.csrf)).status, 403);
        assert.equal((await post('/api/stock/adjustments', {}, driverCookie, me.csrf)).status, 403);
        assert.equal((await get('/api/users', driverCookie)).status, 403);
        assert.equal((await post('/api/auth/logout', {}, driverCookie)).status, 403);
        assert.equal((await post('/api/auth/logout', {}, driverCookie, me.csrf)).status, 200);
        assert.equal((await get('/api/auth/me', driverCookie)).status, 401);
        const stockLogin = await post('/api/auth/login', {
            username: 'factory',
            password: 'test-only-password'
        });
        const stockCookie = stockLogin.headers.get('set-cookie').split(';')[0];
        assert.equal((await stockLogin.json()).redirect, '/stock');
        assert.equal((await get('/stock', stockCookie)).status, 200);
        assert.equal((await get('/bill/42', stockCookie)).status, 403);
        assert.equal((await get('/api/billing/42', stockCookie)).status, 403);
        assert.equal((await get('/dashboard', stockCookie)).status, 403);
        assert.equal((await get('/api/delivery/options', stockCookie)).status, 403);
        assert.equal((await get('/analysis', stockCookie)).status, 403);
        const managerLogin = await post('/api/auth/login', {
            username: 'manager',
            password: 'test-only-password'
        });
        const managerCookie = managerLogin.headers.get('set-cookie').split(';')[0];
        assert.equal((await get('/users', managerCookie)).status, 200);
        const userList = await get('/api/users', managerCookie);
        assert.equal(userList.status, 200);
        assert.equal((await userList.json()).length, 3);
        const manager = await (await get('/api/auth/me', managerCookie)).json();
        const newUser = {
            full_name: 'Test Worker',
            username: 'worker',
            password: 'Test1234',
            permissions: ['stock']
        };
        assert.equal((await post('/api/users', newUser, managerCookie)).status, 403);
        assert.equal((await post('/api/users', newUser, stockCookie, manager.csrf)).status, 403);
        const created = await post('/api/users', newUser, managerCookie, manager.csrf);
        assert.equal(created.status, 201);
        const account = await created.json();
        assert.equal(account.username, 'worker');
        assert.equal(account.password_hash, undefined);
        assert.equal((await post('/api/users', newUser, managerCookie, manager.csrf)).status, 409);
        const workerLogin = await post('/api/auth/login', {
            username: 'worker',
            password: 'Test1234'
        });
        assert.equal(workerLogin.status, 200);
        const workerCookie = workerLogin.headers.get('set-cookie').split(';')[0];
        assert.equal((await get('/stock', workerCookie)).status, 200);
        assert.equal((await get('/dashboard', workerCookie)).status, 403);
        const patch = await post('/api/users/' + account.id, {
            permissions: ['delivery'],
            is_active: false
        }, managerCookie, manager.csrf, 'PATCH');
        assert.equal(patch.status, 200);
        assert.equal((await get('/api/auth/me', workerCookie)).status, 401);
        assert.equal((await post('/api/auth/login', {
            username: 'worker',
            password: 'Test1234'
        })).status, 401);
    } finally {
        await new Promise(resolve => server.close(resolve));
        pool.query = originalQuery;
        pool.connect = originalConnect;
    }
});
