require('dotenv').config();
const express = require('express');
const session = require('express-session');
const PgStore = require('connect-pg-simple')(session);
const helmet = require('helmet');
const path = require('node:path');
const pool = require('./db');
const { loadUser, sameOrigin } = require('./middleware/auth');
const { PAGES, canOpen, landingPage, hasPermission } = require('./permissions');
const app = express();
const PORT = Number(process.env.PORT || 3001);
const production = process.env.NODE_ENV === 'production';
const publicDir = path.join(__dirname, '../public');
const viewsDir = path.join(__dirname, 'views');

function configure() {
    if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
        throw new Error('Set SESSION_SECRET (at least 32 characters) in .env.');
    }
    if (production && !process.env.APP_ORIGIN?.startsWith('https://')) {
        throw new Error('Production requires HTTPS APP_ORIGIN.');
    }
    if (production && process.env.TRUST_PROXY === '1') {
        app.set('trust proxy', 1);
    }
    app.disable('x-powered-by');
    app.use(helmet({
        strictTransportSecurity: production ? undefined : false,
        contentSecurityPolicy: {
            directives: {
                upgradeInsecureRequests: production ? [] : null
            }
        }
    }));
    // Only public CSS, JS and images are served statically; HTML pages stay private.
    for (const folder of ['css', 'js', 'images']) {
        app.use('/' + folder, express.static(path.join(publicDir, folder), {
            setHeaders(res) {
                if (folder !== 'images') {
                    res.setHeader('Cache-Control', 'no-cache');
                }
            }
        }));
    }
    app.use(express.json({ limit: '32kb' }));
    app.use(session({
        name: 'rawah.sid',
        secret: process.env.SESSION_SECRET,
        store: new PgStore({
            pool,
            tableName: 'user_sessions'
        }),
        resave: false,
        saveUninitialized: false,
        cookie: {
            httpOnly: true,
            sameSite: 'lax',
            secure: production,
            maxAge: 12 * 60 * 60 * 1000
        }
    }));
    app.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');
        next();
    });
    app.use(sameOrigin);
    app.use(loadUser);
    app.use('/api/auth', require('./routes/auth'));
    app.use('/api/users', require('./routes/users'));
    app.use('/api/customer-rates', require('./routes/customer_rates_backend'));
    app.use('/api/customers', require('./routes/customers'));
    app.use('/api/stock', require('./routes/stock'));
    app.use('/api/delivery', require('./routes/delivery_backend'));
    app.use('/api/product-catalog', require('./routes/product_catalog_backend'));
    app.use('/api/billing', require('./routes/billing_backend'));;
    app.use('/api/production-expenses', require('./routes/production_expenses_backend'));
    app.use('/api/operating-expenses', require('./routes/operating_expenses_backend'));
    app.get('/', (req, res) => res.redirect(req.user ? landingPage(req.user) : '/login'));
    app.get('/login', (req, res) => {
        if (req.user) {
            return res.redirect(landingPage(req.user));
        }
        res.sendFile(path.join(viewsDir, 'login.html'));
    });
    for (const page of PAGES) {
        app.get(page.path, (req, res) => {
            if (!req.user) {
                return res.redirect('/login');
            }
            if (!canOpen(req.user, page)) {
                return res.status(403).sendFile(path.join(viewsDir, 'restricted.html'));
            }
            res.sendFile(path.join(viewsDir, 'app.html'));
        });
    }
    // This is only a private HTML shell. The bill API checks visit ownership.
    app.get('/bill/:id', (req, res) => {
        if (!req.user) {
            return res.redirect('/login');
        }
        if (!hasPermission(req.user, 'billing') && !hasPermission(req.user, 'delivery')) {
            return res.status(403).sendFile(path.join(viewsDir, 'restricted.html'));
        }
        res.sendFile(path.join(viewsDir, 'bill.html'));
    });

    app.get('/restricted', (req, res) => {
        if (!req.user) {
            return res.redirect('/login');
        }
        res.status(403).sendFile(path.join(viewsDir, 'restricted.html'));
    });
    app.use('/api', (req, res) => res.status(404).json({ error: 'API not found.' }));
    app.use((req, res) => res.status(404).send('Page not found.'));
    app.use((error, req, res, next) => {
        console.error('Request failed:', error.code || error.name);
        if (res.headersSent) {
            return next(error);
        }
        const badRequest = error.status === 400;
        res.status(badRequest ? 400 : 500).json({
            error: badRequest ? 'Invalid request.' : 'Server error. Please try again.'
        });
    });
}

async function startServer() {
    try {
        configure();
        await pool.query('SELECT 1 FROM users LIMIT 1');
        await pool.query('SELECT 1 FROM user_sessions LIMIT 1');
        await pool.query('SELECT 1 FROM delivery_requests LIMIT 1');
        await pool.query('SELECT 1 FROM products LIMIT 1');
        await pool.query('SELECT 1 FROM product_materials LIMIT 1');
        await pool.query('SELECT 1 FROM product_current_stock LIMIT 1');
        await pool.query('SELECT 1 FROM customer_product_prices LIMIT 1');
        await pool.query('SELECT product_id, material_id FROM production_expenses LIMIT 1');
        console.log('PostgreSQL connected successfully');
        app.listen(PORT, () => console.log('Server running at http://localhost:' + PORT));
    } catch (error) {
        console.error('Startup failed:', error.message);
        await pool.end();
        process.exitCode = 1;
    }
}
if (require.main === module) {
    startServer();
}

module.exports = {
    app,
    configure
};
