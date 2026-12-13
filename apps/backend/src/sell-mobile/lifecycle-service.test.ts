import { createHmac } from "node:crypto";
import { Prisma, UserRole } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../lib/prisma.js";
import { SellMobileError } from "./errors.js";
import {
  approveMarketObservation,
  approvePricingPolicy,
  assertCustomerJourneyReady,
  confirmPhoneVerification,
  createPhoneVerification,
  createRevisedOffer,
  recordHandover,
  recordInspection,
} from "./lifecycle-service.js";
import { configureSellMobileEvidenceStorageProvider, configureSellMobileSmsProvider } from "./provider-adapters.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  configureSellMobileSmsProvider(undefined);
  configureSellMobileEvidenceStorageProvider(undefined);
});

describe("Sell Mobile lifecycle safeguards", () => {
  it("does not create or send OTPs without the server-side HMAC key", async () => {
    vi.stubEnv("SELL_MOBILE_OTP_HMAC_SECRET", "");
    const sendVerification = vi.fn();
    configureSellMobileSmsProvider({ name: "test-sms", sendVerification });
    const databaseLookup = vi.spyOn(prisma.sellMobilePhoneVerification, "findFirst");

    await expect(createPhoneVerification("customer-1", "+919999999999")).rejects.toMatchObject({
      code: "PHONE_VERIFICATION_UNAVAILABLE",
      status: 503,
    });
    expect(sendVerification).not.toHaveBeenCalled();
    expect(databaseLookup).not.toHaveBeenCalled();
  });

  it("does not enable the customer journey without secure evidence storage", async () => {
    vi.stubEnv("SELL_MOBILE_OTP_HMAC_SECRET", "a".repeat(32));
    configureSellMobileSmsProvider({ name: "test-sms", sendVerification: vi.fn() });
    const databaseLookup = vi.spyOn(prisma.sellMobileBrand, "count");

    await expect(assertCustomerJourneyReady()).rejects.toMatchObject({
      code: "SELL_MOBILE_NOT_READY",
      status: 409,
    });
    expect(databaseLookup).not.toHaveBeenCalled();
  });

  it("allows the customer journey only when every readiness dependency is present", async () => {
    vi.stubEnv("SELL_MOBILE_OTP_HMAC_SECRET", "a".repeat(32));
    configureSellMobileSmsProvider({ name: "test-sms", sendVerification: vi.fn() });
    configureSellMobileEvidenceStorageProvider({
      name: "test-private-evidence",
      upload: vi.fn(),
      getTemporaryAccessUrl: vi.fn(),
    });
    vi.spyOn(prisma.sellMobileBrand, "count").mockResolvedValue(1);
    vi.spyOn(prisma.sellMobileVariant, "count").mockResolvedValue(1);
    vi.spyOn(prisma.sellMobileCity, "count").mockResolvedValue(1);
    vi.spyOn(prisma.sellMobileServiceabilityPin, "count").mockResolvedValue(1);
    vi.spyOn(prisma.sellMobileQuestionnaireVersion, "count").mockResolvedValue(1);

    await expect(assertCustomerJourneyReady()).resolves.toBeUndefined();
  });

  it("does not retain an IMEI using an unkeyed hash when its dedicated key is missing", async () => {
    vi.stubEnv("SELL_MOBILE_IMEI_HMAC_SECRET", "");
    const transaction = vi.spyOn(prisma, "$transaction");

    await expect(recordHandover(
      { id: "admin-1", role: UserRole.ADMIN },
      "request-1",
      "490154203237518",
      true,
    )).rejects.toMatchObject({
      code: "IMEI_VERIFICATION_UNAVAILABLE",
      status: 503,
    });
    expect(transaction).not.toHaveBeenCalled();
  });

  it("requires a different administrator to approve submitted market evidence", async () => {
    vi.spyOn(prisma.sellMobileMarketObservation, "findFirst").mockResolvedValue({
      id: "observation-1",
      createdById: "admin-1",
      observedAt: new Date(),
    } as never);
    const approve = vi.spyOn(prisma.sellMobileMarketObservation, "updateMany");

    await expect(approveMarketObservation(
      { id: "admin-1", role: UserRole.ADMIN },
      "observation-1",
      "APPROVED",
      "Reviewed evidence.",
    )).rejects.toMatchObject({ code: "INDEPENDENT_APPROVAL_REQUIRED", status: 409 });
    expect(approve).not.toHaveBeenCalled();
  });

  it("requires a different administrator to approve a pricing policy", async () => {
    vi.spyOn(prisma.sellMobilePricingPolicy, "findFirst").mockResolvedValue({ createdById: "admin-1" } as never);
    const approve = vi.spyOn(prisma.sellMobilePricingPolicy, "updateMany");

    await expect(approvePricingPolicy(
      { id: "admin-1", role: UserRole.ADMIN },
      "APPROVED",
      "Reviewed policy.",
    )).rejects.toMatchObject({ code: "INDEPENDENT_APPROVAL_REQUIRED", status: 409 });
    expect(approve).not.toHaveBeenCalled();
  });

  it("rejects evidence references that were not uploaded for the assigned request", async () => {
    const findEvidence = vi.fn().mockResolvedValue([]);
    const createInspection = vi.fn();
    const transaction = {
      sellMobileRequest: {
        findUnique: vi.fn().mockResolvedValue({
          id: "request-1",
          status: "IN_PROGRESS",
          assigneeId: "staff-1",
          quote: {
            session: {
              variantId: "variant-1",
              cityId: "city-1",
              questionnaireVersion: {
                definition: {
                  title: "Phone condition",
                  questions: [{
                    id: "screen",
                    label: "Screen condition",
                    type: "single_select",
                    required: true,
                    options: [{ value: "good", label: "Good" }],
                  }],
                },
              },
            },
          },
          inspection: null,
        }),
      },
      sellMobileInspectionEvidence: { findMany: findEvidence },
      sellMobileInspection: { upsert: createInspection },
    } as never;
    vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transaction));

    await expect(recordInspection(
      { id: "staff-1", role: UserRole.STAFF },
      "request-1",
      {
        actualAnswers: { screen: "good" },
        repairCostInPaise: 0,
        logisticsCostInPaise: 0,
        evidence: [{ id: "uploaded-for-another-request", kind: "SCREEN" }],
      },
    )).rejects.toMatchObject({
      code: "UNOWNED_EVIDENCE",
      status: 400,
    });
    expect(findEvidence).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ requestId: "request-1" }),
    }));
    expect(createInspection).not.toHaveBeenCalled();
  });

  it("maps inspection transaction write conflicts to a retryable request conflict", async () => {
    const writeConflict = new Prisma.PrismaClientKnownRequestError(
      "Transaction failed due to a write conflict.",
      { code: "P2034", clientVersion: "test" },
    );
    vi.spyOn(prisma, "$transaction").mockRejectedValue(writeConflict);

    await expect(recordInspection(
      { id: "staff-1", role: UserRole.STAFF },
      "request-1",
      {
        actualAnswers: { screen: "good" },
        repairCostInPaise: 0,
        logisticsCostInPaise: 0,
        evidence: [],
      },
    )).rejects.toMatchObject({
      code: "REQUEST_STATE_CONFLICT",
      status: 409,
    });
  });

  it("maps concurrent offer transaction write conflicts to a request conflict", async () => {
    vi.stubEnv("SELL_MOBILE_NUMERIC_VALUATION_ENABLED", "true");
    const writeConflict = new Prisma.PrismaClientKnownRequestError(
      "Transaction failed due to a write conflict.",
      { code: "P2034", clientVersion: "test" },
    );
    vi.spyOn(prisma, "$transaction").mockRejectedValue(writeConflict);

    await expect(createRevisedOffer(
      { id: "admin-1", role: UserRole.ADMIN },
      "request-1",
      new Date(Date.now() + 60_000),
    )).rejects.toMatchObject({
      code: "REQUEST_STATE_CONFLICT",
      status: 409,
    });
  });
});

