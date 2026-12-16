import { Prisma } from "@prisma/client";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../auth.js", async importOriginal => {
  const actual = await importOriginal<typeof import("../auth.js")>();
  return { ...actual, cleanupExpiredSessions: vi.fn().mockResolvedValue({ count: 0 }) };
});

import { app } from "../server.js";
import { prisma } from "../lib/prisma.js";
import * as catalog from "./catalog-service.js";
import { configureSellMobileEvidenceStorageProvider, configureSellMobileSmsProvider } from "./provider-adapters.js";

const customerSession = {
  id: "session-customer",
  tokenHash: "token-hash",
  userId: "customer-1",
  expiresAt: new Date(Date.now() + 60_000),
  createdAt: new Date(),
  user: {
    id: "customer-1",
    name: "Customer",
    email: "customer@example.test",
    role: "CUSTOMER",
    isActive: true,
  },
};
const adminSession = {
  id: "session-admin",
  tokenHash: "admin-token-hash",
  userId: "admin-1",
  expiresAt: new Date(Date.now() + 60_000),
  createdAt: new Date(),
  user: {
    id: "admin-1",
    name: "Admin",
    email: "admin@example.test",
    role: "ADMIN",
    isActive: true,
  },
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  configureSellMobileSmsProvider(undefined);
  configureSellMobileEvidenceStorageProvider(undefined);
});

