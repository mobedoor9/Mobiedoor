import "dotenv/config";
import type { Server } from "node:http";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import multer from "multer";
import { fileTypeFromBuffer } from "file-type";
import { imageSize } from "image-size";
import { z } from "zod";
import { Prisma, ProductAvailability, UserRole } from "@prisma/client";
import type { DatabaseProvider } from "./database-url-validation.js";
import { prisma } from "./lib/prisma.js";
import { cleanupExpiredSessions, clearSessionCookie, createSessionInTransaction, destroySession, hashPassword, loadUser, normalizeEmail, recordActivity, requireAuth, requireRoles, setSessionCookie, verifyPassword } from "./auth.js";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { sendOwnerRepairBookingNotification, type OwnerRepairBookingNotification } from "./repair-booking-notifications.js";
import { createRepairBookingCsv, createRepairBookingXlsx, MAX_REPAIR_BOOKING_EXPORT_ROWS } from "./repair-booking-export.js";
import { ResendApiError, sendOwnerInquiryNotification, type InquiryCategory, type OwnerInquiryNotification } from "./inquiry-notifications.js";
import { sellMobileRouter } from "./sell-mobile/router.js";
import { configureSellMobileSmsProvider } from "./sell-mobile/provider-adapters.js";
import { Msg91SellMobileSmsProvider } from "./sell-mobile/msg91-sms-provider.js";
import { HttpAiMarketValuationProvider, configureAiMarketValuationProvider } from "./sell-mobile/ai-market-valuation.js";
import { createEnquiryCsv, createEnquiryXlsx, MAX_ENQUIRY_EXPORT_ROWS, type EnquiryExportRow } from "./enquiry-export.js";

const app = express();
app.set("trust proxy", config.trustProxy);
const allowedFrontendOrigins = new Set(config.frontendOrigins);
const isAllowedFrontendOrigin = (origin: string) => allowedFrontendOrigins.has(origin);
app.use((_request, response, next) => {
  response.setHeader("Cache-Control", "private, no-store");
  next();
});
const port = config.port;
if (config.isProduction && config.msg91AuthKey && config.msg91OtpTemplateId) {
  configureSellMobileSmsProvider(new Msg91SellMobileSmsProvider(config.msg91AuthKey, config.msg91OtpTemplateId));
}
if (config.sellMobileAiEndpoint && config.sellMobileAiApiKey && config.sellMobileAiModel) {
  configureAiMarketValuationProvider(new HttpAiMarketValuationProvider(
    config.sellMobileAiEndpoint,
    config.sellMobileAiApiKey,
    config.sellMobileAiModel,
  ));
}
const MAX_PAGE_SIZE = 50;
const MAX_DATABASE_PRICE_IN_PAISE = 2_147_483_647;
const MAX_DATABASE_STOCK_QUANTITY = 2_147_483_647;
const CLOUDINARY_UPLOAD_TIMEOUT_MS = 30_000;
const adminRoles = [UserRole.FOUNDER, UserRole.ADMIN];
const operationalStaffRoles: UserRole[] = [UserRole.FOUNDER, UserRole.ADMIN, UserRole.STAFF];

export function isCloudinaryImageUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "res.cloudinary.com";
  } catch {
    return false;
  }
}

export function generateCloudinarySignature(publicId: string, timestamp: number, apiSecret: string) {
  const signingInput = `folder=mobiedoor/products&public_id=${publicId}&timestamp=${timestamp}${apiSecret}`;
  return createHash("sha1").update(signingInput).digest("hex");
}

type CloudinaryErrorBody = {
  secure_url?: unknown;
  error?: unknown;
};

export function getCloudinaryErrorDetails(body: CloudinaryErrorBody, responseStatus: number) {
  const providerError = isRecord(body.error) ? body.error : {};
  const providerStatus = [providerError.http_code, providerError.status, providerError.statusCode]
    .find((value): value is number => typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599);
  return {
    cloudinaryErrorStatus: providerStatus ?? responseStatus,
  };
}

export function isProductInventoryHistoryConstraintError(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003";
}

export function isTransientPrismaReadError(error: unknown) {
  if (error instanceof Prisma.PrismaClientInitializationError) {
    return error.errorCode === "P1001" || error.errorCode === "P1002";
  }
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2024";
}

export function getDatabaseUnavailableCode(error: unknown) {
  if (error instanceof Prisma.PrismaClientInitializationError) {
    return "DATABASE_UNAVAILABLE";
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2021" || error.code === "P2022") return "DATABASE_SCHEMA_UNAVAILABLE";
    if (error.code === "P2024") return "DATABASE_UNAVAILABLE";
  }
  return undefined;
}

export function getReadinessTablesQuery(provider: DatabaseProvider) {
  const schemaFunction = provider === "postgresql" ? Prisma.raw("current_schema()") : Prisma.raw("DATABASE()");
  return Prisma.sql`
    SELECT table_name AS "tableName"
    FROM information_schema.tables
    WHERE table_schema = ${schemaFunction}
      AND table_name IN (
        'sell_mobile_brands',
        'sell_mobile_models',
        'sell_mobile_variants',
        'sell_mobile_cities',
        'sell_mobile_questionnaire_versions',
        'sell_mobile_feature_state'
      )
  `;
}

export async function retryPrismaRead<T>(operation: () => Promise<T>, attempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (!isTransientPrismaReadError(error) || attempt === attempts - 1) throw error;
      await new Promise(resolve => setTimeout(resolve, 50 * (2 ** attempt)));
    }
  }
  throw lastError;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isMissingRepairBookingsTableError(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2021") return false;
  const record = error as unknown as Record<string, unknown>;
  const meta = record.meta;
  const metaText = typeof meta === "object" && meta !== null ? JSON.stringify(meta) : "";
  const text = `${String(record.message ?? "")} ${metaText}`.toLowerCase();
  return text.includes("repair_bookings") || text.includes("repairbooking");
}

export function normalizeIndianMobile(value: string) {
  const digits = value.trim().replace(/[\s-]/g, "").replace(/^\+/, "").replace(/^\(91\)/, "");
  if (/^[6-9]\d{9}$/.test(digits)) return digits;
  if (/^91[6-9]\d{9}$/.test(digits)) return digits.slice(2);
  return undefined;
}