describe("Sell Mobile OTP replay and concurrency safeguards", () => {
  function verificationRecord(overrides: Record<string, unknown> = {}) {
    return {
      id: "verification-1",
      codeHash: "",
      codeSalt: "test-salt",
      status: "PENDING",
      attempts: 0,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      verifiedAt: null as Date | null,
      ...overrides,
    };
  }

  function mockVerificationTransaction(record: ReturnType<typeof verificationRecord>) {
    const transaction = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: "customer-1" }]),
      sellMobilePhoneVerification: {
        findFirst: vi.fn(async () => record),
        updateMany: vi.fn(async (args: { where: { attempts: number }; data: Record<string, unknown> }) => {
          if (record.status !== "PENDING" ||
              record.attempts !== args.where.attempts ||
              record.expiresAt <= new Date()) {
            return { count: 0 };
          }
          if (args.data.status) record.status = args.data.status as string;
          if (args.data.verifiedAt) record.verifiedAt = args.data.verifiedAt as Date;
          if (args.data.attempts && typeof args.data.attempts === "object") {
            record.attempts += 1;
          }
          if (args.data.status === "LOCKED") record.status = "LOCKED";
          return { count: 1 };
        }),
      },
    } as never;
    vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transaction));
  }

  it("cannot reuse an OTP after successful verification", async () => {
    vi.stubEnv("SELL_MOBILE_OTP_HMAC_SECRET", "a".repeat(32));
    const code = "123456";
    const record = verificationRecord({
      codeHash: createHmac("sha256", "a".repeat(32)).update("test-salt:123456").digest("hex"),
    });
    mockVerificationTransaction(record);

    await expect(confirmPhoneVerification("customer-1", "verification-1", code)).resolves.toEqual({
      id: "verification-1",
      status: "VERIFIED",
    });
    await expect(confirmPhoneVerification("customer-1", "verification-1", code)).rejects.toMatchObject({
      code: "PHONE_VERIFICATION_EXPIRED",
      status: 410,
    });
  });

  it("allows only one of two simultaneous OTP verification requests to succeed", async () => {
    vi.stubEnv("SELL_MOBILE_OTP_HMAC_SECRET", "a".repeat(32));
    const record = verificationRecord({
      codeHash: createHmac("sha256", "a".repeat(32)).update("test-salt:123456").digest("hex"),
    });
    mockVerificationTransaction(record);

    const outcomes = await Promise.allSettled([
      confirmPhoneVerification("customer-1", "verification-1", "123456"),
      confirmPhoneVerification("customer-1", "verification-1", "123456"),
    ]);
    expect(outcomes.filter(outcome => outcome.status === "fulfilled")).toHaveLength(1);
  });

  it("serializes simultaneous OTP issuance and sends only one code", async () => {
    vi.stubEnv("SELL_MOBILE_OTP_HMAC_SECRET", "a".repeat(32));
    let recent: { id: string } | null = null;
    const acquireUserLock = vi.fn().mockResolvedValue([{ id: "customer-1" }]);
    const sendVerification = vi.fn().mockResolvedValue(undefined);
    configureSellMobileSmsProvider({ name: "test-sms", sendVerification });
    vi.spyOn(prisma, "$transaction").mockImplementation(async callback => {
      const transaction = {
        $queryRaw: acquireUserLock,
        sellMobilePhoneVerification: {
          findFirst: vi.fn(async () => recent),
          updateMany: vi.fn(async () => ({ count: 0 })),
          create: vi.fn(async () => {
            recent = { id: "verification-1" };
            return { id: "verification-1", expiresAt: new Date(Date.now() + 10 * 60 * 1000) };
          }) as never,
        },
      } as never;
      return callback(transaction);
    });

    const outcomes = await Promise.allSettled([
      createPhoneVerification("customer-1", "+919999999999"),
      createPhoneVerification("customer-1", "+919999999999"),
    ]);
    expect(outcomes.filter(outcome => outcome.status === "fulfilled")).toHaveLength(1);
    expect(sendVerification).toHaveBeenCalledTimes(1);
    expect(acquireUserLock).toHaveBeenCalledTimes(2);
  });

  it("releases the local issuance lock after a database transaction fails", async () => {
    vi.stubEnv("SELL_MOBILE_OTP_HMAC_SECRET", "a".repeat(32));
    const successfulTransaction = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: "customer-1" }]),
      sellMobilePhoneVerification: {
        findFirst: vi.fn().mockResolvedValue(null),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        create: vi.fn().mockResolvedValue({
          id: "verification-1",
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        }),
      },
    } as never;
    vi.spyOn(prisma, "$transaction")
      .mockImplementationOnce(async callback => callback({
        $queryRaw: vi.fn().mockRejectedValue(new Error("transaction failed")),
      } as never))
      .mockImplementationOnce(async callback => callback(successfulTransaction));
    configureSellMobileSmsProvider({ name: "test-sms", sendVerification: vi.fn().mockResolvedValue(undefined) });

    await expect(createPhoneVerification("customer-1", "+919999999999")).rejects.toThrow("transaction failed");
    await expect(createPhoneVerification("customer-1", "+919999999999")).resolves.toMatchObject({
      id: "verification-1",
      status: "PENDING",
    });
  });

  it("throttles repeated OTP requests within the configured resend interval", async () => {
    vi.stubEnv("SELL_MOBILE_OTP_HMAC_SECRET", "a".repeat(32));
    const findRecent = vi.fn().mockResolvedValue({ id: "recent-verification" });
    const transaction = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: "customer-1" }]),
      sellMobilePhoneVerification: { findFirst: findRecent },
    } as never;
    vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transaction));
    configureSellMobileSmsProvider({ name: "test-sms", sendVerification: vi.fn() });

    await expect(createPhoneVerification("customer-1", "+919999999999")).rejects.toMatchObject({
      code: "PHONE_VERIFICATION_RATE_LIMITED",
      status: 429,
    });
  });

  it("expires a persisted OTP when SMS delivery fails", async () => {
    vi.stubEnv("SELL_MOBILE_OTP_HMAC_SECRET", "a".repeat(32));
    const invalidate = vi.fn().mockResolvedValue({ count: 1 });
    const transaction = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: "customer-1" }]),
      sellMobilePhoneVerification: {
        findFirst: vi.fn().mockResolvedValue(null),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        create: vi.fn().mockResolvedValue({
          id: "verification-1",
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        }),
      },
    } as never;
    vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transaction));
    vi.spyOn(prisma.sellMobilePhoneVerification, "updateMany").mockImplementation(invalidate as never);
    configureSellMobileSmsProvider({
      name: "test-sms",
      sendVerification: vi.fn().mockRejectedValue(new Error("provider unavailable")),
    });

    await expect(createPhoneVerification("customer-1", "+919999999999")).rejects.toMatchObject({
      code: "PHONE_VERIFICATION_DELIVERY_FAILED",
      status: 502,
    });
    expect(invalidate).toHaveBeenCalledWith({
      where: { id: "verification-1", status: "PENDING" },
      data: { status: "EXPIRED" },
    });
  });

  it("times out SMS delivery, aborts the provider request, and invalidates the OTP", async () => {
    vi.useFakeTimers();
    vi.stubEnv("SELL_MOBILE_OTP_HMAC_SECRET", "a".repeat(32));
    const invalidate = vi.fn().mockResolvedValue({ count: 1 });
    const transaction = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: "customer-1" }]),
      sellMobilePhoneVerification: {
        findFirst: vi.fn().mockResolvedValue(null),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        create: vi.fn().mockResolvedValue({
          id: "verification-1",
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        }),
      },
    } as never;
    vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transaction));
    vi.spyOn(prisma.sellMobilePhoneVerification, "updateMany").mockImplementation(invalidate as never);
    let providerSignal: AbortSignal | undefined;
    configureSellMobileSmsProvider({
      name: "test-sms",
      sendVerification: vi.fn(input => {
        providerSignal = input.signal;
        return new Promise<void>(() => {});
      }),
    });

    const result = createPhoneVerification("customer-1", "+919999999999");
    const deliveryFailure = expect(result).rejects.toMatchObject({
      code: "PHONE_VERIFICATION_DELIVERY_FAILED",
      status: 502,
    });
    await vi.advanceTimersByTimeAsync(15_000);
    await deliveryFailure;
    expect(providerSignal?.aborted).toBe(true);
    expect(invalidate).toHaveBeenCalledWith({
      where: { id: "verification-1", status: "PENDING" },
      data: { status: "EXPIRED" },
    });
  });

  it("does not bypass the maximum attempt limit under concurrent wrong-code requests", async () => {
    vi.stubEnv("SELL_MOBILE_OTP_HMAC_SECRET", "a".repeat(32));
    const record = verificationRecord({ attempts: 4 });
    record.codeHash = createHmac("sha256", "a".repeat(32)).update("test-salt:123456").digest("hex");
    mockVerificationTransaction(record);

    const outcomes = await Promise.allSettled([
      confirmPhoneVerification("customer-1", "verification-1", "000000"),
      confirmPhoneVerification("customer-1", "verification-1", "111111"),
    ]);
    expect(record.attempts).toBe(5);
    expect(record.status).toBe("LOCKED");
    expect(outcomes.every(outcome => outcome.status === "rejected")).toBe(true);
  });

  it("rejects an expired OTP", async () => {
    vi.stubEnv("SELL_MOBILE_OTP_HMAC_SECRET", "a".repeat(32));
    const record = verificationRecord({ expiresAt: new Date(Date.now() - 1000) });
    record.codeHash = createHmac("sha256", "a".repeat(32)).update("test-salt:123456").digest("hex");
    const updateExpiry = vi.fn(async () => {
      record.status = "EXPIRED";
      return { count: 1 };
    });
    const transaction = {
      sellMobilePhoneVerification: {
        findFirst: vi.fn(async () => record),
        updateMany: updateExpiry,
      },
    } as never;
    let transactionCommitted = false;
    vi.spyOn(prisma, "$transaction").mockImplementation(async callback => {
      const result = await callback(transaction);
      transactionCommitted = true;
      return result;
    });

    await expect(confirmPhoneVerification("customer-1", "verification-1", "123456")).rejects.toMatchObject({
      code: "PHONE_VERIFICATION_EXPIRED",
      status: 410,
    });
    expect(transactionCommitted).toBe(true);
    expect(updateExpiry).toHaveBeenCalledWith({
      where: { id: "verification-1", status: "PENDING" },
      data: { status: "EXPIRED" },
    });
    expect(record.status).toBe("EXPIRED");
  });
});
