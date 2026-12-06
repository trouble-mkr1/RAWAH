const express = require('express');
const bcrypt = require('bcrypt');
const pool = require('../db');
const { requireManager, requireCsrf } = require('../middleware/auth');
const { validPermissions } = require('../permissions');
const { normalizeName, normalizeUsername, validUsername, validPassword } = require('../validation');
const router = express.Router();

router.use(requireManager);

router.get('/', async (req, res, next) => {
    try {
        const result = await pool.query(`SELECT u.id,u.full_name,u.username,u.is_manager,u.is_active,
          ARRAY(SELECT permission FROM user_permissions WHERE user_id=u.id ORDER BY permission) AS permissions
          FROM users u ORDER BY u.is_manager DESC,u.full_name,u.id`);
        res.json(result.rows);
    } catch (error) {
        next(error);
    }
});

router.post('/', requireCsrf, async (req, res, next) => {
    const fullName = normalizeName(req.body?.full_name);
    const username = normalizeUsername(req.body?.username);
    const password = req.body?.password;
    const permissions = req.body?.permissions;
    if (
        !fullName || fullName.length > 100 ||
        !validUsername(username) || !validPassword(password) ||
        !validPermissions(permissions)
    ) {
        return res.status(400).json({
            error: 'Enter a name, valid username, password of at least 12 characters ' +
                '(max 72 bytes), and at least one permission.'
        });
    }
    let client;
    try {
        const hash = await bcrypt.hash(password, 12);
        client = await pool.connect();
        await client.query('BEGIN');
        const result = await client.query(
            `INSERT INTO users(full_name,username,password_hash,created_by)
             VALUES($1,$2,$3,$4) RETURNING id`,
            [fullName, username, hash, req.user.id]
        );
        const id = result.rows[0].id;
        await client.query(
            'INSERT INTO user_permissions(user_id,permission) SELECT $1,unnest($2::text[])',
            [id, permissions]
        );
        await client.query('COMMIT');
        res.status(201).json({
            id,
            full_name: fullName,
            username,
            permissions
        });
    } catch (error) {
        if (client) {
            await client.query('ROLLBACK').catch(() => {
            });
        }
        if (error.code === '23505') {
            return res.status(409).json({ error: 'Username already exists.' });
        }
        next(error);
    } finally {
        if (client) {
            client.release();
        }
    }
});

router.patch('/:id', requireCsrf, async (req, res, next) => {
    const id = req.params.id;
    const { permissions, is_active } = req.body || {};
    if (!/^\d{1,18}$/.test(id) || !validPermissions(permissions) || typeof is_active !== 'boolean') {
        return res.status(400).json({ error: 'Select permissions and active status.' });
    }
    let client;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        const result = await client.query(
            'UPDATE users SET is_active=$1 WHERE id=$2 AND NOT is_manager RETURNING id',
            [is_active, id]
        );
        if (!result.rowCount) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Editable user not found.' });
        }
        await client.query('DELETE FROM user_permissions WHERE user_id=$1', [id]);
        await client.query(
            'INSERT INTO user_permissions(user_id,permission) SELECT $1,unnest($2::text[])',
            [id, permissions]
        );
        // Revoke existing sessions when permissions/status change.
        await client.query("DELETE FROM user_sessions WHERE sess->>'userId'=$1", [id]);
        await client.query('COMMIT');
        res.json({ ok: true });
    } catch (error) {
        if (client) {
            await client.query('ROLLBACK').catch(() => {
            });
        }
        next(error);
    } finally {
        if (client) {
            client.release();
        }
    }
});

module.exports = router;
