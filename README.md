# RAWAH Enterprises — Phase 7.5

Mobile-first, multi-product juice production, sales and accounts management.
Products and materials are configured in Production Cost. Product names and
bottle sizes can be corrected there without rewriting delivery snapshots. Grape Juice (220 ml)
is the original seeded product. Other juices can be created with their actual
bottle sizes and materials.

## Existing developers

Use your existing `dev` or `noob-developer` branch; sync with `main`.
Keep `.env`, `.git`, `node_modules`, existing database and other source files.
Resolve pending delivery retries and stop the app before applying Phase 7.5 files.
See `PHASE_7_5_GUIDE.md` in the package. Existing Phase 7 databases need no
new migration. Do not rerun `schema.sql`. No new npm dependencies.

## Fresh installation

1. Install dependencies with `npm ci`.
2. Create an empty PostgreSQL database named `rawah_enterprises`.
3. Run `database/schema.sql`, then `database/phase_5_delivery_migration.sql`,
   `database/phase_5a_product_catalog.sql`, and
   `database/phase_5b_multi_product.sql`, then `database/phase_6_expenses.sql`
   in that order, once each.
4. Create `.env` from `.env.example` using local database credentials and a
   random `SESSION_SECRET`. Do not commit `.env`.
5. Run `npm run create-manager` (minimum 8 characters, maximum 72 UTF-8 bytes).
6. Run `npm test` and `npm start`.
7. Use `ipconfig` and `http://YOUR_IPV4:3001` on a phone connected to the same
   trusted private Wi-Fi. Use test credentials on HTTP; do not expose the
   development server or database to the internet.

## Permissions

Manager controls users. Other accounts have independent page permissions.
Dashboard is read-only for stock; Production & Stock requires `stock`.
Delivery-only users can search shops and record visits/payments, but cannot
write stock directly or change default shop rates. Only managers and full
business-access partners can record another active agent's work. All writes
use the authenticated account for audit identity.

## Multi-product accounts and stock

One shop retains one running account. Grape's original default rate remains
in `customers.default_rate` (now optional); other rates are stored in
`customer_product_rates`. The view `customer_product_prices` exposes them
uniformly. All selling rates, including grape, are edited in Product selling
rates on each customer profile; editing shop details preserves prices. No price is guessed. Product selection in a delivery fills the
configured rate, which may be overridden for that visit.

Each delivery row is a product line with product identity, name and bottle
size snapshots. `visit_id` anchors all rows for one visit to the first row;
a payment is linked to that first row, or NULL for payment-only visits.
`customer_ledger` and `customer_balances` sum all products and payments.
`stock_ledger` tracks product_id; `product_current_stock` provides independent
stock counts. `current_stock` is an aggregate retained for compatibility and
must not be used to authorize product-specific sales.

The shared advisory lock serializes stock writes. Per-product daily balances
are checked before commit, including backdated movements. One failed line
rolls back the whole delivery, payment and request confirmation. Retrying the
same normalized request ID returns the original result.

## Production and operating expenses

Production Cost supports both per-product materials and shared electricity,
water, gas and Extra. Shared expenses are recorded once and not allocated to
individual products. Equipment is flagged separately within Extra. Historical
material labels and recorded amounts are preserved. Salary, Rent & Food records
actual payments, including partial salary payments, with employee administration
and monthly histories. Each expense stores the authenticated recorder.

## Billing

The Billing page lists saved delivery visits and supports month and text search.
One bill is reconstructed from the original snapshots of all product lines in
that visit; no new sale or payment is created when a bill is opened or printed.
The number is RW-YYYY- followed by the visit ID padded to at least six digits.
Samples and replacements have zero charges. Payment-only entries do not create
an invoice for goods. A bill shows delivery value, not the customer's current
balance or proof of payment. Print / Save as PDF uses browser printing. Share
prepares an A4 image-based PDF locally, opens the native share sheet when
supported over HTTPS, and otherwise downloads the file directly.
The billing permission controls the directory; delivery-only accounts can view
only individual bills they recorded or delivered. Customers do not get logins.
These are delivery bills, not a validated statutory tax invoice format.

Financial Dashboard metrics, monthly analysis, password recovery and deployment
hardening remain later phases. Expense entries are append-only in this version;
verify before entering real records. Automated tests simulate PostgreSQL;
real database and phone acceptance testing is required. Direct sharing requires
a supported HTTPS browser; the local HTTP testing workflow downloads the PDF.
