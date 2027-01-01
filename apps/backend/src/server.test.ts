import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import { MemoryStore, rateLimit } from "express-rate-limit";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { strFromU8, unzipSync } from "fflate";
import { app, generateCloudinarySignature, getCloudinaryErrorDetails, getDatabaseUnavailableCode, getReadinessTablesQuery, isCloudinaryImageUrl, isProductInventoryHistoryConstraintError, isTransientPrismaReadError, retryPrismaRead } from "./server.js";
import { hashPassword } from "./auth.js";
import { assertLocalDevelopmentDatabaseUrl, config } from "./config.js";
import { prisma } from "./lib/prisma.js";
import { ResendApiError } from "./inquiry-notifications.js";
import { MAX_ENQUIRY_EXPORT_ROWS } from "./enquiry-export.js";

const { ownerInquiryNotificationMock } = vi.hoisted(() => ({
  ownerInquiryNotificationMock: vi.fn(),
}));
vi.mock("./inquiry-notifications.js", async importOriginal => {
  const actual = await importOriginal<typeof import("./inquiry-notifications.js")>();
  return { ...actual, sendOwnerInquiryNotification: ownerInquiryNotificationMock };
});

vi.mock("./auth.js", async importOriginal => {
  const actual = await importOriginal<typeof import("./auth.js")>();
  return { ...actual, cleanupExpiredSessions: vi.fn().mockResolvedValue({ count: 0 }) };
});

const rateLimitTestPassword = "correct-password-2026!";

async function createRateLimitTestUser(id: string, email: string) {
  return {
    id,
    name: "Rate Limit Customer",
    email,
    passwordHash: await bcrypt.hash(rateLimitTestPassword, 4),
    role: "CUSTOMER" as const,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

async function withProxyTrust<T>(trustProxy: false | number, run: () => Promise<T>) {
  const originalTrustProxy = app.get("trust proxy");
  app.set("trust proxy", trustProxy);
  try {
    return await run();
  } finally {
    app.set("trust proxy", originalTrustProxy);
  }
}

function loginAttempt(ip: string, email: string, password = "incorrect-password-2026!") {
  return request(app)
    .post("/auth/login")
    .set("X-Forwarded-For", ip)
    .send({ email, password });
}

function mockLoginTransaction(user: {
  id: string;
  name: string;
  email: string;
  role: "CUSTOMER" | "STAFF" | "ADMIN";
  passwordHash: string;
  isActive: boolean;
}) {
  const createSession = vi.fn().mockResolvedValue({ id: "session-1" });
  const queryRaw = vi.fn().mockResolvedValue([user]);
  const transaction = {
    $queryRaw: queryRaw,
    session: { create: createSession },
  } as unknown as Prisma.TransactionClient;
  const transactionSpy = vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transaction));
  return { createSession, queryRaw, transactionSpy };
}

function authenticatedSession(token: string, user: { id: string; name: string; email: string; role: string }) {
  return {
    id: `${user.id}-session`,
    tokenHash: createHash("sha256").update(token).digest("hex"),
    userId: user.id,
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    user: { ...user, isActive: true },
  };
}

function expectRetryAfterWithinWindow(response: request.Response, windowMs: number, windowStartedAt: number) {
  const retryAfter = Number(response.headers["retry-after"]);
  const expectedRemainingSeconds = Math.ceil((windowStartedAt + windowMs - Date.now()) / 1000);
  expect(retryAfter).toBeGreaterThanOrEqual(expectedRemainingSeconds - 2);
  expect(retryAfter).toBeLessThanOrEqual(expectedRemainingSeconds + 2);
}

function runCorsPreflightScenario(
  frontendUrl: string,
  expectedDeploymentEnvironment: "production" | "preview",
  allowedOrigins: string[],
  rejectedOrigins: string[],
) {
  const environment = { ...process.env };
  delete environment.DEPLOYMENT_ENV;
  delete environment.FRONTEND_ALLOWED_ORIGINS;
  delete environment.MSG91_AUTH_KEY;
  delete environment.MSG91_OTP_TEMPLATE_ID;
  delete environment.SELL_MOBILE_AI_ENDPOINT;
  delete environment.SELL_MOBILE_AI_API_KEY;
  delete environment.SELL_MOBILE_AI_MODEL;
  Object.assign(environment, {
    NODE_ENV: "production",
    FRONTEND_URL: frontendUrl,
    DATABASE_URL: "mysql://test.invalid/mobiedoor",
    CLOUDINARY_CLOUD_NAME: "test-cloud",
    CLOUDINARY_API_KEY: "test-key",
    CLOUDINARY_API_SECRET: "test-secret",
    RESEND_API_KEY: "test-resend-key",
    INQUIRY_NOTIFICATION_FROM: "notifications@example.test",
    DOTENV_CONFIG_PATH: join(tmpdir(), `mobiedoor-cors-missing-${process.pid}.env`),
    PORT: "4000",
    TRUST_PROXY: "0",
  });

  const script = `
    import assert from "node:assert/strict";
    const { config } = await import("./src/config.ts");
    assert.equal(config.deploymentEnvironment, ${JSON.stringify(expectedDeploymentEnvironment)});
    process.env.NODE_ENV = "test";
    const { app } = await import("./src/server.ts");
    const { default: request } = await import("supertest");
    const allowedOrigins = ${JSON.stringify(allowedOrigins)};
    const rejectedOrigins = ${JSON.stringify(rejectedOrigins)};

    for (const origin of allowedOrigins) {
      const response = await request(app)
        .options("/auth/login")
        .set("Origin", origin)
        .set("Access-Control-Request-Method", "POST");
      assert.equal(response.status, 204);
      assert.equal(response.headers["access-control-allow-origin"], origin);
      assert.equal(response.headers["access-control-allow-credentials"], "true");
    }

    for (const origin of rejectedOrigins) {
      const response = await request(app)
        .options("/auth/login")
        .set("Origin", origin)
        .set("Access-Control-Request-Method", "POST");
      assert.equal(response.headers["access-control-allow-origin"], undefined);
      assert.equal(response.headers["access-control-allow-credentials"], undefined);
    }
  `;

  expect(() => execFileSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", script],
    { cwd: fileURLToPath(new URL("../", import.meta.url)), env: environment, stdio: "pipe" },
  )).not.toThrow();
}

