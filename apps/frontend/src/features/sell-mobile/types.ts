export type SellMobileFeatureState = {
  customerJourneyEnabled: boolean;
  numericValuationEnabled: boolean;
};

export type SellMobileBrand = {
  id: string;
  name: string;
  isActive?: boolean;
};

export type SellMobileModel = {
  id: string;
  brandId: string;
  name: string;
  isActive?: boolean;
};

export type SellMobileVariant = {
  id: string;
  modelId: string;
  ramGb: number;
  storageGb: number;
  regionCode: string;
  isActive?: boolean;
};

export type SellMobileCity = {
  id: string;
  code: string;
  name: string;
  state: string;
  isActive?: boolean;
};

export type SellMobileQuestion = {
  id: string;
  label: string;
  type: "single_select" | "boolean";
  required: boolean;
  options: Array<{ value: string; label: string }>;
};

export type SellMobileQuestionnaire = {
  id: string;
  version: number;
  status?: "DRAFT" | "PUBLISHED" | "RETIRED";
  modelId?: string | null;
  variantId?: string | null;
  definition: {
    title: string;
    description?: string;
    questions: SellMobileQuestion[];
  };
};

export type SellMobileQuote = {
  id: string;
  status: "MANUAL_ASSESSMENT_REQUIRED" | "ESTIMATE_AVAILABLE";
  estimatedResaleInPaise: number | null;
  offerLowInPaise: number | null;
  offerHighInPaise: number | null;
  manualAssessmentRequired: boolean;
  manualAssessmentReason: string | null;
  expiresAt: string | null;
  createdAt: string;
  finalInspectionOfferInPaise: number | null;
  evidenceAsOf?: string | null;
  evidenceCount?: number;
  evidencePriceLowInPaise?: number | null;
  evidencePriceHighInPaise?: number | null;
  evidenceConfidence?: number | null;
  evidenceFreshness?: {
    freshnessDays: number;
    oldestObservedAt: string;
    newestObservedAt: string;
    cutoffAt: string;
  } | null;
  evidenceSources?: string[];
  evidenceKinds?: Array<"COMPLETED_SALE" | "MOBIEDOOR_SALE">;
};

export type SellMobileRequestResult = {
  id: string;
  status: string;
  createdAt: string;
};

export type SellMobileServiceability = {
  serviceable: boolean;
  message?: string;
};

export type SellMobileServicePin = {
  id: string;
  cityId: string;
  pinCode: string;
  isServiceable: boolean;
  city?: Pick<SellMobileCity, "id" | "name" | "state">;
};

export type SellMobileInspectionEvidence = {
  id: string;
  kind: string;
  createdAt: string;
};

export type SellMobileEvidenceUploadCapability = {
  enabled: boolean;
  provider: string | null;
  maxFileSizeInBytes: number;
  acceptedTypes: string[];
  privateDelivery: boolean;
};

export type SellMobilePhoneVerification = {
  id: string;
  expiresAt: string;
  status: "PENDING";
};

export type SellMobilePhoneVerificationResult = {
  id: string;
  status: "VERIFIED";
};

export type SellMobileOffer = {
  id: string;
  revision: number;
  amountInPaise: number;
  estimatedResaleInPaise?: number;
  expiresAt: string;
  status: string;
  createdAt?: string;
};

export type SellMobileAssignmentResult = {
  id: string;
  assigneeId: string | null;
  status: string;
  updatedAt: string;
};

export type SellMobileInspectionResult = {
  id: string;
  requestId: string;
  inspectorId: string;
  actualAnswers: Record<string, string | boolean>;
  notes: string | null;
  repairCostInPaise: number;
  logisticsCostInPaise: number;
  evidence: SellMobileInspectionEvidence[];
};

export type SellMobileHandoverResult = {
  id: string;
  requestId: string;
  imeiLast4: string;
  deviceReceived: boolean;
  receivedAt: string;
};

export type SellMobilePaymentResult = {
  id: string;
  requestId: string;
  amountInPaise: number;
  method: string;
  reference: string;
  status: string;
  createdAt: string;
};

export type SellMobileRequestDetail = SellMobileRequestResult & {
  customerName: string;
  phoneNumber: string;
  email: string | null;
  city: Pick<SellMobileCity, "id" | "name" | "state">;
  pinCode: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  pickupDate: string | null;
  pickupSlot: string | null;
  device?: {
    variantId: string;
    brand: string;
    model: string;
    ramGb: number;
    storageGb: number;
    submittedAnswers?: Record<string, string | boolean>;
  };
  answers?: Record<string, string | boolean>;
  assignedTo?: { id: string; name: string } | null;
  assignee?: { id: string; name: string; role?: string } | null;
  inspection?: {
    actualAnswers: Record<string, string | boolean>;
    notes: string | null;
    repairCostInPaise: number;
    logisticsCostInPaise: number;
    evidence?: SellMobileInspectionEvidence[];
  } | null;
  statusHistory: Array<{ fromStatus: string | null; toStatus: string; createdAt: string; note?: string | null; actor?: { id: string; name: string; role?: string } }>;
  offers: SellMobileOffer[];
  payments: Array<{ status: string; amountInPaise: number; method: string; createdAt?: string }>;
  imeiMasked?: string | null;
  deviceReceived?: boolean;
};

export type SellMobileAdminRequest = SellMobileRequestResult & {
  customerName: string;
  phoneNumber: string;
  email: string | null;
  city: Pick<SellMobileCity, "id" | "name" | "state">;
  pinCode: string;
};

export type SellMobileMarketObservation = {
  id: string;
  variantId: string;
  cityId: string;
  kind: "LISTING" | "COMPLETED_SALE" | "MOBIEDOOR_PURCHASE" | "MOBIEDOOR_SALE";
  sourceName: string;
  sourceUrl?: string | null;
  transactionReference?: string | null;
  observedAt: string;
  priceInPaise: number;
  confidence: number;
  approvalStatus: "PENDING" | "APPROVED" | "REJECTED";
};

export type SellMobilePricingPolicy = {
  repairCostInPaise: number;
  logisticsCostInPaise: number;
  businessMarginBasisPoints: number;
  conditionAdjustments: Array<{ answerId: string; answerValue: string | boolean; deductionBasisPoints: number }>;
  minimumEvidenceCount: number;
  minimumConfidence: number;
  freshnessDays: number;
  approvalStatus?: "PENDING" | "APPROVED" | "REJECTED";
};

export type QuoteInput = {
  variantId: string;
  cityId: string;
  questionnaireVersionId: string;
  answers: Record<string, string | boolean>;
  defects?: string[];
};

export type SellingRequestInput = {
  quoteId: string;
  customerName: string;
  phoneNumber: string;
  email?: string;
  cityId: string;
  pinCode: string;
  addressLine1: string;
  addressLine2?: string;
  pickupDate: string;
  pickupSlot: string;
  consent: true;
};

export function sellMobileStatusLabel(status: string) {
  const labels: Record<string, string> = {
    NEW: "New",
    IN_PROGRESS: "Assigned",
    INSPECTION_PENDING: "Inspected",
    OFFERED: "Offer sent",
    ACCEPTED: "Offer accepted",
    DECLINED: "Rejected",
    PURCHASED: "Device handed over",
    COMPLETED: "Completed",
    CANCELLED: "Cancelled",
  };
  return labels[status] ?? status.replace(/_/g, " ");
}
