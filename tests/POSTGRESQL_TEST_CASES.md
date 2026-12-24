# Mobiedoor PostgreSQL Migration – Remaining Test Cases

## Purpose

This document contains the remaining QA test cases required to validate the Mobiedoor application after its PostgreSQL migration.

Previously completed backend and frontend tests are intentionally excluded.

These test cases are for planning and execution. They are not yet evidence of successful PostgreSQL testing.

---

## 1. PostgreSQL Database and Migration Tests

| ID | Test Case | Expected Result |
|---|---|---|
| PG-001 | Verify backend connection to PostgreSQL | Backend connects successfully |
| PG-002 | Execute PostgreSQL migrations on isolated QA database | All migrations complete successfully |
| PG-003 | Verify tables and columns against Prisma schema | Database structure matches schema |
| PG-004 | Verify indexes and unique constraints | Constraints work correctly |
| PG-005 | Verify foreign key relationships | Invalid references are rejected |
| PG-006 | Verify PostgreSQL enum values | Valid values are accepted |
| PG-007 | Verify database defaults | Defaults are applied correctly |
| PG-008 | Verify JSON storage and retrieval | JSON data is preserved correctly |
| PG-009 | Verify timestamp and timezone handling | Dates and times are stored and retrieved correctly |

## 2. Authentication Tests

| ID | Test Case | Expected Result |
|---|---|---|
| AUTH-001 | Login with valid credentials | Login succeeds |
| AUTH-002 | Login with invalid credentials | Login is rejected |
| AUTH-003 | Login with active user | Access is granted |
| AUTH-004 | Login with inactive user | Access is denied |
| AUTH-005 | Update user password | Password is updated correctly |
| AUTH-006 | Create and validate session | Session works correctly |
| AUTH-007 | Delete or invalidate session | Session access is rejected |
| AUTH-008 | Verify PostgreSQL login query aliases | Application reads returned fields correctly |

## 3. Transaction and Rollback Tests

| ID | Test Case | Expected Result |
|---|---|---|
| TX-001 | Execute successful transaction | All changes are committed |
| TX-002 | Force transaction failure | All changes are rolled back |
| TX-003 | Update multiple records in one transaction and force failure | No partial updates remain |
| TX-004 | Test password and session update rollback | Both changes roll back together |
| TX-005 | Trigger a constraint failure inside a transaction | Transaction leaves no partial changes |
| TX-006 | Verify database state after rollback | Original data remains unchanged |

## 4. PostgreSQL Concurrency Tests

| ID | Test Case | Expected Result |
|---|---|---|
| CON-001 | Perform simultaneous inventory increases | Final stock is correct |
| CON-002 | Perform simultaneous inventory decreases | Final stock is correct |
| CON-003 | Perform competing inventory deductions | Invalid deductions are rejected and stock never becomes negative |
| CON-004 | Create offers concurrently for the same request | No duplicate revision or inconsistent history |
| CON-005 | Create revised offers concurrently | Revision numbers remain unique |
| CON-006 | Accept and reject the same offer concurrently | Only one customer decision succeeds |
| CON-007 | Submit initial setup requests concurrently | Setup is completed only once |
| CON-008 | Create OTP requests concurrently | OTP operations remain consistent |
| CON-009 | Create duplicate customer requests concurrently | Duplicate requests are handled correctly |
| CON-010 | Perform admin inspection operations concurrently | No inconsistent updates occur |

## 5. Sell Mobile PostgreSQL Integration Tests

| ID | Test Case | Expected Result |
|---|---|---|
| SM-001 | Create customer request | Request is created correctly |
| SM-002 | Assign inspection | Correct staff assignment is saved |
| SM-003 | Complete inspection | Inspection status is updated |
| SM-004 | Create customer offer | Offer is saved correctly |
| SM-005 | Create revised offer | Revision number is correct |
| SM-006 | Accept an offer | Offer and request statuses are consistent |
| SM-007 | Reject an offer | Offer and request statuses are consistent |
| SM-008 | Record handover | Handover and request updates succeed together |
| SM-009 | Record admin payment | Payment is recorded correctly |
| SM-010 | Verify request and offer history | History records are consistent |

## 6. Final Regression Tests

| ID | Test Case | Expected Result |
|---|---|---|
| REG-001 | Run applicable backend tests with PostgreSQL configuration | All applicable tests pass |
| REG-002 | Run Sell Mobile integration tests against PostgreSQL | All applicable tests pass |
| REG-003 | Test frontend-to-backend application flows | Application works correctly |
| REG-004 | Verify health endpoint against PostgreSQL candidate | Health check succeeds |
| REG-005 | Verify readiness endpoint against PostgreSQL candidate | Database readiness is confirmed |
| REG-006 | Test database error handling | Errors are handled safely |
| REG-007 | Perform final regression testing | No existing functionality is broken |

---

## Execution Requirements

Before executing database-writing tests:

1. PostgreSQL integration-test infrastructure must support PostgreSQL.
2. Identified PostgreSQL compatibility issues must be addressed.
3. Previously exposed database credentials must be rotated.
4. A separate disposable QA database or Neon branch must be confirmed.
5. Least-privilege QA credentials must be provided.
6. Database isolation must be verified before running migrations or tests.

## Important Notes

- These test cases are pending execution.
- Existing MySQL test definitions do not count as PostgreSQL test results.
- Real PostgreSQL transaction, rollback and concurrency behavior must be verified.
- Do not use production or shared databases for test execution.
- Record actual results, evidence and defects when each test is performed.

## Final Acceptance Criteria

PostgreSQL migration testing can be considered complete only after all applicable test cases pass, identified defects are resolved, and the final regression results are reviewed.