describe("public API security and contracts", () => {
  it("allows credentialed Production preflights from all approved origins and rejects untrusted origins", () => {
    runCorsPreflightScenario(
      "https://www.mobedoor.com",
      "production",
      [
        "https://www.mobedoor.com",
        "https://mobiedoor.vercel.app",
        "https://mobiedoor-lvf37fmf7-manojadepu17s-projects.vercel.app",
      ],
      ["https://untrusted.example"],
    );
  });

  it("allows the Preview preflight and rejects every Production origin", () => {
    runCorsPreflightScenario(
      "https://mobiedoor-git-fix-tidb-sell-mobil-c2626b-manojadepu17s-projects.vercel.app",
      "preview",
      ["https://mobiedoor-git-fix-tidb-sell-mobil-c2626b-manojadepu17s-projects.vercel.app"],
      [
        "https://www.mobedoor.com",
        "https://mobiedoor.vercel.app",
        "https://mobiedoor-lvf37fmf7-manojadepu17s-projects.vercel.app",
        "https://untrusted.example",
      ],
    );
  });

  it("adds no-store cache protection to successful API responses", async () => {
    const response = await request(app)
      .options("/auth/login")
      .set("Origin", config.frontendUrl)
      .set("Access-Control-Request-Method", "POST");

    expect(response.status).toBe(204);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.headers["access-control-allow-origin"]).toBe(config.frontendUrl);
    expect(response.headers["access-control-allow-credentials"]).toBe("true");
  });

  it("does not reflect untrusted origins in preflight responses", async () => {
    const response = await request(app)
      .options("/auth/login")
      .set("Origin", "https://untrusted.example")
      .set("Access-Control-Request-Method", "POST");

    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
    expect(response.headers["access-control-allow-credentials"]).toBeUndefined();
  });

  it("allows the equivalent loopback frontend origin without allowing arbitrary origins", async () => {
    const frontend = new URL(config.frontendUrl);
    const loopbackAlias = new URL(config.frontendUrl);
    loopbackAlias.hostname = frontend.hostname === "localhost" ? "127.0.0.1" : "localhost";

    if (config.frontendOrigins.includes(loopbackAlias.origin)) {
      const preflight = await request(app)
        .options("/auth/login")
        .set("Origin", loopbackAlias.origin)
        .set("Access-Control-Request-Method", "POST");

      expect(preflight.status).toBe(204);
      expect(preflight.headers["access-control-allow-origin"]).toBe(loopbackAlias.origin);
    }

    const rejected = await request(app)
      .post("/auth/login")
      .set("Origin", "https://untrusted.example")
      .send({ email: "not-an-email", password: "short" });

    expect(rejected.status).toBe(403);
    expect(rejected.body.error.code).toBe("ORIGIN_NOT_ALLOWED");
    expect(rejected.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("rejects state-changing requests without an Origin header in Production", async () => {
    const originalIsProduction = config.isProduction;
    config.isProduction = true;

    try {
      const response = await request(app)
        .post("/auth/login")
        .send({ email: "not-an-email", password: "short" });

      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("ORIGIN_REQUIRED");
    } finally {
      config.isProduction = originalIsProduction;
    }
  });

  it("adds no-store cache protection to API error responses", async () => {
    const response = await request(app).post("/auth/login").send({ email: "not-an-email", password: "short" });

    expect(response.status).toBe(400);
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });

  it("adds no-store cache protection to a successful health response without querying a database", async () => {
    const query = vi.spyOn(prisma, "$queryRaw").mockResolvedValueOnce([] as never);

    try {
      const response = await request(app).get("/health");

      expect(query).toHaveBeenCalledOnce();
      expect(response.status).toBe(200);
      expect(response.headers["cache-control"]).toBe("private, no-store");
    } finally {
      query.mockRestore();
    }
  });

  it("adds no-store cache protection to an unexpected server error without querying a database", async () => {
    const query = vi.spyOn(prisma, "$queryRaw").mockRejectedValueOnce(new Error("Simulated test failure"));

    try {
      const response = await request(app).get("/health");

      expect(query).toHaveBeenCalledOnce();
      expect(response.status).toBe(500);
      expect(response.headers["cache-control"]).toBe("private, no-store");
    } finally {
      query.mockRestore();
    }
  });

  it("extracts sanitized Cloudinary provider diagnostics", () => {
    expect(getCloudinaryErrorDetails({
      error: { message: "The secret value was echoed", name: "Error", code: "401", http_code: 401 },
    }, 502)).toEqual({
      cloudinaryErrorStatus: 401,
    });
  });

  it("recognizes only Prisma foreign-key errors as inventory-history deletion conflicts", () => {
    expect(isProductInventoryHistoryConstraintError(new Prisma.PrismaClientKnownRequestError("Foreign key constraint failed", {
      code: "P2003",
      clientVersion: "test",
    }))).toBe(true);
    expect(isProductInventoryHistoryConstraintError(new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
      code: "P2002",
      clientVersion: "test",
    }))).toBe(false);
    expect(isProductInventoryHistoryConstraintError({ code: "P2003" })).toBe(false);
  });

  it("accepts only HTTPS Cloudinary image URLs for product records", () => {
    expect(isCloudinaryImageUrl("https://res.cloudinary.com/demo/image/upload/sample.jpg")).toBe(true);
    expect(isCloudinaryImageUrl("http://localhost:4000/uploads/product.jpg")).toBe(false);
    expect(isCloudinaryImageUrl("https://example.com/product.jpg")).toBe(false);
  });

  it("generates deterministic Cloudinary SHA-1 upload signatures", () => {
    expect(generateCloudinarySignature("product-test", 1700000000, "api-secret"))
      .toBe("1749029a02e4cb615bc1d201187c5f7f2957238a");
  });

  it("uses the configured proxy trust policy before rate limiting", async () => {
    expect(app.get("trust proxy")).toBe(config.trustProxy);

    const response = await request(app).post("/auth/login").send({ email: "not-an-email", password: "short" });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("reports a healthy service without requiring a database connection", async () => {
    const query = vi.spyOn(prisma, "$queryRaw").mockResolvedValueOnce([] as never);

    try {
      const response = await request(app).get("/health");

      expect(query).toHaveBeenCalledOnce();
      expect(response.status).toBe(200);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.body).toMatchObject({ status: "ok", service: "mobiedoor-api", database: "ok" });
    } finally {
      query.mockRestore();
    }
  });

  it("keeps basic liveness independent from database readiness", async () => {
    const query = vi.spyOn(prisma, "$queryRaw");

    try {
      const response = await request(app).get("/live");

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ status: "ok", service: "mobiedoor-api" });
      expect(query).not.toHaveBeenCalled();
    } finally {
      query.mockRestore();
    }
  });

  it.each([
    ["mysql", "DATABASE()"],
    ["postgresql", "current_schema()"],
  ] as const)("builds a %s-compatible readiness table query", (provider, schemaFunction) => {
    expect(getReadinessTablesQuery(provider).sql).toContain(schemaFunction);
  });

  it("does not report Sell Mobile as ready when its database schema is missing", async () => {
    const query = vi.spyOn(prisma, "$queryRaw")
      .mockResolvedValueOnce([{ value: 1 }] as never)
      .mockResolvedValueOnce([{ tableName: "sell_mobile_feature_state" }] as never);

    try {
      const response = await request(app).get("/ready");

      expect(response.status).toBe(503);
      expect(response.body).toMatchObject({
        status: "not_ready",
        database: "ok",
        sellMobile: "schema_unavailable",
      });
    } finally {
      query.mockRestore();
    }
  });

  it("reports a database schema dependency failure without exposing database details", async () => {
    const error = new Prisma.PrismaClientKnownRequestError(
      "Table does not exist: mysql://private-user:private-password@private-db.invalid",
      { code: "P2021", clientVersion: "test" },
    );
    expect(getDatabaseUnavailableCode(error)).toBe("DATABASE_SCHEMA_UNAVAILABLE");
    const lookup = vi.spyOn(prisma.sellMobileFeatureState, "findUnique").mockRejectedValue(error);

    try {
      const response = await request(app).get("/sell-mobile/state");

      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe("DATABASE_SCHEMA_UNAVAILABLE");
      expect(JSON.stringify(response.body)).not.toContain("private-password");
      expect(response.body.data).toBeUndefined();
    } finally {
      lookup.mockRestore();
    }
  });

  it("reports a temporary database outage as unavailable instead of an internal error", async () => {
    const error = new Prisma.PrismaClientInitializationError(
      "Unable to connect to mysql://private-user:private-password@private-db.invalid",
      "6.19.3",
      "P1001",
    );
    const lookup = vi.spyOn(prisma.sellMobileFeatureState, "findUnique").mockRejectedValue(error);

    try {
      const response = await request(app).get("/sell-mobile/state");

      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe("SERVICE_UNAVAILABLE");
      expect(JSON.stringify(response.body)).not.toContain("private-password");
      expect(response.body.data).toBeUndefined();
    } finally {
      lookup.mockRestore();
    }
  });

  it("rejects remote development databases while permitting local MySQL", () => {
    expect(() => assertLocalDevelopmentDatabaseUrl("mysql://user:password@localhost:3306/mobiedoor_dev"))
      .not.toThrow();
    expect(() => assertLocalDevelopmentDatabaseUrl("postgres://user:password@127.0.0.1:5432/mobiedoor_dev"))
      .not.toThrow();
    expect(() => assertLocalDevelopmentDatabaseUrl("postgresql://user:password@[::1]:5432/mobiedoor_dev"))
      .not.toThrow();
    expect(() => assertLocalDevelopmentDatabaseUrl("mysql://user:password@production.example:3306/mobiedoor"))
      .toThrow("Development DATABASE_URL must target a local MySQL or PostgreSQL database.");
    expect(() => assertLocalDevelopmentDatabaseUrl("sqlite://localhost/mobiedoor"))
      .toThrow("Development DATABASE_URL must be a valid local MySQL or PostgreSQL connection URL.");
  });

  it("returns a published-product collection envelope", async () => {
    const products = [{ id: "published-product" }];
    const transaction = vi.spyOn(prisma, "$transaction").mockResolvedValueOnce([products, 1] as never);

    try {
      const response = await request(app).get("/products?limit=1");
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ data: products, meta: { page: 1, limit: 1, total: 1, totalPages: 1 } });
      expect(response.headers["cache-control"]).toBe("public, max-age=30, s-maxage=60, stale-while-revalidate=300");
      expect(transaction).toHaveBeenCalledOnce();
    } finally {
      transaction.mockRestore();
    }
  });

  it("caches successful individual products but not missing products", async () => {
    const product = {
      id: "cache-product",
      name: "Cache Product",
      slug: "cache-product",
      brand: "MobieDoor",
      model: "Cache Model",
      description: "A cached published product.",
      priceInPaise: 10000,
      originalPriceInPaise: null,
      condition: "EXCELLENT",
      category: "Mobiles",
      stockQuantity: 1,
      imageUrls: [],
      specifications: {},
      isPublished: true,
    };
    const find = vi.spyOn(prisma.product, "findFirst");
    find.mockResolvedValueOnce(product as never).mockResolvedValueOnce(null);

    try {
      const found = await request(app).get("/products/cache-product");
      expect(found.status).toBe(200);
      expect(found.headers["cache-control"]).toBe("public, max-age=30, s-maxage=60, stale-while-revalidate=300");

      const missing = await request(app).get("/products/missing-product");
      expect(missing.status).toBe(404);
      expect(missing.headers["cache-control"]).toBe("private, no-store");
    } finally {
      find.mockRestore();
    }
  });

  it("returns categories as an array envelope", async () => {
    const managedCategories = [{ name: "Managed" }];
    const legacyCategories = [{ category: "Legacy" }, { category: "Managed" }];
    const transaction = vi.spyOn(prisma, "$transaction").mockResolvedValueOnce([managedCategories, legacyCategories] as never);

    try {
      const response = await request(app).get("/categories");
      expect(response.status).toBe(200);
      expect(response.body.data).toEqual(["Managed", "Legacy"]);
      expect(transaction).toHaveBeenCalledOnce();
    } finally {
      transaction.mockRestore();
    }
  });

  it("classifies transient Prisma read failures and avoids exposing database details", async () => {
    for (const errorCode of ["P1001", "P1002"]) {
      expect(isTransientPrismaReadError(new Prisma.PrismaClientInitializationError(
        "Unable to connect to mysql://private-user:private-password@private-db.invalid",
        "6.19.3",
        errorCode,
      ))).toBe(true);
    }
    expect(isTransientPrismaReadError(new Prisma.PrismaClientKnownRequestError("pool timed out", {
      code: "P2024",
      clientVersion: "test",
    }))).toBe(true);
    expect(isTransientPrismaReadError(new Prisma.PrismaClientKnownRequestError("invalid input", {
      code: "P2002",
      clientVersion: "test",
    }))).toBe(false);

    const originalTransaction = prisma.$transaction;
    const query = vi.spyOn(prisma, "$transaction").mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("database host detail that must stay private", {
        code: "P2024",
        clientVersion: "test",
      }),
    );
    try {
      const response = await request(app).get("/products?limit=12");
      expect(response.status).toBe(503);
      expect(response.body).toEqual({
        error: {
          code: "SERVICE_UNAVAILABLE",
          message: "The live catalogue service is temporarily unavailable. Please try again shortly.",
        },
      });
      expect(JSON.stringify(response.body)).not.toContain("database host");
      expect(query).toHaveBeenCalledTimes(2);
    } finally {
      query.mockRestore();
      Object.defineProperty(prisma, "$transaction", { configurable: true, writable: true, value: originalTransaction });
    }
  });

  it.each(["P1001", "P1002"])("retries initialization error %s and returns a sanitized 503", async errorCode => {
    const originalTransaction = prisma.$transaction;
    const query = vi.spyOn(prisma, "$transaction").mockRejectedValue(
      new Prisma.PrismaClientInitializationError(
        "Unable to connect to mysql://private-user:private-password@private-db.invalid",
        "6.19.3",
        errorCode,
      ),
    );
    try {
      const response = await request(app).get("/products?limit=12");
      expect(response.status).toBe(503);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.body).toEqual({
        error: {
          code: "SERVICE_UNAVAILABLE",
          message: "The live catalogue service is temporarily unavailable. Please try again shortly.",
        },
      });
      expect(JSON.stringify(response.body)).not.toMatch(/mysql|private-user|private-password|private-db|stack/i);
      expect(query).toHaveBeenCalledTimes(2);
    } finally {
      query.mockRestore();
      Object.defineProperty(prisma, "$transaction", { configurable: true, writable: true, value: originalTransaction });
    }
  });

  it("does not classify Rust panics or permanent Prisma errors as transient", () => {
    expect(isTransientPrismaReadError(new Prisma.PrismaClientRustPanicError("engine panic", "test"))).toBe(false);
    expect(isTransientPrismaReadError(new Prisma.PrismaClientUnknownRequestError("unknown request", {
      clientVersion: "test",
    }))).toBe(false);
    for (const code of ["P2002", "P2003", "P2012", "P2028"]) {
      expect(isTransientPrismaReadError(new Prisma.PrismaClientKnownRequestError(code, {
        code,
        clientVersion: "test",
      }))).toBe(false);
    }
    for (const errorCode of ["P1000", "P1012", "P9999"]) {
      expect(isTransientPrismaReadError(new Prisma.PrismaClientInitializationError(
        "permanent initialization failure",
        "6.19.3",
        errorCode,
      ))).toBe(false);
    }
  });

  it("retries only confirmed temporary Prisma connection and timeout errors", async () => {
    for (const errorCode of ["P1001", "P1002"]) {
      const operation = vi.fn()
        .mockRejectedValueOnce(new Prisma.PrismaClientInitializationError(
          "temporary connection failure",
          "6.19.3",
          errorCode,
        ))
        .mockResolvedValueOnce("ok");
      await expect(retryPrismaRead(operation)).resolves.toBe("ok");
      expect(operation).toHaveBeenCalledTimes(2);
    }

    const poolTimeout = vi.fn()
      .mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError("pool timed out", {
        code: "P2024",
        clientVersion: "test",
      }))
      .mockResolvedValueOnce("ok");
    await expect(retryPrismaRead(poolTimeout)).resolves.toBe("ok");
    expect(poolTimeout).toHaveBeenCalledTimes(2);

    const permanentErrors: Error[] = [
      new Prisma.PrismaClientInitializationError("authentication failed", "6.19.3", "P1000"),
      new Prisma.PrismaClientInitializationError("configuration error", "6.19.3", "P1012"),
      new Prisma.PrismaClientKnownRequestError("transaction closed", { code: "P2028", clientVersion: "test" }),
      new Prisma.PrismaClientRustPanicError("engine panic", "6.19.3"),
      new Prisma.PrismaClientUnknownRequestError("unknown request", { clientVersion: "6.19.3" }),
    ];
    for (const error of permanentErrors) {
      const operation = vi.fn().mockRejectedValue(error);
      await expect(retryPrismaRead(operation)).rejects.toBe(error);
      expect(operation).toHaveBeenCalledOnce();
    }
  });

  it("does not retry a write operation when a transient Prisma error is returned", async () => {
    const write = vi.spyOn(prisma.contactEnquiry, "create").mockRejectedValue(
      new Prisma.PrismaClientInitializationError("temporary connection failure", "6.19.3", "P1001"),
    );
    ownerInquiryNotificationMock.mockReset();
    try {
      const response = await request(app).post("/enquiries").send({
        name: "Test User",
        email: "test@example.test",
        phoneNumber: "+1 555 555 5555",
        message: "This enquiry is a mocked unit-test write.",
      });
      expect(response.status).toBe(503);
      expect(write).toHaveBeenCalledOnce();
      expect(ownerInquiryNotificationMock).not.toHaveBeenCalled();
    } finally {
      write.mockRestore();
      ownerInquiryNotificationMock.mockReset();
    }
  });

  it("persists general, trade-in, and partnership inquiries before requesting owner notifications", async () => {
    const createdAt = new Date("2026-03-01T10:30:00.000Z");
    const contactCreate = vi.spyOn(prisma.contactEnquiry, "create").mockResolvedValueOnce({ id: "contact-123", createdAt } as never);
    const tradeCreate = vi.spyOn(prisma.tradeInEnquiry, "create").mockResolvedValueOnce({ id: "trade-123", createdAt } as never);
    const partnershipCreate = vi.spyOn(prisma.partnershipEnquiry, "create").mockResolvedValueOnce({ id: "partnership-123", createdAt } as never);
    ownerInquiryNotificationMock.mockReset().mockResolvedValue("resend-email-123");

    try {
      const generalResponse = await request(app).post("/enquiries").send({
        name: "Sample General Customer",
        email: "general@example.test",
        phoneNumber: "+1 555 010 0200",
        message: "A sample general enquiry for an automated test.",
      });
      const tradeResponse = await request(app).post("/trade-in").send({
        customerName: "Sample Trade Customer",
        phoneNumber: "+1 555 010 0201",
        email: "trade@example.test",
        city: "Sample City",
        deviceBrand: "Example",
        deviceModel: "Phone",
        deviceCondition: "Good",
        purchaseYear: 2022,
        additionalDescription: "A sample multiline trade-in description.\nSecond line.",
      });
      const partnershipResponse = await request(app).post("/partnerships").send({
        companyName: "Sample Company",
        contactName: "Sample Business Contact",
        email: "business@example.test",
        phoneNumber: "+1 555 010 0202",
        city: "Sample City",
        message: "A sample partnership request for an automated test.",
      });

      expect([generalResponse.status, tradeResponse.status, partnershipResponse.status]).toEqual([201, 201, 201]);
      expect(contactCreate).toHaveBeenCalledOnce();
      expect(tradeCreate).toHaveBeenCalledOnce();
      expect(partnershipCreate).toHaveBeenCalledOnce();
      expect(ownerInquiryNotificationMock).toHaveBeenCalledTimes(3);
      expect(ownerInquiryNotificationMock.mock.calls.map(([notification]) => notification)).toEqual([
        expect.objectContaining({
          id: "contact-123",
          category: "General contact",
          customerName: "Sample General Customer",
          description: "A sample general enquiry for an automated test.",
        }),
        expect.objectContaining({
          id: "trade-123",
          category: "Trade-in",
          customerName: "Sample Trade Customer",
          description: expect.stringContaining("Second line."),
        }),
        expect.objectContaining({
          id: "partnership-123",
          category: "Partnership",
          customerName: "Sample Business Contact",
          description: expect.stringContaining("A sample partnership request"),
        }),
      ]);
      expect(contactCreate.mock.invocationCallOrder[0]).toBeLessThan(ownerInquiryNotificationMock.mock.invocationCallOrder[0]);
      expect(tradeCreate.mock.invocationCallOrder[0]).toBeLessThan(ownerInquiryNotificationMock.mock.invocationCallOrder[1]);
      expect(partnershipCreate.mock.invocationCallOrder[0]).toBeLessThan(ownerInquiryNotificationMock.mock.invocationCallOrder[2]);
    } finally {
      contactCreate.mockRestore();
      tradeCreate.mockRestore();
      partnershipCreate.mockRestore();
      ownerInquiryNotificationMock.mockReset();
    }
  });

  it("keeps a saved inquiry successful when the owner notification provider fails", async () => {
    const contactCreate = vi.spyOn(prisma.contactEnquiry, "create").mockResolvedValueOnce({
      id: "contact-provider-failure",
      createdAt: new Date("2026-03-01T10:30:00.000Z"),
    } as never);
    ownerInquiryNotificationMock.mockReset().mockRejectedValue(new ResendApiError(400, {
      code: "invalid_from",
      name: "validation_error",
      message: "The sender domain is not verified.",
    }));
    const logError = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const response = await request(app).post("/enquiries").send({
        name: "Sample Failure Customer",
        email: "failure@example.test",
        phoneNumber: "+1 555 010 0203",
        message: "A sample enquiry whose email provider will fail.",
      });

      expect(response.status).toBe(201);
      expect(response.body.data.id).toBe("contact-provider-failure");
      expect(contactCreate).toHaveBeenCalledOnce();
      expect(ownerInquiryNotificationMock).toHaveBeenCalledOnce();
      expect(logError).toHaveBeenCalledOnce();
      const logEntry = JSON.parse(String(logError.mock.calls[0][0])) as Record<string, unknown>;
      expect(logEntry).toMatchObject({
        level: "error",
        message: "Owner inquiry notification failed after inquiry persistence",
        inquiryId: "contact-provider-failure",
        inquiryCategory: "General contact",
        httpStatus: 400,
        providerErrorCode: "invalid_from",
        providerErrorName: "validation_error",
        providerErrorMessage: "The sender domain is not verified.",
      });
      expect(logEntry.timestamp).toEqual(expect.any(String));
      const serializedLog = JSON.stringify(logEntry);
      expect(serializedLog).not.toContain("test-resend-key");
      expect(serializedLog).not.toContain("Authorization");
      expect(serializedLog).not.toContain("Bearer");
      expect(serializedLog).not.toContain("Sample Failure Customer");
      expect(serializedLog).not.toContain("failure@example.test");
      expect(serializedLog).not.toContain("+1 555 010 0203");
      expect(serializedLog).not.toContain("A sample enquiry whose email provider will fail.");
      expect(serializedLog).not.toContain("notifications@mobedoor.com");
      expect(serializedLog).not.toContain("mobiedoor3@gmail.com");
    } finally {
      contactCreate.mockRestore();
      ownerInquiryNotificationMock.mockReset();
      logError.mockRestore();
    }
  });

  it("rejects unauthenticated admin access", async () => {
    const response = await request(app).get("/admin/dashboard");
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHORIZED");
  });

  it("rejects unauthenticated product-image uploads", async () => {
    const response = await request(app).post("/admin/product-images").attach("image", Buffer.from("not-an-image"), "image.jpg");
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHORIZED");
  });

  it("validates login input before credential lookup", async () => {
    const response = await request(app).post("/auth/login").send({ email: "not-an-email", password: "short" });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("authenticates an existing mixed-case account after normalizing the login email", async () => {
    const passwordHash = await hashPassword("customer-password-2026!");
    const legacyUser = {
      id: "legacy-customer",
      name: "Legacy Customer",
      email: "Customer@Example.Test",
      passwordHash,
      role: "CUSTOMER" as const,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const lookup = vi.spyOn(prisma.user, "findUnique").mockResolvedValueOnce(legacyUser as never);
    const { createSession, queryRaw, transactionSpy } = mockLoginTransaction(legacyUser);

    try {
      const response = await request(app).post("/auth/login").send({
        email: " Customer@Example.Test ",
        password: "customer-password-2026!",
      });

      expect(response.status).toBe(200);
      expect(response.body.data).toMatchObject({
        id: legacyUser.id,
        email: legacyUser.email,
        role: "CUSTOMER",
      });
      expect(queryRaw.mock.calls[0]?.[0].join(" ")).toContain('password_hash AS "passwordHash"');
      expect(queryRaw.mock.calls[0]?.[0].join(" ")).toContain('is_active AS "isActive"');
      expect(lookup).toHaveBeenCalledWith({ where: { email: "customer@example.test" } });
      expect(createSession).toHaveBeenCalledOnce();
    } finally {
      lookup.mockRestore();
      transactionSpy.mockRestore();
    }
  });

  it("rejects a login if the password changes before session creation", async () => {
    const oldPasswordHash = await hashPassword("customer-password-2026!");
    const legacyUser = {
      id: "password-race-customer",
      name: "Password Race Customer",
      email: "password-race@example.test",
      passwordHash: oldPasswordHash,
      role: "CUSTOMER" as const,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const lookup = vi.spyOn(prisma.user, "findUnique").mockResolvedValueOnce(legacyUser as never);
    const { createSession, transactionSpy } = mockLoginTransaction({
      ...legacyUser,
      passwordHash: await hashPassword("replacement-password-2026!"),
    });

    try {
      const response = await withProxyTrust(1, () => request(app).post("/auth/login")
        .set("X-Forwarded-For", "198.51.100.99")
        .send({
          email: legacyUser.email,
          password: "customer-password-2026!",
        }));

      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe("INVALID_CREDENTIALS");
      expect(response.headers["set-cookie"]).toBeUndefined();
      expect(createSession).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
      transactionSpy.mockRestore();
    }
  });

  it("validates a persisted session on refresh and rejects expired sessions", async () => {
    const token = "expired-test-session-token";
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const validSession = {
      id: "valid-session",
      tokenHash,
      userId: "customer-1",
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      user: {
        id: "customer-1",
        name: "Test Customer",
        email: "customer@example.test",
        role: "CUSTOMER",
        isActive: true,
      },
    };
    const expiredSession = {
      id: "expired-session",
      tokenHash,
      userId: "customer-1",
      expiresAt: new Date(Date.now() - 1000),
      createdAt: new Date(Date.now() - 60_000),
      user: {
        id: "customer-1",
        name: "Test Customer",
        email: "customer@example.test",
        role: "CUSTOMER",
        isActive: true,
      },
    };
    const lookup = vi.spyOn(prisma.session, "findUnique")
      .mockResolvedValueOnce(validSession as never)
      .mockResolvedValue(expiredSession as never);
    const removeExpired = vi.spyOn(prisma.session, "delete").mockResolvedValue({ id: "expired-session" } as never);

    try {
      const cookie = `mobiedoor_session=${token}`;
      const valid = await request(app).get("/auth/me").set("Cookie", cookie);
      expect(valid.status).toBe(200);
      expect(valid.body.data).toMatchObject({ id: "customer-1", email: "customer@example.test" });

      const expired = await request(app).get("/auth/me").set("Cookie", cookie);
      expect(expired.status).toBe(401);
      expect(expired.body.error.code).toBe("UNAUTHORIZED");
      expect(lookup).toHaveBeenCalledWith(expect.objectContaining({
        where: { tokenHash },
      }));
      expect(removeExpired).toHaveBeenCalledWith({ where: { id: "expired-session" } });
    } finally {
      lookup.mockRestore();
      removeExpired.mockRestore();
    }
  });

  it.each(["P1001", "P1002", "P2024"])("returns a sanitized authentication 503 for /auth/me database error %s", async errorCode => {
    const token = "temporary-test-session-token";
    const databaseError = errorCode === "P2024"
      ? new Prisma.PrismaClientKnownRequestError("pool timeout containing private details", {
        code: errorCode,
        clientVersion: "test",
      })
      : new Prisma.PrismaClientInitializationError("Connection unavailable containing private details", "6.19.3", errorCode);
    const lookup = vi.spyOn(prisma.session, "findUnique").mockRejectedValue(databaseError);
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const response = await request(app).get("/auth/me").set("Cookie", `mobiedoor_session=${token}`);

      expect(response.status).toBe(503);
      expect(response.body.error.message).toBe("The authentication service is temporarily unavailable. Please try again shortly.");
      expect(response.headers["set-cookie"]).toBeUndefined();
      expect(lookup).toHaveBeenCalledOnce();
      expect(errorLog).toHaveBeenCalledOnce();
      const logEntry = JSON.parse(String(errorLog.mock.calls[0][0]));
      expect(logEntry).toMatchObject({
        message: "Authentication dependency temporarily unavailable",
        prismaCode: errorCode,
      });
      expect(JSON.stringify(logEntry)).not.toContain(token);
      expect(JSON.stringify(logEntry)).not.toContain("private details");
    } finally {
      lookup.mockRestore();
      errorLog.mockRestore();
    }
  });

  it("treats a malformed session cookie as unauthenticated without querying the database", async () => {
    const lookup = vi.spyOn(prisma.session, "findUnique");
    try {
      const response = await request(app).get("/auth/me").set("Cookie", "mobiedoor_session=%E0%A4%A");

      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe("UNAUTHORIZED");
      expect(lookup).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
    }
  });

  it("logs unexpected authentication errors without logging session or database details", async () => {
    const token = "private-session-token";
    const privateDetail = "mysql://private-user:private-password@private-host";
    const lookup = vi.spyOn(prisma.session, "findUnique").mockRejectedValue(new Error(`${privateDetail} ${token}`));
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const response = await request(app).get("/auth/me").set("Cookie", `mobiedoor_session=${token}`);

      expect(response.status).toBe(500);
      expect(response.body.error).toEqual({
        code: "INTERNAL_ERROR",
        message: "Something went wrong while processing the request.",
      });
      expect(errorLog).toHaveBeenCalledOnce();
      const logEntry = JSON.parse(String(errorLog.mock.calls[0][0]));
      expect(logEntry).toMatchObject({ message: "Authentication request failed", errorName: "Error" });
      expect(JSON.stringify(logEntry)).not.toContain(privateDetail);
      expect(JSON.stringify(logEntry)).not.toContain(token);
    } finally {
      lookup.mockRestore();
      errorLog.mockRestore();
    }
  });

  it("revokes only the target user's sessions in the password-update transaction", async () => {
    const administratorToken = "password-change-admin-session-token";
    const targetToken = "password-change-target-session-token";
    const otherUserToken = "password-change-other-user-session-token";
    const targetUserId = "password-change-target";
    const sessionFor = (id: string, token: string, userId: string, role: string) => ({
      id,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      userId,
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      user: {
        id: userId,
        name: "Test User",
        email: `${userId}@example.test`,
        role,
        isActive: true,
      },
    });
    const sessionRecords = new Map<string, ReturnType<typeof sessionFor>>();
    const administratorSession = sessionFor("password-change-admin-session", administratorToken, "password-change-admin", "ADMIN");
    const targetSession = sessionFor("password-change-target-session", targetToken, targetUserId, "STAFF");
    const otherUserSession = sessionFor("password-change-other-session", otherUserToken, "password-change-other-user", "CUSTOMER");
    for (const session of [administratorSession, targetSession, otherUserSession]) {
      sessionRecords.set(session.tokenHash, session);
    }
    const authLookup = vi.spyOn(prisma.session, "findUnique")
      .mockResolvedValueOnce(administratorSession as never)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(administratorSession as never)
      .mockResolvedValueOnce(otherUserSession as never);
    const updateUser = vi.fn().mockResolvedValue({
      id: targetUserId,
      name: "Target Staff",
      email: "target@example.test",
      role: "STAFF",
      isActive: true,
      createdAt: new Date(),
    });
    const revokeSessions = vi.fn(async ({ where }: { where: { userId: string } }) => {
      let count = 0;
      for (const [hash, session] of sessionRecords) {
        if (session.userId === where.userId) {
          sessionRecords.delete(hash);
          count += 1;
        }
      }
      return { count };
    });
    const transactionActivity = vi.fn().mockResolvedValue({});
    const transactionClient = {
      user: {
        findUnique: vi.fn().mockResolvedValue({ role: "STAFF", isActive: true }),
        update: updateUser,
      },
      $queryRaw: vi.fn().mockResolvedValue([{ role: "STAFF", isActive: true }]),
      session: { deleteMany: revokeSessions },
      activityLog: { create: transactionActivity },
    } as unknown as Prisma.TransactionClient;
    const transaction = vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transactionClient));
    const activityLog = vi.spyOn(prisma.activityLog, "create").mockResolvedValue({} as never);

    try {
      const response = await withProxyTrust(1, () => request(app)
        .patch(`/admin/staff/${targetUserId}`)
        .set("X-Forwarded-For", "198.51.100.61")
        .set("Cookie", `mobiedoor_session=${administratorToken}`)
        .send({ password: "replacement-password-2026!" }));

      expect(response.status).toBe(200);
      expect(response.body.data).not.toHaveProperty("passwordHash");
      expect(JSON.stringify(response.body)).not.toContain("replacement-password-2026!");
      expect(updateUser).toHaveBeenCalledOnce();
      expect(revokeSessions).toHaveBeenCalledWith({ where: { userId: targetUserId } });
      expect(transactionActivity).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ action: "UPDATE", entity: "STAFF", entityId: targetUserId }),
      }));
      expect(activityLog).not.toHaveBeenCalled();
      expect(transaction).toHaveBeenCalledOnce();
      expect((await request(app).get("/auth/me").set("Cookie", `mobiedoor_session=${targetToken}`)).status).toBe(401);
      expect((await request(app).get("/auth/me").set("Cookie", `mobiedoor_session=${administratorToken}`)).status).toBe(200);
      expect((await request(app).get("/auth/me").set("Cookie", `mobiedoor_session=${otherUserToken}`)).status).toBe(200);
    } finally {
      authLookup.mockRestore();
      transaction.mockRestore();
      activityLog.mockRestore();
    }
  });

  it("does not commit a password update when session revocation fails", async () => {
    const administratorToken = "password-change-rollback-admin-token";
    const targetUserId = "password-change-rollback-target";
    const storedState = { passwordHash: "existing-password-hash", sessionIds: ["existing-session-1", "existing-session-2"] };
    const authLookup = vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
      id: "password-change-rollback-admin-session",
      tokenHash: createHash("sha256").update(administratorToken).digest("hex"),
      userId: "password-change-admin",
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      user: {
        id: "password-change-admin",
        name: "Test Admin",
        email: "admin@example.test",
        role: "ADMIN",
        isActive: true,
      },
    } as never);
    const transaction = vi.spyOn(prisma, "$transaction").mockImplementation(async callback => {
      const draft = { passwordHash: storedState.passwordHash, sessionIds: [...storedState.sessionIds] };
      const transactionClient = {
        user: {
          findUnique: vi.fn().mockResolvedValue({ role: "STAFF", isActive: true }),
          update: vi.fn().mockImplementation(async () => {
            draft.passwordHash = "replacement-password-hash";
            return {
              id: targetUserId,
              name: "Target Staff",
              email: "target@example.test",
              role: "STAFF",
              isActive: true,
              createdAt: new Date(),
            };
          }),
        },
        $queryRaw: vi.fn().mockResolvedValue([{ role: "STAFF", isActive: true }]),
        session: {
          deleteMany: vi.fn().mockRejectedValue(new Error("Revocation failed.")),
        },
      } as unknown as Prisma.TransactionClient;
      const result = await callback(transactionClient);
      storedState.passwordHash = draft.passwordHash;
      storedState.sessionIds = draft.sessionIds;
      return result;
    });

    try {
      const response = await withProxyTrust(1, () => request(app)
        .patch(`/admin/staff/${targetUserId}`)
        .set("X-Forwarded-For", "198.51.100.62")
        .set("Cookie", `mobiedoor_session=${administratorToken}`)
        .send({ password: "replacement-password-2026!" }));

      expect(response.status).toBe(500);
      expect(storedState).toEqual({
        passwordHash: "existing-password-hash",
        sessionIds: ["existing-session-1", "existing-session-2"],
      });
    } finally {
      authLookup.mockRestore();
      transaction.mockRestore();
    }
  });

  it("rejects a non-admin password change request before starting a transaction", async () => {
    const staffToken = "password-change-staff-session-token";
    const authLookup = vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
      id: "password-change-staff-session",
      tokenHash: createHash("sha256").update(staffToken).digest("hex"),
      userId: "password-change-staff",
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      user: {
        id: "password-change-staff",
        name: "Test Staff",
        email: "staff@example.test",
        role: "STAFF",
        isActive: true,
      },
    } as never);
    const transaction = vi.spyOn(prisma, "$transaction");

    try {
      const response = await withProxyTrust(1, () => request(app)
        .patch("/admin/staff/password-change-target")
        .set("X-Forwarded-For", "198.51.100.63")
        .set("Cookie", `mobiedoor_session=${staffToken}`)
        .send({ password: "replacement-password-2026!" }));

      expect(response.status).toBe(403);
      expect(transaction).not.toHaveBeenCalled();
    } finally {
      authLookup.mockRestore();
      transaction.mockRestore();
    }
  });

  it("validates customer registration before persistence", async () => {
    const response = await request(app).post("/auth/register").send({
      name: "Customer",
      email: "customer@example.test",
      password: "password-2026!",
      confirmPassword: "different-password-2026!",
      role: "ADMIN",
    });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(response.body.error.details).toMatchObject({
      confirmPassword: ["Passwords do not match."],
    });
  });

  it("returns a generic 409 for a duplicate registration", async () => {
    const duplicateError = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
      code: "P2002",
      clientVersion: "6.19.3",
    });
    const transaction = vi.spyOn(prisma, "$transaction").mockRejectedValue(duplicateError);

    try {
      const response = await request(app).post("/auth/register").send({
        name: "Duplicate Customer",
        email: "duplicate@example.test",
        password: "customer-password-2026!",
        confirmPassword: "customer-password-2026!",
      });

      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("EMAIL_ALREADY_REGISTERED");
      expect(response.body.error.message).toBe("An account with that email already exists.");
      expect(response.headers["set-cookie"]).toBeUndefined();
    } finally {
      transaction.mockRestore();
    }
  });

  it("returns a generic authentication 503 for registration database failures", async () => {
    const databaseError = new Prisma.PrismaClientInitializationError(
      "Connection failed for mysql://private-user:private-password@private-host",
      "6.19.3",
      "P1001",
    );
    const transaction = vi.spyOn(prisma, "$transaction").mockRejectedValue(databaseError);

    try {
      const response = await request(app).post("/auth/register").send({
        name: "Temporary Failure Customer",
        email: "temporary-failure@example.test",
        password: "customer-password-2026!",
        confirmPassword: "customer-password-2026!",
      });

      expect(response.status).toBe(503);
      expect(response.body.error.message).toBe("The authentication service is temporarily unavailable. Please try again shortly.");
      expect(JSON.stringify(response.body)).not.toContain("private-password");
      expect(JSON.stringify(response.body)).not.toContain("private-host");
      expect(response.headers["set-cookie"]).toBeUndefined();
    } finally {
      transaction.mockRestore();
    }
  });

  it("denies initial setup without the backend setup secret", async () => {
    const response = await request(app).post("/auth/setup").send({
      name: "Initial Founder",
      email: "initial-founder@example.test",
      password: "password-2026!",
      confirmPassword: "password-2026!",
      setupSecret: "not-authorized",
    });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("SETUP_NOT_AUTHORIZED");
  });

  it("uses a bounded transaction acquisition wait and does not translate P2028 to setup completed", async () => {
    const setupSecret = "unit-test-initial-setup-secret-2026";
    const previousSetupSecret = config.initialSetupSecret;
    const transactionError = new Prisma.PrismaClientKnownRequestError("Unable to start a transaction in the given time", {
      code: "P2028",
      clientVersion: "6.19.3",
    });
    config.initialSetupSecret = setupSecret;
    const transaction = vi.spyOn(prisma, "$transaction").mockRejectedValue(transactionError);

    try {
      const response = await request(app).post("/auth/setup").send({
        name: "Initial Founder",
        email: "setup-transaction-error@example.test",
        password: "password-2026!",
        confirmPassword: "password-2026!",
        setupSecret,
      });

      expect(transaction).toHaveBeenCalledWith(expect.any(Function), { maxWait: 5_000 });
      expect(response.status).toBe(500);
      expect(response.body.error.code).toBe("INTERNAL_ERROR");
      expect(JSON.stringify(response.body)).not.toContain("setupSecret");
    } finally {
      transaction.mockRestore();
      config.initialSetupSecret = previousSetupSecret;
    }
  });

  it("rejects invalid public enquiry payloads without persistence", async () => {
    const response = await request(app).post("/enquiries").send({ name: "x", email: "bad", phoneNumber: "1", message: "short" });
    expect(response.status).toBe(400);
    expect(["VALIDATION_ERROR", "INVALID_JSON"]).toContain(response.body.error.code);
  });

  it("rejects invalid trade-in payloads", async () => {
    const response = await request(app).post("/trade-in").send({ customerName: "x" });
    expect(response.status).toBe(400);
  });

  it("rejects invalid partnership payloads", async () => {
    const response = await request(app).post("/partnerships").send({ companyName: "x" });
    expect(response.status).toBe(400);
  });
});

