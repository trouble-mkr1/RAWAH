# RAWAH Enterprises — Phase 3

Mobile-first business management system for one product: RAWAH Grape Juice, 200 ml.

The project implements the initial database schema, authentication, user permissions, mobile navigation, and customer management with opening balances and account history. Other business pages are still placeholders. No Excel records are imported. See `PHASE_3_GUIDE.md` in the Phase 3 ZIP for the incremental update and acceptance tests.

## Start here (Windows / VS Code)

1. Keep your existing `.env`, `.git` and `package-lock.json`. Do not replace or delete them. Use the formatted files as references and apply the new or changed files in the Phase 3 guide. The ZIP intentionally does not contain `.env`, `.git`, `node_modules`, or real passwords.
2. Confirm you are on your own branch (`dev` or `noob-developer`), not `main`. Run `npm install` if needed (the existing package dependencies are unchanged). Run `npm test`.
3. In pgAdmin, expand Databases, right-click **rawah_enterprises** > Query Tool. Run `SELECT current_database();` and confirm the correct database. Open `database/schema.sql` in that Query Tool and execute the entire file once (F5). This is an initial schema, not a migration for an already populated database. Do not rerun it if the tables exist. If it errors, copy the exact error (not credentials); the transaction rolls back on failure.
4. Add a secret to your existing `.env`. Generate it in PowerShell with:
   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
   ```
   Add `SESSION_SECRET=the_generated_value` on a new line. Keep the existing PostgreSQL connection settings. Do not send or commit this secret. Each developer uses a separate local `.env` and database.
5. Run `npm run create-manager`. Enter your name, username, and a new password (minimum 8 characters, maximum 72 UTF-8 bytes). Confirm it by typing it again. Password input is intentionally hidden. This script is only for creating the first manager. If you already have one, do not rerun it.
6. Run `npm start` and open http://localhost:3001. It redirects to login. Sign in with your manager credentials. In Menu > Manage Users, create test accounts and choose permissions. The Dashboard is a protected shell, not a finished business dashboard.
7. Try the test matrix below. Do not enter actual business data yet. Do not deploy this development build publicly yet.

**Existing developers:** If your database, `.env`, manager account and server are already configured, do not repeat those initial setup steps. Continue with the Phase 3 incremental changes and tests.

## Permission model

- Manager: full access including user management. Only the first manager can create or modify accounts; this is an intentional V1 decision.
- Each other user: one or more of the eight independent permissions defined in `server/permissions.js`. No hard-coded delivery/production roles.
- `dashboard` grants business summary; `stock` grants stock/production section of the same dashboard. Neither implies the other.
- Navigation lists every page, including locked pages. Actual pages and APIs are server-protected. Page names are not permission checks; future routes must explicitly use the permission middleware.
- Accounts can be deactivated; historical identity is preserved. Password reset/change UI is not included yet. Password hashes are never sent to the browser.

## Customer management

- Customers are shops/accounts that purchase RAWAH Grape Juice.
- Customer records include shop name, optional phone and address, and a default selling rate.
- Each customer can have an opening balance with a backdated opening date.
- A positive opening balance means the customer owes RAWAH. A negative opening balance represents customer advance credit.
- Customer history includes opening balances, deliveries, payments and account adjustments.
- Customer balances are calculated from ledger entries. Opening balances are not treated as sales or payments.
- Customer records can be deactivated without deleting their historical records.
- Customer creation and opening-balance recording are handled transactionally.
- Customer mutations require the Customers permission and CSRF protection.

## Local acceptance tests

- `npm test`: permission, credential, mock HTTP integration and customer validation tests. These do not execute real SQL.
- From manager account, visit all navigation entries; no access restricted pages should appear.
- Create a test user with only `delivery`. Log out, log in as that user. Landing page should be `/delivery`. Attempt `/dashboard`, `/users`, `/analysis` and `/api/users` directly. Expect HTTP 403 / restricted page.
- Create a second test user with only `stock`. Sign in. `/dashboard` should open with production/stock panel only, not business overview; `/analysis` should be blocked.
- Create partner with all eight checkboxes; all business pages should open, Manage Users should be blocked.
- As manager, change a test account's permissions and deactivate it. Its old session should no longer grant access. Confirm it cannot log in while inactive.
- Test customer directory, search, filters, pagination and customer creation.
- Test customer opening balances, including positive, negative and zero balances.
- Open customer profiles and verify customer details, totals and ledger history.
- Test customer edits, selling-rate changes and deactivation. Confirm historical records remain intact.
- Verify that users without Customers permission cannot access the customer API.
- Use your physical phone: connect phone and PC to the same trusted private Wi-Fi, run `ipconfig` in PowerShell, find the IPv4 address of the active Wi-Fi adapter, and open `http://YOUR_IPV4:3001` on the phone. Keep `npm start` running. Leave APP_ORIGIN unset during local development. If blocked, check Windows Firewall and allow Node/port 3001 only on the private network. Do not disable the firewall, forward the port on the router or expose the development server publicly. Local HTTP is unencrypted: use test credentials only. Test menu, forms and buttons for horizontal overflow.
- Verify schema with `SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name;` and `SELECT * FROM current_stock;` (zero before entries). No default credentials or business data are seeded.

## API and file contract

| Route | Method | Access |
|---|---|---|
| `/api/auth/login` | POST | Public; JSON username/password |
| `/api/auth/me` | GET | Signed in; identity, permissions, CSRF token, navigation |
| `/api/auth/logout` | POST | Signed in, CSRF token |
| `/api/users` | GET | Manager |
| `/api/users` | POST | Manager; full_name, username, password, permissions; CSRF |
| `/api/users/:id` | PATCH | Manager; permissions, is_active; CSRF |
| `/api/customers` | GET | Customers permission; search, filter, page |
| `/api/customers` | POST | Customers permission; create shop + optional opening balance; CSRF |
| `/api/customers/:id` | GET | Customers permission; shop details and totals |
| `/api/customers/:id` | PATCH | Customers permission; edit shop and active status; CSRF |
| `/api/customers/:id/history` | GET | Customers permission; month and page |

Authenticated mutation requests must send `X-CSRF-Token` from `/api/auth/me`. Frontend uses `Rawah.api()`. Never trust a user ID supplied by the browser as the recorder. Use `req.user.id`. For every future business API, use `requirePermission('key')` (or an explicit narrow authorization rule). The UI cannot provide security by itself.

## Before production

Use a supported Node.js LTS version, HTTPS, a strong secret, secure session cookies, verified reverse-proxy configuration, a non-superuser database role, backups, manager recovery/password change workflow, deployment-specific rate limiting and real PostgreSQL/mobile tests. `NODE_ENV=production` requires `APP_ORIGIN` with HTTPS. Set `TRUST_PROXY=1` only when the actual hosting topology has exactly one trusted reverse proxy and that proxy sanitizes forwarded headers. Do not expose test accounts or the database publicly. The rate limiter is in memory and intended for one application instance.

Next: Production & Stock, then Line Sales and Payments, then Expenses, Billing, Monthly Analysis, and Deployment.