export function validateFutureRepairAppointment(dateValue: string, timeValue: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) return false;
  const date = new Date(`${dateValue}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dateValue) return false;
  const today = new Date();
  const todayIndia = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(today);
  if (dateValue <= todayIndia) return false;
  if (!/^([0-1]\d|2[0-3]):(00|30)$/.test(timeValue)) return false;
  const [hour, minute] = timeValue.split(":").map(Number);
  if (hour >= 9 && hour < 18) return minute === 0 || minute === 30;
  return hour === 18 && minute === 0;
}

export function generateRepairBookingReference() {
  return `MB-RP-${randomUUID().replace(/-/g, "").slice(0, 16).toUpperCase()}`;
}

export function canonicalizeRepairIdempotencyKey(value: string) {
  return value.toLowerCase();
}

const publicProductSelect = {
  id: true, name: true, slug: true, sku: true, brand: true, model: true, description: true,
  priceInPaise: true, originalPriceInPaise: true, condition: true, category: true,
  stockQuantity: true, availability: true, warrantyMonths: true, specifications: true, imageUrls: true,
} as const;

const enquirySchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(254),
  phoneNumber: z.string().trim().min(7).max(25),
  message: z.string().trim().min(10).max(5000),
});
const tradeInSchema = z.object({
  customerName: z.string().trim().min(2).max(100), phoneNumber: z.string().trim().min(7).max(25),
  email: z.string().trim().email().max(254).optional(), city: z.string().trim().min(2).max(100),
  deviceBrand: z.string().trim().min(2).max(80), deviceModel: z.string().trim().min(1).max(120),
  deviceCondition: z.string().trim().min(2).max(80), purchaseYear: z.coerce.number().int().min(1980).max(new Date().getFullYear()).optional(),
  additionalDescription: z.string().trim().max(5000).optional(),
});
const partnershipSchema = z.object({
  companyName: z.string().trim().min(2).max(150), contactName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(254), phoneNumber: z.string().trim().min(7).max(25),
  city: z.string().trim().min(2).max(100), message: z.string().trim().min(10).max(5000),
});
const normalizedEmailSchema = z.string().trim().email().max(254).transform(normalizeEmail);
const loginSchema = z.object({ email: normalizedEmailSchema, password: z.string().min(10).max(200) });
const setupSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: normalizedEmailSchema,
  password: z.string().min(10).max(200),
  confirmPassword: z.string().min(10).max(200),
  setupSecret: z.string().min(1).max(500),
}).refine(input => input.password === input.confirmPassword, { message: "Passwords do not match.", path: ["confirmPassword"] });
const registrationSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: normalizedEmailSchema,
  password: z.string().min(10).max(200),
  confirmPassword: z.string().min(10).max(200),
}).refine(input => input.password === input.confirmPassword, { message: "Passwords do not match.", path: ["confirmPassword"] });
const productFieldsSchema = z.object({
  name: z.string().trim().min(2).max(150), sku: z.string().trim().min(1).max(80),
  brand: z.string().trim().min(2).max(80), model: z.string().trim().min(1).max(120),
  slug: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(180),
  description: z.string().trim().min(10).max(10000), priceInPaise: z.number().int().min(0).max(MAX_DATABASE_PRICE_IN_PAISE),
  originalPriceInPaise: z.number().int().min(0).max(MAX_DATABASE_PRICE_IN_PAISE).nullable().optional(), condition: z.enum(["LIKE_NEW", "EXCELLENT", "GOOD", "FAIR"]),
  category: z.string().trim().min(2).max(80), stockQuantity: z.coerce.number().int().min(0).max(100000),
  warrantyMonths: z.coerce.number().int().min(0).max(120).optional(), specifications: z.record(z.string(), z.unknown()).default({}),
  imageUrls: z.array(z.string().url().refine(isCloudinaryImageUrl, "Product images must use Cloudinary HTTPS URLs.")).max(20).default([]), isPublished: z.boolean().default(false),
});
function validateProductPrices(input: { priceInPaise?: number; originalPriceInPaise?: number | null }, context: z.RefinementCtx) {
  if (input.priceInPaise !== undefined && input.originalPriceInPaise != null && input.originalPriceInPaise <= input.priceInPaise) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["originalPriceInPaise"], message: "Original price must be greater than the selling price." });
  }
}
const productSchema = productFieldsSchema.superRefine(validateProductPrices);
const productUpdateSchema = productFieldsSchema.omit({ stockQuantity: true }).partial().superRefine(validateProductPrices);
const statusSchema = z.object({ status: z.enum(["NEW", "IN_PROGRESS", "RESOLVED", "ARCHIVED"]).optional(), adminNotes: z.string().trim().max(5000).optional() }).refine(input => input.status !== undefined || input.adminNotes !== undefined, "A status or note is required.");
const repairBookingCreateSchema = z.object({
  customerName: z.string().trim().min(2).max(100),
  phoneNumber: z.string().trim().max(20),
  deviceBrand: z.string().trim().min(2).max(80),
  deviceModel: z.string().trim().min(1).max(120),
  repairIssue: z.string().trim().min(2).max(150),
  issueDescription: z.string().trim().max(5000).optional(),
  customerAddress: z.string().trim().min(10).max(500),
  preferredAppointmentDate: z.string().trim(),
  preferredAppointmentTime: z.string().trim(),
  idempotencyKey: z.string().trim().min(16).max(128).regex(/^[A-Za-z0-9._~-]+$/).transform(canonicalizeRepairIdempotencyKey).optional(),
}).superRefine((input, context) => {
  if (!normalizeIndianMobile(input.phoneNumber)) context.addIssue({ code: z.ZodIssueCode.custom, path: ["phoneNumber"], message: "Enter a valid Indian mobile number." });
});
const repairBookingCreateWithFutureAppointmentSchema = repairBookingCreateSchema.superRefine((input, context) => {
  if (!validateFutureRepairAppointment(input.preferredAppointmentDate, input.preferredAppointmentTime)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["preferredAppointmentDate"], message: "Choose a valid future appointment date and time." });
  }
});
const repairBookingStatusSchema = z.object({
  status: z.enum(["PENDING", "CONFIRMED", "TECHNICIAN_ASSIGNED", "IN_PROGRESS", "COMPLETED", "CANCELLED", "REJECTED"]),
  adminNotes: z.string().trim().max(5000).optional(),
  expectedStatus: z.enum(["PENDING", "CONFIRMED", "TECHNICIAN_ASSIGNED", "IN_PROGRESS", "COMPLETED", "CANCELLED", "REJECTED"]).optional(),
  assigneeId: z.string().trim().min(1).max(64).nullable().optional(),
});
const repairBookingFilterSchema = z.object({
  status: z.enum(["PENDING", "CONFIRMED", "TECHNICIAN_ASSIGNED", "IN_PROGRESS", "COMPLETED", "CANCELLED", "REJECTED"]).optional(),
  search: z.string().trim().max(100).optional(),
  appointmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "Enter a valid appointment date.").optional(),
});
const staffSchema = z.object({ name: z.string().trim().min(2).max(100), email: z.string().trim().email().max(254), password: z.string().min(10).max(200), role: z.enum(["FOUNDER", "ADMIN", "STAFF"]) });
const staffUpdateSchema = z.object({ name: z.string().trim().min(2).max(100).optional(), email: z.string().trim().email().max(254).optional(), password: z.string().min(10).max(200).optional(), role: z.enum(["FOUNDER", "ADMIN", "STAFF"]).optional(), isActive: z.boolean().optional() });
const categorySchema = z.object({ name: z.string().trim().min(2).max(80), isActive: z.boolean().default(true) });
const settingSchema = z.object({ value: z.string().trim().max(10000) });

app.disable("x-powered-by");
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(cors({
  origin: (origin, callback) => callback(null, !origin || isAllowedFrontendOrigin(origin)),
  credentials: true,
}));
app.use(express.json({ limit: "1mb" }));

app.use((request, response, next) => {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) {
    next();
    return;
  }
  const origin = request.get("origin");
  if (origin && !isAllowedFrontendOrigin(origin)) {
    response.status(403).json({ error: { code: "ORIGIN_NOT_ALLOWED", message: "Request origin is not allowed." } });
    return;
  }
  if (config.isProduction && !origin) {
    response.status(403).json({ error: { code: "ORIGIN_REQUIRED", message: "A request origin is required for this operation." } });
    return;
  }
  next();
});

const loginRateLimitHandler = (_request: express.Request, response: express.Response) => response.status(429).json({
  error: { code: "RATE_LIMITED", message: "Too many sign-in attempts. Please wait before trying again." },
});
const loginRequestLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_request, response) => response.statusCode !== 401 && response.statusCode !== 429,
  handler: loginRateLimitHandler,
});
const loginFailureLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: loginRateLimitHandler,
});
const publicMutationLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, message: { error: { code: "RATE_LIMITED", message: "Too many submissions. Please try again later." } } });
const registrationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_request, response) => response.statusCode === 400 || response.statusCode >= 500,
  message: { error: { code: "RATE_LIMITED", message: "Too many registration attempts. Please try again later." } },
});
const setupLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: "draft-7", legacyHeaders: false, skipSuccessfulRequests: true });
const adminMutationLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false, message: { error: { code: "RATE_LIMITED", message: "Too many admin changes. Please try again later." } } });
const productImageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1 } });

const cleanupTimer = setInterval(() => { void cleanupExpiredSessions().catch(error => logger.error("Session cleanup failed", error)); }, 60 * 60 * 1000);
cleanupTimer.unref();
void cleanupExpiredSessions().catch(error => logger.error("Session cleanup failed", error));

app.get("/health", async (_request, response, next) => {
  try { await retryPrismaRead(() => prisma.$queryRaw`SELECT 1`); response.json({ status: "ok", service: "mobiedoor-api", database: "ok" }); } catch (error) { next(error); }
});

app.get("/live", (_request, response) => {
  response.json({ status: "ok", service: "mobiedoor-api" });
});

app.get("/ready", async (_request, response, next) => {
  try {
    await retryPrismaRead(() => prisma.$queryRaw`SELECT 1`);
    const tables = await prisma.$queryRaw<Array<{ tableName: string }>>(
      getReadinessTablesQuery(config.databaseProvider),
    );
    if (tables.length !== 6) {
      logger.error("Sell Mobile database schema is not ready", undefined, {
        missingTableCount: 6 - tables.length,
      });
      response.status(503).json({
        status: "not_ready",
        service: "mobiedoor-api",
        database: "ok",
        sellMobile: "schema_unavailable",
      });
      return;
    }
    response.json({
      status: "ok",
      service: "mobiedoor-api",
      database: "ok",
      sellMobile: "schema_ready",
    });
  } catch (error) {
    next(error);
  }
});

app.get("/products", async (request, response, next) => {
  try {
    response.setHeader("Cache-Control", "public, max-age=30, s-maxage=60, stale-while-revalidate=300");
    const query = z.object({
      search: z.string().trim().max(100).optional(), category: z.string().trim().max(80).optional(),
      sort: z.enum(["featured", "price_asc", "price_desc", "newest"]).default("featured"),
      page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(12),
    }).parse(request.query);
    const where = { isPublished: true, ...(query.category && query.category !== "All devices" ? { category: query.category } : {}), ...(query.search ? { OR: [{ name: { contains: query.search } }, { brand: { contains: query.search } }, { model: { contains: query.search } }] } : {}) };
    const orderBy = query.sort === "price_asc" ? { priceInPaise: "asc" as const } : query.sort === "price_desc" ? { priceInPaise: "desc" as const } : { createdAt: "desc" as const };
    const [products, total] = await retryPrismaRead(() => prisma.$transaction([
      prisma.product.findMany({ where, select: publicProductSelect, orderBy, skip: (query.page - 1) * query.limit, take: query.limit }),
      prisma.product.count({ where }),
    ]));
    response.json({ data: products, meta: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) } });
  } catch (error) {
    if (isTransientPrismaReadError(error)) response.setHeader("Cache-Control", "private, no-store");
    next(error);
  }
});

app.get("/products/:id", async (request, response, next) => {
  try {
    const productId = getParam(request, "id");
    const product = await retryPrismaRead(() => prisma.product.findFirst({ where: { isPublished: true, OR: [{ id: productId }, { slug: productId }] }, select: publicProductSelect }));
    if (!product) {
      response.setHeader("Cache-Control", "private, no-store");
      response.status(404).json({ error: { code: "NOT_FOUND", message: "Product not found." } });
      return;
    }
    response.setHeader("Cache-Control", "public, max-age=30, s-maxage=60, stale-while-revalidate=300");
    response.json({ data: product });
  } catch (error) {
    if (isTransientPrismaReadError(error)) response.setHeader("Cache-Control", "private, no-store");
    next(error);
  }
});

app.get("/categories", async (_request, response, next) => {
  try {
    response.setHeader("Cache-Control", "public, max-age=30, s-maxage=60, stale-while-revalidate=300");
    const [managed, legacy] = await retryPrismaRead(() => prisma.$transaction([
      prisma.category.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { name: true } }),
      prisma.product.findMany({ where: { isPublished: true }, distinct: ["category"], orderBy: { category: "asc" }, select: { category: true } }),
    ]));
    response.json({ data: [...new Set([...managed.map(row => row.name), ...legacy.map(row => row.category)])] });
  } catch (error) {
    if (isTransientPrismaReadError(error)) response.setHeader("Cache-Control", "private, no-store");
    next(error);
  }
});

async function notifyInquiryOwner(inquiry: OwnerInquiryNotification) {
  try {
    const providerEmailId = await sendOwnerInquiryNotification(inquiry);
    logger.info("Owner inquiry notification accepted by email provider", {
      inquiryId: inquiry.id,
      inquiryCategory: inquiry.category,
      providerEmailId,
    });
  } catch (error) {
    const providerError = error instanceof ResendApiError ? error.providerError : undefined;
    logger.error("Owner inquiry notification failed after inquiry persistence", undefined, {
      inquiryId: inquiry.id,
      inquiryCategory: inquiry.category,
      ...(error instanceof ResendApiError ? {
        httpStatus: error.httpStatus,
        providerErrorCode: providerError?.code,
        providerErrorName: providerError?.name,
        providerErrorMessage: providerError?.message,
      } : {}),
    });
  }
}

function inquiryNotification(
  inquiry: { id: string; createdAt: Date },
  category: InquiryCategory,
  customerName: string,
  phoneNumber: string,
  email: string | undefined,
  description: string,
): OwnerInquiryNotification {
  return {
    id: inquiry.id,
    category,
    customerName,
    phoneNumber,
    email,
    description,
    submittedAt: inquiry.createdAt,
    adminDashboardUrl: `${config.frontendUrl}/admin#operations`,
  };
}

app.post("/enquiries", publicMutationLimiter, async (request, response, next) => {
  try {
    const input = enquirySchema.parse(request.body);
    const data = await prisma.contactEnquiry.create({ data: input, select: { id: true, createdAt: true } });
    await notifyInquiryOwner(inquiryNotification(data, "General contact", input.name, input.phoneNumber, input.email, input.message));
    response.status(201).json({ data, message: "Your enquiry has been received." });
  } catch (error) { next(error); }
});
app.post("/trade-in", publicMutationLimiter, async (request, response, next) => {
  try {
    const input = tradeInSchema.parse(request.body);
    const data = await prisma.tradeInEnquiry.create({ data: input, select: { id: true, createdAt: true } });
    const description = [
      `City: ${input.city}`,
      `Device: ${input.deviceBrand} ${input.deviceModel}`,
      `Condition: ${input.deviceCondition}`,
      ...(input.purchaseYear ? [`Purchase year: ${input.purchaseYear}`] : []),
      `Customer description:\n${input.additionalDescription || "Not provided."}`,
    ].join("\n");
    await notifyInquiryOwner(inquiryNotification(data, "Trade-in", input.customerName, input.phoneNumber, input.email, description));
    response.status(201).json({ data, message: "Your trade-in request has been received." });
  } catch (error) { next(error); }
});
const repairStatusTransitions: Record<string, ReadonlySet<string>> = {
  PENDING: new Set(["CONFIRMED", "CANCELLED", "REJECTED"]),
  CONFIRMED: new Set(["TECHNICIAN_ASSIGNED", "CANCELLED", "REJECTED"]),
  TECHNICIAN_ASSIGNED: new Set(["IN_PROGRESS", "CANCELLED", "REJECTED"]),
  IN_PROGRESS: new Set(["COMPLETED", "CANCELLED"]),
  COMPLETED: new Set(),
  CANCELLED: new Set(),
  REJECTED: new Set(),
};
const repairBookingAdminDetailSelect = {
  id: true,
  bookingReference: true,
  assigneeId: true,
  assignee: { select: { id: true, name: true, role: true } },
  customerName: true,
  phoneNumber: true,
  deviceBrand: true,
  deviceModel: true,
  repairIssue: true,
  issueDescription: true,
  customerAddress: true,
  preferredAppointmentDate: true,
  preferredAppointmentTime: true,
  status: true,
  adminNotes: true,
  createdAt: true,
  updatedAt: true,
} as const;
function getRepairBookingWhere(query: z.infer<typeof repairBookingFilterSchema>) {
  const appointmentStart = query.appointmentDate ? new Date(`${query.appointmentDate}T00:00:00.000Z`) : undefined;
  const appointmentEnd = appointmentStart ? new Date(appointmentStart) : undefined;
  appointmentEnd?.setUTCDate(appointmentEnd.getUTCDate() + 1);
  return {
    ...(query.status ? { status: query.status } : {}),
    ...(appointmentStart && appointmentEnd ? { preferredAppointmentDate: { gte: appointmentStart, lt: appointmentEnd } } : {}),
    ...(query.search ? { OR: [
      { bookingReference: { contains: query.search } },
      { customerName: { contains: query.search } },
      { phoneNumber: { contains: query.search } },
      { deviceBrand: { contains: query.search } },
      { deviceModel: { contains: query.search } },
      { repairIssue: { contains: query.search } },
    ] } : {}),
  };
}
async function notifyRepairBookingOwner(booking: OwnerRepairBookingNotification) {
  try {
    const result = await sendOwnerRepairBookingNotification(booking);
    if (result === "not-configured") {
      logger.error("Owner repair booking notification is not configured", undefined, {
        bookingId: booking.id,
        bookingReference: booking.bookingReference,
      });
    }
  } catch {
    logger.error("Owner repair booking notification failed after booking persistence", undefined, {
      bookingId: booking.id,
      bookingReference: booking.bookingReference,
    });
  }
}

