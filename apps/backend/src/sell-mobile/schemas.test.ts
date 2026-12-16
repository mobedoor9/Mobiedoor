import { describe, expect, it } from "vitest";
import {
  cityCreateSchema,
  inspectionSchema,
  modelSearchSchema,
  pricingPolicySchema,
  questionnaireCreateSchema,
  quoteCreateSchema,
  sellingRequestCreateSchema,
  variantCreateSchema,
} from "./schemas.js";

describe("Sell Mobile input schemas", () => {
  it("validates bounded model catalogue pagination", () => {
    expect(modelSearchSchema.parse({}).offset).toBe(0);
    expect(modelSearchSchema.parse({ search: "pixel", offset: "50", limit: "25" }))
      .toEqual({ search: "pixel", offset: 50, limit: 25 });
    expect(modelSearchSchema.safeParse({ offset: "-1" }).success).toBe(false);
    expect(modelSearchSchema.safeParse({ limit: "51" }).success).toBe(false);
    expect(modelSearchSchema.safeParse({ page: "2" }).success).toBe(false);
  });

  it("accepts exact RAM/storage variants and rejects invalid dimensions", () => {
    expect(variantCreateSchema.parse({ ramGb: 8, storageGb: 256 }).regionCode).toBe("IN");
    expect(variantCreateSchema.safeParse({ ramGb: 0, storageGb: 256 }).success).toBe(false);
    expect(variantCreateSchema.safeParse({ ramGb: 8, storageGb: 256.5 }).success).toBe(false);
  });

  it("requires a valid Indian city code and city details", () => {
    expect(cityCreateSchema.safeParse({ code: "HYD_TG", name: "Hyderabad", state: "Telangana" }).success).toBe(true);
    expect(cityCreateSchema.safeParse({ code: "hyderabad", name: "Hyderabad", state: "Telangana" }).success).toBe(false);
  });

  it("validates questionnaire versions and unique question identifiers", () => {
    const definition = {
      title: "Phone condition",
      questions: [{
        id: "screen",
        label: "Is the screen damaged?",
        type: "single_select",
        options: [{ value: "no", label: "No" }, { value: "yes", label: "Yes" }],
      }],
    };
    expect(questionnaireCreateSchema.safeParse({ version: 1, definition }).success).toBe(true);
    expect(questionnaireCreateSchema.safeParse({ version: 2, modelId: "model-1", definition }).success).toBe(true);
    expect(questionnaireCreateSchema.safeParse({ version: 3, variantId: "variant-1", definition }).success).toBe(true);
    expect(questionnaireCreateSchema.safeParse({ version: 4, modelId: "model-1", variantId: "variant-1", definition }).success).toBe(false);
    expect(questionnaireCreateSchema.safeParse({
      version: 1,
      definition: { ...definition, questions: [...definition.questions, ...definition.questions] },
    }).success).toBe(false);
  });

  it("accepts questionnaire answers separately from customer contact data", () => {
    expect(quoteCreateSchema.safeParse({
      variantId: "variant-1",
      cityId: "city-1",
      questionnaireVersionId: "questionnaire-1",
      answers: { screen: "no", powersOn: true },
    }).success).toBe(true);
    expect(quoteCreateSchema.safeParse({
      variantId: "variant-1",
      cityId: "city-1",
      questionnaireVersionId: "questionnaire-1",
      answers: { name: "Customer PII must not be part of this form" },
      phoneNumber: "9999999999",
    }).success).toBe(false);
  });

  it("requires complete pickup, consent, and serviceability data without requiring OTP", () => {
    const request = {
      quoteId: "quote-1",
      customerName: "Test Seller",
      phoneNumber: "+919999999999",

      cityId: "city-1",
      pinCode: "500001",
      addressLine1: "12 Example Road",
      pickupDate: "2026-12-01",
      pickupSlot: "MORNING",
      consent: true,
    };
    expect(sellingRequestCreateSchema.safeParse(request).success).toBe(true);
    expect(sellingRequestCreateSchema.safeParse({
      ...request,
      phoneVerificationId: "legacy-verification-1",
    }).success).toBe(true);
    expect(sellingRequestCreateSchema.safeParse({ ...request, consent: false }).success).toBe(false);
    expect(sellingRequestCreateSchema.safeParse({ ...request, pinCode: "5000" }).success).toBe(false);
    expect(sellingRequestCreateSchema.safeParse({ ...request, injected: "not allowed" }).success).toBe(false);
  });

  it("requires request-owned evidence IDs and validates deterministic policy bounds", () => {
    const inspection = {
      actualAnswers: { screen: "good" },
      repairCostInPaise: 100,
      logisticsCostInPaise: 200,
      evidence: [{ url: "https://example.com/image.jpg", kind: "SCREEN" }],
    };
    expect(inspectionSchema.safeParse(inspection).success).toBe(false);
    expect(inspectionSchema.safeParse({
      ...inspection,
      evidence: [{ id: "evidence-1", kind: "SCREEN" }],
    }).success).toBe(true);

    const policy = {
      repairCostInPaise: 100,
      logisticsCostInPaise: 200,
      businessMarginBasisPoints: 1500,
      conditionAdjustments: [{ answerId: "screen", answerValue: "damaged", deductionBasisPoints: 500 }],
      minimumEvidenceCount: 3,
      minimumConfidence: 60,
      freshnessDays: 30,
    };
    expect(pricingPolicySchema.safeParse(policy).success).toBe(true);
    expect(pricingPolicySchema.safeParse({ ...policy, freshnessDays: 0 }).success).toBe(false);
  });
});
