import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { Prisma, UserRole } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { SellMobileError } from "./errors.js";
import {
  getSellMobileEvidenceStorageProvider,
  getSellMobilePaymentProvider,
  getSellMobileSmsProvider,
} from "./provider-adapters.js";
import { calculateEvidenceValuation } from "./pricing-engine.js";
import { validateQuestionnaireAnswers } from "./quote-service.js";
import type {
  InspectionInput,
  MarketObservationCreateInput,
  PricingPolicyInput,
} from "./schemas.js";

const PHONE_CODE_TTL_MS = 10 * 60 * 1000;
const PHONE_CODE_MAX_ATTEMPTS = 5;
const PHONE_CODE_RESEND_MS = 60 * 1000;
const PHONE_CODE_DELIVERY_TIMEOUT_MS = 15 * 1000;
const phoneVerificationIssuanceLocks = new Map<string, Promise<void>>();

type Actor = { id: string; role: UserRole };
type Transaction = Prisma.TransactionClient;

function isAdmin(actor: Actor) {
  return actor.role === UserRole.FOUNDER || actor.role === UserRole.ADMIN;
}

function isWorkableRole(actor: Actor) {
  return isAdmin(actor) || actor.role === UserRole.STAFF;
}

function ensureStaffAssignment(actor: Actor, assigneeId: string | null) {
  if (!isAdmin(actor) && assigneeId !== actor.id) {
    throw new SellMobileError(403, "REQUEST_NOT_ASSIGNED", "This request is not assigned to you.");
  }
}

function getPhoneVerificationHmacSecret() {
  const secret = process.env.SELL_MOBILE_OTP_HMAC_SECRET;
  return secret && secret.length >= 32 ? secret : undefined;
}

export function isPhoneVerificationReady() {
  return Boolean(getSellMobileSmsProvider() && getPhoneVerificationHmacSecret());
}

function hashPhoneCode(code: string, salt: string, secret: string) {
  return createHmac("sha256", secret).update(`${salt}:${code}`).digest("hex");
}

