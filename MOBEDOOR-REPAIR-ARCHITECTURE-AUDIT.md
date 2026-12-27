# MOBEDOOR Repair Booking Architecture Audit

## 1. Existing application architecture

Mobedoor is a React/TypeScript/Vite frontend with an Express/TypeScript backend and Prisma/MySQL persistence. The backend exposes public customer workflows and authenticated Founder/Admin/Staff management routes. Session authentication uses an HttpOnly cookie and role middleware in `apps/backend/src/auth.ts`.

## 2. Frontend files relevant to Repair

- `apps/frontend/src/main.tsx`: public Trade-in and Repair Booking routes, admin dashboard routing, and Operations integration.
- `apps/frontend/src/admin-dashboard.tsx`: independent Summary, Products, and Operations states, including Trade-in and Repair summaries.
- `apps/frontend/src/repair-admin.tsx`: Admin/Founder Repair management in Operations.
- `apps/frontend/src/repair-booking.tsx`: public Repair Booking form.
- `apps/frontend/src/styles.css`: shared responsive styles and existing design-system conventions.
- `apps/frontend/src/admin-enquiry.tsx`: existing enquiry list presentation patterns.

The public Trade-in route remains `/trade-in`. The Repair Booking route and Operations management UI were added after Phases 1-3; Repair management occupies the former Trade-in management tab position.

## 3. Backend files relevant to Repair

- `apps/backend/src/server.ts`: public validation, mutation limiters, route handlers, role guards, and generic error handling.
- `apps/backend/src/auth.ts`: session-cookie authentication and `requireRoles`.
- `apps/backend/src/lib/prisma.ts`: shared Prisma client.
- `apps/backend/src/inquiry-notifications.ts`: existing Resend notification implementation.
- `apps/backend/src/server.test.ts`: existing route contract tests.
- `apps/backend/src/integration.test.ts`: isolated MySQL integration workflows.
- `apps/backend/src/integration-fixture-cleanup.ts`: integration fixture cleanup.

## 4. Database structure

Prisma uses MySQL, `cuid()` identifiers, mapped snake-case columns, enums, explicit indexes, and named migrations. Existing Trade-in persistence is the `TradeInEnquiry` model. Repair is implemented as an independent `RepairBooking` model and is not a variant or alias of Trade-in.

The Repair model includes a unique booking reference, optional customer and assignee relationships, normalized phone number, device details, issue description, address, appointment date/time, status, admin notes, timestamps, and search/status indexes.

## 5. Existing Trade-in dependencies

Trade-in remains separate in `TradeInEnquiry`, the public `/trade-in` submission route, and the `/admin/trade-ins` backend endpoint. The dashboard retains its Trade-in summary count. Repair Booking uses separate persistence and appears in Operations in place of the former Trade-in management tab. The Repair implementation does not change or delete Trade-in records.

## 6. Existing email infrastructure

The existing `inquiry-notifications.ts` uses Resend with `RESEND_API_KEY` and `INQUIRY_NOTIFICATION_FROM`, and has a single owner recipient `mobiedoor3@gmail.com`. Repair Booking sends the owner notification after persistence; notification failures do not undo a saved booking.

## 7. Admin authorization design

- Founder: repair list/detail/export/status management.
- Admin: repair list/detail/export/status management.
- Staff: no access to Repair Booking records or management endpoints.
- Customer: no access to list, view, export, or update Repair Booking records.
- Unauthenticated: public booking creation only.

## 8. Implemented Repair architecture

Repair uses dedicated persistence and routes. Public creation is separate from Admin management. The implementation uses Zod input validation, normalized 10-digit Indian mobile values, explicit status transitions, Prisma parameterized queries, compare-and-update concurrency protection, and generic error responses.

## 9. Core implementation files

- `apps/backend/prisma/schema.prisma`
- `apps/backend/prisma/migrations/20261225113858_repair_booking_foundation/migration.sql`
- `apps/backend/src/server.ts`
- `apps/backend/src/inquiry-notifications.ts`
- `apps/backend/src/integration-fixture-cleanup.ts`
- `apps/backend/src/integration.test.ts`
- `apps/backend/src/setup.integration.test.ts`
- `apps/backend/src/repair-bookings.test.ts`
- `apps/frontend/src/main.tsx`
- `apps/frontend/src/admin-dashboard.tsx`
- `apps/frontend/src/repair-admin.tsx`
- `apps/frontend/src/repair-booking.tsx`

## 10. Foundation artifacts

- The Repair Prisma migration, dedicated backend tests, this architecture audit, and `MOBEDOOR-REPAIR-PHASE-1-3-COMPLETION-REPORT.md` were added during the implementation work.

## 11. Potential regression risks

- Migration history must be applied consistently to every environment.
- Status-transition behavior must remain synchronized with the frontend status controls.
- Indian mobile normalization must not alter existing Trade-in or Sell Mobile fields.
- Optional customer relations must remain nullable.
- Concurrency protection must include expected-status checks for safe updates.

## 12. Implementation decisions

- Initial status: `PENDING`.
- Allowed status transitions are explicitly whitelisted.
- Admin/Founder manage status. Staff and Customers cannot list, view, export, or update Repair Booking records.
- Appointment date must be future and time must fall between 09:00 and 18:00 on 30-minute boundaries.
- Public responses never include `adminNotes`.
- The owner notification is requested only after booking persistence succeeds; notification failure does not invalidate the booking.