export function fingerprintRepairBookingPayload(input: z.infer<typeof repairBookingCreateSchema>, customerUserId: string | null) {
  return createHash("sha256").update(JSON.stringify({
    customerUserId,
    customerName: input.customerName,
    phoneNumber: normalizeIndianMobile(input.phoneNumber),
    deviceBrand: input.deviceBrand,
    deviceModel: input.deviceModel,
    repairIssue: input.repairIssue,
    issueDescription: input.issueDescription ?? null,
    customerAddress: input.customerAddress,
    preferredAppointmentDate: input.preferredAppointmentDate,
    preferredAppointmentTime: input.preferredAppointmentTime,
  })).digest("hex");
}

function getPrismaUniqueConstraintTargets(error: Prisma.PrismaClientKnownRequestError) {
  const target = error.meta?.target;
  const values = Array.isArray(target) ? target : typeof target === "string" ? [target] : [];
  return values.map(value => String(value).trim()).filter(Boolean);
}

function isRepairIdempotencyUniqueConstraint(error: Prisma.PrismaClientKnownRequestError) {
  const targets = getPrismaUniqueConstraintTargets(error);
  return targets.length === 1 && [
    "idempotencyKey",
    "idempotency_key",
    "repair_bookings_idempotency_key_key",
  ].includes(targets[0]);
}

function toRepairBookingResponse(booking: {
  id: string;
  bookingReference: string;
  customerName: string;
  phoneNumber: string;
  deviceBrand: string;
  deviceModel: string;
  repairIssue: string;
  issueDescription: string | null;
  customerAddress: string;
  preferredAppointmentDate: Date;
  preferredAppointmentTime: string;
  status: string;
  createdAt: Date;
}, status = booking.status) {
  return {
    id: booking.id,
    bookingReference: booking.bookingReference,
    customerName: booking.customerName,
    phoneNumber: booking.phoneNumber,
    deviceBrand: booking.deviceBrand,
    deviceModel: booking.deviceModel,
    repairIssue: booking.repairIssue,
    issueDescription: booking.issueDescription,
    customerAddress: booking.customerAddress,
    preferredAppointmentDate: booking.preferredAppointmentDate,
    preferredAppointmentTime: booking.preferredAppointmentTime,
    status,
    createdAt: booking.createdAt,
  };
}

app.post("/repair-bookings", publicMutationLimiter, async (request, response, next) => {
  try {
    const input = repairBookingCreateSchema.parse(request.body);
    const phoneNumber = normalizeIndianMobile(input.phoneNumber);
    if (!phoneNumber) {
      response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Enter a valid Indian mobile number." } });
      return;
    }
    const authenticatedUser = await loadUser(request);
    const customerUserId = authenticatedUser?.role === "CUSTOMER" ? authenticatedUser.id : null;
    const headerKey = request.get("Idempotency-Key");
    const idempotencyKey = headerKey
      ? z.string().trim().min(16).max(128).regex(/^[A-Za-z0-9._~-]+$/).transform(canonicalizeRepairIdempotencyKey).parse(headerKey)
      : input.idempotencyKey;
    const payloadHash = idempotencyKey
      ? fingerprintRepairBookingPayload({ ...input, phoneNumber }, customerUserId)
      : null;

    if (idempotencyKey) {
      const prior = await prisma.repairBooking.findUnique({
        where: { idempotencyKey },
        select: {
          id: true,
          bookingReference: true,
          customerName: true,
          phoneNumber: true,
          deviceBrand: true,
          deviceModel: true,
          repairIssue: true,
          issueDescription: true,
          customerAddress: true,
          preferredAppointmentDate: true,
          preferredAppointmentTime: true,
          status: true,
          createdAt: true,
          payloadHash: true,
          customerUserId: true,
        },
      });
      if (prior) {
        if (prior.customerUserId !== customerUserId || prior.payloadHash !== payloadHash) {
          response.status(409).json({
            error: { code: "IDEMPOTENCY_CONFLICT", message: "This booking key was already used for different details." },
          });
          return;
        }
        response.status(201).json({ data: toRepairBookingResponse(prior, "PENDING"), message: "Your repair booking has been received." });
        return;
      }
    }

    repairBookingCreateWithFutureAppointmentSchema.parse(input);

    let data: (OwnerRepairBookingNotification & { status: string; createdAt: Date; issueDescription: string | null }) | undefined;
    let shouldNotifyOwner = true;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        data = await prisma.repairBooking.create({
          data: {
            bookingReference: generateRepairBookingReference(),
            customerUserId: customerUserId ?? undefined,
            ...(idempotencyKey ? { idempotencyKey, payloadHash } : {}),
            customerName: input.customerName,
            phoneNumber,
            deviceBrand: input.deviceBrand,
            deviceModel: input.deviceModel,
            repairIssue: input.repairIssue,
            issueDescription: input.issueDescription,
            customerAddress: input.customerAddress,
            preferredAppointmentDate: new Date(`${input.preferredAppointmentDate}T00:00:00.000Z`),
            preferredAppointmentTime: input.preferredAppointmentTime,
          },
          select: {
            id: true,
            bookingReference: true,
            customerName: true,
            phoneNumber: true,
            deviceBrand: true,
            deviceModel: true,
            repairIssue: true,
            issueDescription: true,
            customerAddress: true,
            preferredAppointmentDate: true,
            preferredAppointmentTime: true,
            status: true,
            createdAt: true,
          },
        });
        break;
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
        if (idempotencyKey && isRepairIdempotencyUniqueConstraint(error)) {
          const existing = await prisma.repairBooking.findUnique({
            where: { idempotencyKey },
            select: {
              id: true,
              bookingReference: true,
              customerName: true,
              phoneNumber: true,
              deviceBrand: true,
              deviceModel: true,
              repairIssue: true,
              issueDescription: true,
              customerAddress: true,
              preferredAppointmentDate: true,
              preferredAppointmentTime: true,
              status: true,
              createdAt: true,
              payloadHash: true,
              customerUserId: true,
            },
          });
          if (!existing) throw error;
          if (existing.customerUserId !== customerUserId || existing.payloadHash !== payloadHash) {
            response.status(409).json({
              error: { code: "IDEMPOTENCY_CONFLICT", message: "This booking key was already used for different details." },
            });
            return;
          }
          data = { ...existing, status: "PENDING" };
          shouldNotifyOwner = false;
          break;
        }
      }
    }
    if (!data) {
      response.status(409).json({ error: { code: "BOOKING_REFERENCE_CONFLICT", message: "Could not generate a unique booking reference. Please try again." } });
      return;
    }
    if (shouldNotifyOwner) await notifyRepairBookingOwner(data);
    response.status(201).json({ data: toRepairBookingResponse(data), message: "Your repair booking has been received." });
  } catch (error) { next(error); }
});
app.get("/admin/repair-bookings", requireAuth, requireRoles(...adminRoles), async (request, response, next) => {
  try {
    const query = repairBookingFilterSchema.extend({
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(8),
    }).parse(request.query);
    const where = getRepairBookingWhere(query);
    const [rows, total] = await prisma.$transaction([
      prisma.repairBooking.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true, bookingReference: true, customerName: true, deviceBrand: true,
          deviceModel: true, preferredAppointmentDate: true, preferredAppointmentTime: true,
          status: true, createdAt: true,
        },
      }),
      prisma.repairBooking.count({ where }),
    ]);
    response.json({ data: rows, meta: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) } });
  } catch (error) { next(error); }
});
app.get("/admin/repair-bookings/export", requireAuth, requireRoles(...adminRoles), async (request, response, next) => {
  try {
    const query = repairBookingFilterSchema.extend({ format: z.enum(["csv", "xlsx"]).default("csv") }).parse(request.query);
    const bookings = await prisma.repairBooking.findMany({
      where: getRepairBookingWhere(query),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: MAX_REPAIR_BOOKING_EXPORT_ROWS + 1,
      select: {
        bookingReference: true, customerName: true, phoneNumber: true, deviceBrand: true,
        deviceModel: true, repairIssue: true, issueDescription: true, customerAddress: true,
        preferredAppointmentDate: true, preferredAppointmentTime: true, status: true,
        createdAt: true, updatedAt: true,
      },
    });
    if (bookings.length > MAX_REPAIR_BOOKING_EXPORT_ROWS) {
      response.status(413).json({
        error: {
          code: "EXPORT_LIMIT_EXCEEDED",
          message: `Repair booking exports are limited to ${MAX_REPAIR_BOOKING_EXPORT_ROWS} records. Add filters and try again.`,
        },
      });
      return;
    }
    const filename = `repair-requests-${new Date().toISOString().slice(0, 10)}.${query.format}`;
    if (query.format === "csv") {
      response.setHeader("Content-Type", "text/csv; charset=utf-8");
      response.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      response.send(createRepairBookingCsv(bookings));
      return;
    }
    response.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    response.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    response.send(createRepairBookingXlsx(bookings));
  } catch (error) { next(error); }
});
app.get("/admin/repair-bookings/:identifier", requireAuth, requireRoles(...adminRoles), async (request, response, next) => {
  try {
    const identifier = getParam(request, "identifier");
    const booking = await prisma.repairBooking.findFirst({
      where: { OR: [{ id: identifier }, { bookingReference: identifier }] },
      select: repairBookingAdminDetailSelect,
    });
    if (!booking) {
      response.status(404).json({ error: { code: "NOT_FOUND", message: "Repair booking not found." } });
      return;
    }
    response.json({ data: booking });
  } catch (error) { next(error); }
});
app.patch("/admin/repair-bookings/:identifier/status", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => {
  try {
    const identifier = getParam(request, "identifier");
    const input = repairBookingStatusSchema.parse(request.body);
    const outcome = await prisma.$transaction(async transaction => {
      const current = await transaction.repairBooking.findFirst({
        where: { OR: [{ id: identifier }, { bookingReference: identifier }] },
        select: { id: true, status: true, assigneeId: true },
      });
      if (!current) return { kind: "not_found" as const };
      if (input.expectedStatus && input.expectedStatus !== current.status) return { kind: "conflict" as const };
      if (!repairStatusTransitions[current.status]?.has(input.status)) return { kind: "invalid_transition" as const };
      if (input.assigneeId !== undefined && input.status !== "TECHNICIAN_ASSIGNED") {
        return { kind: "invalid_assignee" as const };
      }
      const assigneeId = input.assigneeId !== undefined ? input.assigneeId : current.assigneeId;
      if (input.status === "TECHNICIAN_ASSIGNED" && !assigneeId) {
        return { kind: "invalid_assignee" as const };
      }
      if (assigneeId && (input.assigneeId !== undefined || current.status !== "TECHNICIAN_ASSIGNED")) {
        const lockedAssignees = await transaction.$queryRaw<Array<{
          id: string;
          role: UserRole;
          is_active: boolean | number;
        }>>`
          SELECT id, role, is_active
          FROM users
          WHERE id = ${assigneeId}
          FOR UPDATE
        `;
        const assignee = lockedAssignees[0];
        if (!assignee || !Boolean(assignee.is_active) || !operationalStaffRoles.includes(assignee.role)) {
          return { kind: "invalid_assignee" as const };
        }
      }
      const updatedCount = await transaction.repairBooking.updateMany({
        where: { id: current.id, status: current.status },
        data: {
          status: input.status,
          adminNotes: input.adminNotes,
          ...(input.status === "TECHNICIAN_ASSIGNED" ? { assigneeId } : {}),
        },
      });
      if (updatedCount.count !== 1) return { kind: "conflict" as const };
      await transaction.activityLog.create({
        data: {
          userId: request.user!.id,
          action: "UPDATE_STATUS",
          entity: "REPAIR_BOOKING",
          entityId: current.id,
          metadata: {
            previousStatus: current.status,
            newStatus: input.status,
            administratorId: request.user!.id,
            timestamp: new Date().toISOString(),
            ...(input.status === "TECHNICIAN_ASSIGNED" ? { assignedTechnicianId: assigneeId } : {}),
          },
          createdAt: new Date(),
        },
      });
      return { kind: "updated" as const, id: current.id };
    });
    if (outcome.kind === "not_found") {
      response.status(404).json({ error: { code: "NOT_FOUND", message: "Repair booking not found." } });
      return;
    }
    if (outcome.kind === "conflict") {
      response.status(409).json({ error: { code: "STATUS_CONFLICT", message: "The repair booking status changed before this update. Refresh and try again." } });
      return;
    }
    if (outcome.kind === "invalid_transition") {
      response.status(400).json({ error: { code: "INVALID_STATUS_TRANSITION", message: "This booking status transition is not allowed." } });
      return;
    }
    if (outcome.kind === "invalid_assignee") {
      response.status(400).json({ error: { code: "INVALID_ASSIGNEE", message: "Choose an active STAFF, ADMIN, or FOUNDER assignee." } });
      return;
    }
    const booking = await prisma.repairBooking.findUnique({ where: { id: outcome.id }, select: repairBookingAdminDetailSelect });
    response.json({ data: booking });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      response.status(409).json({ error: { code: "STATUS_CONFLICT", message: "The repair booking status changed before this update. Refresh and try again." } });
      return;
    }
    next(error);
  }
});
app.post("/partnerships", publicMutationLimiter, async (request, response, next) => {
  try {
    const input = partnershipSchema.parse(request.body);
    const data = await prisma.partnershipEnquiry.create({ data: input, select: { id: true, createdAt: true } });
    const description = `Company: ${input.companyName}\nCity: ${input.city}\n\n${input.message}`;
    await notifyInquiryOwner(inquiryNotification(data, "Partnership", input.contactName, input.phoneNumber, input.email, description));
    response.status(201).json({ data, message: "Your partnership enquiry has been received." });
  } catch (error) { next(error); }
});