async function sendPhoneVerificationWithTimeout(
  provider: NonNullable<ReturnType<typeof getSellMobileSmsProvider>>,
  phoneNumber: string,
  code: string,
) {
  const abortController = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      provider.sendVerification({ phoneNumber, code, signal: abortController.signal }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          abortController.abort();
          reject(new Error("SMS provider timed out."));
        }, PHONE_CODE_DELIVERY_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function safeEqualHex(left: string, right: string) {
  const leftBytes = Buffer.from(left, "hex");
  const rightBytes = Buffer.from(right, "hex");
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function customerRequestView(request: {
  id: string;
  status: string;
  createdAt: Date;
  customerName: string;
  phoneNumber: string;
  email: string | null;
  cityId: string;
  city: { id: string; name: string; state: string };
  pinCode: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  pickupDate: Date | null;
  pickupSlot: string | null;
  offers: Array<{ id: string; revision: number; status: string; amountInPaise: number; expiresAt: Date; createdAt: Date }>;
  quote: {
    session: {
      answers: Prisma.JsonValue;
      variant: {
        id: string;
        ramGb: number;
        storageGb: number;
        model: { name: string; brand: { name: string } };
      };
    };
  };
  handover: { imeiLast4: string; deviceReceived: boolean; receivedAt: Date } | null;
  statusHistory: Array<{ fromStatus: string | null; toStatus: string; note: string | null; createdAt: Date }>;
  payments: Array<{ amountInPaise: number; method: string; status: string; createdAt: Date }>;
}) {
  return {
    id: request.id,
    status: request.status,
    createdAt: request.createdAt,
    customerName: request.customerName,
    phoneNumber: request.phoneNumber,
    email: request.email,
    cityId: request.cityId,
    city: request.city,
    pinCode: request.pinCode,
    addressLine1: request.addressLine1,
    addressLine2: request.addressLine2,
    pickupDate: request.pickupDate,
    pickupSlot: request.pickupSlot,
    device: {
      variantId: request.quote.session.variant.id,
      brand: request.quote.session.variant.model.brand.name,
      model: request.quote.session.variant.model.name,
      ramGb: request.quote.session.variant.ramGb,
      storageGb: request.quote.session.variant.storageGb,
      submittedAnswers: request.quote.session.answers,
    },
    answers: request.quote.session.answers,
    imeiMasked: request.handover ? `***********${request.handover.imeiLast4}` : null,
    deviceReceived: request.handover?.deviceReceived ?? false,
    statusHistory: request.statusHistory.map(({ fromStatus, toStatus, createdAt }) => ({ fromStatus, toStatus, createdAt })),
    payments: request.payments.map(({ amountInPaise, method, status, createdAt }) => ({ amountInPaise, method, status, createdAt })),
    offers: request.offers.map(offer => ({
      id: offer.id,
      revision: offer.revision,
      status: offer.status,
      amountInPaise: offer.amountInPaise,
      expiresAt: offer.expiresAt,
      createdAt: offer.createdAt,
    })),
  };
}

const customerRequestInclude = {
  city: { select: { id: true, name: true, state: true } },
  offers: {
    orderBy: { revision: "desc" as const },
    select: { id: true, revision: true, status: true, amountInPaise: true, expiresAt: true, createdAt: true },
  },
  quote: {
    select: {
      session: {
        select: {
          answers: true,
          variant: {
            select: {
              id: true,
              ramGb: true,
              storageGb: true,
              model: { select: { name: true, brand: { select: { name: true } } } },
            },
          },
        },
      },
    },
  },
  handover: { select: { imeiLast4: true, deviceReceived: true, receivedAt: true } },
  statusHistory: {
    orderBy: { createdAt: "asc" as const },
    select: { fromStatus: true, toStatus: true, note: true, createdAt: true },
  },
  payments: {
    orderBy: { createdAt: "desc" as const },
    select: { amountInPaise: true, method: true, status: true, createdAt: true },
  },
};

export async function checkServiceability(cityId: string, pinCode: string) {
  const pin = await prisma.sellMobileServiceabilityPin.findFirst({
    where: { cityId, pinCode, isActive: true, city: { isActive: true } },
    select: { id: true, cityId: true, pinCode: true },
  });
  return { serviceable: Boolean(pin), cityId, pinCode };
}

export async function createPhoneVerification(userId: string, phoneNumber: string) {
  const provider = getSellMobileSmsProvider();
  const hmacSecret = getPhoneVerificationHmacSecret();
  if (!provider || !hmacSecret) {
    throw new SellMobileError(503, "PHONE_VERIFICATION_UNAVAILABLE", "Phone verification is unavailable until a real SMS provider and secure OTP key are configured.");
  }
  const lockKey = `${userId}:${phoneNumber}`;
  const previous = phoneVerificationIssuanceLocks.get(lockKey) ?? Promise.resolve();
  let releaseLock!: () => void;
  const lock = new Promise<void>(resolve => { releaseLock = resolve; });
  const tail = previous.then(() => lock);
  phoneVerificationIssuanceLocks.set(lockKey, tail);

  await previous;
  try {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const salt = randomBytes(24).toString("hex");
    const record = await prisma.$transaction(async transaction => {
      await transaction.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      const recentInTransaction = await transaction.sellMobilePhoneVerification.findFirst({
        where: { userId, phoneNumber, createdAt: { gt: new Date(Date.now() - PHONE_CODE_RESEND_MS) } },
        select: { id: true },
      });
      if (recentInTransaction) {
        throw new SellMobileError(429, "PHONE_VERIFICATION_RATE_LIMITED", "Wait before requesting another verification code.");
      }
      await transaction.sellMobilePhoneVerification.updateMany({
        where: { userId, phoneNumber, status: "PENDING" },
        data: { status: "EXPIRED" },
      });
      return transaction.sellMobilePhoneVerification.create({
        data: {
          userId,
          phoneNumber,
          codeHash: hashPhoneCode(code, salt, hmacSecret),
          codeSalt: salt,
          expiresAt: new Date(Date.now() + PHONE_CODE_TTL_MS),
        },
        select: { id: true, expiresAt: true },
      });
    });
    try {
      await sendPhoneVerificationWithTimeout(provider, phoneNumber, code);
    } catch {
      try {
        await prisma.sellMobilePhoneVerification.updateMany({
          where: { id: record.id, status: "PENDING" },
          data: { status: "EXPIRED" },
        });
      } catch {
        throw new SellMobileError(503, "PHONE_VERIFICATION_CLEANUP_FAILED", "Phone verification could not be safely finalized. Please wait before trying again.");
      }
      throw new SellMobileError(502, "PHONE_VERIFICATION_DELIVERY_FAILED", "The verification message could not be delivered.");
    }
    return { id: record.id, status: "PENDING" as const, expiresAt: record.expiresAt };
  } finally {
    releaseLock();
    if (phoneVerificationIssuanceLocks.get(lockKey) === tail) {
      phoneVerificationIssuanceLocks.delete(lockKey);
    }
  }
}

export async function confirmPhoneVerification(userId: string, verificationId: string, code: string) {
  const hmacSecret = getPhoneVerificationHmacSecret();
  if (!hmacSecret) {
    throw new SellMobileError(503, "PHONE_VERIFICATION_UNAVAILABLE", "Phone verification is unavailable until secure verification configuration is present.");
  }
  const now = new Date();
  const outcome = await prisma.$transaction(async transaction => {
    const record = await transaction.sellMobilePhoneVerification.findFirst({
      where: { id: verificationId, userId },
      select: { id: true, codeHash: true, codeSalt: true, status: true, attempts: true, expiresAt: true },
    });
    if (!record) throw new SellMobileError(404, "PHONE_VERIFICATION_NOT_FOUND", "The verification request was not found.");
    if (record.status !== "PENDING" || record.attempts >= PHONE_CODE_MAX_ATTEMPTS) {
      return "expired" as const;
    }
    if (record.expiresAt <= now) {
      await transaction.sellMobilePhoneVerification.updateMany({
        where: { id: record.id, status: "PENDING" },
        data: { status: "EXPIRED" },
      });
      return "expired" as const;
    }

    const matches = safeEqualHex(record.codeHash, hashPhoneCode(code, record.codeSalt, hmacSecret));
    const changed = await transaction.sellMobilePhoneVerification.updateMany({
      where: { id: record.id, status: "PENDING", attempts: record.attempts, expiresAt: { gt: now } },
      data: matches
        ? { status: "VERIFIED", verifiedAt: now }
        : {
          attempts: { increment: 1 },
          ...(record.attempts + 1 >= PHONE_CODE_MAX_ATTEMPTS ? { status: "LOCKED" as const } : {}),
        },
    });
    if (changed.count !== 1) throw new SellMobileError(409, "PHONE_VERIFICATION_CONFLICT", "The verification request changed. Please start again.");
    return matches ? "verified" as const : "invalid" as const;
  });
  if (outcome === "expired") {
    throw new SellMobileError(410, "PHONE_VERIFICATION_EXPIRED", "This verification request has expired.");
  }
  if (outcome === "invalid") {
    throw new SellMobileError(400, "INVALID_VERIFICATION_CODE", "The verification code is incorrect.");
  }
  return { id: verificationId, status: "VERIFIED" as const };
}

export async function listCustomerRequests(customerUserId: string) {
  const records = await prisma.sellMobileRequest.findMany({
    where: { customerUserId },
    include: customerRequestInclude,
    orderBy: { createdAt: "desc" },
  });
  return records.map(customerRequestView);
}

export async function getCustomerRequest(customerUserId: string, requestId: string) {
  const record = await prisma.sellMobileRequest.findFirst({
    where: { id: requestId, customerUserId },
    include: customerRequestInclude,
  });
  if (!record) throw new SellMobileError(404, "REQUEST_NOT_FOUND", "The Sell Mobile request was not found.");
  return customerRequestView(record);
}

export async function listAdminRequests(actor: Actor, status?: string) {
  const where: Prisma.SellMobileRequestWhereInput = {
    ...(status ? { status: status as never } : {}),
    ...(!isAdmin(actor) ? { assigneeId: actor.id } : {}),
  };
  return prisma.sellMobileRequest.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      createdAt: true,
      customerName: true,
      phoneNumber: true,
      email: true,
      pinCode: true,
      assignee: { select: { id: true, name: true, role: true } },
      city: { select: { id: true, name: true, state: true } },
      offers: {
        orderBy: { revision: "desc" },
        select: { id: true, revision: true, status: true, amountInPaise: true, expiresAt: true },
      },
    },
  });
}