describe("Founder role, enquiry export, and account deactivation", () => {
  it("creates and promotes Founder accounts only for a Founder and lists the persisted role", async () => {
    const founderToken = "founder-role-test-token";
    const adminToken = "admin-role-test-token";
    const founder = { id: "founder-role-test", name: "Founder", email: "founder@example.test", role: "FOUNDER" };
    const admin = { id: "admin-role-test", name: "Admin", email: "admin@example.test", role: "ADMIN" };
    const founderSession = authenticatedSession(founderToken, founder);
    const adminSession = authenticatedSession(adminToken, admin);
    const authLookup = vi.spyOn(prisma.session, "findUnique").mockResolvedValue(founderSession as never);
    const createUser = vi.fn().mockImplementation(({ data }: { data: { name: string; email: string; role: string } }) => Promise.resolve({
      id: `created-${data.email}`,
      name: data.name,
      email: data.email,
      role: data.role,
      isActive: true,
      createdAt: new Date(),
    }));
    const listUsers = vi.spyOn(prisma.user, "findMany").mockResolvedValue([{
      id: "created-founder",
      name: "New Founder",
      email: "new-founder@example.test",
      role: "FOUNDER",
      isActive: true,
      createdAt: new Date(),
    }] as never);
    const activity = vi.spyOn(prisma.activityLog, "create").mockResolvedValue({} as never);
    const transactionActivity = vi.fn().mockResolvedValue({});
    const updateUser = vi.fn().mockResolvedValue({
      id: "promoted-staff",
      name: "Promoted Staff",
      email: "promoted@example.test",
      role: "FOUNDER",
      isActive: true,
      createdAt: new Date(),
    });
    const transactionClient = {
      user: {
        create: createUser,
        findUnique: vi.fn().mockResolvedValue({ role: "STAFF", isActive: true }),
        update: updateUser,
      },
      $queryRaw: vi.fn().mockResolvedValue([{ role: "STAFF", isActive: true }]),
      session: { deleteMany: vi.fn() },
      activityLog: { create: transactionActivity },
    } as unknown as Prisma.TransactionClient;
    const transaction = vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transactionClient));

    try {
      const created = await request(app).post("/admin/staff")
        .set("Cookie", `mobiedoor_session=${founderToken}`)
        .send({ name: "New Founder", email: "new-founder@example.test", password: "founder-password-2026!", role: "FOUNDER" });
      expect(created.status).toBe(201);
      expect(created.body.data.role).toBe("FOUNDER");
      expect(createUser).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ role: "FOUNDER" }) }));

      const createdAdmin = await request(app).post("/admin/staff")
        .set("Cookie", `mobiedoor_session=${founderToken}`)
        .send({ name: "New Admin", email: " NEW-ADMIN@EXAMPLE.TEST ", password: "founder-password-2026!", role: "ADMIN" });
      expect(createdAdmin.status).toBe(201);
      expect(createdAdmin.body.data.role).toBe("ADMIN");
      expect(createUser).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ role: "ADMIN", email: "new-admin@example.test" }),
      }));

      const createdStaff = await request(app).post("/admin/staff")
        .set("Cookie", `mobiedoor_session=${founderToken}`)
        .send({ name: "New Staff", email: "new-staff@example.test", password: "founder-password-2026!", role: "STAFF" });
      expect(createdStaff.status).toBe(201);
      expect(createdStaff.body.data.role).toBe("STAFF");

      authLookup.mockResolvedValueOnce(adminSession as never);
      const adminCreatedStaff = await request(app).post("/admin/staff")
        .set("Cookie", `mobiedoor_session=${adminToken}`)
        .send({ name: "Admin Created Staff", email: "admin-created-staff@example.test", password: "founder-password-2026!", role: "STAFF" });
      expect(adminCreatedStaff.status).toBe(201);
      expect(adminCreatedStaff.body.data.role).toBe("STAFF");

      authLookup.mockResolvedValueOnce(adminSession as never);
      const adminDenied = await request(app).post("/admin/staff")
        .set("Cookie", `mobiedoor_session=${adminToken}`)
        .send({ name: "Unauthorized Admin", email: "unauthorized-admin@example.test", password: "founder-password-2026!", role: "ADMIN" });
      expect(adminDenied.status).toBe(403);
      expect(adminDenied.body.error.code).toBe("ADMIN_ROLE_ASSIGNMENT_FORBIDDEN");
      const createCallsBeforeFounderDenial = createUser.mock.calls.length;

      const promoted = await request(app).patch("/admin/staff/promoted-staff")
        .set("Cookie", `mobiedoor_session=${founderToken}`)
        .send({ role: "FOUNDER" });
      expect(promoted.status).toBe(200);
      expect(promoted.body.data.role).toBe("FOUNDER");
      expect(updateUser).toHaveBeenCalledWith(expect.objectContaining({ data: { role: "FOUNDER" } }));

      authLookup.mockResolvedValueOnce(adminSession as never);
      const denied = await request(app).post("/admin/staff")
        .set("Cookie", `mobiedoor_session=${adminToken}`)
        .send({ name: "Unauthorized Founder", email: "unauthorized-founder@example.test", password: "founder-password-2026!", role: "FOUNDER" });
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe("FOUNDER_ROLE_FORBIDDEN");
      expect(createUser).toHaveBeenCalledTimes(createCallsBeforeFounderDenial);

      const staffToken = "staff-role-test-token";
      authLookup.mockResolvedValueOnce(authenticatedSession(staffToken, {
        id: "staff-role-test",
        name: "Staff",
        email: "staff@example.test",
        role: "STAFF",
      }) as never);
      const staffDenied = await request(app).post("/admin/staff")
        .set("Cookie", `mobiedoor_session=${staffToken}`)
        .send({ name: "Unauthorized Founder", email: "unauthorized-founder@example.test", password: "founder-password-2026!", role: "FOUNDER" });
      expect(staffDenied.status).toBe(403);
      expect(createUser).toHaveBeenCalledTimes(createCallsBeforeFounderDenial);

      const customerToken = "customer-role-test-token";
      authLookup.mockResolvedValueOnce(authenticatedSession(customerToken, {
        id: "customer-role-test",
        name: "Customer",
        email: "customer@example.test",
        role: "CUSTOMER",
      }) as never);
      const customerDenied = await request(app).post("/admin/staff")
        .set("Cookie", `mobiedoor_session=${customerToken}`)
        .send({ name: "Unauthorized Founder", email: "unauthorized-founder@example.test", password: "founder-password-2026!", role: "FOUNDER" });
      expect(customerDenied.status).toBe(403);
      expect(createUser).toHaveBeenCalledTimes(createCallsBeforeFounderDenial);

      const listed = await request(app).get("/admin/staff").set("Cookie", `mobiedoor_session=${founderToken}`);
      expect(listed.status).toBe(200);
      expect(listed.body.data[0].role).toBe("FOUNDER");
      expect(listUsers).toHaveBeenCalledWith(expect.objectContaining({ where: { role: { in: ["FOUNDER", "ADMIN", "STAFF"] } } }));
      const customerSearch = await request(app).get("/admin/staff?role=CUSTOMER&search=sample").set("Cookie", `mobiedoor_session=${founderToken}`);
      expect(customerSearch.status).toBe(200);
      expect(listUsers).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ role: "CUSTOMER", isActive: true }),
        take: 50,
      }));
      const missingCustomerSearch = await request(app).get("/admin/staff?role=CUSTOMER").set("Cookie", `mobiedoor_session=${founderToken}`);
      expect(missingCustomerSearch.status).toBe(400);

      const duplicateError = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "6.19.3",
      });
      transaction.mockImplementationOnce(async () => { throw duplicateError; });
      const duplicate = await request(app).post("/admin/staff")
        .set("Cookie", `mobiedoor_session=${founderToken}`)
        .send({ name: "Duplicate Email", email: "existing@example.test", password: "founder-password-2026!", role: "STAFF" });
      expect(duplicate.status).toBe(409);
      expect(duplicate.body.error.code).toBe("EMAIL_ALREADY_REGISTERED");
      expect(duplicate.body.error.message).toBe("An account with that email already exists.");
      expect(JSON.stringify(duplicate.body)).not.toContain("Unique constraint");

      const invalid = await request(app).post("/admin/staff")
        .set("Cookie", `mobiedoor_session=${founderToken}`)
        .send({ name: "X", email: "invalid", password: "short", role: "STAFF" });
      expect(invalid.status).toBe(400);
      expect(invalid.body.error.code).toBe("VALIDATION_ERROR");
      expect(activity).not.toHaveBeenCalled();
      expect(transactionActivity).toHaveBeenCalledTimes(5);
    } finally {
      authLookup.mockRestore();
      listUsers.mockRestore();
      activity.mockRestore();
      transaction.mockRestore();
    }
  });

  it("rolls back an account update and session revocation when its audit write fails", async () => {
    const token = "staff-audit-rollback-token";
    const actor = { id: "staff-audit-admin", name: "Admin", email: "admin@example.test", role: "ADMIN" };
    const session = authenticatedSession(token, actor);
    const authLookup = vi.spyOn(prisma.session, "findUnique").mockResolvedValue(session as never);
    const auditError = new Error("audit write failed");
    const rootAudit = vi.spyOn(prisma.activityLog, "create").mockRejectedValue(auditError as never);
    const persisted = { role: "STAFF", isActive: true, sessionCount: 2 };
    let working = { ...persisted };
    const transactionUpdate = vi.fn().mockImplementation(({ data }: { data: Partial<typeof persisted> }) => {
      working = { ...working, ...data };
      return Promise.resolve({
        id: "staff-audit-target",
        name: "Staff",
        email: "staff@example.test",
        role: working.role,
        isActive: working.isActive,
        createdAt: new Date(),
      });
    });
    const transactionSessions = vi.fn().mockImplementation(() => {
      working.sessionCount = 0;
      return Promise.resolve({ count: 2 });
    });
    const transactionAudit = vi.fn().mockRejectedValue(auditError);
    const transactionClient = {
      user: {
        findUnique: vi.fn().mockResolvedValue({ role: "STAFF", isActive: true }),
        update: transactionUpdate,
      },
      $queryRaw: vi.fn().mockResolvedValue([{ role: "STAFF", isActive: true }]),
      session: { deleteMany: transactionSessions },
      activityLog: { create: transactionAudit },
    } as unknown as Prisma.TransactionClient;
    const transaction = vi.spyOn(prisma, "$transaction").mockImplementation(async callback => {
      working = { ...persisted };
      try {
        const result = await callback(transactionClient);
        Object.assign(persisted, working);
        return result;
      } catch (error) {
        working = { ...persisted };
        throw error;
      }
    });

    try {
      const response = await request(app).patch("/admin/staff/staff-audit-target")
        .set("Cookie", `mobiedoor_session=${token}`)
        .send({ isActive: false });

      expect(response.status).toBe(500);
      expect(JSON.stringify(response.body)).not.toContain("audit write failed");
      expect(transactionUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: { isActive: false } }));
      expect(transactionSessions).toHaveBeenCalledWith({ where: { userId: "staff-audit-target" } });
      expect(transactionAudit).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          action: "UPDATE",
          entity: "STAFF",
          entityId: "staff-audit-target",
        }),
      }));
      expect(rootAudit).not.toHaveBeenCalled();
      expect(persisted).toEqual({ role: "STAFF", isActive: true, sessionCount: 2 });
    } finally {
      authLookup.mockRestore();
      rootAudit.mockRestore();
      transaction.mockRestore();
    }
  });

  it("surfaces customer-promotion activity-write failure from its transaction", async () => {
    const token = "customer-promotion-audit-failure-token";
    const targetUserId = "customer-promotion-audit-target";
    const actorId = "customer-promotion-audit-admin";
    const session = authenticatedSession(token, {
      id: actorId,
      name: "Admin",
      email: "admin@example.test",
      role: "ADMIN",
    });
    const authLookup = vi.spyOn(prisma.session, "findUnique").mockResolvedValue(session as never);
    const auditError = new Error("audit write failed");
    const rootAudit = vi.spyOn(prisma.activityLog, "create").mockRejectedValue(auditError as never);
    const operationOrder: string[] = [];
    const transactionUpdate = vi.fn(async () => {
      operationOrder.push("update-role");
      return {
        id: targetUserId,
        name: "Customer",
        email: "customer@example.test",
        role: "STAFF",
        isActive: true,
        createdAt: new Date(),
      };
    });
    const transactionAudit = vi.fn(async () => {
      operationOrder.push("write-audit");
      throw auditError;
    });
    const transactionClient = {
      $queryRaw: vi.fn().mockResolvedValue([{ role: "CUSTOMER", isActive: 1 }]),
      user: { update: transactionUpdate },
      activityLog: { create: transactionAudit },
      session: { deleteMany: vi.fn() },
    } as unknown as Prisma.TransactionClient;
    const transaction = vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transactionClient));

    try {
      const response = await request(app)
        .patch(`/admin/staff/${targetUserId}`)
        .set("Cookie", `mobiedoor_session=${token}`)
        .send({ role: "STAFF" });

      expect(response.status).toBe(500);
      expect(response.body.error.code).toBe("INTERNAL_ERROR");
      expect(JSON.stringify(response.body)).not.toContain("audit write failed");
      expect(transaction).toHaveBeenCalledOnce();
      expect(transactionUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: { role: "STAFF" } }));
      expect(transactionAudit).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          userId: actorId,
          action: "UPDATE",
          entity: "STAFF",
          entityId: targetUserId,
          metadata: { fields: ["role"] },
        }),
      }));
      expect(operationOrder).toEqual(["update-role", "write-audit"]);
      expect(rootAudit).not.toHaveBeenCalled();
    } finally {
      authLookup.mockRestore();
      rootAudit.mockRestore();
      transaction.mockRestore();
    }
  });

  it("locks and validates the customer row before promotion, then updates and audits in that transaction", async () => {
    const token = "customer-promotion-lock-token";
    const targetUserId = "customer-promotion-lock-target";
    const actorId = "customer-promotion-lock-admin";
    const session = authenticatedSession(token, {
      id: actorId,
      name: "Admin",
      email: "admin@example.test",
      role: "ADMIN",
    });
    const authLookup = vi.spyOn(prisma.session, "findUnique").mockResolvedValue(session as never);
    const operationOrder: string[] = [];
    const lockSql: string[] = [];
    const queryRaw = vi.fn(async (query: TemplateStringsArray, _userId: string) => {
      operationOrder.push("locked-role-and-active-read");
      lockSql.push(query.join(" "));
      return [{ role: "CUSTOMER", isActive: 1 }];
    });
    const transactionLookup = vi.fn();
    const updateUser = vi.fn(async () => {
      operationOrder.push("update-role");
      return {
        id: targetUserId,
        name: "Customer",
        email: "customer@example.test",
        role: "STAFF",
        isActive: true,
        createdAt: new Date(),
      };
    });
    const transactionAudit = vi.fn(async () => {
      operationOrder.push("write-audit");
      return {};
    });
    const rootUpdate = vi.spyOn(prisma.user, "update").mockRejectedValue(new Error("root update must not be used"));
    const rootAudit = vi.spyOn(prisma.activityLog, "create").mockRejectedValue(new Error("root audit must not be used"));
    const transactionClient = {
      $queryRaw: queryRaw,
      user: { findUnique: transactionLookup, update: updateUser },
      activityLog: { create: transactionAudit },
      session: { deleteMany: vi.fn() },
    } as unknown as Prisma.TransactionClient;
    const transaction = vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transactionClient));

    try {
      const response = await request(app)
        .patch(`/admin/staff/${targetUserId}`)
        .set("Cookie", `mobiedoor_session=${token}`)
        .send({ role: "STAFF" });

      expect(response.status).toBe(200);
      expect(queryRaw).toHaveBeenCalledOnce();
      expect(queryRaw.mock.calls[0]?.[1]).toBe(targetUserId);
      expect(lockSql[0]).toContain("SELECT role, is_active");
      expect(lockSql[0]).toContain("FOR UPDATE");
      expect(transactionLookup).not.toHaveBeenCalled();
      expect(operationOrder).toEqual(["locked-role-and-active-read", "update-role", "write-audit"]);
      expect(updateUser).toHaveBeenCalledWith(expect.objectContaining({ data: { role: "STAFF" } }));
      expect(transactionAudit).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          userId: actorId,
          action: "UPDATE",
          entity: "STAFF",
          entityId: targetUserId,
          metadata: { fields: ["role"] },
        }),
      }));
      expect(transaction).toHaveBeenCalledOnce();
      expect(rootUpdate).not.toHaveBeenCalled();
      expect(rootAudit).not.toHaveBeenCalled();
    } finally {
      authLookup.mockRestore();
      rootUpdate.mockRestore();
      rootAudit.mockRestore();
      transaction.mockRestore();
    }
  });

  it("preserves Admin promotion restrictions after locking the customer row", async () => {
    const token = "customer-promotion-admin-restriction-token";
    const targetUserId = "customer-promotion-admin-restriction-target";
    const session = authenticatedSession(token, {
      id: "customer-promotion-admin",
      name: "Admin",
      email: "admin@example.test",
      role: "ADMIN",
    });
    const authLookup = vi.spyOn(prisma.session, "findUnique").mockResolvedValue(session as never);
    const queryRaw = vi.fn(async (_query: TemplateStringsArray, _userId: string) => [
      { role: "CUSTOMER", isActive: true },
    ]);
    const updateUser = vi.fn();
    const transactionAudit = vi.fn();
    const transactionClient = {
      $queryRaw: queryRaw,
      user: { update: updateUser },
      activityLog: { create: transactionAudit },
      session: { deleteMany: vi.fn() },
    } as unknown as Prisma.TransactionClient;
    const transaction = vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transactionClient));

    try {
      const response = await request(app)
        .patch(`/admin/staff/${targetUserId}`)
        .set("Cookie", `mobiedoor_session=${token}`)
        .send({ role: "ADMIN" });

      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("ADMIN_ROLE_ASSIGNMENT_FORBIDDEN");
      expect(queryRaw).toHaveBeenCalledOnce();
      expect(updateUser).not.toHaveBeenCalled();
      expect(transactionAudit).not.toHaveBeenCalled();
    } finally {
      authLookup.mockRestore();
      transaction.mockRestore();
    }
  });

  it("rejects promotion of an inactive customer from the locked row state", async () => {
    const token = "inactive-customer-promotion-lock-token";
    const targetUserId = "inactive-customer-promotion-lock-target";
    const session = authenticatedSession(token, {
      id: "inactive-customer-promotion-admin",
      name: "Admin",
      email: "admin@example.test",
      role: "ADMIN",
    });
    const authLookup = vi.spyOn(prisma.session, "findUnique").mockResolvedValue(session as never);
    const lockSql: string[] = [];
    const queryRaw = vi.fn(async (query: TemplateStringsArray, _userId: string) => {
      lockSql.push(query.join(" "));
      return [{ role: "CUSTOMER", isActive: 0 }];
    });
    const updateUser = vi.fn();
    const transactionAudit = vi.fn();
    const transactionClient = {
      $queryRaw: queryRaw,
      user: { update: updateUser },
      activityLog: { create: transactionAudit },
      session: { deleteMany: vi.fn() },
    } as unknown as Prisma.TransactionClient;
    const transaction = vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transactionClient));

    try {
      const response = await request(app)
        .patch(`/admin/staff/${targetUserId}`)
        .set("Cookie", `mobiedoor_session=${token}`)
        .send({ role: "STAFF" });

      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("INACTIVE_CUSTOMER_CANNOT_BE_PROMOTED");
      expect(lockSql[0]).toContain("SELECT role, is_active");
      expect(lockSql[0]).toContain("FOR UPDATE");
      expect(updateUser).not.toHaveBeenCalled();
      expect(transactionAudit).not.toHaveBeenCalled();
    } finally {
      authLookup.mockRestore();
      transaction.mockRestore();
    }
  });

  it("protects Founder accounts and the last active administrator from staff-management changes", async () => {
    const token = "staff-protection-admin-token";
    const session = authenticatedSession(token, {
      id: "staff-protection-admin",
      name: "Admin",
      email: "admin@example.test",
      role: "ADMIN",
    });
    const lookup = vi.spyOn(prisma.session, "findUnique").mockResolvedValue(session as never);
    const findUser = vi.fn();
    const updateUser = vi.fn();
    const deleteUser = vi.fn();
    const queryActivePrivilegedUsers = vi.fn().mockResolvedValue([{ id: "last-admin" }]);
    const queryLockedAccount = vi.fn();
    const queryRaw = vi.fn((query: TemplateStringsArray) => {
      if (query.join("").includes("SELECT role, is_active")) return queryLockedAccount();
      return queryActivePrivilegedUsers();
    });
    const transactionClient = {
      user: { findUnique: findUser, update: updateUser, delete: deleteUser },
      $queryRaw: queryRaw,
      session: { deleteMany: vi.fn() },
      activityLog: { count: vi.fn(), create: vi.fn() },
      inventoryAdjustment: { count: vi.fn() },
    } as unknown as Prisma.TransactionClient;
    const transaction = vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transactionClient));

    try {
      queryLockedAccount.mockResolvedValueOnce([{ role: "FOUNDER", isActive: true }]);
      const founderUpdate = await request(app).patch("/admin/staff/protected-founder")
        .set("Cookie", `mobiedoor_session=${token}`)
        .send({ isActive: false });
      expect(founderUpdate.status).toBe(403);
      expect(founderUpdate.body.error.code).toBe("FOUNDER_PROTECTED");

      queryLockedAccount.mockResolvedValueOnce([{ role: "FOUNDER", isActive: true }]);
      const founderDelete = await request(app).delete("/admin/staff/protected-founder")
        .set("Cookie", `mobiedoor_session=${token}`);
      expect(founderDelete.status).toBe(403);
      expect(founderDelete.body.error.code).toBe("FOUNDER_PROTECTED");
      expect(queryActivePrivilegedUsers).not.toHaveBeenCalled();

      queryLockedAccount.mockResolvedValueOnce([{ role: "ADMIN", isActive: true }]);
      const lastAdminUpdate = await request(app).patch("/admin/staff/last-admin")
        .set("Cookie", `mobiedoor_session=${token}`)
        .send({ isActive: false });
      expect(lastAdminUpdate.status).toBe(409);
      expect(lastAdminUpdate.body.error.code).toBe("LAST_ACTIVE_ADMIN");

      queryLockedAccount.mockResolvedValueOnce([{ role: "ADMIN", isActive: true }]);
      const lastAdminDelete = await request(app).delete("/admin/staff/last-admin")
        .set("Cookie", `mobiedoor_session=${token}`);
      expect(lastAdminDelete.status).toBe(409);
      expect(lastAdminDelete.body.error.code).toBe("LAST_ACTIVE_ADMIN");
      expect(queryActivePrivilegedUsers).toHaveBeenCalledTimes(2);
      expect(queryRaw.mock.calls.some(([query]) => query.join("").includes('is_active AS "isActive"'))).toBe(true);
      expect(updateUser).not.toHaveBeenCalled();

      queryLockedAccount.mockResolvedValueOnce([{ role: "ADMIN", isActive: true }]);
      const selfDemotion = await request(app).patch(`/admin/staff/${session.userId}`)
        .set("Cookie", `mobiedoor_session=${token}`)
        .send({ role: "STAFF" });
      expect(selfDemotion.status).toBe(403);
      expect(selfDemotion.body.error.code).toBe("SELF_ROLE_CHANGE_FORBIDDEN");

      queryLockedAccount.mockResolvedValueOnce([{ role: "ADMIN", isActive: true }]);
      queryActivePrivilegedUsers.mockResolvedValueOnce([{ id: "active-admin-a" }, { id: "active-admin-b" }]);
      const selfDeactivation = await request(app).patch(`/admin/staff/${session.userId}`)
        .set("Cookie", `mobiedoor_session=${token}`)
        .send({ isActive: false });
      expect(selfDeactivation.status).toBe(403);
      expect(selfDeactivation.body.error.code).toBe("SELF_DEACTIVATION_FORBIDDEN");
      expect(updateUser).not.toHaveBeenCalled();
      expect(deleteUser).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
      transaction.mockRestore();
    }
  });

  it("exports all matching contact records with date-based filenames and denies Staff access", async () => {
    const adminToken = "contact-export-admin-token";
    const admin = authenticatedSession(adminToken, { id: "contact-export-admin", name: "Admin", email: "admin@example.test", role: "ADMIN" });
    const lookup = vi.spyOn(prisma.session, "findUnique").mockResolvedValue(admin as never);
    const findContacts = vi.spyOn(prisma.contactEnquiry, "findMany").mockResolvedValue([{
      id: "contact-export-1",
      name: "Export Customer",
      email: "export@example.test",
      phoneNumber: "+1, 555",
      message: 'First line,\r\n"second line"',
      createdAt: new Date("2026-03-01T10:30:00.000Z"),
      status: "NEW",
      adminNotes: "Follow up",
    }] as never);

    try {
      const response = await request(app).get("/admin/enquiries/export?queue=contact&status=NEW&search=Export&format=csv")
        .set("Cookie", `mobiedoor_session=${adminToken}`);
      expect(response.status).toBe(200);
      expect(response.headers["content-type"]).toContain("text/csv");
      expect(response.headers["content-disposition"]).toMatch(/^attachment; filename="contact-enquiries-\d{4}-\d{2}-\d{2}\.csv"$/);
      expect(response.text).toContain("General contact");
      expect(response.text).toContain('"First line,\r\n""second line"""');
      expect(response.text).toContain("Follow up");
      expect(findContacts).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({
          status: "NEW",
          OR: expect.arrayContaining([
            { name: { contains: "Export" } },
            { email: { contains: "Export" } },
            { message: { contains: "Export" } },
          ]),
        }),
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: MAX_ENQUIRY_EXPORT_ROWS + 1,
      }));
      expect(findContacts.mock.calls[0][0]).not.toHaveProperty("skip");

      const staffToken = "contact-export-staff-token";
      lookup.mockResolvedValueOnce(authenticatedSession(staffToken, {
        id: "contact-export-staff",
        name: "Staff",
        email: "staff@example.test",
        role: "STAFF",
      }) as never);
      const denied = await request(app).get("/admin/enquiries/export?format=csv")
        .set("Cookie", `mobiedoor_session=${staffToken}`);
      expect(denied.status).toBe(403);
      expect(findContacts).toHaveBeenCalledOnce();

      const customerToken = "contact-export-customer-token";
      lookup.mockResolvedValueOnce(authenticatedSession(customerToken, {
        id: "contact-export-customer",
        name: "Customer",
        email: "customer@example.test",
        role: "CUSTOMER",
      }) as never);
      const customerDenied = await request(app).get("/admin/enquiries/export?format=csv")
        .set("Cookie", `mobiedoor_session=${customerToken}`);
      expect(customerDenied.status).toBe(403);
      expect(findContacts).toHaveBeenCalledOnce();
    } finally {
      lookup.mockRestore();
      findContacts.mockRestore();
    }
  });

  it("exports filtered records from every queue to CSV and Excel for Founders", async () => {
    const token = "founder-export-token";
    const founderSession = authenticatedSession(token, {
      id: "founder-export",
      name: "Founder",
      email: "founder@example.test",
      role: "FOUNDER",
    });
    const lookup = vi.spyOn(prisma.session, "findUnique").mockResolvedValue(founderSession as never);
    const contactRows = [
      {
        id: "contact-export-a",
        name: "Needle Contact A",
        email: "contact-a@example.test",
        phoneNumber: "555-0101",
        message: "=SUM(1,1)",
        createdAt: new Date("2026-03-01T10:30:00.000Z"),
        status: "RESOLVED",
        adminNotes: "Contact follow-up",
        passwordHash: "must-not-export",
      },
      {
        id: "contact-export-b",
        name: "Needle Contact B",
        email: "contact-b@example.test",
        phoneNumber: "555-0102",
        message: "Second contact",
        createdAt: new Date("2026-03-02T10:30:00.000Z"),
        status: "RESOLVED",
        adminNotes: null,
      },
    ];
    const tradeRows = [
      {
        id: "trade-export-a",
        customerName: "Needle Trade A",
        email: "trade-a@example.test",
        phoneNumber: "555-0201",
        city: "Pune",
        deviceBrand: "Example Brand",
        deviceModel: "Example Model",
        deviceCondition: "Good",
        purchaseYear: 2024,
        additionalDescription: "Trade details",
        createdAt: new Date("2026-03-03T10:30:00.000Z"),
        status: "RESOLVED",
        adminNotes: "Trade follow-up",
      },
      {
        id: "trade-export-b",
        customerName: "Needle Trade B",
        email: null,
        phoneNumber: "555-0202",
        city: "Delhi",
        deviceBrand: "Other Brand",
        deviceModel: "Other Model",
        deviceCondition: "Fair",
        purchaseYear: null,
        additionalDescription: null,
        createdAt: new Date("2026-03-04T10:30:00.000Z"),
        status: "RESOLVED",
        adminNotes: null,
      },
    ];
    const partnershipRows = [
      {
        id: "partnership-export-a",
        companyName: "Needle Company A",
        contactName: "Needle Contact A",
        email: "partner-a@example.test",
        phoneNumber: "555-0301",
        city: "Mumbai",
        message: "Partnership details",
        createdAt: new Date("2026-03-05T10:30:00.000Z"),
        status: "RESOLVED",
        adminNotes: "Partner follow-up",
      },
      {
        id: "partnership-export-b",
        companyName: "Needle Company B",
        contactName: "Needle Contact B",
        email: "partner-b@example.test",
        phoneNumber: "555-0302",
        city: "Chennai",
        message: "Second partnership",
        createdAt: new Date("2026-03-06T10:30:00.000Z"),
        status: "RESOLVED",
        adminNotes: null,
      },
    ];
    const findContacts = vi.spyOn(prisma.contactEnquiry, "findMany").mockResolvedValue(contactRows as never);
    const findTradeIns = vi.spyOn(prisma.tradeInEnquiry, "findMany").mockResolvedValue(tradeRows as never);
    const findPartnerships = vi.spyOn(prisma.partnershipEnquiry, "findMany").mockResolvedValue(partnershipRows as never);
    const xlsxResponseParser = (stream: request.Response, callback: (error: Error | null, body: any) => void) => {
      const chunks: Buffer[] = [];
      stream.on("data", (chunk: Buffer | string) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      stream.on("end", () => callback(null, Buffer.concat(chunks)));
    };

    try {
      const cases = [
        {
          queue: "contact",
          findMany: findContacts,
          expectedFields: ["Needle Contact A", "Needle Contact B", "General contact", "Contact follow-up"],
          expectedSearchFields: ["name", "email", "message"],
        },
        {
          queue: "trade",
          findMany: findTradeIns,
          expectedFields: ["Needle Trade A", "Needle Trade B", "Trade-in", "Example Brand", "Example Model", "Pune", "2024", "Trade details", "Trade follow-up"],
          expectedSearchFields: ["customerName", "email", "deviceModel"],
        },
        {
          queue: "partnership",
          findMany: findPartnerships,
          expectedFields: ["Needle Company A", "Needle Company B", "Partnership", "Needle Contact A", "partner-a@example.test", "Mumbai", "Partnership details", "Partner follow-up"],
          expectedSearchFields: ["companyName", "contactName", "email", "message"],
        },
      ] as const;

      for (const testCase of cases) {
        for (const format of ["csv", "xlsx"] as const) {
          const exportRequest = request(app)
            .get(`/admin/enquiries/export?queue=${testCase.queue}&format=${format}&status=RESOLVED&search=Needle`)
            .set("Cookie", `mobiedoor_session=${token}`);
          const response = format === "xlsx"
            ? await exportRequest.buffer().parse(xlsxResponseParser)
            : await exportRequest;
          expect(response.status).toBe(200);
          expect(response.headers["content-disposition"]).toContain(`${testCase.queue}-enquiries-`);
          const exportedData = format === "csv"
            ? response.text as string
            : strFromU8(unzipSync(response.body as Buffer)["xl/worksheets/sheet1.xml"]);
          for (const field of testCase.expectedFields) expect(exportedData).toContain(field);
          expect(exportedData).not.toContain("must-not-export");
        }
        expect(testCase.findMany).toHaveBeenCalledTimes(2);
        for (const [query] of testCase.findMany.mock.calls) {
          expect(query).toMatchObject({
            where: {
              status: "RESOLVED",
              OR: testCase.expectedSearchFields.map(field => ({ [field]: { contains: "Needle" } })),
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: MAX_ENQUIRY_EXPORT_ROWS + 1,
          });
          expect(query).not.toHaveProperty("skip");
        }
      }
    } finally {
      lookup.mockRestore();
      findContacts.mockRestore();
      findTradeIns.mockRestore();
      findPartnerships.mockRestore();
    }
  });

  it("accepts enquiry exports at the row limit and rejects larger results", async () => {
    const token = "enquiry-export-limit-token";
    const adminSession = authenticatedSession(token, {
      id: "enquiry-export-limit-admin",
      name: "Admin",
      email: "admin@example.test",
      role: "ADMIN",
    });
    const lookup = vi.spyOn(prisma.session, "findUnique").mockResolvedValue(adminSession as never);
    const row = {
      id: "enquiry-export-limit-row",
      name: "Sample",
      email: "sample@example.test",
      phoneNumber: "555-0100",
      message: "Sample",
      createdAt: new Date("2026-03-01T10:30:00.000Z"),
      status: "NEW",
      adminNotes: null,
    };
    const findContacts = vi.spyOn(prisma.contactEnquiry, "findMany")
      .mockResolvedValue(Array.from({ length: MAX_ENQUIRY_EXPORT_ROWS }, () => row) as never);

    try {
      const atLimit = await request(app).get("/admin/enquiries/export?format=csv")
        .set("Cookie", `mobiedoor_session=${token}`);
      expect(atLimit.status).toBe(200);

      findContacts.mockResolvedValue(Array.from({ length: MAX_ENQUIRY_EXPORT_ROWS + 1 }, () => row) as never);
      const overLimit = await request(app).get("/admin/enquiries/export?format=xlsx")
        .set("Cookie", `mobiedoor_session=${token}`);
      expect(overLimit.status).toBe(413);
      expect(overLimit.body.error.code).toBe("EXPORT_LIMIT_EXCEEDED");
      expect(findContacts).toHaveBeenCalledWith(expect.objectContaining({ take: MAX_ENQUIRY_EXPORT_ROWS + 1 }));
      expect(findContacts).toHaveBeenCalledTimes(2);
    } finally {
      lookup.mockRestore();
      findContacts.mockRestore();
    }
  });

  it("creates a valid Excel file with headers when the selected enquiry queue is empty", async () => {
    const token = "empty-enquiry-export-token";
    const adminSession = authenticatedSession(token, { id: "empty-export-admin", name: "Admin", email: "admin@example.test", role: "ADMIN" });
    const lookup = vi.spyOn(prisma.session, "findUnique").mockResolvedValue(adminSession as never);
    const findContacts = vi.spyOn(prisma.contactEnquiry, "findMany").mockResolvedValue([] as never);

    try {
      const response = await request(app).get("/admin/enquiries/export?format=xlsx")
        .set("Cookie", `mobiedoor_session=${token}`)
        .buffer()
        .parse((stream, callback) => {
          const chunks: Buffer[] = [];
          stream.on("data", (chunk: Buffer | string) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
          stream.on("end", () => callback(null, Buffer.concat(chunks)));
        });
      expect(response.status).toBe(200);
      expect(response.headers["content-type"]).toContain("spreadsheetml.sheet");
      const files = unzipSync(response.body as Buffer);
      expect(strFromU8(files["xl/worksheets/sheet1.xml"])).toContain('<row r="1">');
    } finally {
      lookup.mockRestore();
      findContacts.mockRestore();
    }
  });

  it("requires the current password and deactivates only the authenticated user while revoking their sessions", async () => {
    const token = "self-deactivation-token";
    const userId = "self-deactivation-customer";
    const password = "customer-password-2026!";
    const passwordHash = await bcrypt.hash(password, 4);
    const session = authenticatedSession(token, {
      id: userId,
      name: "Delete Customer",
      email: "delete-customer@example.test",
      role: "CUSTOMER",
    });
    const lookup = vi.spyOn(prisma.session, "findUnique").mockResolvedValue(session as never);
    const currentUser = { id: userId, passwordHash, role: "CUSTOMER", isActive: true };
    const updateUser = vi.fn().mockResolvedValue({ id: userId, isActive: false });
    const revokeUserSessions = vi.fn().mockResolvedValue({ count: 2 });
    const recordDeactivation = vi.fn().mockResolvedValue({});
    const transactionClient = {
      user: {
        findUnique: vi.fn().mockResolvedValue(currentUser),
        update: updateUser,
      },
      session: { deleteMany: revokeUserSessions },
      activityLog: { create: recordDeactivation },
    } as unknown as Prisma.TransactionClient;
    const transaction = vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transactionClient));
    const extraSessionDelete = vi.spyOn(prisma.session, "deleteMany").mockResolvedValue({ count: 1 } as never);

    try {
      const response = await request(app).post("/auth/deactivate")
        .set("Cookie", `mobiedoor_session=${token}`)
        .send({ password, userId: "some-other-account" });
      expect(response.status).toBe(204);
      expect(response.headers["set-cookie"][0]).toContain("Max-Age=0");
      expect(updateUser).toHaveBeenCalledWith({ where: { id: userId }, data: { isActive: false } });
      expect(revokeUserSessions).toHaveBeenCalledWith({ where: { userId } });
      expect(recordDeactivation).toHaveBeenCalledWith(expect.objectContaining({ data: { userId, action: "DEACTIVATE", entity: "ACCOUNT", entityId: userId } }));
      expect(transactionClient).not.toHaveProperty("contactEnquiry");
      expect(extraSessionDelete).not.toHaveBeenCalled();

      const wrongPassword = await request(app).post("/auth/deactivate")
        .set("Cookie", `mobiedoor_session=${token}`)
        .send({ password: "incorrect-password-2026!" });
      expect(wrongPassword.status).toBe(401);
      expect(updateUser).toHaveBeenCalledOnce();
      expect(revokeUserSessions).toHaveBeenCalledOnce();
    } finally {
      lookup.mockRestore();
      transaction.mockRestore();
      extraSessionDelete.mockRestore();
    }
  });

  it("prevents self-deactivation of the last active Founder or Admin", async () => {
    const lookup = vi.spyOn(prisma.session, "findUnique");
    const updateUser = vi.fn();
    const revokeSessions = vi.fn();
    const findUser = vi.fn();
    const queryActivePrivilegedUsers = vi.fn();
    const transactionClient = {
      user: {
        findUnique: findUser,
        update: updateUser,
      },
      $queryRaw: queryActivePrivilegedUsers,
      session: { deleteMany: revokeSessions },
    } as unknown as Prisma.TransactionClient;
    const transaction = vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transactionClient));

    try {
      for (const role of ["ADMIN", "FOUNDER"] as const) {
        const token = `last-${role.toLowerCase()}-self-deactivation-token`;
        const userId = `last-${role.toLowerCase()}-self-deactivation`;
        const password = `${role.toLowerCase()}-password-2026!`;
        const passwordHash = await bcrypt.hash(password, 4);
        const session = authenticatedSession(token, {
          id: userId,
          name: role,
          email: `${role.toLowerCase()}@example.test`,
          role,
        });
        lookup.mockResolvedValueOnce(session as never);
        findUser.mockResolvedValueOnce({ id: userId, passwordHash, role, isActive: true });
        queryActivePrivilegedUsers.mockResolvedValueOnce([{ id: userId }]);

        const response = await request(app).post("/auth/deactivate")
          .set("Cookie", `mobiedoor_session=${token}`)
          .send({ password });
        expect(response.status).toBe(409);
        expect(response.body.error.code).toBe("LAST_ACTIVE_ADMIN");
      }

      expect(updateUser).not.toHaveBeenCalled();
      expect(revokeSessions).not.toHaveBeenCalled();
      expect(queryActivePrivilegedUsers).toHaveBeenCalledTimes(2);
      expect(transactionClient).not.toHaveProperty("contactEnquiry");
    } finally {
      lookup.mockRestore();
      transaction.mockRestore();
    }
  });
});

