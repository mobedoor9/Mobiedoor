# MobieDoor

MobieDoor is a circular electronics platform for device collection, refurbishment, quality verification, and trusted resale.

## Phase 1 setup

The repository is an npm workspace monorepo:

- `apps/frontend` - React, Vite, TypeScript, Tailwind CSS, and React Router
- `apps/backend` - Express, TypeScript, Prisma, and the REST API foundation

## Local development

1. Install Node.js 20 or newer.
2. Copy `apps/backend/.env.example` to `apps/backend/.env`. For PostgreSQL, set `DATABASE_URL` to the application connection and `DIRECT_URL` to the direct connection used for migration/schema operations; localhost examples are in the file. For MySQL/TiDB, set `DATABASE_URL` to the local MySQL-compatible connection; `DIRECT_URL` is not used. Development mode rejects remote database hosts.
3. Install dependencies with `npm install`.
4. Create an empty local development database named `mobiedoor_dev` using the selected provider.
5. Validate and generate the matching client with provider-specific scripts: PostgreSQL uses `db:validate` and `db:generate`; MySQL/TiDB uses `db:validate:mysql` and `db:generate:mysql`.
6. Apply checked-in migrations with `npm run db:deploy --workspace @mobiedoor/backend` for PostgreSQL or `npm run db:deploy:mysql --workspace @mobiedoor/backend` for MySQL/TiDB. Never point these commands at production.
7. For development schema changes, use `db:migrate` for PostgreSQL or `db:migrate:mysql` for MySQL/TiDB to create migrations. The provider-specific `db:push` commands are for local development only, not production or as a substitute for checked-in migrations.
8. The Sell Mobile catalogue seed is optional and MySQL-only: `npm run seed:sell-mobile-catalog --workspace @mobiedoor/backend`. It accepts only development-mode loopback MySQL databases named `mobiedoor` or `mobiedoor_dev`. PostgreSQL setup does not run this seed.
9. Start both applications from the repository root with `npm run dev`, or start them in separate terminals:

   ```powershell
   npm run dev --workspace @mobiedoor/backend
   npm run dev --workspace @mobiedoor/frontend
   ```

The frontend runs on `http://localhost:5173`. Its `/api/*` requests are proxied by Vite to the backend at `http://localhost:4000` and have the `/api` prefix removed before reaching Express. If the backend uses another local address, set `API_PROXY_TARGET` in `apps/frontend/.env`; do not change `VITE_API_URL` from `/api`. The API endpoints are `/live` (process liveness), `/health` (database connectivity), and `/ready` (database plus required Sell Mobile tables).

Development uses convenient localhost defaults for `FRONTEND_URL` and `PORT`. Production does not use localhost fallbacks: `DATABASE_URL`, `FRONTEND_URL`, and `NODE_ENV=production` must be configured, and `FRONTEND_URL` must use HTTPS. The backend validates these settings at startup without logging their values.

## Production configuration

Set environment variables only through the separately approved release process and the hosting provider's secret/configuration manager.

The currently deployed production configuration is:

- Render `TRUST_PROXY=1`
- `ORIGIN_SECRET` is not configured

Phase 4C-2 is excluded from this consolidated release and remains deferred. It proposed, but does not currently deploy:

- Render `TRUST_PROXY=0` or `false`
- Matching `ORIGIN_SECRET` values in Render and Vercel

**Do not change the currently deployed Render or Vercel environment variables for this release.**

The production application provider is Neon PostgreSQL 18.7. For the separately authorized deployment, configure `DATABASE_URL` as the application connection and `DIRECT_URL` as the direct PostgreSQL connection for Prisma migration/schema operations. Set both only through the approved Render secret-management process; do not place connection URLs or credentials in this repository.

The legacy TiDB Serverless 8.5.3 migration workflow is manually gated and uses the MySQL Prisma configuration. It is not the Render application provider and must not be used for application builds or deployment.

Backend production values required by application startup are:

- `DATABASE_URL`
- `FRONTEND_URL`
- `NODE_ENV`