async function getWorkableRequest(transaction: Transaction, actor: Actor, requestId: string) {
  if (!isWorkableRole(actor)) throw new SellMobileError(403, "FORBIDDEN", "You cannot work Sell Mobile requests.");
  const request = await transaction.sellMobileRequest.findUnique({
    where: { id: requestId },
    select: {
      id: true,
      status: true,
      assigneeId: true,
      quote: {
        select: {
          session: {
            select: { variantId: true, cityId: true, questionnaireVersion: { select: { definition: true } } },
          },
        },
      },
      inspection: { select: { id: true } },
    },
  });
  if (!request) throw new SellMobileError(404, "REQUEST_NOT_FOUND", "The Sell Mobile request was not found.");
  ensureStaffAssignment(actor, request.assigneeId);
  return request;
}

export async function getAdminRequest(actor: Actor, requestId: string) {
  const request = await prisma.sellMobileRequest.findUnique({
    where: { id: requestId },
    include: {
      customer: { select: { id: true, name: true, email: true } },
      assignee: { select: { id: true, name: true, role: true } },
      city: { select: { id: true, name: true, state: true } },
      quote: {
        include: {
          session: {
            include: {
              variant: { include: { model: { include: { brand: true } } } },
              questionnaireVersion: true,
            },
          },
        },
      },
      inspection: { include: { evidence: { orderBy: { createdAt: "asc" } } } },
      inspectionEvidence: {
        orderBy: { createdAt: "asc" },
        include: { uploadedBy: { select: { id: true, name: true, role: true } } },
      },
      offers: { orderBy: { revision: "desc" } },
      statusHistory: { orderBy: { createdAt: "asc" }, include: { actor: { select: { id: true, name: true, role: true } } } },
      handover: { select: { imeiLast4: true, deviceReceived: true, receivedAt: true } },
      payments: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!request) throw new SellMobileError(404, "REQUEST_NOT_FOUND", "The Sell Mobile request was not found.");
  ensureStaffAssignment(actor, request.assigneeId);
  const variant = request.quote.session.variant;
  return {
    id: request.id,
    status: request.status,
    createdAt: request.createdAt,
    customerName: request.customerName,
    phoneNumber: request.phoneNumber,
    email: request.email,
    city: request.city,
    pinCode: request.pinCode,
    addressLine1: request.addressLine1,
    addressLine2: request.addressLine2,
    pickupDate: request.pickupDate,
    pickupSlot: request.pickupSlot,
    assignedTo: request.assignee,
    device: {
      variantId: variant.id,
      brand: variant.model.brand.name,
      model: variant.model.name,
      ramGb: variant.ramGb,
      storageGb: variant.storageGb,
      submittedAnswers: request.quote.session.answers,
    },
    answers: request.quote.session.answers,
    inspection: request.inspection ? {
      actualAnswers: request.inspection.actualAnswers,
      notes: request.inspection.notes,
      repairCostInPaise: request.inspection.repairCostInPaise,
      logisticsCostInPaise: request.inspection.logisticsCostInPaise,
      evidence: request.inspection.evidence.map(({ id, kind, createdAt }) => ({ id, kind, createdAt })),
    } : null,
    inspectionEvidence: request.inspectionEvidence.map(({ id, kind, createdAt, uploadedBy }) => ({
      id,
      kind,
      createdAt,
      uploadedBy,
    })),
    offers: request.offers.map(({ id, revision, status, estimatedResaleInPaise, amountInPaise, expiresAt, createdAt }) => ({
      id,
      revision,
      status,
      estimatedResaleInPaise,
      amountInPaise,
      expiresAt,
      createdAt,
    })),
    statusHistory: request.statusHistory.map(({ fromStatus, toStatus, note, createdAt, actor: historyActor }) => ({
      fromStatus,
      toStatus,
      note,
      createdAt,
      actor: historyActor,
    })),
    imeiMasked: request.handover ? `***********${request.handover.imeiLast4}` : null,
    deviceReceived: request.handover?.deviceReceived ?? false,
    payments: request.payments.map(({ amountInPaise, method, status, createdAt }) => ({
      amountInPaise,
      method,
      status,
      createdAt,
    })),
  };
}

export async function assignRequest(actor: Actor, requestId: string, assigneeId: string | null) {
  if (!isAdmin(actor)) throw new SellMobileError(403, "FORBIDDEN", "Only Founder or Admin can assign Sell Mobile requests.");
  if (assigneeId) {
    const assignee = await prisma.user.findFirst({
      where: { id: assigneeId, isActive: true, role: { in: [UserRole.STAFF, UserRole.ADMIN, UserRole.FOUNDER] } },
      select: { id: true },
    });
    if (!assignee) throw new SellMobileError(400, "INVALID_ASSIGNEE", "Choose an active staff member.");
  }
  return prisma.$transaction(async transaction => {
    const request = await transaction.sellMobileRequest.findUnique({
      where: { id: requestId },
      select: { id: true, status: true },
    });
    if (!request) throw new SellMobileError(404, "REQUEST_NOT_FOUND", "The Sell Mobile request was not found.");
    const nextStatus = request.status === "NEW" && assigneeId ? "IN_PROGRESS" : request.status;
    const updated = await transaction.sellMobileRequest.updateMany({
      where: { id: requestId, status: request.status as never },
      data: { assigneeId, status: nextStatus as never },
    });
    if (updated.count !== 1) throw new SellMobileError(409, "REQUEST_STATE_CONFLICT", "The request changed while assignment was being saved.");
    if (nextStatus !== request.status) {
      await transaction.sellMobileRequestStatusHistory.create({
        data: { requestId, actorId: actor.id, fromStatus: request.status as never, toStatus: nextStatus as never, note: "Request assigned." },
      });
    }
    return transaction.sellMobileRequest.findUniqueOrThrow({
      where: { id: requestId },
      select: { id: true, assigneeId: true, status: true, updatedAt: true },
    });
  });
}

export async function recordInspection(actor: Actor, requestId: string, input: InspectionInput) {
  try {
    return await prisma.$transaction(async transaction => {
      const request = await getWorkableRequest(transaction, actor, requestId);
      if (!["NEW", "IN_PROGRESS", "INSPECTION_PENDING"].includes(request.status)) {
        throw new SellMobileError(409, "INVALID_REQUEST_STATE", "This request is not ready for inspection.");
      }
      validateQuestionnaireAnswers(request.quote.session.questionnaireVersion.definition, input.actualAnswers);
      const evidenceRecords = input.evidence.length
        ? await transaction.sellMobileInspectionEvidence.findMany({
          where: {
            requestId,
            id: { in: input.evidence.map(reference => reference.id) },
          },
          select: { id: true, kind: true },
        })
        : [];
      const selectedEvidence = input.evidence.map(reference => evidenceRecords.find(record =>
        record.id === reference.id && record.kind === reference.kind));
      if (selectedEvidence.some(record => !record) || selectedEvidence.length !== evidenceRecords.length) {
        throw new SellMobileError(400, "UNOWNED_EVIDENCE", "Each inspection image must be uploaded for this request before it can be attached.");
      }

      const inspection = await transaction.sellMobileInspection.upsert({
        where: { requestId },
        create: {
          requestId,
          inspectorId: actor.id,
          actualAnswers: input.actualAnswers as Prisma.InputJsonValue,
          notes: input.notes,
          repairCostInPaise: input.repairCostInPaise,
          logisticsCostInPaise: input.logisticsCostInPaise,
        },
        update: {
          inspectorId: actor.id,
          actualAnswers: input.actualAnswers as Prisma.InputJsonValue,
          notes: input.notes,
          repairCostInPaise: input.repairCostInPaise,
          logisticsCostInPaise: input.logisticsCostInPaise,
        },
        select: { id: true },
      });
      const selectedEvidenceIds = selectedEvidence.flatMap(record => record ? [record.id] : []);
      await transaction.sellMobileInspectionEvidence.updateMany({
        where: {
          requestId,
          ...(selectedEvidenceIds.length
            ? { inspectionId: inspection.id, id: { notIn: selectedEvidenceIds } }
            : { inspectionId: inspection.id }),
        },
        data: { inspectionId: null },
      });
      if (selectedEvidenceIds.length) {
        await transaction.sellMobileInspectionEvidence.updateMany({
          where: { requestId, id: { in: selectedEvidenceIds } },
          data: { inspectionId: inspection.id },
        });
      }
      if (request.status !== "INSPECTION_PENDING") {
        const changed = await transaction.sellMobileRequest.updateMany({
          where: { id: requestId, status: request.status as never },
          data: { status: "INSPECTION_PENDING" },
        });
        if (changed.count !== 1) throw new SellMobileError(409, "REQUEST_STATE_CONFLICT", "The request changed while inspection was being saved.");
        await transaction.sellMobileRequestStatusHistory.create({
          data: { requestId, actorId: actor.id, fromStatus: request.status as never, toStatus: "INSPECTION_PENDING", note: "Inspection saved." },
        });
      }
      return transaction.sellMobileInspection.findUniqueOrThrow({
        where: { id: inspection.id },
        include: { evidence: { orderBy: { createdAt: "asc" } } },
      });
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2034"
    ) {
      throw new SellMobileError(409, "REQUEST_STATE_CONFLICT", "The request changed while inspection was being saved.");
    }
    throw error;
  }
}

export async function assertCanUploadInspectionEvidence(actor: Actor, requestId: string) {
  const request = await prisma.$transaction(transaction => getWorkableRequest(transaction, actor, requestId));
  if (!["NEW", "IN_PROGRESS", "INSPECTION_PENDING"].includes(request.status)) {
    throw new SellMobileError(409, "INVALID_REQUEST_STATE", "Inspection evidence cannot be uploaded for this request state.");
  }
}

export async function persistInspectionEvidence(
  actor: Actor,
  requestId: string,
  storageKey: string,
  providerName: string,
  kind: "FRONT" | "BACK" | "SCREEN" | "IMEI_LABEL" | "DAMAGE" | "OTHER",
) {
  if (!storageKey.trim() || storageKey.length > 2048 || !providerName.trim() || providerName.length > 40) {
    throw new SellMobileError(502, "EVIDENCE_STORAGE_FAILED", "The private evidence provider returned an invalid storage reference.");
  }
  return prisma.$transaction(async transaction => {
    const request = await getWorkableRequest(transaction, actor, requestId);
    if (!["NEW", "IN_PROGRESS", "INSPECTION_PENDING"].includes(request.status)) {
      throw new SellMobileError(409, "INVALID_REQUEST_STATE", "Inspection evidence cannot be uploaded for this request state.");
    }
    return transaction.sellMobileInspectionEvidence.create({
      data: { requestId, uploadedById: actor.id, storageKey, kind, provider: providerName },
      select: { id: true, kind: true, createdAt: true },
    });
  });
}

export async function getInspectionEvidenceAccessUrl(actor: Actor, requestId: string, evidenceId: string) {
  const provider = getSellMobileEvidenceStorageProvider();
  if (!provider) {
    throw new SellMobileError(503, "EVIDENCE_STORAGE_UNAVAILABLE", "Private inspection evidence access is not configured.");
  }
  await prisma.$transaction(transaction => getWorkableRequest(transaction, actor, requestId));
  const evidence = await prisma.sellMobileInspectionEvidence.findFirst({
    where: { id: evidenceId, requestId, provider: provider.name },
    select: { storageKey: true },
  });
  if (!evidence) throw new SellMobileError(404, "EVIDENCE_NOT_FOUND", "Inspection evidence was not found.");
  let access: { url: string; expiresAt: Date };
  try {
    access = await provider.getTemporaryAccessUrl(evidence.storageKey);
  } catch {
    throw new SellMobileError(502, "EVIDENCE_STORAGE_FAILED", "Private inspection evidence could not be accessed.");
  }
  let url: URL;
  try {
    url = new URL(access.url);
  } catch {
    throw new SellMobileError(502, "EVIDENCE_STORAGE_FAILED", "The private evidence provider returned an invalid access URL.");
  }
  const now = Date.now();
  if (!Number.isFinite(access.expiresAt.getTime()) || url.protocol !== "https:" || access.expiresAt.getTime() <= now ||
      access.expiresAt.getTime() > now + 15 * 60 * 1000) {
    throw new SellMobileError(502, "EVIDENCE_STORAGE_FAILED", "The private evidence provider returned an unsafe or non-expiring access URL.");
  }
  return { url: url.toString(), expiresAt: access.expiresAt };
}

export async function assertCustomerJourneyReady() {
  if (!getSellMobileSmsProvider() || !getPhoneVerificationHmacSecret()) {
    throw new SellMobileError(409, "SELL_MOBILE_NOT_READY", "Configure a real SMS provider and secure OTP key before enabling customer requests.");
  }
  if (!getSellMobileEvidenceStorageProvider()) {
    throw new SellMobileError(409, "SELL_MOBILE_NOT_READY", "Configure private inspection evidence storage before enabling customer requests.");
  }
  const [brandCount, variantCount, cityCount, pinCount, questionnaireCount] = await Promise.all([
    prisma.sellMobileBrand.count({ where: { isActive: true } }),
    prisma.sellMobileVariant.count({ where: { isActive: true, model: { isActive: true, brand: { isActive: true } } } }),
    prisma.sellMobileCity.count({ where: { isActive: true } }),
    prisma.sellMobileServiceabilityPin.count({ where: { isActive: true, city: { isActive: true } } }),
    prisma.sellMobileQuestionnaireVersion.count({ where: { status: "PUBLISHED", questionnaireKey: "mobile-condition" } }),
  ]);
  if (!brandCount || !variantCount || !cityCount || !pinCount || !questionnaireCount) {
    throw new SellMobileError(409, "SELL_MOBILE_NOT_READY", "Configure active device data, pickup coverage, and a published questionnaire before enabling customer requests.");
  }
}

export async function createRevisedOffer(actor: Actor, requestId: string, expiresAt: Date) {
  if (!isAdmin(actor)) throw new SellMobileError(403, "PRICE_APPROVAL_REQUIRED", "Only Founder or Admin can approve a Sell Mobile price.");
  if (expiresAt <= new Date() || expiresAt.getTime() > Date.now() + 30 * 24 * 60 * 60 * 1000) {
    throw new SellMobileError(400, "INVALID_OFFER_EXPIRY", "Offer expiry must be in the future and within 30 days.");
  }
  if (process.env.SELL_MOBILE_NUMERIC_VALUATION_ENABLED !== "true") {
    throw new SellMobileError(409, "NUMERIC_VALUATION_DISABLED", "Numeric valuation is disabled by the deployment feature flag.");
  }

  return prisma.$transaction(async transaction => {
    const request = await getWorkableRequest(transaction, actor, requestId);
    if (!["INSPECTION_PENDING", "OFFERED"].includes(request.status)) {
      throw new SellMobileError(409, "INVALID_REQUEST_STATE", "An inspection must be complete before an offer can be issued.");
    }
    const inspection = await transaction.sellMobileInspection.findUnique({
      where: { requestId },
      select: { actualAnswers: true, repairCostInPaise: true, logisticsCostInPaise: true },
    });
    if (!inspection) throw new SellMobileError(409, "INSPECTION_REQUIRED", "Complete an inspection before issuing an offer.");
    const policy = await transaction.sellMobilePricingPolicy.findFirst({
      where: { id: "global", approvalStatus: "APPROVED" },
    });
    if (!policy) throw new SellMobileError(409, "APPROVED_POLICY_REQUIRED", "An approved pricing policy is required.");
    const cutoff = new Date(Date.now() - policy.freshnessDays * 24 * 60 * 60 * 1000);
    const observations = await transaction.sellMobileMarketObservation.findMany({
      where: {
        variantId: request.quote.session.variantId,
        cityId: request.quote.session.cityId,
        kind: { in: ["COMPLETED_SALE", "MOBIEDOOR_SALE"] },
        confidence: { gte: policy.minimumConfidence },
        approvalStatus: "APPROVED",
        observedAt: { gte: cutoff, lte: new Date() },
      },
      orderBy: [{ observedAt: "desc" }, { id: "asc" }],
      select: { id: true, kind: true, sourceName: true, observedAt: true, priceInPaise: true, confidence: true },
    });
    const valuation = calculateEvidenceValuation({
      numericFeatureEnabled: true,
      policy,
      evidence: observations,
      answers: inspection.actualAnswers as Record<string, string | boolean>,
      repairCostOverrideInPaise: inspection.repairCostInPaise,
      logisticsCostOverrideInPaise: inspection.logisticsCostInPaise,
    });
    if (!valuation.available) {
      const code = valuation.reason === "INSUFFICIENT_EVIDENCE"
        ? "INSUFFICIENT_APPROVED_EVIDENCE"
        : "PRICE_REQUIRES_MANUAL_REVIEW";
      throw new SellMobileError(409, code, "Approved fresh evidence and the approved policy are required for a deterministic price.");
    }
    const revision = await transaction.sellMobileRequestOffer.count({ where: { requestId } }) + 1;
    await transaction.sellMobileRequestOffer.updateMany({
      where: { requestId, status: "PENDING", expiresAt: { lte: new Date() } },
      data: { status: "EXPIRED" },
    });
    await transaction.sellMobileRequestOffer.updateMany({
      where: { requestId, status: "PENDING" },
      data: { status: "SUPERSEDED" },
    });
    const created = await transaction.sellMobileRequestOffer.create({
      data: {
        requestId,
        revision,
        createdById: actor.id,
        estimatedResaleInPaise: valuation.estimatedResaleInPaise,
        amountInPaise: valuation.offerInPaise,
        expiresAt,
        pricingSnapshot: {
          policyVersion: policy.version,
          marketEvidence: valuation.evidence.map(item => ({
            id: item.id,
            kind: item.kind,
            sourceName: item.sourceName,
            observedAt: item.observedAt.toISOString(),
            priceInPaise: item.priceInPaise,
            confidence: item.confidence,
          })),
          medianResaleInPaise: valuation.estimatedResaleInPaise,
          repairCostInPaise: valuation.repairCostInPaise,
          logisticsCostInPaise: valuation.logisticsCostInPaise,
          businessMarginBasisPoints: policy.businessMarginBasisPoints,
          conditionDeductionBasisPoints: valuation.conditionDeductionBasisPoints,
          evidenceAsOf: valuation.evidenceAsOf,
          evidenceCount: valuation.evidenceCount,
          evidenceFreshness: valuation.evidenceFreshness,
          calculation: "median-approved-fresh-evidence-minus-deterministic-costs-v1",
        } as Prisma.InputJsonValue,
      },
      select: { id: true, requestId: true, revision: true, status: true, estimatedResaleInPaise: true, amountInPaise: true, expiresAt: true, createdAt: true },
    });
    if (request.status !== "OFFERED") {
      const changed = await transaction.sellMobileRequest.updateMany({
        where: { id: requestId, status: request.status as never },
        data: { status: "OFFERED" },
      });
      if (changed.count !== 1) throw new SellMobileError(409, "REQUEST_STATE_CONFLICT", "The request changed while the offer was being created.");
      await transaction.sellMobileRequestStatusHistory.create({
        data: { requestId, actorId: actor.id, fromStatus: request.status as never, toStatus: "OFFERED", note: `Offer revision ${revision} created.` },
      });
    }
    return created;
  }).catch(error => {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2034"
    ) {
      throw new SellMobileError(409, "REQUEST_STATE_CONFLICT", "The request changed while the offer was being created.");
    }
    throw error;
  });
}

export async function respondToOffer(customerUserId: string, requestId: string, offerId: string, decision: "ACCEPTED" | "REJECTED") {
  const outcome = await prisma.$transaction(async transaction => {
    const offer = await transaction.sellMobileRequestOffer.findFirst({
      where: { id: offerId, requestId, request: { customerUserId } },
      select: { id: true, status: true, expiresAt: true },
    });
    if (!offer) throw new SellMobileError(404, "OFFER_NOT_FOUND", "The offer was not found.");
    if (offer.status !== "PENDING") throw new SellMobileError(409, "OFFER_ALREADY_RESPONDED", "This offer is no longer available.");
    if (offer.expiresAt <= new Date()) {
      await transaction.sellMobileRequestOffer.updateMany({ where: { id: offer.id, status: "PENDING" }, data: { status: "EXPIRED" } });
      return { expired: true as const };
    }
    const newRequestStatus = decision === "ACCEPTED" ? "ACCEPTED" : "DECLINED";
    const now = new Date();
    const offerUpdate = await transaction.sellMobileRequestOffer.updateMany({
      where: { id: offer.id, status: "PENDING", expiresAt: { gt: new Date() } },
      data: { status: decision, respondedAt: now },
    });
    if (offerUpdate.count !== 1 && offer.expiresAt <= now) {
      await transaction.sellMobileRequestOffer.updateMany({
        where: { id: offer.id, status: "PENDING" },
        data: { status: "EXPIRED" },
      });
      return { expired: true as const };
    }
    const requestUpdate = await transaction.sellMobileRequest.updateMany({
      where: { id: requestId, customerUserId, status: "OFFERED" },
      data: { status: newRequestStatus },
    });
    if (offerUpdate.count !== 1 || requestUpdate.count !== 1) {
      throw new SellMobileError(409, "OFFER_RESPONSE_CONFLICT", "The offer changed while your response was being saved.");
    }
    await transaction.sellMobileRequestStatusHistory.create({
      data: {
        requestId,
        actorId: customerUserId,
        fromStatus: "OFFERED",
        toStatus: newRequestStatus,
        note: `Customer ${decision.toLowerCase()} offer.`,
      },
    });
    return { expired: false as const, data: { id: offer.id, status: decision, respondedAt: now, requestStatus: newRequestStatus } };
  });
  if (outcome.expired) throw new SellMobileError(410, "OFFER_EXPIRED", "This offer has expired.");
  return outcome.data;
}

function isValidImei(imei: string) {
  let sum = 0;
  for (let index = 0; index < imei.length; index += 1) {
    let digit = Number(imei[index]);
    if ((imei.length - index) % 2 === 0) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

export async function recordHandover(actor: Actor, requestId: string, imei: string, deviceReceived: true) {
  const imeiHmacSecret = process.env.SELL_MOBILE_IMEI_HMAC_SECRET;
  if (!imeiHmacSecret || imeiHmacSecret.length < 32) {
    throw new SellMobileError(503, "IMEI_VERIFICATION_UNAVAILABLE", "Secure IMEI verification is unavailable until a dedicated HMAC key is configured.");
  }
  if (!isValidImei(imei)) throw new SellMobileError(400, "INVALID_IMEI", "Enter a valid 15-digit IMEI.");
  const imeiHash = createHmac("sha256", imeiHmacSecret).update(imei).digest("hex");
  return prisma.$transaction(async transaction => {
    const request = await getWorkableRequest(transaction, actor, requestId);
    if (request.status !== "ACCEPTED") throw new SellMobileError(409, "INVALID_REQUEST_STATE", "Only an accepted offer can be handed over.");
    const handover = await transaction.sellMobileHandover.create({
      data: { requestId, recordedById: actor.id, imeiHash, imeiLast4: imei.slice(-4), deviceReceived },
      select: { id: true, requestId: true, imeiLast4: true, deviceReceived: true, receivedAt: true },
    });
    const changed = await transaction.sellMobileRequest.updateMany({
      where: { id: requestId, status: "ACCEPTED" },
      data: { status: "PURCHASED" },
    });
    if (changed.count !== 1) throw new SellMobileError(409, "REQUEST_STATE_CONFLICT", "The request changed while handover was being recorded.");
    await transaction.sellMobileRequestStatusHistory.create({
      data: { requestId, actorId: actor.id, fromStatus: "ACCEPTED", toStatus: "PURCHASED", note: "Device handover recorded." },
    });
    return handover;
  });
}

export async function recordAdminPayment(actor: Actor, requestId: string, input: { amountInPaise: number; method: string; reference: string }) {
  if (!isAdmin(actor)) throw new SellMobileError(403, "PAYMENT_APPROVAL_REQUIRED", "Only Founder or Admin can record Sell Mobile payments.");
  return prisma.$transaction(async transaction => {
    const request = await getWorkableRequest(transaction, actor, requestId);
    if (request.status !== "PURCHASED") throw new SellMobileError(409, "HANDOVER_REQUIRED", "Record device handover before recording a payment.");
    const acceptedOffer = await transaction.sellMobileRequestOffer.findFirst({
      where: { requestId, status: "ACCEPTED" },
      orderBy: { revision: "desc" },
      select: { amountInPaise: true },
    });
    if (!acceptedOffer || input.amountInPaise !== acceptedOffer.amountInPaise) {
      throw new SellMobileError(400, "PAYMENT_AMOUNT_MISMATCH", "Payment amount must match the accepted offer.");
    }
    const existing = await transaction.sellMobilePayment.findFirst({ where: { requestId }, select: { id: true } });
    if (existing) throw new SellMobileError(409, "PAYMENT_ALREADY_RECORDED", "A payment has already been recorded for this request.");
    const payment = await transaction.sellMobilePayment.create({
      data: {
        requestId,
        recordedById: actor.id,
        amountInPaise: input.amountInPaise,
        method: input.method,
        reference: input.reference,
        status: "ADMIN_RECORDED",
      },
      select: { id: true, requestId: true, amountInPaise: true, method: true, reference: true, status: true, createdAt: true },
    });
    const changed = await transaction.sellMobileRequest.updateMany({
      where: { id: requestId, status: "PURCHASED" },
      data: { status: "COMPLETED" },
    });
    if (changed.count !== 1) throw new SellMobileError(409, "REQUEST_STATE_CONFLICT", "The request changed while payment was being recorded.");
    await transaction.sellMobileRequestStatusHistory.create({
      data: { requestId, actorId: actor.id, fromStatus: "PURCHASED", toStatus: "COMPLETED", note: "Payment recorded by an administrator." },
    });
    return payment;
  });
}

export async function confirmGatewayPayment(input: { requestId: string; amountInPaise: number; reference: string; recordedById: string }) {
  const provider = getSellMobilePaymentProvider();
  if (!provider) throw new SellMobileError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "Gateway-confirmed payments are unavailable until a payment provider is configured.");
  const confirmed = await provider.verifyPayment({ reference: input.reference, amountInPaise: input.amountInPaise });
  if (!confirmed) throw new SellMobileError(400, "PAYMENT_NOT_CONFIRMED", "The payment provider did not confirm this payment.");
  return prisma.$transaction(async transaction => {
    const request = await transaction.sellMobileRequest.findUnique({
      where: { id: input.requestId },
      select: { id: true, status: true },
    });
    if (!request) throw new SellMobileError(404, "REQUEST_NOT_FOUND", "The Sell Mobile request was not found.");
    if (request.status !== "PURCHASED") throw new SellMobileError(409, "HANDOVER_REQUIRED", "Record device handover before confirming a payment.");
    const acceptedOffer = await transaction.sellMobileRequestOffer.findFirst({
      where: { requestId: input.requestId, status: "ACCEPTED" },
      orderBy: { revision: "desc" },
      select: { amountInPaise: true },
    });
    if (!acceptedOffer || input.amountInPaise !== acceptedOffer.amountInPaise) {
      throw new SellMobileError(400, "PAYMENT_AMOUNT_MISMATCH", "Payment amount must match the accepted offer.");
    }
    const duplicate = await transaction.sellMobilePayment.findFirst({ where: { requestId: input.requestId }, select: { id: true } });
    if (duplicate) throw new SellMobileError(409, "PAYMENT_ALREADY_RECORDED", "A payment has already been recorded for this request.");
    const payment = await transaction.sellMobilePayment.create({
      data: {
        requestId: input.requestId,
        recordedById: input.recordedById,
        amountInPaise: input.amountInPaise,
        method: "GATEWAY",
        reference: input.reference,
        status: "GATEWAY_CONFIRMED",
        provider: provider.name,
        confirmedAt: new Date(),
      },
    });
    const changed = await transaction.sellMobileRequest.updateMany({
      where: { id: input.requestId, status: "PURCHASED" },
      data: { status: "COMPLETED" },
    });
    if (changed.count !== 1) throw new SellMobileError(409, "REQUEST_STATE_CONFLICT", "The request changed while payment was being confirmed.");
    await transaction.sellMobileRequestStatusHistory.create({
      data: { requestId: input.requestId, actorId: input.recordedById, fromStatus: "PURCHASED", toStatus: "COMPLETED", note: "Payment confirmed by the configured provider." },
    });
    return payment;
  });
}

export async function createMarketObservation(actor: Actor, input: MarketObservationCreateInput) {
  const observedAt = new Date(input.observedAt);
  if (observedAt > new Date()) throw new SellMobileError(400, "FUTURE_OBSERVATION", "Market observations cannot be dated in the future.");
  const [variant, city] = await Promise.all([
    prisma.sellMobileVariant.findFirst({ where: { id: input.variantId, isActive: true }, select: { id: true } }),
    prisma.sellMobileCity.findFirst({ where: { id: input.cityId, isActive: true }, select: { id: true } }),
  ]);
  if (!variant || !city) throw new SellMobileError(404, "CATALOG_RECORD_NOT_FOUND", "Choose an active device variant and city.");
  return prisma.sellMobileMarketObservation.create({
    data: {
      ...input,
      observedAt,
      sourceUrl: input.sourceUrl,
      approvalStatus: "PENDING",
      createdById: actor.id,
    },
  });
}

export async function listMarketObservations() {
  return prisma.sellMobileMarketObservation.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      variant: { include: { model: { include: { brand: true } } } },
      city: { select: { id: true, name: true, state: true } },
      createdBy: { select: { id: true, name: true } },
      approvedBy: { select: { id: true, name: true } },
    },
  });
}

