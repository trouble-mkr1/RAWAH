# RAWAH Enterprises — Phase 5

Mobile-first sales, production and accounts management for RAWAH Grape Juice (220 ml).

Implemented: login and independent page permissions, customer accounts and
opening balances, production and stock ledger, and Line Sales with Cash/UPI
collections. Dashboard includes a read-only stock summary. Production & Stock
is now a separate protected page. Expenses, final printable billing, financial
Dashboard metrics, and monthly analysis are later phases.

## Existing developers

Use your existing `dev` or `noob-developer` branch and sync from `main`.
Keep `.env`, `.git`, `node_modules`, the existing database and all previous
source files. Apply only the files in the Phase 5 ZIP. See `PHASE_5_GUIDE.md`
in the ZIP for the exact changes, migration and phone acceptance tests.

Do not run `database/schema.sql` again on an existing database. Execute
`database/phase_5_delivery_migration.sql` on your local `rawah_enterprises`
database before starting Phase 5. This adds a single request-deduplication
table and does not modify existing production, customer or payment records.

```powershell
npm test
npm start
```

## New local installations

1. Install the existing dependencies using `npm ci`.
2. Create an empty PostgreSQL database named `rawah_enterprises`.
3. In that database, run `database/schema.sql` exactly once, then run
   `database/phase_5_delivery_migration.sql`.
4. Create `.env` from `.env.example`, supplying your PostgreSQL credentials
   and a strong random `SESSION_SECRET`. Keep `.env` private.
5. Run `npm run create-manager` once and create the manager credentials
   (minimum 8 characters, maximum 72 UTF-8 bytes).
6. Run `npm test` and `npm start`.
7. Open `http://localhost:3001` and sign in.

For phone testing: use the PC and phone on the same trusted private Wi-Fi,
run `ipconfig` and open `http://YOUR_IPV4:3001` on the phone. Keep APP_ORIGIN
unset for local development. Use temporary test credentials on HTTP; do not
expose the development server or its database to the internet.

## Permissions

The manager has every permission, including creating and changing users.
Other accounts use the independent checkboxes in Manage Users.

- `dashboard`: business overview and read-only stock summary.
- `stock`: `/stock`, stock history, production and adjustments.
- `delivery`: `/delivery`, limited customer lookup, available stock count,
  recording deliveries and customer payments.
- `customers`: customer creation, edits, opening balances and account history.
- `production_cost`, `salary_expenses`, `billing`, `analysis`: independent
  protected pages for later phases.

Delivery-only accounts cannot open Dashboard, Production & Stock, Customers
or other pages. They cannot call stock mutations or the full customer API.
Production-only accounts land on `/stock`. A Dashboard-only account sees the
summary but cannot create or adjust stock. Manager and full-access partners
can select another active delivery agent; partial-access users must use
their own identity. Every write records the authenticated account.

## Ledgers

One delivery may contain sold bottles, samples and replacements. Only sold
bottles are charged; all three quantities reduce saleable stock. A payment
may be recorded with a delivery or independently, with no stock movement.
The payment method is Cash or UPI. Current customer balances come from
`customer_balances`; available bottles come from `current_stock`.

The stock transaction lock serializes production, adjustments and deliveries.
The stock ledger checks every business day's closing balance, including
backdated entries. Delivery/payment/request records commit together or roll
back together. A repeated request ID with the same normalized data returns
the original confirmation rather than creating another transaction.

Do not manually change old stock or payment rows in SQL. Use reasoned stock
adjustments where appropriate and preserve the account history. Final billing,
financial corrections/returns, password recovery, backups and deployment
hardening remain future tasks. Do not use this development build for live
business accounts before local acceptance testing and deployment review.

Automated tests use simulated PostgreSQL and DOM fixtures. They do not
replace testing with a real PostgreSQL database and physical phones.