`DIRECT_URL` is required for PostgreSQL migration/schema operations, not normal application queries. To enable Repair Booking owner notifications, configure `REPAIR_BOOKING_NOTIFICATION_EMAIL`, `RESEND_API_KEY`, and `INQUIRY_NOTIFICATION_FROM` through the approved secret-management process. The owner inbox remains optional at startup; notifications are unavailable when any of these settings is missing. `INQUIRY_NOTIFICATION_FROM` is the shared sender address and does not change the existing inquiry-notification recipient. Delivery failures after booking persistence are logged without failing the booking response, and no automatic retry is available.

`PORT` is supplied by Render and defaults to `4000` for local runs.

Proxy configuration:

- `TRUST_PROXY=1` is the current deployed setting and must remain unchanged until the separately approved proxy release.
- Phase 4C-2 proxy-origin-secret changes are not included in this release.
- No deployment environment changes should be made based on code or documentation alone.

Provisioning-only names:

- `ADMIN_NAME`
- `ADMIN_EMAIL`
- `ADMIN_PASSWORD`
- `INITIAL_SETUP_SECRET` - one-time website setup secret, at least 32 characters

Testing-only name:

- `TEST_DATABASE_URL`

Production image uploads also require `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`. Store these only in the backend hosting provider's secret manager; never use `VITE_` names for secrets.

The Vercel frontend sends production API requests through the same-origin `/api` external rewrite to the Render backend. The rewrite removes `/api` before forwarding to Express, matching the Vite development proxy. Set the Vercel project's Production environment variable `VITE_API_URL` to exactly `/api`; production builds fail if it is missing or set to another value. Local development uses the same `/api` base through the Vite proxy configured in `apps/frontend/vite.config.ts`; only public API origins belong in `VITE_` variables.

Sessions are persisted through Prisma using the configured provider and use an `HttpOnly` cookie at `/`. Local development uses `SameSite=Lax`; production uses `SameSite=None; Secure`. Production requires HTTPS. State-changing requests must include the configured frontend `Origin`; requests from other origins, or production requests without an origin, are rejected to protect cookie-authenticated operations from CSRF.

The backend handles `SIGTERM` and `SIGINT`, stops accepting new requests, waits up to 10 seconds for active requests, disconnects Prisma, and then completes shutdown. Hosting platforms should send `SIGTERM` during graceful replacement. Rate limits use express-rate-limit's process-local `MemoryStore`, which periodically expires inactive keys but has no hard key-count cap. This is retained for the current single-instance Render Free deployment; assess memory growth under unusually high unique-IP traffic, and use a shared store before running multiple backend instances.

Repair Booking and enquiry CSV and XLSX exports are capped at 1,000 matching records per request. Larger exports return HTTP 413; apply filters to reduce the result set. This bound limits database results and in-memory XLSX generation size.

This consolidated release preserves Express/rate-limit behavior compatible with the current production `TRUST_PROXY=1` configuration. Phase 4C-2's dedicated resolver and origin-secret authentication are excluded.

Current Vercel Preview deployments route to the existing production Render backend. They are **not isolated staging environments** and must not be used to test proxy configuration changes against production. Phase 4C-2 environment changes and runtime proxy tests are deferred until an isolated test backend and explicitly approved verification plan exist.

## Frontend hosting and SPA routing

The frontend uses `BrowserRouter`. The active Vercel project is configured with Root Directory `apps/frontend`, so [apps/frontend/vercel.json](./apps/frontend/vercel.json) controls API rewriting, SPA fallback, and response security headers. The root [vercel.json](./vercel.json) is consistent for the API rewrite but is not the active project configuration. `/api/*` is rewritten to the Render backend, while other application paths are rewritten to `index.html`, so direct navigation or refreshes for `/admin`, `/products/:slug`, and nested routes work on Vercel.

For another static host, configure its equivalent “all application routes to `index.html`” fallback while leaving API requests routed to the backend. Set the frontend build output to `apps/frontend/dist` and configure `VITE_API_URL` at build time.

## Product prices and images