export async function approveMarketObservation(actor: Actor, observationId: string, decision: "APPROVED" | "REJECTED", reason: string) {
  if (!isAdmin(actor)) throw new SellMobileError(403, "APPROVAL_REQUIRED", "Only Founder or Admin can approve market evidence.");
  const observation = await prisma.sellMobileMarketObservation.findFirst({
    where: { id: observationId, approvalStatus: "PENDING" },
    select: { id: true, observedAt: true, createdById: true },
  });
  if (!observation) throw new SellMobileError(404, "PENDING_OBSERVATION_NOT_FOUND", "The pending market observation was not found.");
  if (observation.createdById === actor.id) {
    throw new SellMobileError(409, "INDEPENDENT_APPROVAL_REQUIRED", "The evidence submitter cannot approve their own market observation.");
  }
  if (decision === "APPROVED" && observation.observedAt > new Date()) {
    throw new SellMobileError(400, "FUTURE_OBSERVATION", "A future market observation cannot be approved.");
  }
  const updated = await prisma.sellMobileMarketObservation.updateMany({
    where: { id: observationId, approvalStatus: "PENDING" },
    data: {
      approvalStatus: decision,
      approvalReason: reason,
      approvedById: decision === "APPROVED" ? actor.id : null,
      approvedAt: decision === "APPROVED" ? new Date() : null,
      reviewedById: actor.id,
      reviewedAt: new Date(),
    },
  });
  if (updated.count !== 1) throw new SellMobileError(409, "APPROVAL_CONFLICT", "The observation was reviewed by another administrator.");
  return prisma.sellMobileMarketObservation.findUniqueOrThrow({ where: { id: observationId } });
}