app.post("/auth/login", loginRequestLimiter, async (request, response, next) => {
  try {
    const { email, password } = loginSchema.parse(request.body);
    const user = await prisma.user.findUnique({ where: { email } });
    const passwordMatches = await verifyPassword(password, user?.passwordHash);
    if (!user || !passwordMatches) {
      loginFailureLimiter(request, response, error => {
        if (error) { next(error); return; }
        response.status(401).json({ error: { code: "INVALID_CREDENTIALS", message: "Email or password is incorrect." } });
      });
      return;
    }
    if (!user.isActive) { response.status(403).json({ error: { code: "ACCOUNT_INACTIVE", message: "This account is inactive. Contact an administrator for assistance." } }); return; }
    const outcome = await prisma.$transaction(async transaction => {
      const currentUsers = await transaction.$queryRaw<Array<{
        id: string;
        name: string;
        email: string;
        role: UserRole;
        passwordHash: string;
        isActive: boolean;
      }>>`
        SELECT id, name, email, role, password_hash AS "passwordHash", is_active AS "isActive"
        FROM users
        WHERE id = ${user.id}
        FOR UPDATE
      `;
      const currentUser = currentUsers[0];
      if (!currentUser || currentUser.passwordHash !== user.passwordHash) return { status: "invalid" as const };
      if (!currentUser.isActive) return { status: "inactive" as const };
      const authUser = {
        id: currentUser.id,
        name: currentUser.name,
        email: currentUser.email,
        role: currentUser.role,
      };
      const token = await createSessionInTransaction(authUser, transaction);
      return { status: "created" as const, authUser, token };
    });
    if (outcome.status === "invalid") {
      loginFailureLimiter(request, response, error => {
        if (error) { next(error); return; }
        response.status(401).json({ error: { code: "INVALID_CREDENTIALS", message: "Email or password is incorrect." } });
      });
      return;
    }
    if (outcome.status === "inactive") {
      response.status(403).json({ error: { code: "ACCOUNT_INACTIVE", message: "This account is inactive. Contact an administrator for assistance." } });
      return;
    }
    setSessionCookie(response, outcome.token);
    response.json({ data: outcome.authUser });
  } catch (error) { next(error); }
});
app.get("/auth/setup-status", async (_request, response, next) => {
  try {
    if (!isSetupSecretConfigured()) {
      response.json({ data: { available: false } });
      return;
    }
    const state = await prisma.initialSetupState.findUnique({ where: { id: 1 }, select: { completedAt: true } });
    const privilegedCount = await prisma.user.count({ where: { role: { in: adminRoles } } });
    response.json({ data: { available: !state?.completedAt && privilegedCount === 0 } });
  } catch (error) { next(error); }
});
app.post("/auth/setup", setupLimiter, async (request, response, next) => {
  try {
    const input = setupSchema.parse(request.body);
    if (!isSetupSecretConfigured() || !secretsMatch(input.setupSecret, config.initialSetupSecret!)) {
      response.status(403).json({ error: { code: "SETUP_NOT_AUTHORIZED", message: "Initial setup is not authorized." } });
      return;
    }
    const passwordHash = await hashPassword(input.password);
    const user = await prisma.$transaction(async transaction => {
      const state = await transaction.$queryRaw<Array<{ id: number; completed_at: Date | null }>>`SELECT id, completed_at FROM initial_setup_state WHERE id = 1 FOR UPDATE`;
      if (state.length !== 1 || state[0].completed_at) throw new SetupUnavailableError();
      const privilegedCount = await transaction.user.count({ where: { role: { in: adminRoles } } });
      if (privilegedCount > 0) throw new SetupUnavailableError();
      const created = await transaction.user.create({
        data: { name: input.name, email: input.email, passwordHash, role: UserRole.FOUNDER },
        select: { id: true, name: true, email: true, role: true },
      });
      await transaction.initialSetupState.update({ where: { id: 1 }, data: { completedAt: new Date() } });
      return created;
    }, { maxWait: 5_000 });
    response.status(201).json({ data: user, message: "Initial Founder account created. Please sign in." });
  } catch (error) {
    if (error instanceof SetupUnavailableError) {
      response.status(410).json({ error: { code: "SETUP_COMPLETED", message: "Initial setup is no longer available." } });
      return;
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      response.status(409).json({ error: { code: "EMAIL_ALREADY_REGISTERED", message: "An account with that email already exists." } });
      return;
    }
    next(error);
  }
});
app.post("/auth/register", registrationLimiter, async (request, response, next) => {
  try {
    const input = registrationSchema.parse(request.body);
    const passwordHash = await hashPassword(input.password);
    const { user, token } = await prisma.$transaction(async transaction => {
      const createdUser = await transaction.user.create({
        data: { name: input.name, email: input.email, passwordHash, role: UserRole.CUSTOMER },
        select: { id: true, name: true, email: true, role: true },
      });
      const authUser = { id: createdUser.id, name: createdUser.name, email: createdUser.email, role: createdUser.role };
      return { user: authUser, token: await createSessionInTransaction(authUser, transaction) };
    });
    setSessionCookie(response, token);
    response.status(201).json({ data: user, message: "Your customer account has been created." });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      response.status(409).json({ error: { code: "EMAIL_ALREADY_REGISTERED", message: "An account with that email already exists." } });
      return;
    }
    next(error);
  }
});
app.post("/auth/logout", requireAuth, async (request, response, next) => {
  try { await destroySession(request, response); response.status(204).send(); } catch (error) { next(error); }
});
app.get("/auth/me", requireAuth, (request, response) => response.json({ data: request.user }));
app.post("/auth/deactivate", requireAuth, async (request, response, next) => {
  try {
    const input = z.object({ password: z.string().min(10).max(200) }).parse(request.body);
    const outcome = await prisma.$transaction(async transaction => {
      const current = await transaction.user.findUnique({
        where: { id: request.user!.id },
        select: { id: true, passwordHash: true, role: true, isActive: true },
      });
      if (!current || !current.isActive) return { error: { status: 403, code: "ACCOUNT_INACTIVE", message: "This account is already inactive." } };
      if (!(await verifyPassword(input.password, current.passwordHash))) {
        return { error: { status: 401, code: "INVALID_CREDENTIALS", message: "The password is incorrect." } };
      }
      if (current.role === UserRole.FOUNDER || current.role === UserRole.ADMIN) {
        const activePrivilegedUsers = await transaction.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM users
          WHERE role IN ('FOUNDER', 'ADMIN') AND is_active = TRUE
          FOR UPDATE
        `;
        if (activePrivilegedUsers.length <= 1) {
          return { error: { status: 409, code: "LAST_ACTIVE_ADMIN", message: "At least one active Founder or Admin account must remain." } };
        }
      }
      await transaction.user.update({ where: { id: current.id }, data: { isActive: false } });
      await transaction.session.deleteMany({ where: { userId: current.id } });
      await transaction.activityLog.create({
        data: { userId: current.id, action: "DEACTIVATE", entity: "ACCOUNT", entityId: current.id },
      });
      return { error: null };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (outcome.error) {
      response.status(outcome.error.status).json({ error: { code: outcome.error.code, message: outcome.error.message } });
      return;
    }
    clearSessionCookie(response);
    response.status(204).send();
  } catch (error) { next(error); }
});

app.post("/admin/product-images", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, productImageUpload.single("image"), async (request, response, next) => {
  try {
    const file = request.file;
    if (!file) {
      response.status(400).json({ error: { code: "IMAGE_REQUIRED", message: "Select a product image to upload." } });
      return;
    }
    const detected = await fileTypeFromBuffer(file.buffer);
    const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
    if (!detected || !allowedTypes.has(detected.mime)) {
      response.status(400).json({ error: { code: "UNSUPPORTED_IMAGE", message: "Only JPG, PNG, and WebP images are supported." } });
      return;
    }
    const dimensions = imageSize(file.buffer);
    if (!dimensions.width || !dimensions.height || dimensions.width < 200 || dimensions.height < 200 || dimensions.width > 10000 || dimensions.height > 10000) {
      response.status(400).json({ error: { code: "INVALID_IMAGE_DIMENSIONS", message: "Image dimensions must be between 200px and 10,000px." } });
      return;
    }
    const { cloudinaryCloudName, cloudinaryApiKey, cloudinaryApiSecret } = config;
    if (cloudinaryCloudName && cloudinaryApiKey && cloudinaryApiSecret) {
      const timestamp = Math.floor(Date.now() / 1000);
      const publicId = `product-${randomUUID()}`;
      const signature = generateCloudinarySignature(publicId, timestamp, cloudinaryApiSecret);
      const form = new FormData();
      const fileBytes = file.buffer.buffer.slice(file.buffer.byteOffset, file.buffer.byteOffset + file.buffer.byteLength) as ArrayBuffer;
      form.append("file", new Blob([fileBytes], { type: detected.mime }), file.originalname);
      form.append("api_key", cloudinaryApiKey);
      form.append("timestamp", String(timestamp));
      form.append("public_id", publicId);
      form.append("folder", "mobiedoor/products");
      form.append("signature", signature);
      let cloudinaryResponse: Response;
      let cloudinaryBody: CloudinaryErrorBody;
      try {
        cloudinaryResponse = await fetch(`https://api.cloudinary.com/v1_1/${cloudinaryCloudName}/image/upload`, {
          method: "POST",
          body: form,
          signal: AbortSignal.timeout(CLOUDINARY_UPLOAD_TIMEOUT_MS),
        });
        const responseBody: unknown = await cloudinaryResponse.json();
        cloudinaryBody = isRecord(responseBody)
          ? { secure_url: responseBody.secure_url, error: responseBody.error }
          : {};
      } catch (error) {
        const timedOut = error instanceof Error && error.name === "TimeoutError";
        logger.error("Cloudinary image upload request failed", undefined, { timedOut });
        response.status(502).json({ error: {
          code: timedOut ? "IMAGE_STORAGE_TIMEOUT" : "IMAGE_STORAGE_UNAVAILABLE",
          message: timedOut ? "The image upload timed out. Please try again." : "Cloudinary could not be reached. Please try again.",
        } });
        return;
      }
      if (!cloudinaryResponse.ok || typeof cloudinaryBody.secure_url !== "string" || !isCloudinaryImageUrl(cloudinaryBody.secure_url)) {
        const diagnostics = getCloudinaryErrorDetails(cloudinaryBody, cloudinaryResponse.status);
        logger.error("Cloudinary image upload failed", undefined, diagnostics);
        response.status(502).json({ error: { code: "IMAGE_STORAGE_FAILED", message: "Cloudinary rejected the image. Check the backend configuration and try again." } });
        return;
      }
      await recordActivity(request.user!.id, "UPLOAD", "PRODUCT_IMAGE", publicId);
      response.status(201).json({ data: { url: cloudinaryBody.secure_url, width: dimensions.width, height: dimensions.height } });
      return;
    }
    if (config.isProduction) {
      response.status(503).json({ error: { code: "IMAGE_STORAGE_NOT_CONFIGURED", message: "Cloud image storage is not configured. Set the Cloudinary environment variables before uploading images." } });
      return;
    }
    response.status(503).json({ error: { code: "IMAGE_STORAGE_NOT_CONFIGURED", message: "Cloud image storage is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET on the backend before uploading images." } });
  } catch (error) {
    next(error);
  }
});

