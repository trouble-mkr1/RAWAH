const pool = require('../db');
const { hasPermission } = require('../permissions');

async function loadUser(req, res, next) {
    if (!req.session.userId) {
        return next();
    }
    try {
        const result = await pool.query(`SELECT u.id,u.full_name,u.username,u.is_manager,
            ARRAY(SELECT permission FROM user_permissions
                WHERE user_id=u.id ORDER BY permission) AS permissions
            FROM users u WHERE u.id=$1 AND u.is_active`,
            [req.session.userId]);
        if (result.rowCount) {
            req.user = result.rows[0];
        } else {
            return req.session.destroy(error => error ? next(error) : next());
        }
        next();
    } catch (error) {
        next(error);
    }
}

function requireAuth(req, res, next) {
    if (!req.user) {
        return res.status(401).json({ error: 'Please log in.' });
    }
    next();
}

function requireManager(req, res, next) {
    if (!req.user) {
        return res.status(401).json({ error: 'Please log in.' });
    }
    if (!req.user.is_manager) {
        return res.status(403).json({ error: 'Manager privileges required.' });
    }
    next();
}

function requirePermission(key) {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ error: 'Please log in.' });
        }
        if (!hasPermission(req.user, key)) {
            return res.status(403).json({ error: 'Access restricted. Your account does not have this permission.' });
        }
        next();
    };
}

function sameOrigin(req, res, next) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        return next();
    }
    const expected = process.env.APP_ORIGIN || (req.protocol + '://' + req.get('host'));
    if (req.get('sec-fetch-site') === 'cross-site' || (req.get('origin') && req.get('origin') !== expected)) {
        return res.status(403).json({ error: 'Request origin not allowed.' });
    }
    next();
}

function requireCsrf(req, res, next) {
    if (!req.session?.csrf || req.get('x-csrf-token') !== req.session.csrf) {
        return res.status(403).json({ error: 'Session verification failed. Reload the page.' });
    }
    next();
}

module.exports = {
    loadUser,
    requireAuth,
    requireManager,
    requirePermission,
    sameOrigin,
    requireCsrf
};
