import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../../lib/prisma.js";
import {
  cleanupRouteContext,
  createSellMobileRouteContext,
  customerCookie,
  enableSellMobileJourney,
  registerCreatedRequest,
  type SellMobileRouteContext,
} from "./route-test-support.js";

describe("Sell Mobile customer request routes", () => {
  let context: SellMobileRouteContext | undefined;

  beforeEach(async () => {
    context = createSellMobileRouteContext();
    await enableSellMobileJourney(context);
  });

  afterEach(async () => {
    try {
      await cleanupRouteContext(context);
    } finally {
      context = undefined;
      vi.unstubAllEnvs();
    }
  });

  async function createRequestSetup() {
    if (!context) throw new Error("Sell Mobile test context is not initialized.");
    const readinessFixtures = context.readinessFixtures;
    if (!readinessFixtures) throw new Error("Sell Mobile readiness fixtures are not initialized.");
    const customer = await context.factory.createCustomer();
    const session = await context.factory.createSession(customer);
    const { catalog, serviceability } = readinessFixtures;
    const valuation = await context.factory.createValuation(catalog);

    const input = {
      quoteId: valuation.quote.id,
      customerName: "Synthetic Sell Mobile Customer",
      phoneNumber: "+919999999999",
      email: "customer@example.test",

      cityId: catalog.city.id,
      pinCode: serviceability.pinCode,
      addressLine1: "12 Synthetic Test Road",
      addressLine2: "Unit 4",
      pickupDate: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      pickupSlot: "10:00-12:00",
      consent: true,
    };
    const dependencies = [
      valuation.quote,
      catalog.city,
      customer,

      serviceability.pin,
    ];
    return { customer, session, catalog, valuation, serviceability, input, dependencies };
  }

  it("creates and persists an owned request; isolates detail, list, and unauthenticated access", async () => {
    if (!context) throw new Error("Sell Mobile test context is not initialized.");
    const setup = await createRequestSetup();
    const customerCookieHeader = customerCookie(setup.session.token);
    const key = context.registry.runId;
    const created = await context.api
      .post("/requests")
      .set("Cookie", customerCookieHeader)
      .set("Idempotency-Key", key)
      .send(setup.input);

    expect(created.status).toBe(201);
    const requestId = created.body.data.id as string;
    await registerCreatedRequest(context, requestId, setup.dependencies);

    const persisted = await prisma.sellMobileRequest.findUnique({
      where: { id: requestId },
      select: {
        customerUserId: true,
        quoteId: true,
        cityId: true,
        phoneVerificationId: true,
        serviceabilityPinId: true,
        pinCode: true,
        status: true,
      },
    });
    expect(persisted).toMatchObject({
      customerUserId: setup.customer.id,
      quoteId: setup.valuation.quote.id,
      cityId: setup.catalog.city.id,
      phoneVerificationId: null,
      serviceabilityPinId: setup.serviceability.pin.id,
      pinCode: setup.serviceability.pinCode,
      status: "NEW",
    });

    const ownerDetail = await context.api
      .get(`/requests/${requestId}`)
      .set("Cookie", customerCookieHeader);
    const ownerList = await context.api
      .get("/requests/mine")
      .set("Cookie", customerCookieHeader);
    expect(ownerDetail.status).toBe(200);
    expect(ownerDetail.body.data.id).toBe(requestId);
    expect(ownerList.status).toBe(200);
    expect(ownerList.body.data.map((item: { id: string }) => item.id)).toContain(requestId);

    const otherCustomer = await context.factory.createCustomer();
    const otherSession = await context.factory.createSession(otherCustomer);
    const otherDetail = await context.api
      .get(`/requests/${requestId}`)
      .set("Cookie", customerCookie(otherSession.token));
    const otherList = await context.api
      .get("/requests/mine")
      .set("Cookie", customerCookie(otherSession.token));
    expect(otherDetail.status).toBe(404);
    expect(otherList.status).toBe(200);
    expect(otherList.body.data.map((item: { id: string }) => item.id)).not.toContain(requestId);

    const anonymousList = await context.api.get("/requests/mine");
    const anonymousDetail = await context.api.get(`/requests/${requestId}`);
    const anonymousCreate = await context.api
      .post("/requests")
      .set("Idempotency-Key", `${key}-anonymous`)
      .send(setup.input);
    expect(anonymousList.status).toBe(401);
    expect(anonymousDetail.status).toBe(401);
    expect(anonymousCreate.status).toBe(401);
  });

  it("rejects invalid and unserviceable submissions without creating partial request records", async () => {
    if (!context) throw new Error("Sell Mobile test context is not initialized.");
    const setup = await createRequestSetup();
    const beforeRequests = await prisma.sellMobileRequest.count({
      where: { customerUserId: setup.customer.id },
    });
    const beforeHistory = await prisma.sellMobileRequestStatusHistory.count({
      where: { actorId: setup.customer.id },
    });

    const invalidShape = await context.api
      .post("/requests")
      .set("Cookie", customerCookie(setup.session.token))
      .set("Idempotency-Key", `${context.registry.runId}-invalid`)
      .send({ ...setup.input, addressLine1: "" });
    const unserviceable = await context.api
      .post("/requests")
      .set("Cookie", customerCookie(setup.session.token))
      .set("Idempotency-Key", `${context.registry.runId}-unserviceable`)
      .send({ ...setup.input, pinCode: "999999" });

    expect(invalidShape.status).toBe(400);
    expect(unserviceable.status).toBe(400);
    expect(unserviceable.body.error.code).toBe("NOT_SERVICEABLE");
    expect(await prisma.sellMobileRequest.count({
      where: { customerUserId: setup.customer.id },
    })).toBe(beforeRequests);
    expect(await prisma.sellMobileRequestStatusHistory.count({
      where: { actorId: setup.customer.id },
    })).toBe(beforeHistory);
  });

  it("returns identical idempotent submissions and conflicts on changed or cross-customer reuse", async () => {
    if (!context) throw new Error("Sell Mobile test context is not initialized.");
    const setup = await createRequestSetup();
    const key = `${context.registry.runId}-idempotent`;
    const cookie = customerCookie(setup.session.token);
    const first = await context.api
      .post("/requests")
      .set("Cookie", cookie)
      .set("Idempotency-Key", key)
      .send(setup.input);
    expect(first.status).toBe(201);
    const requestId = first.body.data.id as string;
    await registerCreatedRequest(context, requestId, setup.dependencies);

    const retry = await context.api
      .post("/requests")
      .set("Cookie", cookie)
      .set("Idempotency-Key", key)
      .send(setup.input);
    const changedPayload = await context.api
      .post("/requests")
      .set("Cookie", cookie)
      .set("Idempotency-Key", key)
      .send({ ...setup.input, addressLine1: "99 Different Test Avenue" });

    const otherCustomer = await context.factory.createCustomer();
    const otherSession = await context.factory.createSession(otherCustomer);

    const crossCustomerReuse = await context.api
      .post("/requests")
      .set("Cookie", customerCookie(otherSession.token))
      .set("Idempotency-Key", key)
      .send({
        ...setup.input,
        phoneNumber: "+918888888888",

      });

    expect(retry.status).toBe(200);
    expect(retry.body.data.id).toBe(requestId);
    expect(changedPayload.status).toBe(409);
    expect(changedPayload.body.error.code).toBe("IDEMPOTENCY_CONFLICT");
    expect(crossCustomerReuse.status).toBe(409);
    expect(crossCustomerReuse.body.error.code).toBe("IDEMPOTENCY_CONFLICT");
    expect(await prisma.sellMobileRequest.count({
      where: { idempotencyKey: key },
    })).toBe(1);
  });

  it("creates only one request and history record for concurrent duplicate submissions", async () => {
    if (!context) throw new Error("Sell Mobile test context is not initialized.");
    const setup = await createRequestSetup();
    const key = `${context.registry.runId}-concurrent`;
    const cookie = customerCookie(setup.session.token);
    const responses = await Promise.all([
      context.api.post("/requests").set("Cookie", cookie).set("Idempotency-Key", key).send(setup.input),
      context.api.post("/requests").set("Cookie", cookie).set("Idempotency-Key", key).send(setup.input),
    ]);

    const requestIds = new Set(
      responses
        .filter(response => response.status === 201 || response.status === 200)
        .map(response => response.body.data.id as string),
    );
    for (const requestId of requestIds) {
      await registerCreatedRequest(context, requestId, setup.dependencies);
    }

    expect(responses.map(response => response.status).sort()).toEqual([200, 201]);
    expect(new Set(responses.map(response => response.body.data.id)).size).toBe(1);
    expect(await prisma.sellMobileRequest.count({
      where: { customerUserId: setup.customer.id, idempotencyKey: key },
    })).toBe(1);
    expect(await prisma.sellMobileRequestStatusHistory.count({
      where: { request: { idempotencyKey: key } },
    })).toBe(1);
  });
});
