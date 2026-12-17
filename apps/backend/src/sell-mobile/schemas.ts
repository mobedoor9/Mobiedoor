import { z } from "zod";

const recordIdSchema = z.string().trim().min(1).max(191);

export const searchSchema = z.object({
  search: z.string().trim().max(80).optional(),
}).strict();

export const modelSearchSchema = searchSchema.extend({
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(50),
}).strict();

export const brandCreateSchema = z.object({
  name: z.string().trim().min(2).max(100),
}).strict();

export const brandUpdateSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  isActive: z.boolean().optional(),
}).strict().refine(value => Object.keys(value).length > 0, "Provide a brand field to update.");

export const modelCreateSchema = z.object({
  name: z.string().trim().min(1).max(150),
}).strict();

export const modelUpdateSchema = z.object({
  name: z.string().trim().min(1).max(150).optional(),
  isActive: z.boolean().optional(),
}).strict().refine(value => Object.keys(value).length > 0, "Provide a model field to update.");

export const variantCreateSchema = z.object({
  ramGb: z.number().int().min(1).max(1024),
  storageGb: z.number().int().min(1).max(16384),
  regionCode: z.string().trim().regex(/^[A-Z]{2,8}$/).default("IN"),
}).strict();

export const variantUpdateSchema = z.object({
  isActive: z.boolean(),
}).strict();

export const cityCreateSchema = z.object({
  code: z.string().trim().regex(/^[A-Z][A-Z0-9_-]{1,31}$/),
  name: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100),
}).strict();

export const cityUpdateSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  state: z.string().trim().min(2).max(100).optional(),
  isActive: z.boolean().optional(),
}).strict().refine(value => Object.keys(value).length > 0, "Provide a city field to update.");

export const questionnaireQuestionSchema = z.object({
  id: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,59}$/),
  label: z.string().trim().min(2).max(240),
  type: z.enum(["single_select", "boolean"]),
  required: z.boolean().default(true),
  options: z.array(z.object({
    value: z.string().trim().min(1).max(80),
    label: z.string().trim().min(1).max(120),
  }).strict()).max(20).default([]),
}).strict().superRefine((question, context) => {
  if (question.type === "single_select" && question.options.length === 0) {
    context.addIssue({ code: "custom", path: ["options"], message: "Single-select questions require at least one option." });
  }
  if (question.type === "boolean" && question.options.length > 0) {
    context.addIssue({ code: "custom", path: ["options"], message: "Boolean questions must not define options." });
  }
  if (new Set(question.options.map(option => option.value)).size !== question.options.length) {
    context.addIssue({ code: "custom", path: ["options"], message: "Option values must be unique." });
  }
});

export const questionnaireDefinitionSchema = z.object({
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional(),
  questions: z.array(questionnaireQuestionSchema).min(1).max(40),
}).strict().superRefine((definition, context) => {
  const ids = definition.questions.map(question => question.id);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: "custom", path: ["questions"], message: "Question IDs must be unique." });
  }
});

export const questionnaireCreateSchema = z.object({
  version: z.number().int().min(1).max(10000),
  modelId: recordIdSchema.optional(),
  variantId: recordIdSchema.optional(),
  definition: questionnaireDefinitionSchema,
}).strict().refine(value => !(value.modelId && value.variantId), {
  message: "Choose either a model scope or a variant scope, not both.",
  path: ["variantId"],
});

export const quoteCreateSchema = z.object({
  variantId: recordIdSchema,
  cityId: recordIdSchema,
  questionnaireVersionId: recordIdSchema,
  answers: z.record(z.string().trim().min(1).max(60), z.union([z.string().trim().max(200), z.boolean()])),
  defects: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
}).strict();

export const sellingRequestCreateSchema = z.object({
  quoteId: recordIdSchema,
  customerName: z.string().trim().min(2).max(100),
  phoneNumber: z.string().trim().regex(/^\+?[1-9]\d{6,14}$/),
  email: z.string().trim().email().max(254).optional(),
  phoneVerificationId: recordIdSchema.optional(),
  cityId: recordIdSchema,
  pinCode: z.string().trim().regex(/^\d{6}$/),
  addressLine1: z.string().trim().min(5).max(200),
  addressLine2: z.string().trim().max(200).optional(),
  pickupDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  pickupSlot: z.string().trim().min(2).max(40),
  consent: z.literal(true),
}).strict();

export const idempotencyKeySchema = z.string().trim().min(16).max(128).regex(/^[A-Za-z0-9._~-]+$/);

export const featureStateUpdateSchema = z.object({
  customerJourneyEnabled: z.boolean(),
}).strict();

export const recordIdParamSchema = z.object({
  id: recordIdSchema,
}).strict();

export const serviceabilitySchema = z.object({
  cityId: recordIdSchema,
  pinCode: z.string().trim().regex(/^\d{6}$/),
}).strict();

export const phoneVerificationCreateSchema = z.object({
  phoneNumber: z.string().trim().regex(/^\+?[1-9]\d{6,14}$/),
}).strict();

export const phoneVerificationConfirmSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/),
}).strict();