Product `priceInPaise` and `originalPriceInPaise` are integer paise in both provider schemas and in backend API payloads. The admin editor accepts INR, converts it to paise before submission, and displays stored paise as INR. Original price must exceed selling price to display a discount. No existing product values are converted or rewritten by this change; review legacy records before any future data migration.

Product images are uploaded directly from memory to Cloudinary with a 30-second request timeout; there is no local filesystem fallback. Because a successful upload can be abandoned before the product is saved, a future cleanup should first list Cloudinary assets in `mobiedoor/products`, wait at least 30 days, and compare each asset URL/public ID against every product's `imageUrls`. Start with a dry run and delete only confirmed unreferenced assets. No automatic or destructive cleanup is enabled.

## Public API

The backend uses JSON response envelopes. Successful responses return `{ "data": ... }`; paginated product responses also include `meta`. Errors return `{ "error": { "code": "...", "message": "..." } }`.

- `GET /health` - API health check
- `GET /live` - process liveness, independent of MySQL
- `GET /ready` - database and required Sell Mobile schema readiness
- `GET /products?search=&category=&sort=featured|price_asc|price_desc|newest&page=1&limit=12` - published product catalogue
- `GET /products/:id` - one published product by ID or slug
- `GET /categories` - categories represented by published products
- `POST /enquiries` - saves contact enquiries
- `POST /trade-in` - saves device collection requests
- `POST /partnerships` - saves business partnership enquiries

Public product and enquiry routes are backed by MySQL through Prisma. Products must be marked `isPublished` before appearing in the public catalogue.

## Admin setup

Phase 4 adds the protected operations workspace:

- `/admin/login` - secure session login
- `/admin` - protected dashboard
- `/admin/products/new` - protected product creation
- `/admin/products/:id/edit` - protected product editing, publishing, and unpublishing

Founder and Admin use the same permission set. Staff can access protected operational reads and enquiry workflows but cannot manage products, inventory, staff accounts, or system-level actions. These permissions are enforced by backend middleware, not only by the UI.

Provision the first admin manually without placing credentials in source control or command history. In PowerShell, set the values only in the current process, run the provisioning command, then clear them:

```powershell
$env:ADMIN_NAME = "Your Name"
$env:ADMIN_EMAIL = "you@example.com"
$env:ADMIN_PASSWORD = "use-a-unique-password-at-least-10-characters"
npm run provision:admin --workspace @mobiedoor/backend
Remove-Item Env:ADMIN_NAME, Env:ADMIN_EMAIL, Env:ADMIN_PASSWORD
```

The provisioning script hashes the password with bcrypt and never stores or prints the plaintext value. Sessions are stored as SHA-256 token hashes in MySQL and delivered through an HTTP-only cookie. Production sessions use `SameSite=None; Secure` cookies.

For a local-only Founder account, use the separate create-only command. The script prompts for the name and email, and accepts the password twice interactively without echoing:

```powershell
npm run provision:founder --workspace @mobiedoor/backend
```

The command requires `DATABASE_URL` to target a localhost development database, rejects production and isolated-test database names, refuses an existing email without changing it, and requires typing `CREATE FOUNDER` before inserting a `FOUNDER` user. It uses the existing bcrypt password helper and does not print or store the password in plaintext. Founder and Admin have the same backend management permissions; Staff remains restricted.

The one-time website setup flow is available at `/setup` only while no Founder/Admin
exists and `INITIAL_SETUP_SECRET` is configured. Set this secret through the backend
environment or hosting secret manager; never put it in frontend environment variables
or source control. Apply the `20261107173000_add_initial_setup_state` migration before
using the page. A successful setup creates one Founder account and permanently closes
the setup flow. Existing Founder/Admin accounts are never modified.

Login uses a 60-request/minute IP volume limit that retains only invalid-credential and rate-limited responses, plus a 20-invalid-credential/15-minute IP limit. Successful logins, validation failures, and server failures do not consume those counters. Registration is limited to 30 valid attempts per 15 minutes/IP; validation and server failures are excluded, while duplicate-email conflicts count. These IP-based limits can still affect users sharing a busy network. There are no account-specific lockouts. Unknown accounts receive dummy bcrypt verification to reduce account-enumeration timing differences.