describe("Sell Mobile API isolation and privacy", () => {
  beforeEach(() => {
    vi.stubEnv("SELL_MOBILE_NUMERIC_VALUATION_ENABLED", "false");
  });

  it("reports both feature flags disabled when the feature-state row is absent", async () => {
    vi.spyOn(prisma.sellMobileFeatureState, "findUnique").mockResolvedValue(null);

    const response = await request(app).get("/sell-mobile/state");

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({
      customerJourneyEnabled: false,
      numericValuationEnabled: false,
    });
  });

  it("does not serve customer catalog data while the journey is disabled", async () => {
    vi.spyOn(prisma.sellMobileFeatureState, "findUnique").mockResolvedValue(null);

    const response = await request(app).get("/sell-mobile/brands");

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("SELL_MOBILE_DISABLED");
  });

  it("returns an explicit database error rather than an empty brand catalogue", async () => {
    vi.spyOn(prisma.sellMobileFeatureState, "findUnique").mockResolvedValue({
      key: "global",
      customerJourneyEnabled: true,
      numericValuationEnabled: false,
      updatedAt: new Date(),
    });
    const missingTable = new Prisma.PrismaClientKnownRequestError(
      "Sell Mobile brands table is missing.",
      { code: "P2021", clientVersion: "test" },
    );
    vi.spyOn(catalog, "listBrands").mockRejectedValue(missingTable);

    const response = await request(app).get("/sell-mobile/brands");

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("DATABASE_SCHEMA_UNAVAILABLE");
    expect(response.body.data).toBeUndefined();
  });

  it("returns an empty catalogue only when the database query succeeds with no brands", async () => {
    vi.spyOn(prisma.sellMobileFeatureState, "findUnique").mockResolvedValue({
      key: "global",
      customerJourneyEnabled: true,
      numericValuationEnabled: false,
      updatedAt: new Date(),
    });
    vi.spyOn(catalog, "listBrands").mockResolvedValue([]);

    const response = await request(app).get("/sell-mobile/brands");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: [] });
  });

  it("requires authentication and denies Staff access to catalog administration", async () => {
    const unauthenticated = await request(app).get("/sell-mobile/admin/brands");
    expect(unauthenticated.status).toBe(401);

    vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
      id: "session-1",
      tokenHash: "token-hash",
      userId: "staff-1",
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      user: {
        id: "staff-1",
        name: "Staff User",
        email: "staff@example.test",
        role: "STAFF",
        isActive: true,
      },
    } as never);
    const staff = await request(app)
      .get("/sell-mobile/admin/brands")
      .set("Cookie", "mobiedoor_session=staff-token");
    expect(staff.status).toBe(403);
  });

  it("returns a manual quote with no invented or source-specific price data", async () => {
    vi.spyOn(prisma.sellMobileFeatureState, "findUnique").mockResolvedValue({
      key: "global",
      customerJourneyEnabled: true,
      numericValuationEnabled: true,
      updatedAt: new Date(),
    });
    vi.spyOn(prisma.sellMobileVariant, "findFirst").mockResolvedValue({
      id: "variant-1",
      modelId: "model-1",
      ramGb: 8,
      storageGb: 256,
      regionCode: "IN",
      model: { name: "Phone Model", brand: { name: "Phone Brand" } },
    } as never);
    vi.spyOn(prisma.sellMobileCity, "findFirst").mockResolvedValue({ id: "city-1", code: "HYD_TG" } as never);
    vi.spyOn(prisma.sellMobileQuestionnaireVersion, "findFirst").mockResolvedValue({
      id: "questionnaire-1",
      version: 1,
      modelId: null,
      variantId: null,
      definition: {
        title: "Phone condition",
        questions: [{
          id: "screen",
          label: "Is the screen damaged?",
          type: "single_select",
          required: true,
          options: [{ value: "no", label: "No" }, { value: "yes", label: "Yes" }],
        }],
      },
    } as never);

    const quoteCreate = vi.fn().mockResolvedValue({
      id: "quote-1",
      status: "MANUAL_ASSESSMENT_REQUIRED",
      estimatedResaleInPaise: null,
      offerLowInPaise: null,
      offerHighInPaise: null,
      manualAssessmentReason: "NUMERICAL_VALUATION_DISABLED",
      expiresAt: null,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    const transactionClient = {
      sellMobileValuationSession: { create: vi.fn().mockResolvedValue({ id: "session-1" }) },
      sellMobileQuote: { create: quoteCreate },
    } as unknown as Prisma.TransactionClient;
    vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transactionClient));

    const response = await request(app).post("/sell-mobile/quotes").send({
      variantId: "variant-1",
      cityId: "city-1",
      questionnaireVersionId: "questionnaire-1",
      answers: { screen: "no" },
    });

    expect(response.status).toBe(201);
    expect(response.body.data.manualAssessmentRequired).toBe(true);
    expect(response.body.data.estimatedResaleInPaise).toBeNull();
    expect(response.body.data.offerLowInPaise).toBeNull();
    expect(response.body.data.offerHighInPaise).toBeNull();
    expect(response.body.data.finalInspectionOfferInPaise).toBeNull();
    expect(JSON.stringify(response.body)).not.toContain("Phone Brand");
    expect(JSON.stringify(response.body)).not.toContain("retailer");
    expect(quoteCreate).toHaveBeenCalledTimes(1);
  });

  it("returns an explicit serviceability result for an unconfigured city PIN", async () => {
    vi.spyOn(prisma.sellMobileFeatureState, "findUnique").mockResolvedValue({
      key: "global",
      customerJourneyEnabled: true,
      numericValuationEnabled: false,
      updatedAt: new Date(),
    });
    vi.spyOn(prisma.sellMobileServiceabilityPin, "findFirst").mockResolvedValue(null);

    const response = await request(app)
      .post("/sell-mobile/serviceability")
      .send({ cityId: "city-1", pinCode: "500001" });

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ serviceable: false, cityId: "city-1", pinCode: "500001" });
  });

  it("requires customer authentication and scopes request detail by owner", async () => {
    vi.spyOn(prisma.sellMobileFeatureState, "findUnique").mockResolvedValue({
      key: "global",
      customerJourneyEnabled: true,
      numericValuationEnabled: false,
      updatedAt: new Date(),
    });
    const unauthenticated = await request(app).get("/sell-mobile/requests/mine");
    expect(unauthenticated.status).toBe(401);

    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(customerSession as never);
    const findOwnedRequest = vi.spyOn(prisma.sellMobileRequest, "findFirst").mockResolvedValue(null);
    const detail = await request(app)
      .get("/sell-mobile/requests/request-2")
      .set("Cookie", "mobiedoor_session=customer-token");

    expect(detail.status).toBe(404);
    expect(findOwnedRequest).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "request-2", customerUserId: "customer-1" },
    }));
  });

  it("keeps phone verification honestly disabled when no SMS provider is configured", async () => {
    vi.spyOn(prisma.sellMobileFeatureState, "findUnique").mockResolvedValue({
      key: "global",
      customerJourneyEnabled: true,
      numericValuationEnabled: false,
      updatedAt: new Date(),
    });
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(customerSession as never);

    const response = await request(app)
      .post("/sell-mobile/phone-verifications")
      .set("Cookie", "mobiedoor_session=customer-token")
      .send({ phoneNumber: "+919999999999" });

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("PHONE_VERIFICATION_UNAVAILABLE");
    expect(JSON.stringify(response.body)).not.toMatch(/\b\d{6}\b/);
  });

  it("does not enable Sell Mobile before private evidence storage is configured", async () => {
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(adminSession as never);
    const updateFeatureState = vi.spyOn(prisma.sellMobileFeatureState, "upsert");

    const response = await request(app)
      .patch("/sell-mobile/admin/feature-state")
      .set("Cookie", "mobiedoor_session=admin-token")
      .send({ customerJourneyEnabled: true });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("SELL_MOBILE_NOT_READY");
    expect(updateFeatureState).not.toHaveBeenCalled();
  });

  it("keeps an existing customer's request history reachable after the new-request journey is disabled", async () => {
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(customerSession as never);
    const featureStateLookup = vi.spyOn(prisma.sellMobileFeatureState, "findUnique").mockResolvedValue(null);
    const findRequests = vi.spyOn(prisma.sellMobileRequest, "findMany").mockResolvedValue([] as never);

    const response = await request(app)
      .get("/sell-mobile/requests/mine")
      .set("Cookie", "mobiedoor_session=customer-token");

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([]);
    expect(findRequests).toHaveBeenCalledWith(expect.objectContaining({ where: { customerUserId: "customer-1" } }));
    expect(featureStateLookup).not.toHaveBeenCalled();
  });

  it("supports city-scoped serviceability management with the dashboard contract", async () => {
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(adminSession as never);
    const cityLookup = vi.spyOn(prisma.sellMobileCity, "findUnique").mockResolvedValue({ id: "city-1" } as never);
    const listPins = vi.spyOn(prisma.sellMobileServiceabilityPin, "findMany").mockResolvedValue([
      { id: "pin-1", cityId: "city-1", pinCode: "500001", isActive: true, createdAt: new Date(), updatedAt: new Date() },
    ] as never);

    const listed = await request(app)
      .get("/sell-mobile/admin/serviceability?cityId=city-1")
      .set("Cookie", "mobiedoor_session=admin-token");

    expect(listed.status).toBe(200);
    expect(listed.body.data[0]).toMatchObject({ id: "pin-1", cityId: "city-1", pinCode: "500001", isServiceable: true });
    expect(cityLookup).toHaveBeenCalledWith({ where: { id: "city-1" }, select: { id: true } });
    expect(listPins).toHaveBeenCalledWith(expect.objectContaining({ where: { cityId: "city-1" } }));
  });

  it("exposes questionnaire versions to the protected admin dashboard", async () => {
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(adminSession as never);
    vi.spyOn(prisma.sellMobileQuestionnaireVersion, "findMany").mockResolvedValue([] as never);

    const response = await request(app)
      .get("/sell-mobile/admin/questionnaires")
      .set("Cookie", "mobiedoor_session=admin-token");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: [] });
  });
});
