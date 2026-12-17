import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../lib/prisma.js";
import { createSellingRequest } from "./request-service.js";
import { SellMobileError } from "./errors.js";

const requestInput = {
  quoteId: "quote-1",
  customerName: "Test Seller",
  phoneNumber: "+919999999999",
  email: "seller@example.test",

  cityId: "city-1",
  pinCode: "500001",
  addressLine1: "12 Example Road",
  addressLine2: "Second floor",
  pickupDate: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
  pickupSlot: "MORNING",
  consent: true as const,
};
const idempotencyKey = "request-key-123456";
const customerUserId = "customer-1";
const payloadHash = createHash("sha256").update(JSON.stringify({
  quoteId: requestInput.quoteId,
  customerName: requestInput.customerName,
  phoneNumber: requestInput.phoneNumber,
  email: requestInput.email,

  cityId: requestInput.cityId,
  pinCode: requestInput.pinCode,
  addressLine1: requestInput.addressLine1,
  addressLine2: requestInput.addressLine2,
  pickupDate: requestInput.pickupDate,
  pickupSlot: requestInput.pickupSlot,
  consent: requestInput.consent,
})).digest("hex");

describe("Sell Mobile request idempotency and ownership", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the original request for a retried identical customer submission", async () => {
    vi.spyOn(prisma.sellMobileRequest, "findUnique").mockResolvedValue({
      id: "request-1",
      status: "NEW",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      payloadHash,
      customerUserId,
    } as never);

    const result = await createSellingRequest(requestInput, idempotencyKey, customerUserId);
    expect(result.duplicate).toBe(true);
    expect(result.request.id).toBe("request-1");
    expect(result.request).not.toHaveProperty("customerName");
    expect(result.request).not.toHaveProperty("phoneNumber");
  });

  it("rejects reuse of an idempotency key with different customer data", async () => {
    vi.spyOn(prisma.sellMobileRequest, "findUnique").mockResolvedValue({
      id: "request-1",
      status: "NEW",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      payloadHash: "0".repeat(64),
      customerUserId,
    } as never);

    await expect(createSellingRequest(requestInput, idempotencyKey, customerUserId)).rejects.toBeInstanceOf(SellMobileError);
  });

  it("does not disclose a matching idempotency key to a different customer", async () => {
    vi.spyOn(prisma.sellMobileRequest, "findUnique").mockResolvedValue({
      id: "request-1",
      status: "NEW",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      payloadHash,
      customerUserId: "another-customer",
    } as never);

    await expect(createSellingRequest(requestInput, idempotencyKey, customerUserId)).rejects.toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
      status: 409,
    });
  });


  it("only resolves a duplicate request when the idempotency constraint failed", async () => {
    const duplicateError = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
      code: "P2002",
      clientVersion: "test",
      meta: { target: ["sell_mobile_requests_idempotency_key_key"] },
    });
    vi.spyOn(prisma.sellMobileRequest, "findUnique")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: "request-1",
        status: "NEW",
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        payloadHash,
        customerUserId,
      } as never);
    vi.spyOn(prisma, "$transaction").mockRejectedValue(duplicateError);

    await expect(createSellingRequest(requestInput, idempotencyKey, customerUserId)).resolves.toMatchObject({
      duplicate: true,
      request: { id: "request-1" },
    });
  });

  it("does not mask unrelated unique constraint errors", async () => {
    const unrelatedError = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
      code: "P2002",
      clientVersion: "test",
      meta: { target: ["unrelated_unique_field"] },
    });
    const findRequest = vi.spyOn(prisma.sellMobileRequest, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma, "$transaction").mockRejectedValue(unrelatedError);

    await expect(createSellingRequest(requestInput, idempotencyKey, customerUserId)).rejects.toBe(unrelatedError);
    expect(findRequest).toHaveBeenCalledTimes(1);
  });

});
