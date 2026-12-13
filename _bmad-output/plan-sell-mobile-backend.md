---
title: Restore Sell Mobile backend journey
type: bugfix
ticket: ''
created: '2026-12-13'
status: built
baseline_revision: '0a5d8378f8a3db13190db6ecbcabd55a45719a29'
route: full
route_source: auto
risk: high
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The Sell Mobile backend can return `SELL_MOBILE_DISABLED` or `SELL_MOBILE_NOT_READY` because the customer journey has no complete production bootstrap, and the catalogue seed bypasses readiness by enabling the journey and provisioning no pickup coverage.

**Approach:** Use the existing production Cloudinary credentials for private evidence storage, with server-side upload and short-lived signed access URLs; make backend startup provide every required customer-journey dependency, keep the seed from enabling until readiness conditions exist, add serviceability data, and cover the failure and success paths with focused tests.

## Boundaries & Constraints

**Always:** The public journey shall remain disabled unless real SMS delivery, OTP protection, private evidence storage, active catalogue/city/pin data, and a published questionnaire are available. Manual quotes may work independently of numeric valuation. Existing test-only in-memory providers shall not become production providers.

**Never:** Do not enable the journey from catalogue seeding alone. Do not expose public inspection evidence URLs or use public product-image storage for private evidence. Do not enable numeric market valuation as part of this backend journey fix.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| INV-1 | Journey readiness blocked | Missing OTP provider, evidence provider, catalogue, pin, or published questionnaire | Admin enable returns `409 SELL_MOBILE_NOT_READY` and does not persist enablement | Keep the existing public journey state unchanged |
| INV-2 | Journey enabled | All readiness dependencies configured and data present | Public sell routes become available; existing request history remains accessible when disabled | Bootstrap providers before routes are used |
| INV-3 | Private evidence upload | Staff uploads image for an assigned request | Evidence is stored by a private provider and metadata is persisted | Return a storage failure without creating metadata if upload fails |
| INV-4 | Seeded catalogue | Seed runs on a clean database | Brands, models, variants, cities, pickup pins, and questionnaire exist; journey enablement is not implicitly changed | Seed reports completed setup but does not bypass readiness |
| INV-5 | SMS configuration | Real provider credentials exist in development or production | SMS provider is configured and OTP issuance requires the server-side HMAC secret | Missing credentials return `503 PHONE_VERIFICATION_UNAVAILABLE` |

</frozen-after-approval>

## Code Map

- `apps/backend/src/server.ts` -- application bootstrap; currently configures MSG91 only in production and configures no evidence provider.
- `apps/backend/src/config.ts` -- validates deployment configuration; currently exposes Cloudinary and AI fields but no sell evidence provider settings.
- `apps/backend/src/sell-mobile/provider-adapters.ts` -- provider interfaces and in-memory-safe registries; evidence adapter has no concrete production implementation.
- `apps/backend/src/sell-mobile/lifecycle-service.ts:634-651` -- readiness gate for SMS, OTP secret, evidence storage, catalogue, pins, and questionnaire.
- `apps/backend/src/sell-mobile/authorization.ts:32-46` -- public journey gate and default `SELL_MOBILE_DISABLED` state.
- `apps/backend/src/sell-mobile/router.ts:390-402` -- admin feature-state enable endpoint.
- `apps/backend/src/scripts/seed-sell-mobile-catalog.ts:156-168` -- city/catalogue seed that enables the journey directly and creates no serviceability pins.
- `apps/backend/src/sell-mobile/router.test.ts` -- readiness and feature-state route coverage.
- `apps/backend/src/sell-mobile/lifecycle-service.test.ts` -- readiness, evidence, OTP, and valuation coverage.
- `.env.example` -- deployment variable template; currently omits Sell Mobile configuration.

## Tasks & Acceptance

**Execution:**
- [x] `apps/backend/src/config.ts`, `apps/backend/src/server.ts` -- add and validate the selected private evidence configuration and configure real SMS and evidence providers during bootstrap.
- [x] `apps/backend/src/sell-mobile/provider-adapters.ts` -- add or complete the production evidence provider implementation behind the existing interface.
- [x] `apps/backend/src/scripts/seed-sell-mobile-catalog.ts` -- stop direct journey enablement and add active pickup pin coverage consistent with supported cities.
- [x] `apps/backend/src/sell-mobile/router.test.ts`, `apps/backend/src/sell-mobile/lifecycle-service.test.ts`, `apps/backend/src/sell-mobile/provider-adapters.test.ts`, `apps/backend/src/scripts/seed-sell-mobile-catalog.test.ts`, `apps/backend/src/server.test.ts` -- verify readiness, private evidence handling, seed behavior, and development provider bootstrap.
- [x] `.env.example` -- document only the environment variables required by the implemented providers and feature gates.

**Acceptance Criteria:**
- WHEN an operator enables the customer journey, the system shall refuse enablement when any readiness dependency is missing and report `SELL_MOBILE_NOT_READY`.
- WHEN all readiness dependencies are configured, the system shall allow enablement and keep public Sell Mobile routes behind the persisted feature state.
- WHEN the catalogue seed runs, the system shall not change journey enablement and shall create active pickup coverage required by readiness.
- WHEN private evidence storage is unavailable, the system shall keep the evidence upload route unavailable and never expose evidence metadata as a public URL.
- WHEN the Sell Mobile unit suite runs, the focused readiness, OTP, evidence, and router tests shall pass.

## Implementation Notes

- Added an authenticated Cloudinary evidence provider with signed download URLs expiring after 10 minutes; app bootstrap now configures MSG91 and Cloudinary in non-test environments when their credentials are present.
- The catalogue seed no longer modifies journey enablement and now provisions one active pickup PIN for each seeded city.
- Added focused coverage for successful/missing readiness, provider bootstrap, private evidence upload and persistence failures, signed private URLs, and seed behavior.
- Public Sell Mobile routes now recheck readiness when enabled; the phone-verification endpoint retains its specific `PHONE_VERIFICATION_UNAVAILABLE` response when SMS or OTP configuration is missing.
- `npm run typecheck`, the focused sell-mobile suite (38 tests), and the development-provider bootstrap test pass. The integration suite was attempted but its preflight could not verify database identity; no integration tests ran.

## Plan Change Log

## Review Triage Log

- medium / patch: Persisted journey enablement could outlive provider or data readiness, allowing gated endpoints to continue. The public middleware now rechecks readiness, returns a generic disabled response for other unready routes, preserves `PHONE_VERIFICATION_UNAVAILABLE` for OTP issuance, and lets unrelated database/provider errors propagate.

## Verification

**Commands:**
- `cd apps/backend && npm run typecheck` -- expected: TypeScript reports no errors.
- `cd apps/backend && npx vitest run src/sell-mobile/router.test.ts src/sell-mobile/lifecycle-service.test.ts src/sell-mobile/provider-adapters.test.ts src/scripts/seed-sell-mobile-catalog.test.ts --no-file-parallelism` -- expected: focused readiness, private-storage, and seed tests pass.
- `cd apps/backend && npx vitest run src/server.test.ts -t "configures the real Sell Mobile providers" --no-file-parallelism` -- expected: development startup configures MSG91 and Cloudinary.
- `cd apps/backend && npm run test:sell-mobile:integration` -- expected: passes when the dedicated local `mobiedoor_sell_test` database is reachable and prepared; this run could not verify database identity.
