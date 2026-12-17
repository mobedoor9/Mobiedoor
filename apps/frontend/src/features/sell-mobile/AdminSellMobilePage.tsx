import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "../../api-client";
import { sellMobileApi } from "./api";
import { sellMobileStatusLabel } from "./types";
import type {
  SellMobileAdminRequest,
  SellMobileCity,
  SellMobileInspectionEvidence,
  SellMobileMarketObservation,
  SellMobilePricingPolicy,
  SellMobileRequestDetail,
} from "./types";
import "./sell-mobile.css";

type AdminUser = { id: string; name: string; role: "FOUNDER" | "ADMIN" | "STAFF" | "CUSTOMER" };
type Staff = { id: string; name: string; role: string; isActive: boolean };
type PanelName = "requests" | "catalog" | "pricing";

const initialQuestionnaireDefinition = {
  title: "Mobile phone condition assessment",
  description: "Please describe the device honestly. Final condition is confirmed during inspection.",
  questions: [
    { id: "display-condition", label: "Display condition", type: "single_select", required: true, options: [
      { value: "excellent", label: "Clear, no visible marks" },
      { value: "minor-marks", label: "Minor scratches or marks" },
      { value: "damaged", label: "Cracked, broken or heavily marked" },
    ] },
    { id: "touch-working", label: "Does the touchscreen work across the full display?", type: "boolean", required: true, options: [] },
    { id: "battery-health", label: "Battery health", type: "single_select", required: true, options: [
      { value: "above-85", label: "Above 85%" },
      { value: "70-85", label: "70–85%" },
      { value: "below-70", label: "Below 70%" },
      { value: "unknown", label: "I do not know" },
    ] },
    { id: "camera-flash", label: "Do the front/rear cameras and flash work?", type: "boolean", required: true, options: [] },
    { id: "speaker-microphone", label: "Do the speakers and microphones work?", type: "boolean", required: true, options: [] },
    { id: "charging-connectivity", label: "Do charging, Wi-Fi, Bluetooth and mobile connectivity work?", type: "boolean", required: true, options: [] },
    { id: "buttons-biometrics", label: "Do the buttons and available fingerprint/Face ID features work?", type: "boolean", required: true, options: [] },
    { id: "body-condition", label: "Body scratches, dents or other damage", type: "single_select", required: true, options: [
      { value: "clean", label: "No visible damage" },
      { value: "minor", label: "Minor scratches or dents" },
      { value: "major", label: "Major damage or bent body" },
    ] },
    { id: "water-damage", label: "Has the phone had water or liquid damage?", type: "boolean", required: true, options: [] },
    { id: "previous-repair", label: "Has the phone been repaired or had parts replaced?", type: "boolean", required: true, options: [] },
    { id: "charger-included", label: "Will you include a charger/accessories?", type: "boolean", required: true, options: [] },
    { id: "original-box", label: "Will you include the original box?", type: "boolean", required: true, options: [] },
  ],
};

function message(error: unknown) {
  return error instanceof Error ? error.message : "The request could not be completed.";
}

function FormError({ error }: { error: unknown }) {
  return error ? <p role="alert" className="sell-mobile-error">{message(error)}</p> : null;
}

