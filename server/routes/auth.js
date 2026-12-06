const express = require('express');
const bcrypt = require('bcrypt');
const pool = require('../db');
const crypto = require('node:crypto');
const { requireAuth, requireCsrf } = require('../middleware/auth.js');
const { PERMISSIONS, PAGES, canOpen, landingPage } = require('../permissions');
const { normalizeUsername, validUsername } = require('../validation');
const router = express.Router();
const attempts = new Map();
const WINDOW = 15 * 60 * 1000;
const cleanup = setInterval(() => {
    for (const [key, value] of attempts) {
        if (value.expires <= Date.now()) {
            attempts.delete(key);
        }
    }
}, WINDOW);
cleanup.unref();
const dummyHash = bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 12);

router.post('/login', async (req, res, next) => {
    try {
        if (!req.is('application/json')) {
            return res.status(415).json({ error: 'JSON required.' });
        }
        const username = normalizeUsername(req.body?.username);
        const password = req.body?.password;
        if (!validUsername(username) || typeof password !== 'string' || Buffer.byteLength(password, 'utf8') > 72) {
            return res.status(400).json({ error: 'Invalid username or password.' });
        }
        const key = req.ip;
        const now = Date.now();
        const previous = attempts.get(key);
        const entry = previous && previous.expires > now ? previous : {
            count: 0,
            expires: now + WINDOW
        };
        if (entry.count >= 15) {
            return res.status(429).json({ error: 'Too many login attempts. Try again in 15 minutes.' });
        }
        entry.count++;
        attempts.set(key, entry);
        const result = await pool.query(`SELECT u.id,u.password_hash,u.is_manager,
            ARRAY(SELECT permission FROM user_permissions WHERE user_id=u.id) AS permissions
            FROM users u WHERE u.username=$1 AND u.is_active`, [username]);
        const user = result.rows[0];
        const matches = await bcrypt.compare(password, user?.password_hash || dummyHash);
        if (!user || !matches) {
            return res.status(401).json({ error: 'Invalid username or password.' });
        }
        // Do not clear the IP limiter on success: prevents bypass using a known account.
        req.session.regenerate(error => {
            if (error) {
                return next(error);
            }
            req.session.userId = user.id;
            req.session.csrf = crypto.randomBytes(32).toString('hex');
            req.session.save(error => error ? next(error) : res.json({ redirect: landingPage(user) }));
        });
    } catch (error) {
        next(error);
    }
});

router.get('/me', requireAuth, (req, res) => {
    res.json({
        user: req.user,
        csrf: req.session.csrf,
        permissions: PERMISSIONS,
        pages: PAGES.map(page => ({
            path: page.path,
            label: page.label,
            allowed: canOpen(req.user, page)
        })),
        landing: landingPage(req.user)
    });
});

router.post('/logout', requireAuth, requireCsrf, (req, res, next) => {
    req.session.destroy(error => {
        if (error) {
            return next(error);
        }
        res.clearCookie('rawah.sid', { path: '/' });
        res.json({ ok: true });
    });
});

module.exports = router;