export async function getPricingPolicy() {
  return prisma.sellMobilePricingPolicy.findUnique({ where: { id: "global" } });
}

export async function updatePricingPolicy(actor: Actor, input: PricingPolicyInput) {
  if (!isAdmin(actor)) throw new SellMobileError(403, "PRICING_POLICY_ADMIN_REQUIRED", "Only Founder or Admin can manage pricing policies.");
  const data = {
    repairCostInPaise: input.repairCostInPaise,
    logisticsCostInPaise: input.logisticsCostInPaise,
    businessMarginBasisPoints: input.businessMarginBasisPoints,
    conditionAdjustments: input.conditionAdjustments as Prisma.InputJsonValue,
    minimumEvidenceCount: input.minimumEvidenceCount,
    minimumConfidence: input.minimumConfidence,
    freshnessDays: input.freshnessDays,
    approvalStatus: "PENDING" as const,
    approvalReason: null,
    approvedById: null,
    approvedAt: null,
    reviewedById: null,
    reviewedAt: null,
  };
  return prisma.sellMobilePricingPolicy.upsert({
    where: { id: "global" },
    create: { id: "global", version: 1, createdById: actor.id, ...data },
    update: { ...data, version: { increment: 1 }, createdById: actor.id },
  });
}

export async function approvePricingPolicy(actor: Actor, decision: "APPROVED" | "REJECTED", reason: string) {
  if (!isAdmin(actor)) throw new SellMobileError(403, "PRICING_POLICY_ADMIN_REQUIRED", "Only Founder or Admin can approve pricing policies.");
  const pendingPolicy = await prisma.sellMobilePricingPolicy.findFirst({
    where: { id: "global", approvalStatus: "PENDING" },
    select: { createdById: true },
  });
  if (!pendingPolicy) throw new SellMobileError(409, "PENDING_POLICY_NOT_FOUND", "No pending pricing policy is available for approval.");
  if (pendingPolicy.createdById === actor.id) {
    throw new SellMobileError(409, "INDEPENDENT_APPROVAL_REQUIRED", "The policy author cannot approve their own pricing policy.");
  }
  const result = await prisma.sellMobilePricingPolicy.updateMany({
    where: { id: "global", approvalStatus: "PENDING" },
    data: {
      approvalStatus: decision,
      approvalReason: reason,
      approvedById: decision === "APPROVED" ? actor.id : null,
      approvedAt: decision === "APPROVED" ? new Date() : null,
      reviewedById: actor.id,
      reviewedAt: new Date(),
    },
  });
  if (result.count !== 1) throw new SellMobileError(409, "PENDING_POLICY_NOT_FOUND", "No pending pricing policy is available for approval.");
  return getPricingPolicy();
}