describe("login rate limiting", () => {
  it("expires inactive keys from the built-in memory store", async () => {
    const store = new MemoryStore();
    const limiter = rateLimit({ windowMs: 20, limit: 1, store });

    try {
      await store.increment("198.51.100.30");
      expect(await store.get("198.51.100.30")).toBeDefined();
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(await store.get("198.51.100.30")).toBeUndefined();
      expect(limiter).toBeTypeOf("function");
    } finally {
      store.shutdown();
    }
  });

  it("allows 20 invalid credentials, then returns 429 with Retry-After", async () => {
    const user = await createRateLimitTestUser("rate-limit-threshold", "threshold@example.test");
    const lookup = vi.spyOn(prisma.user, "findUnique").mockResolvedValue(user as never);

    try {
      await withProxyTrust(1, async () => {
        const windowStartedAt = Date.now();
        for (let attempt = 0; attempt < 20; attempt++) {
          expect((await loginAttempt("198.51.100.31", user.email)).status).toBe(401);
        }

        const limited = await loginAttempt("198.51.100.31", user.email);
        expect(limited.status).toBe(429);
        expect(limited.body.error.code).toBe("RATE_LIMITED");
        expectRetryAfterWithinWindow(limited, 15 * 60 * 1000, windowStartedAt);
        expect(limited.headers.ratelimit).toContain("remaining=0");
      });
    } finally {
      lookup.mockRestore();
    }
  });

  it("does not consume failed-credential allowance for validation errors", async () => {
    const user = await createRateLimitTestUser("rate-limit-validation", "validation@example.test");
    const lookup = vi.spyOn(prisma.user, "findUnique").mockResolvedValue(user as never);

    try {
      await withProxyTrust(1, async () => {
        const invalid = await request(app).post("/auth/login").set("X-Forwarded-For", "198.51.100.32")
          .send({ email: "invalid-email", password: "short" });
        expect(invalid.status).toBe(400);

        for (let attempt = 0; attempt < 20; attempt++) {
          expect((await loginAttempt("198.51.100.32", user.email)).status).toBe(401);
        }
        expect((await loginAttempt("198.51.100.32", user.email)).status).toBe(429);
      });
    } finally {
      lookup.mockRestore();
    }
  });

  it("does not consume failed-credential allowance for transient database failures", async () => {
    const user = await createRateLimitTestUser("rate-limit-database", "database@example.test");
    const transientError = new Prisma.PrismaClientInitializationError("Connection unavailable", "6.19.3", "P1001");
    const lookup = vi.spyOn(prisma.user, "findUnique")
      .mockRejectedValueOnce(transientError)
      .mockResolvedValue(user as never);

    try {
      await withProxyTrust(1, async () => {
        const unavailable = await loginAttempt("198.51.100.33", user.email, rateLimitTestPassword);
        expect(unavailable.status).toBe(503);
        expect(unavailable.body.error.message).toBe("The authentication service is temporarily unavailable. Please try again shortly.");
        expect(unavailable.body.error.message).not.toContain("catalogue");

        for (let attempt = 0; attempt < 20; attempt++) {
          expect((await loginAttempt("198.51.100.33", user.email)).status).toBe(401);
        }
        expect((await loginAttempt("198.51.100.33", user.email)).status).toBe(429);
      });
    } finally {
      lookup.mockRestore();
    }
  });

  it("does not block a successful login after failures from another user sharing the IP", async () => {
    const firstUser = await createRateLimitTestUser("rate-limit-shared-first", "first@example.test");
    const secondUser = await createRateLimitTestUser("rate-limit-shared-second", "second@example.test");
    const lookup = vi.spyOn(prisma.user, "findUnique").mockResolvedValue(firstUser as never);
    const { createSession, transactionSpy } = mockLoginTransaction(secondUser);

    try {
      await withProxyTrust(1, async () => {
        for (let attempt = 0; attempt < 20; attempt++) {
          expect((await loginAttempt("198.51.100.34", firstUser.email)).status).toBe(401);
        }

        lookup.mockResolvedValueOnce(secondUser as never);
        const successfulLogin = await loginAttempt("198.51.100.34", secondUser.email, rateLimitTestPassword);
        expect(successfulLogin.status).toBe(200);
        expect(successfulLogin.body.data.email).toBe(secondUser.email);
        expect(createSession).toHaveBeenCalledOnce();
        expect((await loginAttempt("198.51.100.34", firstUser.email)).status).toBe(429);
      });
    } finally {
      lookup.mockRestore();
      transactionSpy.mockRestore();
    }
  });

  it("does not spend the login failure allowance on repeated authenticated refreshes", async () => {
    const user = await createRateLimitTestUser("rate-limit-refresh", "refresh@example.test");
    const token = "repeated-refresh-session-token";
    const sessionLookup = vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
      id: "refresh-session",
      tokenHash: createHash("sha256").update(token).digest("hex"),
      userId: user.id,
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        isActive: true,
      },
    } as never);
    const lookup = vi.spyOn(prisma.user, "findUnique").mockResolvedValue(user as never);
    const { createSession, transactionSpy } = mockLoginTransaction(user);

    try {
      await withProxyTrust(1, async () => {
        for (let refresh = 0; refresh < 25; refresh++) {
          expect((await request(app).get("/auth/me").set("Cookie", `mobiedoor_session=${token}`)).status).toBe(200);
        }
        for (let attempt = 0; attempt < 20; attempt++) {
          expect((await loginAttempt("198.51.100.50", user.email)).status).toBe(401);
        }
        const successfulLogin = await loginAttempt("198.51.100.50", user.email, rateLimitTestPassword);
        expect(successfulLogin.status).toBe(200);
        expect(createSession).toHaveBeenCalledOnce();
      });
    } finally {
      sessionLookup.mockRestore();
      lookup.mockRestore();
      transactionSpy.mockRestore();
    }
  });

  it("verifies passwords for unknown and existing accounts and returns equivalent invalid-credential responses", async () => {
    const user = await createRateLimitTestUser("rate-limit-enumeration", "known@example.test");
    user.passwordHash = await bcrypt.hash(rateLimitTestPassword, 12);
    const lookup = vi.spyOn(prisma.user, "findUnique")
      .mockResolvedValueOnce(user as never)
      .mockResolvedValueOnce(null as never)
      .mockResolvedValue(user as never);
    const compare = vi.spyOn(bcrypt, "compare");

    try {
      await withProxyTrust(1, async () => {
        const existingAccount = await loginAttempt("198.51.100.35", user.email);
        const unknownAccount = await loginAttempt("198.51.100.35", "unknown@example.test");
        expect(unknownAccount.status).toBe(401);
        expect(existingAccount.status).toBe(401);
        expect(unknownAccount.body).toEqual(existingAccount.body);
        expect(compare).toHaveBeenCalledTimes(2);
        expect(compare.mock.calls[0][1]).toBe(user.passwordHash);
        expect(bcrypt.getRounds(compare.mock.calls[0][1])).toBe(12);
        expect(compare.mock.calls[1][1]).not.toBe(user.passwordHash);
        expect(bcrypt.getRounds(compare.mock.calls[1][1])).toBe(12);

      });
    } finally {
      lookup.mockRestore();
      compare.mockRestore();
    }
  });

  it("preserves inactive-account handling after password verification", async () => {
    const user = await createRateLimitTestUser("rate-limit-inactive", "inactive@example.test");
    user.isActive = false;
    const lookup = vi.spyOn(prisma.user, "findUnique").mockResolvedValue(user as never);
    const createSession = vi.spyOn(prisma.session, "create").mockResolvedValue({ id: "inactive-session" } as never);

    try {
      await withProxyTrust(1, async () => {
        const invalidCredentials = await loginAttempt("198.51.100.45", user.email);
        const validCredentials = await loginAttempt("198.51.100.45", user.email, rateLimitTestPassword);
        expect(invalidCredentials.status).toBe(401);
        expect(invalidCredentials.body.error.code).toBe("INVALID_CREDENTIALS");
        expect(validCredentials.status).toBe(403);
        expect(validCredentials.body.error.code).toBe("ACCOUNT_INACTIVE");
        expect(createSession).not.toHaveBeenCalled();
      });
    } finally {
      lookup.mockRestore();
      createSession.mockRestore();
    }
  });

  it("counts concurrent invalid credentials without penalizing successful attempts", async () => {
    const user = await createRateLimitTestUser("rate-limit-concurrent", "concurrent@example.test");
    const lookup = vi.spyOn(prisma.user, "findUnique").mockResolvedValue(user as never);

    try {
      await withProxyTrust(1, async () => {
        const results = await Promise.all(
          Array.from({ length: 25 }, () => loginAttempt("198.51.100.36", user.email).then(result => result.status)),
        );
        expect(results.filter(status => status === 401)).toHaveLength(20);
        expect(results.filter(status => status === 429)).toHaveLength(5);
      });
    } finally {
      lookup.mockRestore();
    }
  });

  it("does not transiently reject concurrent successful logins from the same IP", async () => {
    const user = await createRateLimitTestUser("rate-limit-concurrent-success", "concurrent-success@example.test");
    const lookup = vi.spyOn(prisma.user, "findUnique").mockResolvedValue(user as never);
    const { createSession, transactionSpy } = mockLoginTransaction(user);

    try {
      await withProxyTrust(1, async () => {
        const statuses = await Promise.all(
          Array.from(
            { length: 25 },
            () => loginAttempt("198.51.100.44", user.email, rateLimitTestPassword).then(result => result.status),
          ),
        );
        expect(statuses.every(status => status === 200)).toBe(true);
        expect(createSession).toHaveBeenCalledTimes(25);
      });
    } finally {
      lookup.mockRestore();
      transactionSpy.mockRestore();
    }
  });

  it("does not consume the login IP allowance for malformed requests or successful logins", async () => {
    const user = await createRateLimitTestUser("rate-limit-malformed-success", "malformed-success@example.test");
    const lookup = vi.spyOn(prisma.user, "findUnique").mockResolvedValue(user as never);
    const { createSession, transactionSpy } = mockLoginTransaction(user);

    try {
      await withProxyTrust(1, async () => {
        const ip = "198.51.100.37";
        for (let attempt = 0; attempt < 60; attempt++) {
          const invalid = await request(app).post("/auth/login").set("X-Forwarded-For", ip)
            .send({ email: "invalid-email", password: "short" });
          expect(invalid.status).toBe(400);
        }

        const successfulLogin = await loginAttempt(ip, user.email, rateLimitTestPassword);
        expect(successfulLogin.status).toBe(200);
        expect(createSession).toHaveBeenCalledOnce();
      });
    } finally {
      lookup.mockRestore();
      transactionSpy.mockRestore();
    }
  });

  it("limits repeated invalid requests by IP and returns the remaining window in Retry-After", async () => {
    const user = await createRateLimitTestUser("rate-limit-request-volume", "request-volume@example.test");
    const lookup = vi.spyOn(prisma.user, "findUnique").mockResolvedValue(user as never);
    const compare = vi.spyOn(bcrypt, "compare");

    try {
      await withProxyTrust(1, async () => {
        const ip = "198.51.100.47";
        const windowStartedAt = Date.now();
        for (let attempt = 0; attempt < 20; attempt++) {
          expect((await loginAttempt(ip, user.email)).status).toBe(401);
        }
        for (let attempt = 20; attempt < 60; attempt++) {
          expect((await loginAttempt(ip, user.email)).status).toBe(429);
        }

        const limited = await loginAttempt(ip, user.email);
        expect(limited.status).toBe(429);
        expectRetryAfterWithinWindow(limited, 60 * 1000, windowStartedAt);
        expect(lookup).toHaveBeenCalledTimes(60);
        expect(compare).toHaveBeenCalledTimes(60);
      });
    } finally {
      lookup.mockRestore();
      compare.mockRestore();
    }
  }, 15_000);

  it("allows repeated successful logins from one IP and creates independent sessions", async () => {
    const user = await createRateLimitTestUser("rate-limit-independent-sessions", "independent@example.test");
    const lookup = vi.spyOn(prisma.user, "findUnique").mockResolvedValue(user as never);
    const { createSession, transactionSpy } = mockLoginTransaction(user);
    const cookies: string[] = [];

    try {
      await withProxyTrust(1, async () => {
        for (let attempt = 0; attempt < 61; attempt++) {
          const response = await loginAttempt("198.51.100.48", user.email, rateLimitTestPassword);
          expect(response.status).toBe(200);
          cookies.push(response.headers["set-cookie"][0]);
        }
      });
      expect(new Set(cookies).size).toBe(61);
      expect(createSession).toHaveBeenCalledTimes(61);
      expect(new Set(createSession.mock.calls.map(([input]) => input.data.tokenHash)).size).toBe(61);
    } finally {
      lookup.mockRestore();
      transactionSpy.mockRestore();
    }
  }, 15_000);

  it("keeps a temporary database failure out of the IP failure allowance", async () => {
    const user = await createRateLimitTestUser("rate-limit-request-database", "request-database@example.test");
    const transientError = new Prisma.PrismaClientInitializationError("Connection unavailable", "6.19.3", "P1001");
    const lookup = vi.spyOn(prisma.user, "findUnique").mockRejectedValue(transientError);

    try {
      await withProxyTrust(1, async () => {
        const ip = "198.51.100.49";
        for (let attempt = 0; attempt < 60; attempt++) {
          expect((await loginAttempt(ip, user.email, rateLimitTestPassword)).status).toBe(503);
        }
        lookup.mockResolvedValue(user as never);
        expect((await loginAttempt(ip, user.email)).status).toBe(401);
      });
    } finally {
      lookup.mockRestore();
    }
  }, 15_000);

  it("ignores forwarded client IPs when proxy trust is disabled", async () => {
    const user = await createRateLimitTestUser("rate-limit-untrusted-proxy", "untrusted-proxy@example.test");
    const lookup = vi.spyOn(prisma.user, "findUnique").mockResolvedValue(user as never);

    try {
      await withProxyTrust(false, async () => {
        for (let attempt = 0; attempt < 20; attempt++) {
          expect((await loginAttempt("198.51.100.40", user.email)).status).toBe(401);
        }
        expect((await loginAttempt("198.51.100.41", user.email)).status).toBe(429);
        expect(lookup).toHaveBeenCalledTimes(21);
      });
    } finally {
      lookup.mockRestore();
    }
  });
});

