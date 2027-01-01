import { describe, expect, it } from "vitest";
import {
  validateSellMobileTestDatabaseUrl,
  validateTestDatabaseUrl,
} from "./integration-test-database.js";

describe("integration test database URL validation", () => {
  it("requires TEST_DATABASE_URL rather than falling back to DATABASE_URL", () => {
    expect(() => validateTestDatabaseUrl(undefined)).toThrow(
      "TEST_DATABASE_URL is required for database integration tests.",
    );
    expect(() => validateTestDatabaseUrl("  ")).toThrow(
      "TEST_DATABASE_URL is required for database integration tests.",
    );
  });

  it.each(["mobiedoor_test", "mobedoor_feature_test"])("accepts approved database %s on loopback MySQL", database => {
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
      const url = `mysql://${host}:3306/${database}`;
      expect(validateTestDatabaseUrl(url)).toBe(url);
    }
  });

  it("rejects remote hosts", () => {
    for (const url of [
      "mysql://db.example.com/mobedoor_feature_test",
      "postgresql://ep-example.neon.tech:5432/mobiedoor_test",
    ]) {
      expect(() => validateTestDatabaseUrl(url))
        .toThrow("TEST_DATABASE_URL must target a local MySQL or PostgreSQL database mobiedoor_test or mobedoor_feature_test.");
    }
  });

  it.each([
    "mobiedoor",
    "mobiedoor_lifecycle_validation",
    "mobiedoor_sell_test",
    "mobedoor_test",
    "other_database",
  ])("rejects database name %s", database => {
    expect(() => validateTestDatabaseUrl(`mysql://localhost/${database}`))
      .toThrow("TEST_DATABASE_URL must target a local MySQL or PostgreSQL database mobiedoor_test or mobedoor_feature_test.");
  });

  it("rejects malformed URLs", () => {
    expect(() => validateTestDatabaseUrl("not-a-database-url"))
      .toThrow("TEST_DATABASE_URL must target a local MySQL or PostgreSQL database mobiedoor_test or mobedoor_feature_test.");
  });

  it("rejects unsupported protocols", () => {
    expect(() => validateTestDatabaseUrl("sqlite://localhost/mobedoor_feature_test"))
      .toThrow("TEST_DATABASE_URL must target a local MySQL or PostgreSQL database mobiedoor_test or mobedoor_feature_test.");
  });

  it.each(["postgres", "postgresql"])("accepts approved names on loopback %s", protocol => {
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
      const url = `${protocol}://${host}:5432/mobedoor_feature_test`;
      expect(validateTestDatabaseUrl(url)).toBe(url);
    }
  });
});

describe("Sell Mobile integration test database URL validation", () => {
  it("requires SELL_MOBILE_TEST_DATABASE_URL", () => {
    expect(() => validateSellMobileTestDatabaseUrl(undefined)).toThrow(
      "SELL_MOBILE_TEST_DATABASE_URL is required for database integration tests.",
    );
    expect(() => validateSellMobileTestDatabaseUrl("  ")).toThrow(
      "SELL_MOBILE_TEST_DATABASE_URL is required for database integration tests.",
    );
  });

  it.each(["localhost", "127.0.0.1", "[::1]"])("accepts local MySQL host %s for mobiedoor_sell_test", host => {
    const url = `mysql://${host}:3306/mobiedoor_sell_test`;
    expect(validateSellMobileTestDatabaseUrl(url)).toBe(url);
  });

  it("rejects remote hosts", () => {
    expect(() => validateSellMobileTestDatabaseUrl("mysql://db.example.com/mobiedoor_sell_test"))
      .toThrow("SELL_MOBILE_TEST_DATABASE_URL must target local MySQL database mobiedoor_sell_test.");
  });

  it.each(["mobiedoor_test", "mobiedoor", "production", "other_database"])(
    "rejects database name %s",
    database => {
      expect(() => validateSellMobileTestDatabaseUrl(`mysql://localhost/${database}`))
        .toThrow("SELL_MOBILE_TEST_DATABASE_URL must target local MySQL database mobiedoor_sell_test.");
    },
  );

  it("rejects malformed URLs and unsupported protocols", () => {
    expect(() => validateSellMobileTestDatabaseUrl("not-a-database-url"))
      .toThrow("SELL_MOBILE_TEST_DATABASE_URL must target local MySQL database mobiedoor_sell_test.");
    expect(() => validateSellMobileTestDatabaseUrl("postgresql://localhost/mobiedoor_sell_test"))
      .toThrow("SELL_MOBILE_TEST_DATABASE_URL must target local MySQL database mobiedoor_sell_test.");
  });
});