app.get("/admin/dashboard", requireAuth, requireRoles(...adminRoles, UserRole.STAFF), async (_request, response, next) => {
  try {
    const [totalProducts, publishedProducts, inventory, newContacts, newTradeIns, newPartnerships, activity] = await prisma.$transaction([
      prisma.product.count(), prisma.product.count({ where: { isPublished: true } }), prisma.product.aggregate({ _sum: { stockQuantity: true } }),
      prisma.contactEnquiry.count({ where: { status: "NEW" } }), prisma.tradeInEnquiry.count({ where: { status: "NEW" } }), prisma.partnershipEnquiry.count({ where: { status: "NEW" } }),
      prisma.activityLog.findMany({ take: 10, orderBy: { createdAt: "desc" }, include: { user: { select: { name: true, role: true } } } }),
    ]);
    let repairBookings: {
      totalRequests: number;
      pendingRequests: number;
      confirmedRequests: number;
      inProgressRepairs: number;
      completedRepairs: number;
      recentRequests: unknown[];
    } | undefined;
    if (_request.user!.role === UserRole.ADMIN || _request.user!.role === UserRole.FOUNDER) {
      try {
        const [totalRequests, pendingRequests, confirmedRequests, inProgressRepairs, completedRepairs, recentRequests] = await prisma.$transaction([
          prisma.repairBooking.count(),
          prisma.repairBooking.count({ where: { status: "PENDING" } }),
          prisma.repairBooking.count({ where: { status: "CONFIRMED" } }),
          prisma.repairBooking.count({ where: { status: "IN_PROGRESS" } }),
          prisma.repairBooking.count({ where: { status: "COMPLETED" } }),
          prisma.repairBooking.findMany({
            take: 5,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            select: {
              bookingReference: true,
              deviceBrand: true,
              deviceModel: true,
              status: true,
              preferredAppointmentDate: true,
              preferredAppointmentTime: true,
              createdAt: true,
            },
          }),
        ]);
        repairBookings = { totalRequests, pendingRequests, confirmedRequests, inProgressRepairs, completedRepairs, recentRequests };
      } catch (error) {
        if (!isMissingRepairBookingsTableError(error)) throw error;
        logger.error("Admin dashboard Repair dependency unavailable: repair_bookings table is missing", undefined, {
          prismaCode: "P2021",
          missingTable: "repair_bookings",
        });
      }
    }
    response.json({
      data: {
        totalProducts,
        publishedProducts,
        inventoryUnits: inventory._sum.stockQuantity ?? 0,
        newContacts,
        newTradeIns,
        newPartnerships,
        activity,
        ...(repairBookings ? { repairBookings } : {}),
      },
    });
  } catch (error) { next(error); }
});

app.get("/admin/products", requireAuth, requireRoles(...adminRoles, UserRole.STAFF), async (request, response, next) => {
  try {
    const search = z.string().trim().max(100).optional().parse(request.query.search);
    const products = await prisma.product.findMany({ where: search ? { OR: [{ name: { contains: search } }, { sku: { contains: search } }, { brand: { contains: search } }] } : undefined, orderBy: { updatedAt: "desc" }, select: { ...publicProductSelect, isPublished: true, createdAt: true, updatedAt: true } });
    response.json({ data: products });
  } catch (error) { next(error); }
});
app.post("/admin/products", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => {
  try {
    const input = productSchema.parse(request.body);
    const availability = input.stockQuantity === 0 ? ProductAvailability.OUT_OF_STOCK : input.stockQuantity <= 3 ? ProductAvailability.LOW_STOCK : ProductAvailability.IN_STOCK;
    const product = await prisma.product.create({ data: { ...input, specifications: input.specifications as Prisma.InputJsonValue, imageUrls: input.imageUrls as Prisma.InputJsonValue, availability }, select: publicProductSelect });
    await recordActivity(request.user!.id, "CREATE", "PRODUCT", product.id);
    response.status(201).json({ data: product });
  } catch (error) { next(error); }
});
app.patch("/admin/products/:id", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => {
  try {
    if (isRecord(request.body) && Object.hasOwn(request.body, "stockQuantity")) {
      response.status(400).json({ error: { code: "INVALID_INVENTORY", message: "Use the inventory adjustment endpoint to change stock." } });
      return;
    }
    const input = productUpdateSchema.parse(request.body);
    const productId = getParam(request, "id");
    const currentPrices = await prisma.product.findUniqueOrThrow({
      where: { id: productId },
      select: { priceInPaise: true, originalPriceInPaise: true },
    });
    const sellingPrice = input.priceInPaise ?? currentPrices.priceInPaise;
    const originalPrice = Object.hasOwn(input, "originalPriceInPaise")
      ? input.originalPriceInPaise
      : currentPrices.originalPriceInPaise;
    if (originalPrice != null && originalPrice <= sellingPrice) {
      response.status(400).json({ error: { code: "INVALID_PRODUCT_PRICES", message: "Original price must be greater than the selling price." } });
      return;
    }
    const { specifications, imageUrls, ...scalarInput } = input;
    const product = await prisma.product.update({ where: { id: productId }, data: { ...scalarInput, ...(specifications ? { specifications: specifications as Prisma.InputJsonValue } : {}), ...(imageUrls ? { imageUrls: imageUrls as Prisma.InputJsonValue } : {}) }, select: publicProductSelect });
    await recordActivity(request.user!.id, "UPDATE", "PRODUCT", product.id);
    response.json({ data: product });
  } catch (error) { next(error); }
});
app.delete("/admin/products/:id", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => {
  try {
    const productId = getParam(request, "id");
    const hasInventoryHistory = await prisma.$transaction(async transaction => {
      const adjustmentCount = await transaction.inventoryAdjustment.count({ where: { productId } });
      if (adjustmentCount > 0) return true;
      await transaction.product.delete({ where: { id: productId } });
      return false;
    });
    if (hasInventoryHistory) {
      response.status(409).json({ error: { code: "PRODUCT_HAS_INVENTORY_HISTORY", message: "Products with inventory adjustment history cannot be deleted." } });
      return;
    }
    await recordActivity(request.user!.id, "DELETE", "PRODUCT", productId);
    response.status(204).send();
  } catch (error) {
    if (isProductInventoryHistoryConstraintError(error)) {
      response.status(409).json({ error: { code: "PRODUCT_HAS_INVENTORY_HISTORY", message: "Products with inventory adjustment history cannot be deleted." } });
      return;
    }
    next(error);
  }
});
app.patch("/admin/products/:id/publish", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => {
  try { const productId = getParam(request, "id"); const isPublished = z.object({ isPublished: z.boolean() }).parse(request.body).isPublished; const product = await prisma.product.update({ where: { id: productId }, data: { isPublished }, select: publicProductSelect }); await recordActivity(request.user!.id, isPublished ? "PUBLISH" : "UNPUBLISH", "PRODUCT", product.id); response.json({ data: product }); } catch (error) { next(error); }
});
app.post("/admin/products/:id/inventory", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => {
  try {
    const input = z.object({ quantity: z.coerce.number().int().min(-100000).max(100000), reason: z.string().trim().min(3).max(255) }).parse(request.body);
    const productId = getParam(request, "id");
    const updated = await prisma.$transaction(async transaction => {
      const minimumStock = input.quantity < 0 ? -input.quantity : 0;
      const maximumStock = input.quantity > 0 ? MAX_DATABASE_STOCK_QUANTITY - input.quantity : undefined;
      const adjustment = await transaction.product.updateMany({
        where: {
          id: productId,
          stockQuantity: {
            gte: minimumStock,
            ...(maximumStock === undefined ? {} : { lte: maximumStock }),
          },
        },
        data: { stockQuantity: { increment: input.quantity } },
      });
      if (adjustment.count === 0) {
        const product = await transaction.product.findUniqueOrThrow({ where: { id: productId }, select: { stockQuantity: true } });
        return {
          errorMessage: product.stockQuantity + input.quantity < 0
            ? "Inventory cannot become negative."
            : "Inventory exceeds the maximum supported quantity.",
        };
      }

      const product = await transaction.product.findUniqueOrThrow({ where: { id: productId }, select: { stockQuantity: true } });
      const availability = product.stockQuantity === 0
        ? ProductAvailability.OUT_OF_STOCK
        : product.stockQuantity <= 3
          ? ProductAvailability.LOW_STOCK
          : ProductAvailability.IN_STOCK;
      const result = await transaction.product.update({
        where: { id: productId },
        data: { availability },
        select: publicProductSelect,
      });
      await transaction.inventoryAdjustment.create({
        data: {
          productId,
          userId: request.user!.id,
          quantity: input.quantity,
          stockQuantityAfter: result.stockQuantity,
          reason: input.reason,
        },
      });
      return { result };
    });
    if ("errorMessage" in updated) {
      response.status(400).json({ error: { code: "INVALID_INVENTORY", message: updated.errorMessage } });
      return;
    }
    await recordActivity(request.user!.id, "INVENTORY_ADJUSTMENT", "PRODUCT", updated.result.id, { quantity: input.quantity });
    response.json({ data: updated.result });
  } catch (error) { next(error); }
});