describe("other mutation rate limiters", () => {
  it("allows multiple legitimate registrations sharing an IP within the configured allowance", async () => {
    const transaction = vi.spyOn(prisma, "$transaction").mockResolvedValue({
      user: { id: "shared-ip-registration", name: "New Customer", email: "new@example.test", role: "CUSTOMER" },
      token: "shared-ip-session-token",
    } as never);
    ownerInquiryNotificationMock.mockReset();

    try {
      await withProxyTrust(1, async () => {
        const responses = await Promise.all(["one", "two", "three"].map(suffix => request(app)
          .post("/auth/register")
          .set("X-Forwarded-For", "198.51.100.51")
          .send({
            name: `Shared IP Customer ${suffix}`,
            email: `${suffix}@shared-ip.example.test`,
            password: "customer-password-2026!",
            confirmPassword: "customer-password-2026!",
          })));

        expect(responses.map(response => response.status)).toEqual([201, 201, 201]);
        expect(transaction).toHaveBeenCalledTimes(3);
        expect(ownerInquiryNotificationMock).not.toHaveBeenCalled();
      });
    } finally {
      transaction.mockRestore();
      ownerInquiryNotificationMock.mockReset();
    }
  });

  it("counts public submissions and valid registration attempts while skipping registration validation and server errors", async () => {
    const enquiryCreate = vi.spyOn(prisma.contactEnquiry, "create").mockResolvedValue({
      id: "enquiry-1",
      createdAt: new Date(),
    } as never);
    const transientError = new Prisma.PrismaClientInitializationError("Registration database unavailable", "6.19.3", "P1001");
    const transaction = vi.spyOn(prisma, "$transaction")
      .mockRejectedValueOnce(transientError)
      .mockResolvedValue({
        user: { id: "registration-1", name: "New Customer", email: "new@example.test", role: "CUSTOMER" },
        token: "registration-session-token",
      } as never);

    try {
      await withProxyTrust(1, async () => {
        const ip = "198.51.100.41";
        const validEnquiry = {
          name: "Test Customer",
          email: "test@example.test",
          phoneNumber: "1234567890",
          message: "Please contact me about a device.",
        };
        expect((await request(app).post("/enquiries").set("X-Forwarded-For", ip).send(validEnquiry)).status).toBe(201);
        for (let attempt = 0; attempt < 29; attempt++) {
          expect((await request(app).post("/enquiries").set("X-Forwarded-For", ip).send({ name: "x" })).status).toBe(400);
        }
        expect((await request(app).post("/enquiries").set("X-Forwarded-For", ip).send({ name: "x" })).status).toBe(429);
        expect(enquiryCreate).toHaveBeenCalledOnce();

        const registration = {
          name: "New Customer",
          email: "new@example.test",
          password: "new-password-2026!",
          confirmPassword: "new-password-2026!",
        };
        expect((await request(app).post("/auth/register").set("X-Forwarded-For", ip).send(registration)).status).toBe(503);
        expect((await request(app).post("/auth/register").set("X-Forwarded-For", ip).send({
          name: "x",
          email: "bad",
          password: "short",
          confirmPassword: "short",
        })).status).toBe(400);
        expect((await request(app).post("/auth/register").set("X-Forwarded-For", ip).send(registration)).status).toBe(201);
        for (let attempt = 1; attempt < 30; attempt++) {
          expect((await request(app).post("/auth/register").set("X-Forwarded-For", ip).send(registration)).status).toBe(201);
        }
        const limitedRegistration = await request(app).post("/auth/register").set("X-Forwarded-For", ip).send({
          ...registration,
        });
        expect(limitedRegistration.status).toBe(429);
      });
    } finally {
      enquiryCreate.mockRestore();
      transaction.mockRestore();
    }
  }, 30_000);

  it("keeps the setup limiter failure-sensitive and preserves its retry header", async () => {
    await withProxyTrust(1, async () => {
      const windowStartedAt = Date.now();
      const payload = {
        name: "Initial Admin",
        email: "initial@example.test",
        password: "setup-password-2026!",
        confirmPassword: "setup-password-2026!",
        setupSecret: "not-authorized",
      };
      for (let attempt = 0; attempt < 5; attempt++) {
        expect((await request(app).post("/auth/setup").set("X-Forwarded-For", "198.51.100.42").send(payload)).status).toBe(403);
      }
      const limited = await request(app).post("/auth/setup").set("X-Forwarded-For", "198.51.100.42").send(payload);
      expect(limited.status).toBe(429);
      expectRetryAfterWithinWindow(limited, 15 * 60 * 1000, windowStartedAt);
    });
  });

  it("keeps admin mutations limited across successful and failed requests", async () => {
    const token = "admin-rate-limit-test-token";
    const session = vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
      id: "admin-session",
      tokenHash: createHash("sha256").update(token).digest("hex"),
      userId: "admin-1",
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      user: {
        id: "admin-1",
        name: "Test Admin",
        email: "admin@example.test",
        role: "ADMIN",
        isActive: true,
      },
    } as never);
    const categoryCreate = vi.spyOn(prisma.category, "create").mockResolvedValue({
      id: "category-1",
      name: "Accessories",
      isActive: true,
    } as never);
    const activityCreate = vi.spyOn(prisma.activityLog, "create").mockResolvedValue({ id: "activity-1" } as never);

    try {
      await withProxyTrust(1, async () => {
        const ip = "198.51.100.43";
        const cookie = `mobiedoor_session=${token}`;
        expect((await request(app).post("/admin/categories").set("Cookie", cookie).set("X-Forwarded-For", ip)
          .send({ name: "Accessories" })).status).toBe(201);
        for (let attempt = 0; attempt < 119; attempt++) {
          expect((await request(app).post("/admin/categories").set("Cookie", cookie).set("X-Forwarded-For", ip)
            .send({})).status).toBe(400);
        }
        const limited = await request(app).post("/admin/categories").set("Cookie", cookie).set("X-Forwarded-For", ip)
          .send({});
        expect(limited.status).toBe(429);
        expect(categoryCreate).toHaveBeenCalledOnce();
        expect(activityCreate).toHaveBeenCalledOnce();
      });
    } finally {
      session.mockRestore();
      categoryCreate.mockRestore();
      activityCreate.mockRestore();
    }
  });
});