export default function AdminSellMobilePage() {
  const queryClient = useQueryClient();
  const [panel, setPanel] = useState<PanelName>("requests");
  const [statusFilter, setStatusFilter] = useState("");
  const [requestId, setRequestId] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [inspectionAnswers, setInspectionAnswers] = useState("{}");
  const [inspectionNotes, setInspectionNotes] = useState("");
  const [repairCost, setRepairCost] = useState("0");
  const [logisticsCost, setLogisticsCost] = useState("0");
  const [inspectionFile, setInspectionFile] = useState<File | null>(null);
  const [uploadedEvidence, setUploadedEvidence] = useState<SellMobileInspectionEvidence[]>([]);
  const [offerExpiry, setOfferExpiry] = useState("");
  const [imei, setImei] = useState("");
  const [brandName, setBrandName] = useState("");
  const [modelName, setModelName] = useState("");
  const [selectedBrandId, setSelectedBrandId] = useState("");
  const [selectedModelId, setSelectedModelId] = useState("");
  const [ramGb, setRamGb] = useState("");
  const [storageGb, setStorageGb] = useState("");
  const [cityName, setCityName] = useState("");
  const [cityState, setCityState] = useState("");
  const [cityCode, setCityCode] = useState("");
  const [serviceCityId, setServiceCityId] = useState("");
  const [servicePinCode, setServicePinCode] = useState("");
  const [questionnaireVersion, setQuestionnaireVersion] = useState("1");
  const [questionnaireModelId, setQuestionnaireModelId] = useState("");
  const [questionnaireVariantId, setQuestionnaireVariantId] = useState("");
  const [questionnaireJson, setQuestionnaireJson] = useState(() => JSON.stringify(initialQuestionnaireDefinition, null, 2));
  const [observationVariantId, setObservationVariantId] = useState("");
  const [observationCityId, setObservationCityId] = useState("");
  const [observationKind, setObservationKind] = useState<SellMobileMarketObservation["kind"]>("COMPLETED_SALE");
  const [observationSource, setObservationSource] = useState("");
  const [observationUrl, setObservationUrl] = useState("");
  const [observationDate, setObservationDate] = useState("");
  const [observationPrice, setObservationPrice] = useState("");
  const [observationConfidence, setObservationConfidence] = useState("50");
  const [observationReference, setObservationReference] = useState("");
  const [pricingPolicyJson, setPricingPolicyJson] = useState("");
  const [reviewReason, setReviewReason] = useState("");
  const [formError, setFormError] = useState("");

  const user = useQuery({
    queryKey: ["sell-mobile", "admin-user"],
    queryFn: () => apiRequest<AdminUser>("/auth/me").then(result => result.data),
  });
  const isAdmin = user.data?.role === "ADMIN" || user.data?.role === "FOUNDER";
  const canWorkRequests = isAdmin || user.data?.role === "STAFF";
  const featureState = useQuery({
    queryKey: ["sell-mobile", "admin-feature-state"],
    queryFn: sellMobileApi.getAdminFeatureState,
    enabled: isAdmin,
  });
  const requests = useQuery<SellMobileAdminRequest[]>({
    queryKey: ["sell-mobile", "admin-requests", statusFilter],
    queryFn: () => sellMobileApi.getAdminRequests(statusFilter || undefined),
    enabled: canWorkRequests && panel === "requests",
  });
  const request = useQuery<SellMobileRequestDetail>({
    queryKey: ["sell-mobile", "admin-request", requestId],
    queryFn: () => sellMobileApi.getAdminRequest(requestId),
    enabled: Boolean(requestId) && canWorkRequests,
  });
  const evidenceCapability = useQuery({
    queryKey: ["sell-mobile", "evidence-upload-capability"],
    queryFn: sellMobileApi.getEvidenceUploadCapability,
    enabled: Boolean(requestId) && canWorkRequests,
  });
  const canInspectSelectedRequest = isAdmin || Boolean(request.data?.assignedTo?.id && request.data.assignedTo.id === user.data?.id);
  const staff = useQuery<Staff[]>({
    queryKey: ["sell-mobile", "admin-staff"],
    queryFn: () => apiRequest<Staff[]>("/admin/staff").then(result => result.data),
    enabled: isAdmin && panel === "requests",
  });
  const brands = useQuery({
    queryKey: ["sell-mobile", "admin-brands"],
    queryFn: sellMobileApi.getAdminBrands,
    enabled: isAdmin && panel === "catalog",
  });
  const models = useQuery({
    queryKey: ["sell-mobile", "admin-models", selectedBrandId],
    queryFn: () => sellMobileApi.getAdminModels(selectedBrandId),
    enabled: isAdmin && panel === "catalog" && Boolean(selectedBrandId),
  });
  const variants = useQuery({
    queryKey: ["sell-mobile", "admin-variants", selectedModelId],
    queryFn: () => sellMobileApi.getAdminVariants(selectedModelId),
    enabled: isAdmin && panel === "catalog" && Boolean(selectedModelId),
  });
  const cities = useQuery<SellMobileCity[]>({
    queryKey: ["sell-mobile", "admin-cities"],
    queryFn: sellMobileApi.getAdminCities,
    enabled: isAdmin && (panel === "catalog" || panel === "pricing"),
  });
  const servicePins = useQuery({
    queryKey: ["sell-mobile", "admin-service-pins", serviceCityId],
    queryFn: () => sellMobileApi.getServiceablePins(serviceCityId),
    enabled: isAdmin && panel === "catalog" && Boolean(serviceCityId),
  });
  const questionnaires = useQuery({
    queryKey: ["sell-mobile", "admin-questionnaires"],
    queryFn: sellMobileApi.getAdminQuestionnaires,
    enabled: isAdmin && panel === "catalog",
  });
  const observations = useQuery<SellMobileMarketObservation[]>({
    queryKey: ["sell-mobile", "market-observations"],
    queryFn: sellMobileApi.getMarketObservations,
    enabled: isAdmin && panel === "pricing",
  });
  const pricingPolicy = useQuery<SellMobilePricingPolicy | null>({
    queryKey: ["sell-mobile", "pricing-policy"],
    queryFn: sellMobileApi.getPricingPolicy,
    enabled: isAdmin && panel === "pricing",
  });

  const refreshRequests = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["sell-mobile", "admin-requests"] }),
      queryClient.invalidateQueries({ queryKey: ["sell-mobile", "admin-request"] }),
    ]);
  };
  const refreshCatalog = async () => {
    await queryClient.invalidateQueries({ queryKey: ["sell-mobile", "admin-brands"] });
    await queryClient.invalidateQueries({ queryKey: ["sell-mobile", "admin-models"] });
    await queryClient.invalidateQueries({ queryKey: ["sell-mobile", "admin-variants"] });
    await queryClient.invalidateQueries({ queryKey: ["sell-mobile", "admin-cities"] });
    await queryClient.invalidateQueries({ queryKey: ["sell-mobile", "admin-service-pins"] });
  };
  const featureMutation = useMutation({
    mutationFn: sellMobileApi.updateAdminFeatureState,
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["sell-mobile", "admin-feature-state"] }); },
  });
  const assignmentMutation = useMutation({
    mutationFn: () => sellMobileApi.assignRequest(requestId, assigneeId),
    onSuccess: refreshRequests,
  });
  const evidenceUploadMutation = useMutation({
    mutationFn: () => {
      if (!inspectionFile) throw new Error("Choose an inspection image first.");
      return sellMobileApi.uploadInspectionEvidence(requestId, inspectionFile);
    },
    onSuccess: result => {
      setUploadedEvidence(previous => [...previous, result]);
      setInspectionFile(null);
    },
  });
  const inspectionMutation = useMutation({
    mutationFn: () => sellMobileApi.recordInspection(requestId, {
      actualAnswers: JSON.parse(inspectionAnswers) as Record<string, string | boolean>,
      notes: inspectionNotes,
      repairCostInPaise: Math.round(Number(repairCost) * 100),
      logisticsCostInPaise: Math.round(Number(logisticsCost) * 100),
      evidence: uploadedEvidence.map(item => ({ id: item.id, kind: item.kind })),
    }),
    onSuccess: refreshRequests,
  });
  const offerMutation = useMutation({
    mutationFn: () => sellMobileApi.createFinalOffer(requestId, new Date(offerExpiry).toISOString()),
    onSuccess: refreshRequests,
  });
  const handoverMutation = useMutation({
    mutationFn: () => sellMobileApi.recordHandover(requestId, imei),
    onSuccess: async () => { setImei(""); await refreshRequests(); },
  });
  const brandMutation = useMutation({
    mutationFn: () => sellMobileApi.createBrand(brandName),
    onSuccess: async () => { setBrandName(""); await refreshCatalog(); },
  });
  const brandStatusMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => sellMobileApi.updateBrand(id, { isActive }),
    onSuccess: refreshCatalog,
  });
  const modelMutation = useMutation({
    mutationFn: () => sellMobileApi.createModel(selectedBrandId, modelName),
    onSuccess: async () => { setModelName(""); await refreshCatalog(); },
  });
  const modelStatusMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => sellMobileApi.updateModel(id, { isActive }),
    onSuccess: refreshCatalog,
  });
  const variantMutation = useMutation({
    mutationFn: () => sellMobileApi.createVariant(selectedModelId, {
      ramGb: Number(ramGb), storageGb: Number(storageGb), regionCode: "IN",
    }),
    onSuccess: async () => { setRamGb(""); setStorageGb(""); await refreshCatalog(); },
  });
  const variantStatusMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => sellMobileApi.updateVariant(id, { isActive }),
    onSuccess: refreshCatalog,
  });
  const cityMutation = useMutation({
    mutationFn: () => sellMobileApi.createCity({ name: cityName, state: cityState, code: cityCode }),
    onSuccess: async () => { setCityName(""); setCityState(""); setCityCode(""); await refreshCatalog(); },
  });
  const cityStatusMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => sellMobileApi.updateCity(id, { isActive }),
    onSuccess: refreshCatalog,
  });
  const servicePinMutation = useMutation({
    mutationFn: () => sellMobileApi.createServiceablePin({ cityId: serviceCityId, pinCode: servicePinCode, isServiceable: true }),
    onSuccess: async () => { setServicePinCode(""); await queryClient.invalidateQueries({ queryKey: ["sell-mobile", "admin-service-pins", serviceCityId] }); },
  });
  const servicePinStatusMutation = useMutation({
    mutationFn: ({ id, isServiceable }: { id: string; isServiceable: boolean }) => sellMobileApi.updateServiceablePin(id, { isServiceable }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["sell-mobile", "admin-service-pins", serviceCityId] }); },
  });
  const questionnaireMutation = useMutation({
    mutationFn: () => sellMobileApi.createQuestionnaire({
      version: Number(questionnaireVersion),
      ...(!questionnaireVariantId && questionnaireModelId ? { modelId: questionnaireModelId } : {}),
      ...(questionnaireVariantId ? { variantId: questionnaireVariantId } : {}),
      definition: JSON.parse(questionnaireJson) as { title: string; description?: string; questions: Array<{
        id: string; label: string; type: "single_select" | "boolean"; required: boolean;
        options: Array<{ value: string; label: string }>;
      }> },
    }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["sell-mobile", "admin-questionnaires"] }); },
  });
  const questionnairePublishMutation = useMutation({
    mutationFn: sellMobileApi.publishQuestionnaire,
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["sell-mobile", "admin-questionnaires"] }); },
  });
  const observationMutation = useMutation({
    mutationFn: () => sellMobileApi.createMarketObservation({
      variantId: observationVariantId,
      cityId: observationCityId,
      kind: observationKind,
      sourceName: observationSource,
      ...(observationUrl ? { sourceUrl: observationUrl } : {}),
      observedAt: new Date(observationDate).toISOString(),
      priceInPaise: Math.round(Number(observationPrice) * 100),
      confidence: Number(observationConfidence),
      ...(observationReference ? { transactionReference: observationReference } : {}),
    }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["sell-mobile", "market-observations"] }); },
  });
  const observationReviewMutation = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: "APPROVED" | "REJECTED" }) =>
      sellMobileApi.reviewMarketObservation(id, { decision, reason: reviewReason }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["sell-mobile", "market-observations"] }); },
  });
  const policyMutation = useMutation({
    mutationFn: (policy: SellMobilePricingPolicy) => sellMobileApi.savePricingPolicy(policy),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["sell-mobile", "pricing-policy"] }); },
  });
  const policyApprovalMutation = useMutation({
    mutationFn: (decision: "APPROVED" | "REJECTED") =>
      sellMobileApi.approvePricingPolicy({ decision, reason: reviewReason }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["sell-mobile", "pricing-policy"] }); },
  });

  useEffect(() => {
    if (pricingPolicy.data && !pricingPolicyJson) {
      const { repairCostInPaise, logisticsCostInPaise, businessMarginBasisPoints, conditionAdjustments, minimumEvidenceCount, minimumConfidence, freshnessDays } = pricingPolicy.data;
      setPricingPolicyJson(JSON.stringify({
        repairCostInPaise,
        logisticsCostInPaise,
        businessMarginBasisPoints,
        conditionAdjustments,
        minimumEvidenceCount,
        minimumConfidence,
        freshnessDays,
      }, null, 2));
    }
  }, [pricingPolicy.data, pricingPolicyJson]);

  function submitJson(event: FormEvent<HTMLFormElement>, action: () => void) {
    event.preventDefault();
    setFormError("");
    try {
      action();
    } catch (error) {
      setFormError(message(error));
    }
  }

  if (user.isPending) return <main className="sell-mobile"><p role="status">Checking administrator access…</p></main>;
  if (user.isError) return <main className="sell-mobile"><p role="alert">Sign in with an authorized MobieDoor account to access Sell Mobile administration. <Link to="/admin/login">Sign in</Link></p></main>;
  if (!canWorkRequests) return <main className="sell-mobile"><p role="alert">You do not have permission to manage Sell Mobile requests.</p></main>;

  return (
    <main className="sell-mobile sell-mobile-admin">
      <header className="sell-mobile-heading">
        <p className="sell-mobile-eyebrow">MobieDoor operations</p>
        <h1>Sell Mobile administration</h1>
        <p>Manage customer requests and review device evidence. Numerical estimates remain unavailable until approved evidence and pricing rules meet the configured gates.</p>
        <Link to="/admin">Back to admin dashboard</Link>
      </header>

      <nav className="sell-mobile-tabs" aria-label="Sell Mobile administration">
        <button type="button" aria-pressed={panel === "requests"} onClick={() => setPanel("requests")}>Requests</button>
        {isAdmin && <>
          <button type="button" aria-pressed={panel === "catalog"} onClick={() => setPanel("catalog")}>Device catalogue</button>
          <button type="button" aria-pressed={panel === "pricing"} onClick={() => setPanel("pricing")}>Evidence and pricing</button>
        </>}
      </nav>
      {formError && <p role="alert" className="sell-mobile-error">{formError}</p>}

      {isAdmin && <section className="sell-mobile-admin-panel">
        <h2>Feature availability</h2>
        {featureState.isPending ? <p role="status">Loading feature state…</p> : featureState.isError ?
          <p role="alert">Feature state could not be loaded. The public journey remains disabled.</p> :
          <label className="sell-mobile-consent">
            <input type="checkbox" checked={featureState.data.customerJourneyEnabled}
              onChange={event => featureMutation.mutate(event.target.checked)} disabled={featureMutation.isPending} />
            Enable customer Sell Mobile journey
          </label>}
        <p>Numeric valuation: <strong>{featureState.data?.numericValuationEnabled ? "available under the approved evidence and policy gates" : "disabled until the deployment flag and approved evidence/policy gates pass"}</strong>.</p>
        <FormError error={featureMutation.error} />
      </section>}

      {panel === "requests" && <section className="sell-mobile-admin-panel">
        <div className="sell-mobile-admin-toolbar">
          <h2>Customer requests</h2>
          <label>Status
            <select value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>
              <option value="">All statuses</option>
              {["NEW", "IN_PROGRESS", "INSPECTION_PENDING", "OFFERED", "ACCEPTED", "DECLINED", "PURCHASED", "COMPLETED", "CANCELLED"].map(status =>
                <option key={status} value={status}>{status.replace(/_/g, " ")}</option>)}
            </select>
          </label>
        </div>
        {requests.isPending && <p role="status">Loading requests…</p>}
        {requests.isError && <p role="alert">Sell Mobile requests could not be loaded.</p>}
        {!requests.isPending && requests.data?.length === 0 && <p role="status">No requests match this status.</p>}
        {requests.data?.map(item => (
          <button type="button" className="sell-mobile-history-item" key={item.id} onClick={() => {
            setRequestId(item.id);
            setUploadedEvidence([]);
            setInspectionFile(null);
          }}>
            <span>{item.customerName} · {item.city.name}, {item.city.state} · {item.pinCode}</span>
            <strong>{sellMobileStatusLabel(item.status)}</strong>
          </button>
        ))}
        {requestId && request.isPending && <p role="status">Loading request details…</p>}
        {request.isError && <p role="alert">Request details could not be loaded or are no longer available.</p>}
        {request.data && <article className="sell-mobile-request-detail">
          <h3>Request {request.data.id}</h3>
          <p><strong>{request.data.customerName}</strong> · {request.data.phoneNumber}{request.data.email ? ` · ${request.data.email}` : ""}</p>
          <p>{request.data.addressLine1}{request.data.addressLine2 ? `, ${request.data.addressLine2}` : ""}, {request.data.city.name}, {request.data.pinCode}</p>
          <p>Preferred pickup: {request.data.pickupDate} · {request.data.pickupSlot}</p>
          {request.data.device && <div>
            <h4>Submitted device and condition</h4>
            <p>{request.data.device.brand} {request.data.device.model} · {request.data.device.ramGb} GB RAM / {request.data.device.storageGb} GB</p>
            <pre className="sell-mobile-policy">{JSON.stringify(request.data.device.submittedAnswers ?? request.data.answers, null, 2)}</pre>
          </div>}
          {request.data.assignedTo && <p>Assigned to: {request.data.assignedTo.name}</p>}
          <p>Request state: <strong>{sellMobileStatusLabel(request.data.status)}</strong></p>
          <h4>Status and audit history</h4>
          <ol className="sell-mobile-timeline">
            {request.data.statusHistory.map((entry, index) => <li key={`${entry.toStatus}-${entry.createdAt}-${index}`}>
              <strong>{sellMobileStatusLabel(entry.toStatus)}</strong><time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString("en-IN")}</time>
              {entry.note && <span>{entry.note}</span>}
            </li>)}
          </ol>
          <h4>Offer revision history</h4>
          {request.data.offers.length === 0 && <p>No offer has been issued.</p>}
          {request.data.offers.map(offer => <div className="sell-mobile-evidence" key={offer.id}>
            <span>Revision {offer.revision} · ₹{(offer.amountInPaise / 100).toLocaleString("en-IN")} · {offer.status}</span>
            <span>Expires {new Date(offer.expiresAt).toLocaleString("en-IN")}</span>
          </div>)}
          {isAdmin && <><h4>Assign inspection executive</h4><form className="sell-mobile-inline-form" onSubmit={event => submitJson(event, () => assignmentMutation.mutate())}>
            <label>Executive<select value={assigneeId} onChange={event => setAssigneeId(event.target.value)} required>
              <option value="">Select staff member</option>
              {(staff.data ?? []).filter(person => person.isActive && (person.role === "STAFF" || person.role === "ADMIN")).map(person =>
                <option key={person.id} value={person.id}>{person.name} ({person.role})</option>)}
            </select></label>
            <button type="submit" className="sell-mobile-secondary-button" disabled={assignmentMutation.isPending || !assigneeId}>Assign</button>
          </form><FormError error={assignmentMutation.error} /></>}
          {canInspectSelectedRequest && <>
            <h4>Physical inspection record</h4>
            {request.data.inspection && <div>
              <p>Recorded repair cost: ₹{(request.data.inspection.repairCostInPaise / 100).toLocaleString("en-IN")} · logistics: ₹{(request.data.inspection.logisticsCostInPaise / 100).toLocaleString("en-IN")}</p>
              <p>{request.data.inspection.notes}</p>
              <pre className="sell-mobile-policy">{JSON.stringify(request.data.inspection.actualAnswers, null, 2)}</pre>
              {(request.data.inspection.evidence ?? []).map(item =>
                <a key={item.id} href={sellMobileApi.getInspectionEvidenceHref(requestId, item.id)} target="_blank" rel="noreferrer">
                  View {item.kind.replace(/_/g, " ").toLowerCase()} evidence
                </a>)}
            </div>}
            <form className="sell-mobile-inline-form" onSubmit={event => submitJson(event, () => inspectionMutation.mutate())}>
              <label>Actual condition answers (JSON)<textarea value={inspectionAnswers} onChange={event => setInspectionAnswers(event.target.value)} rows={4} required /></label>
              <label>Inspection notes<textarea value={inspectionNotes} onChange={event => setInspectionNotes(event.target.value)} rows={3} maxLength={3000} /></label>
              <div className="sell-mobile-form-grid">
                <label>Repair estimate (INR)<input type="number" min="0" step="0.01" value={repairCost} onChange={event => setRepairCost(event.target.value)} required /></label>
                <label>Logistics estimate (INR)<input type="number" min="0" step="0.01" value={logisticsCost} onChange={event => setLogisticsCost(event.target.value)} required /></label>
              </div>
              {evidenceCapability.data?.enabled
                ? <label>Inspection image<input type="file" accept={evidenceCapability.data.acceptedTypes.join(",")} onChange={event => setInspectionFile(event.target.files?.[0] ?? null)} /></label>
                : <p role="status">Private evidence storage is not configured. Image uploads and evidence viewing are disabled to protect customer and device data.</p>}
              <button type="button" className="sell-mobile-secondary-button" onClick={() => evidenceUploadMutation.mutate()}
                disabled={!evidenceCapability.data?.enabled || !inspectionFile || evidenceUploadMutation.isPending}>
                {evidenceUploadMutation.isPending ? "Uploading…" : "Upload inspection evidence"}
              </button>
              <FormError error={evidenceUploadMutation.error} />
              {uploadedEvidence.map(item => <p role="status" key={item.id}>Evidence uploaded: {item.kind} · {new Date(item.createdAt).toLocaleString("en-IN")}</p>)}
              <button type="submit" className="sell-mobile-secondary-button" disabled={inspectionMutation.isPending}>
                {inspectionMutation.isPending ? "Saving…" : "Save inspection"}
              </button>
            </form>
            <FormError error={inspectionMutation.error} />
          </>}
          {isAdmin && <>
            <h4>Final offer</h4>
            <p>Offer amount is calculated by the approved deterministic policy using approved market evidence, condition, repair, logistics and margin inputs. This UI does not enter or invent a price.</p>
            <form className="sell-mobile-inline-form" onSubmit={event => submitJson(event, () => offerMutation.mutate())}>
              <label>Offer expiry<input type="datetime-local" value={offerExpiry} onChange={event => setOfferExpiry(event.target.value)} required /></label>
              <button type="submit" className="sell-mobile-button" disabled={offerMutation.isPending || !offerExpiry}>Calculate and send offer</button>
            </form>
            <FormError error={offerMutation.error} />
            <h4>Device handover</h4>
            <p>Only the IMEI hash and final four digits should be retained; the raw IMEI is cleared after submission.</p>
            <form className="sell-mobile-inline-form" onSubmit={event => submitJson(event, () => handoverMutation.mutate())}>
              <label>IMEI<input inputMode="numeric" value={imei} onChange={event => setImei(event.target.value.replace(/\D/g, "").slice(0, 15))} minLength={15} maxLength={15} required /></label>
              <button type="submit" className="sell-mobile-secondary-button" disabled={handoverMutation.isPending || imei.length !== 15}>Confirm device handover</button>
            </form>
            <FormError error={handoverMutation.error} />
          </>}
        </article>}
      </section>}

      {panel === "catalog" && isAdmin && <section className="sell-mobile-admin-panel">
        <h2>Device catalogue and questionnaire</h2>
        <h3>Existing brands</h3>
        {(brands.data ?? []).map(brand => <div className="sell-mobile-evidence" key={brand.id}>
          <strong>{brand.name}</strong>
          <button type="button" className="sell-mobile-secondary-button"
            onClick={() => brandStatusMutation.mutate({ id: brand.id, isActive: !brand.isActive })}>
            {brand.isActive ? "Deactivate" : "Activate"}
          </button>
        </div>)}
        <FormError error={brandStatusMutation.error} />
        <div className="sell-mobile-admin-grid">
          <form className="sell-mobile-inline-form" onSubmit={event => submitJson(event, () => brandMutation.mutate())}>
            <h3>Add brand</h3>
            <label>Brand name<input value={brandName} onChange={event => setBrandName(event.target.value)} minLength={2} maxLength={100} required /></label>
            <button className="sell-mobile-secondary-button" disabled={brandMutation.isPending}>Add brand</button><FormError error={brandMutation.error} />
          </form>
          <form className="sell-mobile-inline-form" onSubmit={event => submitJson(event, () => modelMutation.mutate())}>
            <h3>Add model</h3>
            <label>Brand<select value={selectedBrandId} onChange={event => { setSelectedBrandId(event.target.value); setSelectedModelId(""); }} required><option value="">Select brand</option>
              {(brands.data ?? []).map(brand => <option key={brand.id} value={brand.id}>{brand.name}</option>)}</select></label>
            <label>Model name<input value={modelName} onChange={event => setModelName(event.target.value)} minLength={1} maxLength={150} required /></label>
            <button className="sell-mobile-secondary-button" disabled={modelMutation.isPending || !selectedBrandId}>Add model</button><FormError error={modelMutation.error} />
          </form>
          <div className="sell-mobile-inline-form">
            <h3>Models for selected brand</h3>
            <label>Brand<select value={selectedBrandId} onChange={event => { setSelectedBrandId(event.target.value); setSelectedModelId(""); }}><option value="">Select brand</option>
              {(brands.data ?? []).map(brand => <option key={brand.id} value={brand.id}>{brand.name}</option>)}</select></label>
            {(models.data ?? []).map(model => <div className="sell-mobile-evidence" key={model.id}>
              <span>{model.name}</span>
              <button type="button" className="sell-mobile-secondary-button" onClick={() => setSelectedModelId(model.id)}>Select model</button>
              <button type="button" className="sell-mobile-secondary-button"
                onClick={() => modelStatusMutation.mutate({ id: model.id, isActive: !model.isActive })}>{model.isActive ? "Deactivate" : "Activate"}</button>
            </div>)}
            <FormError error={modelStatusMutation.error} />
          </div>
          <form className="sell-mobile-inline-form" onSubmit={event => submitJson(event, () => variantMutation.mutate())}>
            <h3>Add model variant</h3>
            <label>Model<select value={selectedModelId} onChange={event => setSelectedModelId(event.target.value)} required><option value="">Select model</option>
              {(models.data ?? []).map(model => <option key={model.id} value={model.id}>{model.name}</option>)}</select></label>
            <div className="sell-mobile-form-grid">
              <label>RAM (GB)<input type="number" min="1" value={ramGb} onChange={event => setRamGb(event.target.value)} required /></label>
              <label>Storage (GB)<input type="number" min="1" value={storageGb} onChange={event => setStorageGb(event.target.value)} required /></label>
            </div>
            <button className="sell-mobile-secondary-button" disabled={variantMutation.isPending || !selectedModelId}>Add variant</button><FormError error={variantMutation.error} />
          </form>
          <div className="sell-mobile-inline-form">
            <h3>Variants for selected model</h3>
            {(variants.data ?? []).map(variant => <div className="sell-mobile-evidence" key={variant.id}>
              <span>{variant.ramGb} GB RAM · {variant.storageGb} GB storage ({variant.regionCode})</span>
              <button type="button" className="sell-mobile-secondary-button"
                onClick={() => variantStatusMutation.mutate({ id: variant.id, isActive: !variant.isActive })}>{variant.isActive ? "Deactivate" : "Activate"}</button>
            </div>)}
            <FormError error={variantStatusMutation.error} />
          </div>
          <form className="sell-mobile-inline-form" onSubmit={event => submitJson(event, () => cityMutation.mutate())}>
            <h3>Add service city</h3>
            <label>City code<input value={cityCode} onChange={event => setCityCode(event.target.value.toUpperCase())} pattern="[A-Z][A-Z0-9_-]{1,31}" required /></label>
            <label>City<input value={cityName} onChange={event => setCityName(event.target.value)} required /></label>
            <label>State<input value={cityState} onChange={event => setCityState(event.target.value)} required /></label>
            <button className="sell-mobile-secondary-button" disabled={cityMutation.isPending}>Add city</button><FormError error={cityMutation.error} />
          </form>
          <div className="sell-mobile-inline-form">
            <h3>Service cities</h3>
            {(cities.data ?? []).map(city => <div className="sell-mobile-evidence" key={city.id}>
              <span>{city.name}, {city.state} ({city.code})</span>
              <button type="button" className="sell-mobile-secondary-button" onClick={() => {
                setServiceCityId(city.id);
                cityStatusMutation.mutate({ id: city.id, isActive: !city.isActive });
              }}>{city.isActive ? "Deactivate" : "Activate"}</button>
            </div>)}
            <FormError error={cityStatusMutation.error} />
          </div>
          <form className="sell-mobile-inline-form" onSubmit={event => submitJson(event, () => servicePinMutation.mutate())}>
            <h3>Manage pickup PIN codes</h3>
            <label>City<select value={serviceCityId} onChange={event => setServiceCityId(event.target.value)} required><option value="">Select city</option>
              {(cities.data ?? []).map(city => <option key={city.id} value={city.id}>{city.name}, {city.state}</option>)}</select></label>
            <label>PIN code<input value={servicePinCode} onChange={event => setServicePinCode(event.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" pattern="[0-9]{6}" minLength={6} maxLength={6} required /></label>
            <button className="sell-mobile-secondary-button" disabled={servicePinMutation.isPending || !serviceCityId}>Add serviceable PIN</button>
            <FormError error={servicePinMutation.error} />
            {(servicePins.data ?? []).map(pin => <div className="sell-mobile-evidence" key={pin.id}>
              <span>{pin.pinCode} · {pin.isServiceable ? "Serviceable" : "Not serviceable"}</span>
              <button type="button" className="sell-mobile-secondary-button"
                onClick={() => servicePinStatusMutation.mutate({ id: pin.id, isServiceable: !pin.isServiceable })}>
                {pin.isServiceable ? "Disable" : "Enable"}
              </button>
            </div>)}
            <FormError error={servicePinStatusMutation.error} />
          </form>
          <form className="sell-mobile-inline-form" onSubmit={event => submitJson(event, () => questionnaireMutation.mutate())}>
            <h3>Create questionnaire version</h3>
            <label>Version<input type="number" min="1" value={questionnaireVersion} onChange={event => setQuestionnaireVersion(event.target.value)} required /></label>
            <label>Scope brand<select value={selectedBrandId} onChange={event => {
              setSelectedBrandId(event.target.value);
              setSelectedModelId("");
              setQuestionnaireModelId("");
              setQuestionnaireVariantId("");
            }}><option value="">Select brand</option>
              {(brands.data ?? []).map(brand => <option key={brand.id} value={brand.id}>{brand.name}</option>)}</select></label>
            <label>Applies to model (optional)<select value={questionnaireModelId} onChange={event => {
              setQuestionnaireModelId(event.target.value);
              setQuestionnaireVariantId("");
              if (event.target.value) setSelectedModelId(event.target.value);
            }}><option value="">All models</option>
              {(models.data ?? []).map(model => <option key={model.id} value={model.id}>{model.name}</option>)}</select></label>
            <label>Applies to variant (optional)<select value={questionnaireVariantId} onChange={event => setQuestionnaireVariantId(event.target.value)} disabled={!questionnaireModelId}><option value="">All variants for model</option>
              {(variants.data ?? []).map(variant => <option key={variant.id} value={variant.id}>{variant.ramGb} GB / {variant.storageGb} GB</option>)}</select></label>
            <label>Definition (JSON)<textarea value={questionnaireJson} onChange={event => setQuestionnaireJson(event.target.value)} rows={8} placeholder='{"title":"Condition assessment","questions":[...]}' required /></label>
            <button className="sell-mobile-secondary-button" disabled={questionnaireMutation.isPending}>Save draft questionnaire</button><FormError error={questionnaireMutation.error} />
          </form>
        </div>
        <h3>Questionnaire versions</h3>
        {questionnaires.isError && <p role="alert">Questionnaire versions could not be loaded.</p>}
        {(questionnaires.data ?? []).map(questionnaire => <div className="sell-mobile-evidence" key={questionnaire.id}>
          <span>Version {questionnaire.version} · {questionnaire.status ?? "UNKNOWN"} · {questionnaire.variantId ? `variant ${questionnaire.variantId}` : questionnaire.modelId ? `model ${questionnaire.modelId}` : "all models"}</span>
          {questionnaire.status === "DRAFT" && <button type="button" className="sell-mobile-secondary-button"
            onClick={() => questionnairePublishMutation.mutate(questionnaire.id)}>Publish version</button>}
        </div>)}
        <FormError error={questionnairePublishMutation.error} />
        <p>Catalogues, cities and questionnaires are managed explicitly; no seed data or prices are created by this screen.</p>
      </section>}

      {panel === "pricing" && isAdmin && <section className="sell-mobile-admin-panel">
        <h2>Market evidence and pricing controls</h2>
        <p>Listing prices, completed transactions, and MobieDoor purchase/resale records are stored as distinct evidence types. Only sufficiently confident, approved completed-sale and MobieDoor resale evidence contributes to estimates. The submitter cannot approve their own evidence or policy.</p>
        <form className="sell-mobile-inline-form" onSubmit={event => submitJson(event, () => observationMutation.mutate())}>
          <h3>Record market observation</h3>
          <label>Variant ID<input value={observationVariantId} onChange={event => setObservationVariantId(event.target.value)} required /></label>
          <label>City<select value={observationCityId} onChange={event => setObservationCityId(event.target.value)} required><option value="">Select city</option>
            {(cities.data ?? []).map(city => <option key={city.id} value={city.id}>{city.name}, {city.state}</option>)}</select></label>
          <label>Evidence kind<select value={observationKind} onChange={event => setObservationKind(event.target.value as SellMobileMarketObservation["kind"])}>
            <option value="COMPLETED_SALE">Completed transaction</option>
            <option value="LISTING">Advertised listing</option>
            <option value="MOBIEDOOR_PURCHASE">MobieDoor purchase</option>
            <option value="MOBIEDOOR_SALE">MobieDoor resale</option>
          </select></label>
          <label>Source name<input value={observationSource} onChange={event => setObservationSource(event.target.value)} required maxLength={120} /></label>
          <label>Source URL (optional)<input type="url" value={observationUrl} onChange={event => setObservationUrl(event.target.value)} /></label>
          <label>Observed at<input type="datetime-local" value={observationDate} onChange={event => setObservationDate(event.target.value)} required /></label>
          <label>Observed price (INR)<input type="number" min="0.01" step="0.01" value={observationPrice} onChange={event => setObservationPrice(event.target.value)} required /></label>
          <label>Confidence (0–100)<input type="number" min="0" max="100" value={observationConfidence} onChange={event => setObservationConfidence(event.target.value)} required /></label>
          <label>Transaction evidence reference<input value={observationReference} onChange={event => setObservationReference(event.target.value)} maxLength={160} /></label>
          <button type="submit" className="sell-mobile-secondary-button" disabled={observationMutation.isPending}>Submit for approval</button>
          <FormError error={observationMutation.error} />
        </form>
        <h3>Observations awaiting/under review</h3>
        <label>Review reason<input value={reviewReason} onChange={event => setReviewReason(event.target.value)} minLength={5} maxLength={500} required /></label>
        {observations.isPending && <p role="status">Loading evidence…</p>}
        {observations.isError && <p role="alert">Market evidence could not be loaded.</p>}
        {(observations.data ?? []).map(item => <article className="sell-mobile-evidence" key={item.id}>
          <strong>{item.kind.replace(/_/g, " ")}</strong>
          <span>{item.sourceName} · ₹{(item.priceInPaise / 100).toLocaleString("en-IN")} · confidence {item.confidence}/100</span>
          <span>{new Date(item.observedAt).toLocaleDateString("en-IN")} · {item.approvalStatus}</span>
          {item.sourceUrl && <a href={item.sourceUrl} target="_blank" rel="noreferrer">Review source evidence</a>}
          {item.approvalStatus === "PENDING" && <div className="sell-mobile-actions">
            <button className="sell-mobile-secondary-button" type="button" disabled={reviewReason.trim().length < 5}
              onClick={() => observationReviewMutation.mutate({ id: item.id, decision: "APPROVED" })}>Approve</button>
            <button className="sell-mobile-secondary-button" type="button" disabled={reviewReason.trim().length < 5}
              onClick={() => observationReviewMutation.mutate({ id: item.id, decision: "REJECTED" })}>Reject</button>
          </div>}
        </article>)}
        <FormError error={observationReviewMutation.error} />
        <h3>Deterministic pricing policy</h3>
        <p>Policy values are stored in paise by the API. This form accepts a complete JSON policy; approval is an explicit separate action and does not override evidence freshness, count or confidence gates.</p>
        {pricingPolicy.data && <pre className="sell-mobile-policy">{JSON.stringify(pricingPolicy.data, null, 2)}</pre>}
        <form className="sell-mobile-inline-form" onSubmit={event => submitJson(event, () => {
          const parsed = JSON.parse(pricingPolicyJson || JSON.stringify(pricingPolicy.data)) as SellMobilePricingPolicy;
          policyMutation.mutate(parsed);
        })}>
          <label>Policy definition (JSON)<textarea value={pricingPolicyJson} onChange={event => setPricingPolicyJson(event.target.value)} rows={12} placeholder={pricingPolicy.data ? undefined : "No pricing policy exists yet."} required /></label>
          <button className="sell-mobile-secondary-button" disabled={policyMutation.isPending}>Save pricing policy draft</button>
          <FormError error={policyMutation.error} />
        </form>
        {isAdmin && <div className="sell-mobile-actions">
          <button className="sell-mobile-button" type="button" onClick={() => policyApprovalMutation.mutate("APPROVED")}
            disabled={policyApprovalMutation.isPending || !pricingPolicy.data || reviewReason.trim().length < 5}>Approve pricing policy</button>
          <button className="sell-mobile-secondary-button" type="button" onClick={() => policyApprovalMutation.mutate("REJECTED")}
            disabled={policyApprovalMutation.isPending || !pricingPolicy.data || reviewReason.trim().length < 5}>Reject pricing policy</button>
        </div>}
        <FormError error={policyApprovalMutation.error} />
      </section>}
    </main>
  );
}
