import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { SellMobileError } from "./errors.js";
import type { SellingRequestCreateInput } from "./schemas.js";

function fingerprint(input: SellingRequestCreateInput) {
  return createHash("sha256").update(JSON.stringify({
    quoteId: input.quoteId,
    customerName: input.customerName,
    phoneNumber: input.phoneNumber,
    email: input.email?.toLowerCase() ?? null,
    cityId: input.cityId,
    pinCode: input.pinCode,
    addressLine1: input.addressLine1,
    addressLine2: input.addressLine2 ?? null,
    pickupDate: input.pickupDate,
    pickupSlot: input.pickupSlot,
    consent: input.consent,
  })).digest("hex");
}

function toCustomerRequest(record: { id: string; status: string; createdAt: Date }) {
  return { id: record.id, status: record.status, createdAt: record.createdAt };
}

function getUniqueConstraintTarget(error: Prisma.PrismaClientKnownRequestError) {
  const target = error.meta?.target;
  const values = Array.isArray(target) ? target : typeof target === "string" ? [target] : [];
  return values.map(value => String(value).trim()).filter(Boolean);
}

function isConstraintTarget(targets: string[], aliases: readonly string[]) {
  return targets.length === 1 && aliases.includes(targets[0]);
}

export async function createSellingRequest(input: SellingRequestCreateInput, idempotencyKey: string, customerUserId: string) {
  const payloadHash = fingerprint(input);
  const prior = await prisma.sellMobileRequest.findUnique({
    where: { idempotencyKey },
    select: { id: true, status: true, createdAt: true, payloadHash: true, customerUserId: true },
  });
  if (prior) {
    if (prior.customerUserId !== customerUserId || prior.payloadHash !== payloadHash) {
      throw new SellMobileError(409, "IDEMPOTENCY_CONFLICT", "This request key was already used for different details.");
    }
    return { request: toCustomerRequest(prior), duplicate: true };
  }
  try {
    const created = await prisma.$transaction(async transaction => {
      const now = new Date();
      const pickupDate = new Date(`${input.pickupDate}T00:00:00.000Z`);
      if (!Number.isFinite(pickupDate.getTime()) || pickupDate.toISOString().slice(0, 10) !== input.pickupDate) {
        throw new SellMobileError(400, "INVALID_PICKUP_DATE", "Choose a valid pickup date.");
      }
      if (pickupDate < new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) ||
          pickupDate > new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 90))) {
        throw new SellMobileError(400, "INVALID_PICKUP_DATE", "Pickup must be scheduled within the next 90 days.");
      }
      const [quote, city, pin] = await Promise.all([
        transaction.sellMobileQuote.findUnique({
          where: { id: input.quoteId },
          select: { id: true, expiresAt: true, session: { select: { cityId: true } } },
        }),
        transaction.sellMobileCity.findFirst({ where: { id: input.cityId, isActive: true }, select: { id: true } }),
        transaction.sellMobileServiceabilityPin.findFirst({
          where: { cityId: input.cityId, pinCode: input.pinCode, isActive: true },
          select: { id: true },
        }),
      ]);
      if (!quote) throw new SellMobileError(404, "QUOTE_NOT_FOUND", "The quote was not found.");
      if (quote.expiresAt && quote.expiresAt <= now) {
        throw new SellMobileError(410, "QUOTE_EXPIRED", "This quote has expired. Please request a new assessment.");
      }
      if (!city || quote.session.cityId !== city.id) {
        throw new SellMobileError(400, "CITY_MISMATCH", "Choose the city used for your Sell Mobile assessment.");
      }
      if (!pin) throw new SellMobileError(400, "NOT_SERVICEABLE", "Pickup is not available for this PIN code.");

      const request = await transaction.sellMobileRequest.create({
        data: {
          quoteId: quote.id,
          cityId: city.id,
          customerUserId,
          phoneVerificationId: null,
          serviceabilityPinId: pin.id,
          pinCode: input.pinCode,
          addressLine1: input.addressLine1,
          addressLine2: input.addressLine2,
          pickupDate,
          pickupSlot: input.pickupSlot,
          customerName: input.customerName,
          phoneNumber: input.phoneNumber,
          email: input.email?.toLowerCase(),
          consentAt: now,
          idempotencyKey,
          payloadHash,
        },
        select: { id: true, status: true, createdAt: true },
      });
      await transaction.sellMobileRequestStatusHistory.create({
        data: { requestId: request.id, actorId: customerUserId, fromStatus: null, toStatus: "NEW", note: "Request submitted." },
      });
      return request;
    });
    return { request: toCustomerRequest(created), duplicate: false };
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
    const targets = getUniqueConstraintTarget(error);
    if (isConstraintTarget(targets, [
      "idempotencyKey",
      "idempotency_key",
      "sell_mobile_requests_idempotency_key_key",
    ])) {
      const existing = await prisma.sellMobileRequest.findUnique({
        where: { idempotencyKey },
        select: { id: true, status: true, createdAt: true, payloadHash: true, customerUserId: true },
      });
      if (!existing) throw error;
      if (existing.customerUserId !== customerUserId || existing.payloadHash !== payloadHash) {
        throw new SellMobileError(409, "IDEMPOTENCY_CONFLICT", "This request key was already used for different details.");
      }
      return { request: toCustomerRequest(existing), duplicate: true };
    }
    throw error;
  }
}