export const adminRequestListSchema = z.object({
  status: z.enum(["NEW", "IN_PROGRESS", "INSPECTION_PENDING", "OFFERED", "ACCEPTED", "DECLINED", "PURCHASED", "COMPLETED", "CANCELLED"]).optional(),
}).strict();

export const assignmentSchema = z.object({
  assigneeId: recordIdSchema.nullable(),
}).strict();

const evidenceKindSchema = z.enum(["FRONT", "BACK", "SCREEN", "IMEI_LABEL", "DAMAGE", "OTHER"]);
export const inspectionSchema = z.object({
  actualAnswers: z.record(z.string().trim().min(1).max(60), z.union([z.string().trim().max(200), z.boolean()])),
  notes: z.string().trim().max(5000).optional(),
  repairCostInPaise: z.number().int().min(0).max(2_147_483_647),
  logisticsCostInPaise: z.number().int().min(0).max(2_147_483_647),
  evidence: z.array(z.object({ id: recordIdSchema, kind: evidenceKindSchema }).strict()).max(20),
}).strict().superRefine((input, context) => {
  const keys = input.evidence.map(item => item.id);
  if (new Set(keys).size !== keys.length) {
    context.addIssue({ code: "custom", path: ["evidence"], message: "Evidence references must be unique." });
  }
});

export const offerCreateSchema = z.object({
  expiresAt: z.string().datetime({ offset: true }),
}).strict();

export const offerResponseSchema = z.object({
  decision: z.enum(["ACCEPTED", "REJECTED"]),
}).strict();

export const handoverSchema = z.object({
  imei: z.string().trim().regex(/^\d{15}$/),
  deviceReceived: z.literal(true),
}).strict();

export const paymentCreateSchema = z.object({
  amountInPaise: z.number().int().min(1).max(2_147_483_647),
  method: z.enum(["CASH", "BANK_TRANSFER", "UPI", "OTHER"]),
  reference: z.string().trim().min(3).max(160),
}).strict();

export const marketObservationCreateSchema = z.object({
  variantId: recordIdSchema,
  cityId: recordIdSchema,
  kind: z.enum(["LISTING", "COMPLETED_SALE", "MOBIEDOOR_PURCHASE", "MOBIEDOOR_SALE"]),
  sourceName: z.string().trim().min(2).max(150),
  sourceUrl: z.string().url().max(2048).refine(value => {
    try { return new URL(value).protocol === "https:"; } catch { return false; }
  }).optional(),
  observedAt: z.string().datetime({ offset: true }),
  priceInPaise: z.number().int().min(1).max(2_147_483_647),
  confidence: z.number().int().min(0).max(100),
  transactionReference: z.string().trim().min(2).max(160).optional(),
}).strict();

export const approvalSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  reason: z.string().trim().min(3).max(500),
}).strict();

export const pricingPolicySchema = z.object({
  repairCostInPaise: z.number().int().min(0).max(2_147_483_647),
  logisticsCostInPaise: z.number().int().min(0).max(2_147_483_647),
  businessMarginBasisPoints: z.number().int().min(0).max(10_000),
  conditionAdjustments: z.array(z.object({
    answerId: z.string().trim().min(1).max(60),
    answerValue: z.union([z.string().trim().min(1).max(200), z.boolean()]),
    deductionBasisPoints: z.number().int().min(0).max(10_000),
  }).strict()).max(100),
  minimumEvidenceCount: z.number().int().min(1).max(1000),
  minimumConfidence: z.number().int().min(0).max(100),
  freshnessDays: z.number().int().min(1).max(365),
}).strict().superRefine((policy, context) => {
  const keys = policy.conditionAdjustments.map(({ answerId, answerValue }) => `${answerId}\u0000${String(answerValue)}`);
  if (new Set(keys).size !== keys.length) {
    context.addIssue({ code: "custom", path: ["conditionAdjustments"], message: "Condition adjustments must be unique for each answer/value pair." });
  }
});

export const serviceabilityPinCreateSchema = z.object({
  cityId: recordIdSchema,
  pinCode: z.string().trim().regex(/^\d{6}$/),
  isActive: z.boolean().default(true),
}).strict();

export const serviceabilityPinUpdateSchema = z.object({
  isActive: z.boolean(),
}).strict();

export const serviceabilityAdminQuerySchema = z.object({
  cityId: recordIdSchema,
}).strict();

export const serviceabilityAdminCreateSchema = z.object({
  cityId: recordIdSchema,
  pinCode: z.string().trim().regex(/^\d{6}$/),
  isServiceable: z.boolean(),
}).strict();

export const serviceabilityAdminUpdateSchema = z.object({
  isServiceable: z.boolean(),
}).strict();

export type QuoteCreateInput = z.infer<typeof quoteCreateSchema>;
export type SellingRequestCreateInput = z.infer<typeof sellingRequestCreateSchema>;
export type InspectionInput = z.infer<typeof inspectionSchema>;
export type MarketObservationCreateInput = z.infer<typeof marketObservationCreateSchema>;
export type PricingPolicyInput = z.infer<typeof pricingPolicySchema>;