export async function createServiceabilityPin(cityId: string, pinCode: string, isActive: boolean) {
  const city = await prisma.sellMobileCity.findFirst({ where: { id: cityId, isActive: true }, select: { id: true } });
  if (!city) throw new SellMobileError(404, "CITY_NOT_FOUND", "The active city was not found.");
  return prisma.sellMobileServiceabilityPin.create({ data: { cityId, pinCode, isActive } });
}

export async function listServiceabilityPins(cityId?: string) {
  if (cityId) {
    const city = await prisma.sellMobileCity.findUnique({ where: { id: cityId }, select: { id: true } });
    if (!city) throw new SellMobileError(404, "CITY_NOT_FOUND", "The city was not found.");
  }
  return prisma.sellMobileServiceabilityPin.findMany({
    where: cityId ? { cityId } : undefined,
    orderBy: [{ city: { name: "asc" } }, { pinCode: "asc" }],
    include: { city: { select: { id: true, name: true, state: true } } },
  });
}

export async function updateServiceabilityPin(pinId: string, isActive: boolean, cityId?: string) {
  if (!cityId) return prisma.sellMobileServiceabilityPin.update({ where: { id: pinId }, data: { isActive } });
  const updated = await prisma.sellMobileServiceabilityPin.updateMany({
    where: { id: pinId, cityId },
    data: { isActive },
  });
  if (updated.count !== 1) throw new SellMobileError(404, "SERVICEABILITY_PIN_NOT_FOUND", "The PIN code was not found in this city.");
  return prisma.sellMobileServiceabilityPin.findUniqueOrThrow({ where: { id: pinId } });
}

export async function derivedNumericValuationEnabled() {
  if (process.env.SELL_MOBILE_NUMERIC_VALUATION_ENABLED !== "true") return false;
  const policy = await prisma.sellMobilePricingPolicy.findFirst({
    where: { id: "global", approvalStatus: "APPROVED" },
    select: { minimumEvidenceCount: true, minimumConfidence: true, freshnessDays: true },
  });
  if (!policy) return false;
  const evidenceCount = await prisma.sellMobileMarketObservation.count({
    where: {
      kind: { in: ["COMPLETED_SALE", "MOBIEDOOR_SALE"] },
      confidence: { gte: policy.minimumConfidence },
      approvalStatus: "APPROVED",
      observedAt: { gte: new Date(Date.now() - policy.freshnessDays * 24 * 60 * 60 * 1000), lte: new Date() },
    },
  });
  return evidenceCount >= policy.minimumEvidenceCount;
}