app.get("/admin/inventory/history", requireAuth, requireRoles(...adminRoles, UserRole.STAFF), async (request, response, next) => {
  try {
    const query = z.object({ productId: z.string().trim().max(100).optional() }).parse(request.query);
    const data = await prisma.inventoryAdjustment.findMany({
      where: query.productId ? { productId: query.productId } : undefined,
      take: 100,
      orderBy: { createdAt: "desc" },
      include: { product: { select: { name: true, sku: true } }, user: { select: { name: true, role: true } } },
    });
    response.json({ data });
  } catch (error) { next(error); }
});
app.delete("/admin/inventory/history/:id", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => {
  try {
    const outcome = await prisma.$transaction(async transaction => {
      const selectedAdjustment = await transaction.inventoryAdjustment.findUniqueOrThrow({
        where: { id: getParam(request, "id") },
        select: { productId: true },
      });
      await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM products WHERE id = ${selectedAdjustment.productId} FOR UPDATE
      `;
      const adjustment = await transaction.inventoryAdjustment.findUniqueOrThrow({
        where: { id: getParam(request, "id") },
        include: { product: { select: { stockQuantity: true } } },
      });
      const latest = await transaction.inventoryAdjustment.findFirst({
        where: { productId: adjustment.productId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true },
      });
      if (latest?.id !== adjustment.id) return { conflict: "Only the latest inventory adjustment can be deleted to preserve stock history." };
      if (adjustment.stockQuantityAfter === null) {
        return { conflict: "This adjustment has no stock snapshot and cannot be safely reversed." };
      }
      if (adjustment.stockQuantityAfter !== adjustment.product.stockQuantity) {
        return { conflict: "The current stock no longer matches this adjustment. Inventory history was not changed." };
      }
      const restoredStock = adjustment.product.stockQuantity - adjustment.quantity;
      if (restoredStock < 0 || restoredStock > MAX_DATABASE_STOCK_QUANTITY) {
        return { conflict: "This adjustment cannot be safely reversed. Inventory history was not changed." };
      }
      const availability = restoredStock === 0
        ? ProductAvailability.OUT_OF_STOCK
        : restoredStock <= 3
          ? ProductAvailability.LOW_STOCK
          : ProductAvailability.IN_STOCK;
      await transaction.product.update({
        where: { id: adjustment.productId },
        data: { stockQuantity: restoredStock, availability },
      });
      await transaction.inventoryAdjustment.delete({ where: { id: adjustment.id } });
      await transaction.activityLog.create({
        data: {
          userId: request.user!.id,
          action: "DELETE",
          entity: "INVENTORY_ADJUSTMENT",
          entityId: adjustment.id,
          metadata: { quantity: adjustment.quantity, restoredStock },
        },
      });
      return { conflict: null };
    });
    if (outcome.conflict) {
      response.status(409).json({ error: { code: "INVENTORY_HISTORY_NOT_SAFE_TO_DELETE", message: outcome.conflict } });
      return;
    }
    response.status(204).send();
  } catch (error) { next(error); }
});

async function enquiryList(request: express.Request, response: express.Response, next: express.NextFunction, type: "contact" | "trade" | "partnership") {
  try {
    const query = z.object({
      status: z.enum(["NEW", "IN_PROGRESS", "RESOLVED", "ARCHIVED"]).optional(),
      search: z.string().trim().max(100).optional(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(8),
    }).parse(request.query);
    const contactSort = type === "contact"
      ? z.enum(["newest", "oldest"]).default("newest").parse(request.query.sort)
      : "newest";
    const skip = (query.page - 1) * query.limit;
    const rows = type === "contact"
      ? await prisma.contactEnquiry.findMany({ where: { ...(query.status ? { status: query.status } : {}), ...(query.search ? { OR: [{ name: { contains: query.search } }, { email: { contains: query.search } }, { message: { contains: query.search } }] } : {}) }, orderBy: [{ createdAt: contactSort === "oldest" ? "asc" : "desc" }, { id: "asc" }], skip, take: query.limit })
      : type === "trade"
        ? await prisma.tradeInEnquiry.findMany({ where: { ...(query.status ? { status: query.status } : {}), ...(query.search ? { OR: [{ customerName: { contains: query.search } }, { email: { contains: query.search } }, { deviceModel: { contains: query.search } }] } : {}) }, orderBy: { createdAt: "desc" }, skip, take: query.limit })
        : await prisma.partnershipEnquiry.findMany({ where: { ...(query.status ? { status: query.status } : {}), ...(query.search ? { OR: [{ companyName: { contains: query.search } }, { contactName: { contains: query.search } }, { email: { contains: query.search } }, { message: { contains: query.search } }] } : {}) }, orderBy: { createdAt: "desc" }, skip, take: query.limit });
    const total = type === "contact"
      ? await prisma.contactEnquiry.count({ where: { ...(query.status ? { status: query.status } : {}), ...(query.search ? { OR: [{ name: { contains: query.search } }, { email: { contains: query.search } }, { message: { contains: query.search } }] } : {}) } })
      : type === "trade"
        ? await prisma.tradeInEnquiry.count({ where: { ...(query.status ? { status: query.status } : {}), ...(query.search ? { OR: [{ customerName: { contains: query.search } }, { email: { contains: query.search } }, { deviceModel: { contains: query.search } }] } : {}) } })
        : await prisma.partnershipEnquiry.count({ where: { ...(query.status ? { status: query.status } : {}), ...(query.search ? { OR: [{ companyName: { contains: query.search } }, { contactName: { contains: query.search } }, { email: { contains: query.search } }, { message: { contains: query.search } }] } : {}) } });
    response.json({ data: rows, meta: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) } });
  } catch (error) { next(error); }
}
app.get("/admin/enquiries", requireAuth, requireRoles(...adminRoles, UserRole.STAFF), (request, response, next) => enquiryList(request, response, next, "contact"));
app.get("/admin/trade-ins", requireAuth, requireRoles(...adminRoles, UserRole.STAFF), (request, response, next) => enquiryList(request, response, next, "trade"));
app.get("/admin/partnerships", requireAuth, requireRoles(...adminRoles, UserRole.STAFF), (request, response, next) => enquiryList(request, response, next, "partnership"));

async function getEnquiryExportRows(type: "contact" | "trade" | "partnership", status?: string, search?: string): Promise<EnquiryExportRow[]> {
  const statusWhere = status ? { status: status as "NEW" | "IN_PROGRESS" | "RESOLVED" | "ARCHIVED" } : {};
  if (type === "contact") {
    const rows = await prisma.contactEnquiry.findMany({
      where: { ...statusWhere, ...(search ? { OR: [{ name: { contains: search } }, { email: { contains: search } }, { message: { contains: search } }] } : {}) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: MAX_ENQUIRY_EXPORT_ROWS + 1,
    });
    return rows.map(row => ({
      ID: row.id, Category: "General contact", Name: row.name, Email: row.email, "Phone number": row.phoneNumber,
      Company: "", City: "", "Device brand": "", "Device model": "", "Device condition": "", "Purchase year": "",
      Message: row.message, "Submitted at": row.createdAt.toISOString(), Status: row.status, "Admin notes": row.adminNotes ?? "",
    }));
  }
  if (type === "trade") {
    const rows = await prisma.tradeInEnquiry.findMany({
      where: { ...statusWhere, ...(search ? { OR: [{ customerName: { contains: search } }, { email: { contains: search } }, { deviceModel: { contains: search } }] } : {}) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: MAX_ENQUIRY_EXPORT_ROWS + 1,
    });
    return rows.map(row => ({
      ID: row.id, Category: "Trade-in", Name: row.customerName, Email: row.email ?? "", "Phone number": row.phoneNumber,
      Company: "", City: row.city, "Device brand": row.deviceBrand, "Device model": row.deviceModel,
      "Device condition": row.deviceCondition, "Purchase year": row.purchaseYear ?? "", Message: row.additionalDescription ?? "",
      "Submitted at": row.createdAt.toISOString(), Status: row.status, "Admin notes": row.adminNotes ?? "",
    }));
  }
  const rows = await prisma.partnershipEnquiry.findMany({
    where: { ...statusWhere, ...(search ? { OR: [{ companyName: { contains: search } }, { contactName: { contains: search } }, { email: { contains: search } }, { message: { contains: search } }] } : {}) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MAX_ENQUIRY_EXPORT_ROWS + 1,
  });
  return rows.map(row => ({
    ID: row.id, Category: "Partnership", Name: row.contactName, Email: row.email, "Phone number": row.phoneNumber,
    Company: row.companyName, City: row.city, "Device brand": "", "Device model": "", "Device condition": "", "Purchase year": "",
    Message: row.message, "Submitted at": row.createdAt.toISOString(), Status: row.status, "Admin notes": row.adminNotes ?? "",
  }));
}

app.get("/admin/enquiries/export", requireAuth, requireRoles(...adminRoles), async (request, response, next) => {
  try {
    const query = z.object({
      queue: z.enum(["contact", "trade", "partnership"]).default("contact"),
      format: z.enum(["csv", "xlsx"]).default("csv"),
      status: z.enum(["NEW", "IN_PROGRESS", "RESOLVED", "ARCHIVED"]).optional(),
      search: z.string().trim().max(100).optional(),
    }).parse(request.query);
    const rows = await getEnquiryExportRows(query.queue, query.status, query.search);
    if (rows.length > MAX_ENQUIRY_EXPORT_ROWS) {
      response.status(413).json({
        error: {
          code: "EXPORT_LIMIT_EXCEEDED",
          message: `Enquiry exports are limited to ${MAX_ENQUIRY_EXPORT_ROWS} records. Add filters and try again.`,
        },
      });
      return;
    }
    const filename = `${query.queue}-enquiries-${new Date().toISOString().slice(0, 10)}.${query.format}`;
    if (query.format === "csv") {
      response.setHeader("Content-Type", "text/csv; charset=utf-8");
      response.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      response.send(createEnquiryCsv(rows));
      return;
    }
    response.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    response.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    response.send(createEnquiryXlsx(rows));
  } catch (error) { next(error); }
});
app.patch("/admin/enquiries/:id", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => updateEnquiry(request, response, next, "contact"));
app.patch("/admin/trade-ins/:id", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => updateEnquiry(request, response, next, "trade"));
app.patch("/admin/partnerships/:id", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => updateEnquiry(request, response, next, "partnership"));
app.delete("/admin/enquiries/bulk", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => deleteContactEnquiries(request, response, next));
app.delete("/admin/enquiries/:id", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => deleteEnquiry(request, response, next, "contact"));
app.delete("/admin/trade-ins/:id", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => deleteEnquiry(request, response, next, "trade"));
app.delete("/admin/partnerships/:id", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => deleteEnquiry(request, response, next, "partnership"));

async function updateEnquiry(request: express.Request, response: express.Response, next: express.NextFunction, type: "contact" | "trade" | "partnership") {
  try {
    const input = statusSchema.parse(request.body);
    const enquiryId = getParam(request, "id");
    const data = type === "contact" ? await prisma.contactEnquiry.update({ where: { id: enquiryId }, data: input }) : type === "trade" ? await prisma.tradeInEnquiry.update({ where: { id: enquiryId }, data: input }) : await prisma.partnershipEnquiry.update({ where: { id: enquiryId }, data: input });
    await recordActivity(request.user!.id, input.status ? "UPDATE_STATUS" : "UPDATE_NOTE", `${type.toUpperCase()}_ENQUIRY`, enquiryId, input.status ? { status: input.status } : undefined);
    response.json({ data });
  } catch (error) { next(error); }
}

async function deleteEnquiry(request: express.Request, response: express.Response, next: express.NextFunction, type: "contact" | "trade" | "partnership") {
  try {
    const id = getParam(request, "id");
    await prisma.$transaction(async transaction => {
      if (type === "contact") await transaction.contactEnquiry.delete({ where: { id } });
      else if (type === "trade") await transaction.tradeInEnquiry.delete({ where: { id } });
      else await transaction.partnershipEnquiry.delete({ where: { id } });
      await transaction.activityLog.create({
        data: { userId: request.user!.id, action: "DELETE", entity: `${type.toUpperCase()}_ENQUIRY`, entityId: id },
      });
    });
    response.status(204).send();
  } catch (error) {
    if (type === "contact") {
      handleContactEnquiryDeletionError(error, response, next);
      return;
    }
    next(error);
  }
}

class StaleContactEnquirySelectionError extends Error {}

function handleContactEnquiryDeletionError(
  error: unknown,
  response: express.Response,
  next: express.NextFunction,
) {
  if (error instanceof StaleContactEnquirySelectionError) {
    response.status(409).json({
      error: {
        code: "CONTACT_ENQUIRIES_CHANGED",
        message: "Some selected enquiries have changed. Refresh the list; no enquiries were deleted.",
      },
    });
    return;
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
    response.status(404).json({
      error: { code: "CONTACT_ENQUIRY_NOT_FOUND", message: "This enquiry is no longer available. Refresh the list and try again." },
    });
    return;
  }
  const unavailableCode = getDatabaseUnavailableCode(error);
  if (unavailableCode) {
    logger.error("Contact enquiry deletion unavailable", undefined, safeDatabaseErrorFields(error));
    response.status(503).json({
      error: { code: unavailableCode, message: "Contact enquiries are temporarily unavailable. Please try again." },
    });
    return;
  }
  next(error);
}

async function deleteContactEnquiries(request: express.Request, response: express.Response, next: express.NextFunction) {
  try {
    const input = z.object({
      ids: z.array(z.string().trim().min(1).max(64)).min(1).max(MAX_PAGE_SIZE),
    }).parse(request.body);
    const ids = [...new Set(input.ids)];
    await prisma.$transaction(async transaction => {
      const existing = await transaction.contactEnquiry.findMany({
        where: { id: { in: ids } },
        select: { id: true },
      });
      if (existing.length !== ids.length) throw new StaleContactEnquirySelectionError();

      const deleted = await transaction.contactEnquiry.deleteMany({ where: { id: { in: ids } } });
      if (deleted.count !== ids.length) throw new StaleContactEnquirySelectionError();

      await transaction.activityLog.createMany({
        data: ids.map(id => ({
          userId: request.user!.id,
          action: "DELETE",
          entity: "CONTACT_ENQUIRY",
          entityId: id,
        })),
      });
    });
    response.json({ data: { deletedCount: ids.length } });
  } catch (error) {
    handleContactEnquiryDeletionError(error, response, next);
  }
}

const staffSelect = { id: true, name: true, email: true, role: true, isActive: true, createdAt: true } as const;
const managedAccountRoles: UserRole[] = [...operationalStaffRoles, UserRole.CUSTOMER];
const privilegedRoles: UserRole[] = [UserRole.FOUNDER, UserRole.ADMIN];
app.get("/admin/staff", requireAuth, requireRoles(...adminRoles), async (request, response, next) => {
  try {
    const query = z.object({
      role: z.enum(["CUSTOMER"]).optional(),
      search: z.string().trim().max(100).optional(),
      available: z.enum(["true"]).optional(),
    }).parse(request.query);
    if (query.role === "CUSTOMER" && (!query.search || query.search.length < 2)) {
      response.status(400).json({ error: { code: "CUSTOMER_SEARCH_REQUIRED", message: "Enter at least two characters to search customer accounts." } });
      return;
    }
    const customerSearch = query.role === "CUSTOMER";
    const data = await prisma.user.findMany({
      where: customerSearch
        ? {
          role: UserRole.CUSTOMER,
          isActive: true,
          OR: [
            { name: { contains: query.search } },
            { email: { contains: query.search } },
          ],
        }
        : query.available === "true"
          ? { role: { in: operationalStaffRoles }, isActive: true }
          : { role: { in: operationalStaffRoles } },
      orderBy: { createdAt: "desc" },
      ...(customerSearch ? { take: 50 } : {}),
      select: staffSelect,
    });
    response.json({ data });
  } catch (error) { next(error); }
});
app.post("/admin/staff", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => {
  try {
    const input = staffSchema.parse(request.body);
    if (input.role === UserRole.FOUNDER && request.user!.role !== UserRole.FOUNDER) {
      response.status(403).json({ error: { code: "FOUNDER_ROLE_FORBIDDEN", message: "Only a Founder may create a Founder account." } });
      return;
    }
    if (request.user!.role === UserRole.ADMIN && input.role !== UserRole.STAFF) {
      response.status(403).json({ error: { code: "ADMIN_ROLE_ASSIGNMENT_FORBIDDEN", message: "Admins may create Staff accounts only." } });
      return;
    }
    const user = await prisma.$transaction(async transaction => {
      const created = await transaction.user.create({
        data: { name: input.name, email: normalizeEmail(input.email), role: input.role, passwordHash: await hashPassword(input.password) },
        select: staffSelect,
      });
      await transaction.activityLog.create({
        data: { userId: request.user!.id, action: "CREATE", entity: "STAFF", entityId: created.id },
      });
      return created;
    });
    response.status(201).json({ data: user });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      response.status(409).json({ error: { code: "EMAIL_ALREADY_REGISTERED", message: "An account with that email already exists." } });
      return;
    }
    next(error);
  }
});
app.patch("/admin/staff/:id", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => {
  try {
    const input = staffUpdateSchema.parse(request.body);
    if (input.role === UserRole.FOUNDER && request.user!.role !== UserRole.FOUNDER) {
      response.status(403).json({ error: { code: "FOUNDER_ROLE_FORBIDDEN", message: "Only a Founder may grant the Founder role." } });
      return;
    }
    const { password, ...rest } = input;
    const userId = getParam(request, "id");
    const passwordHash = password ? await hashPassword(password) : undefined;
    const user = await prisma.$transaction(async transaction => {
      const lockedRows = await transaction.$queryRaw<Array<{ role: UserRole; isActive: boolean | number }>>`
        SELECT role, is_active AS "isActive"
        FROM users
        WHERE id = ${userId}
        FOR UPDATE
      `;
      const current = lockedRows[0]
        ? { role: lockedRows[0].role, isActive: Boolean(lockedRows[0].isActive) }
        : null;
      if (current?.role === UserRole.FOUNDER && request.user!.role !== UserRole.FOUNDER) {
        throw new StaffManagementError(403, "FOUNDER_PROTECTED", "Founder accounts cannot be changed through staff management.");
      }
      if (!current || !managedAccountRoles.includes(current.role)) {
        throw new StaffManagementError(404, "STAFF_ACCOUNT_NOT_FOUND", "The account was not found.");
      }
      if (userId === request.user!.id && input.role !== undefined && input.role !== current.role) {
        throw new StaffManagementError(403, "SELF_ROLE_CHANGE_FORBIDDEN", "You cannot change your own role.");
      }
      if (current.role === UserRole.CUSTOMER) {
        if (!input.role || Object.keys(input).some(field => field !== "role")) {
          throw new StaffManagementError(400, "CUSTOMER_ROLE_CHANGE_REQUIRED", "Customer accounts may only be promoted by changing their role.");
        }
        if (!current.isActive) {
          throw new StaffManagementError(409, "INACTIVE_CUSTOMER_CANNOT_BE_PROMOTED", "Inactive customer accounts cannot be promoted.");
        }
        if (request.user!.role === UserRole.ADMIN && input.role !== UserRole.STAFF) {
          throw new StaffManagementError(403, "ADMIN_ROLE_ASSIGNMENT_FORBIDDEN", "Admins may promote customers to Staff only.");
        }
      } else if (request.user!.role === UserRole.ADMIN && input.role && input.role !== UserRole.STAFF && input.role !== current.role) {
        throw new StaffManagementError(403, "ADMIN_ROLE_ASSIGNMENT_FORBIDDEN", "Admins may assign Staff roles only.");
      }
      const removesLastPrivilegedAccount = privilegedRoles.includes(current.role) && current.isActive &&
        (input.isActive === false || (input.role !== undefined && !privilegedRoles.includes(input.role)));
      if (removesLastPrivilegedAccount) {
        const activePrivilegedUsers = await transaction.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM users
          WHERE role IN ('FOUNDER', 'ADMIN') AND is_active = TRUE
          FOR UPDATE
        `;
        if (activePrivilegedUsers.length <= 1) {
          throw new StaffManagementError(409, "LAST_ACTIVE_ADMIN", "At least one active Founder or Admin account must remain.");
        }
      }
      if (userId === request.user!.id && input.isActive === false) {
        throw new StaffManagementError(403, "SELF_DEACTIVATION_FORBIDDEN", "You cannot deactivate your own account.");
      }
      const updatedUser = await transaction.user.update({
        where: { id: userId },
        data: { ...rest, ...(rest.email ? { email: normalizeEmail(rest.email) } : {}), ...(passwordHash ? { passwordHash } : {}) },
        select: staffSelect,
      });
      if (passwordHash || input.isActive === false) {
        await transaction.session.deleteMany({ where: { userId } });
      }
      await transaction.activityLog.create({
        data: {
          userId: request.user!.id,
          action: "UPDATE",
          entity: updatedUser.role === UserRole.CUSTOMER ? "CUSTOMER" : "STAFF",
          entityId: updatedUser.id,
          metadata: { fields: Object.keys(input).filter(field => field !== "password") },
        },
      });
      return updatedUser;
    });
    response.json({ data: user });
  } catch (error) {
    if (error instanceof StaffManagementError) {
      response.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    next(error);
  }
});
app.delete("/admin/staff/:id", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => {
  try {
    const userId = getParam(request, "id");
    const outcome = await prisma.$transaction(async transaction => {
      const [lockedUser] = await transaction.$queryRaw<Array<{ role: UserRole; isActive: boolean | number }>>`
        SELECT role, is_active AS "isActive"
        FROM users
        WHERE id = ${userId}
        FOR UPDATE
      `;
      const user = lockedUser
        ? { role: lockedUser.role, isActive: Boolean(lockedUser.isActive) }
        : null;
      if (!user || !managedAccountRoles.includes(user.role)) return { error: { status: 404, code: "STAFF_ACCOUNT_NOT_FOUND", message: "The account was not found." } };
      if (user.role === UserRole.FOUNDER && request.user!.role !== UserRole.FOUNDER) {
        return { error: { status: 403, code: "FOUNDER_PROTECTED", message: "Only a Founder may delete a Founder account." } };
      }
      if (user.isActive && privilegedRoles.includes(user.role)) {
        const activePrivilegedUsers = await transaction.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM users
          WHERE role IN ('FOUNDER', 'ADMIN') AND is_active = TRUE
          FOR UPDATE
        `;
        if (activePrivilegedUsers.length <= 1) return { error: { status: 409, code: "LAST_ACTIVE_ADMIN", message: "At least one active Founder or Admin account must remain." } };
      }
      if (user.isActive) {
        return { error: { status: 409, code: "ACTIVE_ACCOUNT_DELETE_FORBIDDEN", message: "Active accounts cannot be deleted. Deactivate the account first." } };
      }
      const [activityCount, adjustmentCount] = await Promise.all([
        transaction.activityLog.count({ where: { userId } }),
        transaction.inventoryAdjustment.count({ where: { userId } }),
      ]);
      if (activityCount > 0 || adjustmentCount > 0) {
        return { error: { status: 409, code: "ACCOUNT_HAS_HISTORY", message: "This account has activity or inventory history and cannot be deleted." } };
      }
      await transaction.session.deleteMany({ where: { userId } });
      await transaction.user.delete({ where: { id: userId } });
      await transaction.activityLog.create({
        data: { userId: request.user!.id, action: "DELETE", entity: user.role === UserRole.CUSTOMER ? "CUSTOMER" : "STAFF", entityId: userId },
      });
      return { error: null };
    });
    if (outcome.error) {
      response.status(outcome.error.status).json({ error: { code: outcome.error.code, message: outcome.error.message } });
      return;
    }
    response.status(204).send();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
      response.status(409).json({ error: { code: "ACCOUNT_HAS_REFERENCED_DATA", message: "This account has related records and cannot be deleted. Deactivate it to preserve its history." } });
      return;
    }
    next(error);
  }
});
app.get("/admin/activity", requireAuth, requireRoles(...adminRoles, UserRole.STAFF), async (request, response, next) => {
  try {
    const query = z.object({ action: z.string().trim().max(100).optional(), userId: z.string().trim().max(100).optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional() }).parse(request.query);
    const data = await prisma.activityLog.findMany({ where: { ...(query.action ? { action: { contains: query.action } } : {}), ...(query.userId ? { userId: query.userId } : {}), ...(query.from || query.to ? { createdAt: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lte: query.to } : {}) } } : {}) }, take: 100, orderBy: { createdAt: "desc" }, include: { user: { select: { name: true, role: true } } } });
    response.json({ data });
  } catch (error) { next(error); }
});
app.delete("/admin/activity/:id", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => {
  try {
    const id = getParam(request, "id");
    await prisma.$transaction(async transaction => {
      await transaction.activityLog.delete({ where: { id } });
      await transaction.activityLog.create({
        data: { userId: request.user!.id, action: "DELETE", entity: "ACTIVITY_LOG", entityId: id },
      });
    });
    response.status(204).send();
  } catch (error) { next(error); }
});
app.get("/admin/categories", requireAuth, requireRoles(...adminRoles, UserRole.STAFF), async (_request, response, next) => { try { response.json({ data: await prisma.category.findMany({ orderBy: { name: "asc" } }) }); } catch (error) { next(error); } });
app.post("/admin/categories", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => { try { const data = await prisma.category.create({ data: categorySchema.parse(request.body) }); await recordActivity(request.user!.id, "CREATE", "CATEGORY", data.id); response.status(201).json({ data }); } catch (error) { next(error); } });
app.patch("/admin/categories/:id", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => { try { const data = await prisma.category.update({ where: { id: getParam(request, "id") }, data: categorySchema.partial().parse(request.body) }); await recordActivity(request.user!.id, "UPDATE", "CATEGORY", data.id); response.json({ data }); } catch (error) { next(error); } });
app.delete("/admin/categories/:id", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => {
  try {
    const id = getParam(request, "id");
    const outcome = await prisma.$transaction(async transaction => {
      const category = await transaction.category.findUniqueOrThrow({ where: { id }, select: { name: true } });
      const productCount = await transaction.product.count({ where: { category: category.name } });
      if (productCount > 0) return { inUse: true };
      await transaction.category.delete({ where: { id } });
      await transaction.activityLog.create({ data: { userId: request.user!.id, action: "DELETE", entity: "CATEGORY", entityId: id } });
      return { inUse: false };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (outcome.inUse) {
      response.status(409).json({ error: { code: "CATEGORY_IN_USE", message: "This category is assigned to products and cannot be deleted." } });
      return;
    }
    response.status(204).send();
  } catch (error) { next(error); }
});
app.get("/admin/settings", requireAuth, requireRoles(...adminRoles), async (_request, response, next) => { try { response.json({ data: await prisma.websiteSetting.findMany({ orderBy: { key: "asc" } }) }); } catch (error) { next(error); } });
app.put("/admin/settings/:key", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => { try { const key = getParam(request, "key"); if (!/^[a-z0-9._-]+$/.test(key)) { response.status(400).json({ error: { code: "INVALID_SETTING_KEY", message: "Invalid setting key." } }); return; } const data = await prisma.websiteSetting.upsert({ where: { key }, update: settingSchema.parse(request.body), create: { key, ...settingSchema.parse(request.body) } }); await recordActivity(request.user!.id, "UPDATE", "SETTING", key); response.json({ data }); } catch (error) { next(error); } });
app.delete("/admin/settings/:key", requireAuth, requireRoles(...adminRoles), adminMutationLimiter, async (request, response, next) => {
  try {
    const key = getParam(request, "key");
    if (!/^[a-z0-9._-]+$/.test(key)) {
      response.status(400).json({ error: { code: "INVALID_SETTING_KEY", message: "Invalid setting key." } });
      return;
    }
    await prisma.$transaction(async transaction => {
      await transaction.websiteSetting.delete({ where: { key } });
      await transaction.activityLog.create({ data: { userId: request.user!.id, action: "DELETE", entity: "SETTING", entityId: key } });
    });
    response.status(204).send();
  } catch (error) { next(error); }
});

function getParam(request: express.Request, name: string) {
  const value = request.params[name];
  return Array.isArray(value) ? value[0] : value;
}

class SetupUnavailableError extends Error {}
class StaffManagementError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

function isSetupSecretConfigured() {
  return Boolean(config.initialSetupSecret && config.initialSetupSecret.length >= 32);
}

function secretsMatch(provided: string, expected: string) {
  const providedHash = createHash("sha256").update(provided).digest();
  const expectedHash = createHash("sha256").update(expected).digest();
  return timingSafeEqual(providedHash, expectedHash);
}

function safeDatabaseErrorFields(error: unknown) {
  const fields: { errorName?: string; prismaCode?: string } = {};
  if (error instanceof Error && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(error.name)) {
    fields.errorName = error.name;
  }
  if (typeof error === "object" && error !== null) {
    const candidate = "errorCode" in error ? error.errorCode : "code" in error ? error.code : undefined;
    if (typeof candidate === "string" && /^P\d{4}$/.test(candidate)) fields.prismaCode = candidate;
  }
  return fields;
}

app.use("/sell-mobile", sellMobileRouter);

app.use((error: unknown, request: express.Request, response: express.Response, _next: express.NextFunction) => {
  const isAuthenticationRequest = request.path.startsWith("/auth/");
  if (error instanceof z.ZodError) { response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Please check the submitted details.", details: error.flatten().fieldErrors } }); return; }
  if (error instanceof multer.MulterError) {
    response.status(400).json({ error: { code: error.code === "LIMIT_FILE_SIZE" ? "IMAGE_TOO_LARGE" : "IMAGE_UPLOAD_INVALID", message: error.code === "LIMIT_FILE_SIZE" ? "Images must be 8MB or smaller." : "The image upload is invalid." } });
    return;
  }
  if (typeof error === "object" && error !== null && "statusCode" in error && (error as { statusCode?: number }).statusCode === 400) { response.status(400).json({ error: { code: "INVALID_JSON", message: "Request body must be valid JSON." } }); return; }
  if (isTransientPrismaReadError(error)) {
    logger.error(
      isAuthenticationRequest
        ? "Authentication dependency temporarily unavailable"
        : "Database dependency temporarily unavailable",
      undefined,
      safeDatabaseErrorFields(error),
    );
    response.setHeader("Cache-Control", "private, no-store");
    const message = isAuthenticationRequest
      ? "The authentication service is temporarily unavailable. Please try again shortly."
      : "The live catalogue service is temporarily unavailable. Please try again shortly.";
    response.status(503).json({ error: { code: "SERVICE_UNAVAILABLE", message } });
    return;
  }
  const databaseUnavailableCode = getDatabaseUnavailableCode(error);
  if (databaseUnavailableCode) {
    const candidateCode = typeof error === "object" && error !== null
      ? "errorCode" in error ? error.errorCode : "code" in error ? error.code : undefined
      : undefined;
    const errorCode = typeof candidateCode === "string" && /^P\d{4}$/.test(candidateCode)
      ? candidateCode
      : undefined;
    logger.error("Database dependency unavailable", undefined, {
      errorName: error instanceof Error ? error.name : undefined,
      prismaCode: errorCode,
    });
    response.status(503).json({
      error: {
        code: databaseUnavailableCode,
        message: databaseUnavailableCode === "DATABASE_SCHEMA_UNAVAILABLE"
          ? "The required database schema is not ready. Apply the approved local migrations, then retry."
          : "The database service is temporarily unavailable. Please try again shortly.",
      },
    });
    return;
  }
  if (isAuthenticationRequest) {
    logger.error("Authentication request failed", undefined, safeDatabaseErrorFields(error));
  } else {
    logger.error("Unhandled request error", error);
  }
  response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Something went wrong while processing the request." } });
});

export { app };

let server: Server | undefined;
let shuttingDown = false;

export async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(cleanupTimer);
  logger.info("Shutdown started", { signal });

  await new Promise<void>(resolve => {
    if (!server) {
      resolve();
      return;
    }
    const timeout = setTimeout(() => {
      logger.error("Shutdown timeout reached; closing remaining resources");
      resolve();
    }, 10_000);
    server.close(() => {
      clearTimeout(timeout);
      resolve();
    });
  });
  await prisma.$disconnect();
  logger.info("Shutdown complete");
}

if (process.env.NODE_ENV !== "test") {
  server = app.listen(port, () => logger.info("MobieDoor API listening", { port }));
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      void shutdown(signal).catch(error => {
        logger.error("Shutdown failed", error);
        process.exitCode = 1;
      });
    });
  }
}