Public enquiry mutations and authenticated admin mutations are rate-limited. The backend uses Helmet, a configured CORS origin, explicit origin checks for state-changing requests, request-body limits, Zod validation, and structured authorization errors. Admin mutations require a valid session and role. Expired sessions are cleaned up hourly; cleanup only deletes sessions whose expiry is in the past.

## Admin API

- `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`
- `GET /auth/setup-status`, `POST /auth/setup`
- `GET /admin/dashboard`
- `GET /admin/products`
- `POST /admin/products`, `PATCH /admin/products/:id`, `DELETE /admin/products/:id`
- `PATCH /admin/products/:id/publish`
- `POST /admin/products/:id/inventory`
- `POST /admin/product-images` - Founder/Admin-only multipart upload (`image` field), validated and stored in Cloudinary
- `GET /admin/inventory/history`
- `GET/PATCH /admin/enquiries/:id`
- `GET/PATCH /admin/trade-ins/:id`
- `GET/PATCH /admin/partnerships/:id`
- `GET/POST/PATCH /admin/staff`
- `GET /admin/activity?action=&userId=&from=&to=`
- `GET/POST/PATCH /admin/categories`
- `GET/PUT /admin/settings/:key`

Enquiry list endpoints support `status`, `search`, `page`, and `limit` query parameters and return pagination metadata. Inventory history returns real adjustment records with product, user, quantity, timestamp, and reason.

Important admin actions create activity-log records without passwords, tokens, or secrets.

## Sell Mobile

The feature is isolated at `/sell-mobile` for customers and `/admin/sell-mobile` for authorized staff. It does not change the existing catalogue or `/trade-in` flow. The customer journey defaults to disabled and enabling it through the admin flow requires a real SMS provider, OTP HMAC key, private evidence-storage provider, active device/city/PIN data, and a published questionnaire. The local-only catalogue seed enables local catalogue browsing; it does not add market observations or enable numerical valuation.

`SELL_MOBILE_OTP_HMAC_SECRET` and `SELL_MOBILE_IMEI_HMAC_SECRET` must each be separately configured with at least 32 characters. Raw OTPs and IMEIs are not stored. Inspection evidence storage is deliberately unavailable until a private provider supports expiring, authorized access; the public product-image Cloudinary endpoint is not used for inspection photos.

Market observations distinguish advertised listings, completed sales, MobieDoor purchase prices, and MobieDoor resale prices. Only sufficiently confident, fresh, independently approved completed-sale and MobieDoor resale observations are used by the deterministic median-based estimator. Listings and MobieDoor purchase prices are not treated as resale transactions. No external market-data, SMS, evidence-storage, or payment provider is configured by this repository, so no live market price or gateway-confirmed payment is claimed. Numerical quotes remain disabled unless `SELL_MOBILE_NUMERIC_VALUATION_ENABLED=true` and the approved evidence and pricing-policy gates pass; manual assessment is the fallback.

The additive Sell Mobile migrations are under `apps/backend/prisma/migrations/20261129171500_sell_mobile_foundation` and `apps/backend/prisma/migrations/20261129203000_sell_mobile_lifecycle`. They are applied only by the explicit local migration step above; they are not applied automatically at backend startup. The Sell Mobile integration suite uses the separate `mobiedoor_sell_test` database and a read-only preflight that refuses to run when its global feature-state or pricing-policy row already exists. Never use the ordinary `mobiedoor` or production database for integration tests.

## Verification

Run the current checks with:

```powershell
npm run db:validate
npm run db:generate
npm run db:validate:mysql
npm run db:generate:mysql
npm run typecheck
npm run build
npm run test --workspace @mobiedoor/backend
```

The Prisma validation and generation commands are provider-specific and do not connect to a database. Backend unit tests cover mocked API contracts, validation, health/readiness responses, unauthenticated access, and Founder/Admin/Staff authorization gates. Database integration tests are separate and require an explicitly configured disposable test database. Frontend price tests cover INR/paise conversion, formatted INR display, and discount calculation with `npm test --workspace @mobiedoor/frontend`. The admin UI does not display passwords or session tokens. For end-to-end authenticated testing, provision a non-production test account in a separate database and use the login flow; never use production credentials or data.

The endpoint checks should be run with the backend started via `npm run dev --workspace @mobiedoor/backend`. The frontend product catalogue and product details use the live API; contact, trade-in, and partnership forms display success only after the backend returns a `201` response.

## Current limitations

- Authenticated database integration tests are available through `npm run test:integration --workspace @mobiedoor/backend`. They require a valid, explicit loopback MySQL or PostgreSQL `TEST_DATABASE_URL` pointing exactly to `mobiedoor_test` or `mobedoor_feature_test`, fail fast otherwise, and never fall back to `DATABASE_URL`.
- Analytics are intentionally limited to real aggregate counts and relative bars from dashboard metrics; no time-series reporting exists yet.
- Product categories retain the legacy string field for catalogue compatibility. Managed categories are stored separately and merged into the public category response.
- A Founder/Admin account must be provisioned manually; no default password or seeded account is created.
- Product images are uploaded through the authenticated Founder/Admin-only Cloudinary endpoint. The backend accepts only HTTPS URLs hosted by `res.cloudinary.com` when saving products. Existing records containing legacy localhost upload URLs must be re-uploaded from the admin product editor; no database reset or destructive migration is required.
- Production still requires managed database backups, restore testing, structured log collection, uptime monitoring, and a controlled `prisma migrate deploy` release step. Do not use `prisma db push` in production.
- Proxy rollback for this release restores the previously deployed configuration and backend revision: `TRUST_PROXY=1` and no deployed `ORIGIN_SECRET`. The consolidated release itself is compatible with that configuration.

Never commit `.env` files or real credentials.

## Isolated integration-test database

Integration tests must use a separate, non-production MySQL or PostgreSQL database. The test suite does not infer or reuse `apps/backend/.env`; it requires `TEST_DATABASE_URL` and verifies the URL before importing the application or Prisma client. Do not use a development or production customer database.

1. Create an empty disposable database and test-only credentials for the selected provider. For MySQL, use a database/user such as `mobiedoor_test`; do not grant the test user access to `mobiedoor`. For PostgreSQL, create an empty `mobiedoor_test` database and a separate test role with access only to that database.
2. Copy `apps/backend/.env.test.example` to a local, ignored `.env.test` file and replace the placeholder with the selected provider's test URL. For PostgreSQL, set `DATABASE_URL` and `DIRECT_URL` to the same disposable local test database. Never commit that file.
3. In PowerShell, set the URL only for the current process:

```powershell
$env:TEST_DATABASE_URL = "mysql://test_user:test_password@localhost:3306/mobiedoor_test"
$env:DATABASE_URL = $env:TEST_DATABASE_URL
npm run db:generate:mysql --workspace @mobiedoor/backend
npm run db:deploy:mysql --workspace @mobiedoor/backend
npm run test:integration --workspace @mobiedoor/backend
Remove-Item Env:TEST_DATABASE_URL, Env:DATABASE_URL
```

For PostgreSQL, set all three URLs to the same disposable localhost test database. `DATABASE_URL` is the application connection and `DIRECT_URL` is Prisma's direct migration/schema connection:

```powershell
$env:TEST_DATABASE_URL = "postgresql://test_user:test_password@localhost:5432/mobiedoor_test"
$env:DATABASE_URL = $env:TEST_DATABASE_URL
$env:DIRECT_URL = $env:TEST_DATABASE_URL
npm run db:generate --workspace @mobiedoor/backend
npm run db:deploy --workspace @mobiedoor/backend
npm run test:integration --workspace @mobiedoor/backend
Remove-Item Env:TEST_DATABASE_URL, Env:DATABASE_URL, Env:DIRECT_URL
```

The migration command above targets only the explicitly supplied test database. It must not be run with the development `.env` URL. The integration suite uses unique fixture email/product prefixes, never prints passwords or URLs, and removes only records it created. If the test URL is missing or unsafe, the command fails before Prisma/server initialization and no database operation is attempted.
