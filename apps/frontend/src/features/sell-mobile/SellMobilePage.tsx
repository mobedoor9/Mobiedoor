import { useEffect, useRef, useState, type FormEvent } from "react";
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, BadgeCheck, Check, ChevronRight, ImageOff, Search, ShieldCheck, Smartphone } from "lucide-react";
import { apiRequest } from "../../api-client";
import {
  AUTH_USER_QUERY_KEY,
  resolveAuthQueryState,
} from "../../auth-reliability";
import { sellMobileApi } from "./api";
import { sellMobileErrorPresentation, sellMobileQueryRetry, sellMobileQueryRetryDelay } from "./reliability";
import type { SellMobileQuote, SellingRequestInput } from "./types";
import "./sell-mobile.css";

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "The request could not be completed.";
}

function newIdempotencyKey() {
  return globalThis.crypto.randomUUID();
}

export function filterSellMobileBrands<T extends { name: string }>(brands: T[], search: string) {
  const normalized = search.trim().toLowerCase();
  if (!normalized) return brands;
  return brands.filter(brand => brand.name.toLowerCase().includes(normalized));
}

const brandLogos: Record<string, string> = {
  Apple: "/brand-logos/apple.svg",
  Samsung: "/brand-logos/samsung.svg",
  OnePlus: "/brand-logos/oneplus.svg",
  Xiaomi: "/brand-logos/xiaomi.svg",
  OPPO: "/brand-logos/oppo.svg",
  Vivo: "/brand-logos/vivo.svg",
  Motorola: "/brand-logos/motorola.svg",
};

function BrandMark({ name }: { name: string }) {
  const [logoUnavailable, setLogoUnavailable] = useState(false);
  const logo = brandLogos[name];

  return (
    <span className={`sell-mobile-brand-logo${logo && !logoUnavailable ? "" : " has-wordmark"}`}>
      {logo && !logoUnavailable
        ? <img src={logo} alt="" onError={() => setLogoUnavailable(true)} />
        : <span aria-hidden="true">{name}</span>}
    </span>
  );
}

function manualAssessmentMessage(reason: string | null) {
  const explanations: Record<string, string> = {
    NUMERICAL_VALUATION_DISABLED: "Automatic numerical estimates are not enabled for this environment.",
    APPROVED_PRICING_POLICY_UNAVAILABLE: "An approved buying-price policy is not available for this device.",
    INSUFFICIENT_EVIDENCE: "There are not enough approved recent sales for this exact device variant and city.",
    INVALID_OR_STALE_APPROVED_EVIDENCE: "The available market evidence is stale or does not meet the approved quality threshold.",
    PRICING_RANGE_REQUIRES_REVIEW: "The evidence and buying policy need a manual review before an amount can be shown.",
    INVALID_APPROVED_PRICING_POLICY: "The approved buying-price policy needs review before an amount can be shown.",
    AUTHORIZED_EVIDENCE_UNAVAILABLE: "There is no approved market evidence for this exact device variant and city.",
  };
  return explanations[reason ?? ""] ?? "A reliable evidence-backed amount is not available, so this device needs manual assessment.";
}

export function QuoteResult({
  quote,
  brandName,
  modelName,
  variantLabel,
  cityName,
  conditionSummary,
  defects,
}: {
  quote: SellMobileQuote;
  brandName?: string;
  modelName?: string;
  variantLabel?: string;
  cityName?: string;
  conditionSummary?: string[];
  defects?: string[];
}) {
  const hasApprovedEvidence = Number.isInteger(quote.evidenceCount) && (quote.evidenceCount ?? 0) > 0 &&
    typeof quote.evidenceAsOf === "string" && Number.isFinite(Date.parse(quote.evidenceAsOf)) &&
    Number.isSafeInteger(quote.estimatedResaleInPaise) && (quote.estimatedResaleInPaise ?? 0) > 0 &&
    Number.isSafeInteger(quote.offerLowInPaise) && (quote.offerLowInPaise ?? 0) > 0 &&
    Number.isSafeInteger(quote.offerHighInPaise) && (quote.offerHighInPaise ?? 0) > 0;
  const manualRequired = quote.manualAssessmentRequired || quote.status === "MANUAL_ASSESSMENT_REQUIRED" || !hasApprovedEvidence;
  const evidenceSources = quote.evidenceSources ?? [];
  const evidenceKinds = quote.evidenceKinds ?? [];
  const resaleRange = quote.evidencePriceLowInPaise != null && quote.evidencePriceHighInPaise != null
    ? quote.evidencePriceLowInPaise === quote.evidencePriceHighInPaise
      ? formatRupees(quote.evidencePriceLowInPaise)
      : `${formatRupees(quote.evidencePriceLowInPaise)} – ${formatRupees(quote.evidencePriceHighInPaise)}`
    : null;
  const offerRange = quote.offerLowInPaise != null && quote.offerHighInPaise != null
    ? quote.offerLowInPaise === quote.offerHighInPaise
      ? formatRupees(quote.offerLowInPaise)
      : `${formatRupees(quote.offerLowInPaise)} – ${formatRupees(quote.offerHighInPaise)}`
    : null;
  return (
    <section className={`sell-mobile-result sell-mobile-valuation-card${manualRequired ? " is-manual" : " has-estimate"}`} aria-live="polite" aria-labelledby="sell-mobile-valuation-title">
      <header className="sell-mobile-valuation-heading">
        <span className="sell-mobile-result-icon">{manualRequired ? <ImageOff size={22} /> : <BadgeCheck size={22} />}</span>
        <div>
          <p className="sell-mobile-eyebrow">{manualRequired ? "Valuation status" : "Verified market estimate"}</p>
          <h2 id="sell-mobile-valuation-title">{manualRequired ? "Manual assessment required" : "Your valuation summary"}</h2>
          <p>{manualRequired
            ? manualAssessmentMessage(quote.manualAssessmentReason)
            : "Estimated from approved, recent completed-sale observations for this exact device variant and city. This is not a guaranteed offer."}</p>
        </div>
      </header>
      {(brandName || modelName) && <div className="sell-mobile-result-device">
        <span className="sell-mobile-result-device-icon"><Smartphone size={30} /></span>
        <div>
          <strong>{brandName} {modelName}</strong>
          <span>{variantLabel}{cityName ? ` · ${cityName}` : ""}</span>
        </div>
      </div>}
      <div className="sell-mobile-valuation-prices">
        <article className="sell-mobile-market-price">
          <span>Estimated resale-market value</span>
          <strong>{manualRequired ? "Not available" : resaleRange ?? "Not available"}</strong>
          {!manualRequired && quote.estimatedResaleInPaise != null &&
            <small>Evidence median: {formatRupees(quote.estimatedResaleInPaise)}</small>}
          {manualRequired && <small>Requires sufficient approved market evidence</small>}
        </article>
        <article className="sell-mobile-offer-price">
          <span>MobieDoor estimated buying offer</span>
          <strong>{manualRequired ? "Not available" : offerRange ?? "Not available"}</strong>
          <small>{manualRequired ? "Final offer follows inspection" : "Subject to physical inspection"}</small>
        </article>
      </div>
      <div className="sell-mobile-result-details">
        <div><strong>Condition</strong><span>{conditionSummary?.join(" · ") || "Answers provided during assessment"}</span></div>
        <div><strong>Selected defects</strong><span>{defects?.length ? defects.join(", ") : "None reported"}</span></div>
      </div>
      <div className="sell-mobile-evidence-summary">
        <div><span>Approved observations</span><strong>{quote.evidenceCount ?? 0}</strong></div>
        <div><span>Evidence sources</span><strong>{evidenceSources.length ? evidenceSources.join(", ") : "No approved sources"}</strong></div>
        <div><span>Last updated</span><strong>{quote.evidenceAsOf ? new Date(quote.evidenceAsOf).toLocaleString("en-IN") : "Not available"}</strong></div>
        <div><span>Average source confidence</span><strong>{quote.evidenceConfidence != null ? `${quote.evidenceConfidence}%` : "Not available"}</strong></div>
        <div><span>Evidence window</span><strong>{quote.evidenceFreshness ? `Within ${quote.evidenceFreshness.freshnessDays} days` : "Not available"}</strong></div>
        <div className="sell-mobile-evidence-types"><span>Included evidence types</span><strong>{evidenceKinds.length
          ? evidenceKinds.map(kind => kind === "COMPLETED_SALE" ? "Completed sale" : "MobieDoor completed sale").join(", ")
          : "Completed-sale evidence required; asking prices are not used"}</strong></div>
      </div>
      <div className="sell-mobile-result-footer">
        <p>{manualRequired
          ? "A manual review can assess the device without presenting an unsupported price."
          : "The midpoint is the median of approved sales; the observed range is the low-to-high span of matching sale records. The buying offer applies the approved condition, repair, logistics and margin policy."}</p>
        <a className="sell-mobile-result-next" href="#sell-mobile-request-title">
          {manualRequired ? "Request manual assessment" : "Continue to inspection request"} <ArrowRight size={16} />
        </a>
      </div>
      {quote.expiresAt && <p>This estimate expires {new Date(quote.expiresAt).toLocaleString("en-IN")}.</p>}
    </section>
  );
}

function formatRupees(amountInPaise: number) {
  return `₹${(amountInPaise / 100).toLocaleString("en-IN")}`;
}
type SellMobileAuthUser = {
  id: string;
  name: string;
  email: string;
  role: "FOUNDER" | "ADMIN" | "STAFF" | "CUSTOMER";
};

export default function SellMobilePage() {
  const [journeyStep, setJourneyStep] = useState(1);
  const [selectedDefects, setSelectedDefects] = useState<string[]>([]);
  const [brandId, setBrandId] = useState("");
  const [modelId, setModelId] = useState("");
  const [variantId, setVariantId] = useState("");
  const [cityId, setCityId] = useState("");
  const [brandSearch, setBrandSearch] = useState("");
  const [modelSearch, setModelSearch] = useState("");
  const [answers, setAnswers] = useState<Record<string, string | boolean>>({});
  const [quote, setQuote] = useState<SellMobileQuote | null>(null);
  const [requestResult, setRequestResult] = useState<{ id: string; status: string } | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [email, setEmail] = useState("");
  const [pinCode, setPinCode] = useState("");
  const [addressLine1, setAddressLine1] = useState("");
  const [addressLine2, setAddressLine2] = useState("");
  const [pickupDate, setPickupDate] = useState("");
  const [pickupSlot, setPickupSlot] = useState("");
  const [serviceabilityMessage, setServiceabilityMessage] = useState("");
  const [isServiceable, setIsServiceable] = useState(false);
  const [consent, setConsent] = useState(false);
  const requestKey = useRef<{ fingerprint: string; value: string } | null>(null);
  const authUserQuery = useQuery({
    queryKey: AUTH_USER_QUERY_KEY,
    queryFn: ({ signal }) =>
      apiRequest<SellMobileAuthUser>("/auth/me", { signal }).then(result => result.data),
    retry: false,
  });

  const authState = resolveAuthQueryState(authUserQuery);

  const isCustomerAuthenticated =
    authState.status === "authenticated" &&
    authState.user.role === "CUSTOMER";

  const featureState = useQuery({
    queryKey: ["sell-mobile", "state"],
    queryFn: ({ signal }) => sellMobileApi.getFeatureState(signal),
    retry: sellMobileQueryRetry,
    retryDelay: sellMobileQueryRetryDelay,
  });
  const enabled = featureState.data?.customerJourneyEnabled === true;
  const brands = useQuery({
    queryKey: ["sell-mobile", "brands", brandSearch],
    queryFn: ({ signal }) => sellMobileApi.getBrands(brandSearch, signal),
    enabled,
    retry: sellMobileQueryRetry,
    retryDelay: sellMobileQueryRetryDelay,
  });
  const models = useInfiniteQuery({
    queryKey: ["sell-mobile", "models", brandId, modelSearch],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => sellMobileApi.getModels(brandId, modelSearch, pageParam, 50, signal),
    getNextPageParam: (lastPage, pages) => lastPage.length === 50 ? pages.length * 50 : undefined,
    enabled: enabled && Boolean(brandId),
    retry: sellMobileQueryRetry,
    retryDelay: sellMobileQueryRetryDelay,
  });
  const variants = useQuery({
    queryKey: ["sell-mobile", "variants", modelId],
    queryFn: ({ signal }) => sellMobileApi.getVariants(modelId, signal),
    enabled: enabled && Boolean(modelId),
    retry: sellMobileQueryRetry,
    retryDelay: sellMobileQueryRetryDelay,
  });
  const cities = useQuery({
    queryKey: ["sell-mobile", "cities"],
    queryFn: ({ signal }) => sellMobileApi.getCities("", signal),
    enabled,
    retry: sellMobileQueryRetry,
    retryDelay: sellMobileQueryRetryDelay,
  });
  const questionnaire = useQuery({
    queryKey: ["sell-mobile", "questionnaire", variantId],
    queryFn: ({ signal }) => sellMobileApi.getQuestionnaire(variantId, signal),
    enabled: enabled && Boolean(variantId),
    retry: sellMobileQueryRetry,
    retryDelay: sellMobileQueryRetryDelay,
  });
  const quoteSubmissionInFlight = useRef(false);
  const quoteMutation = useMutation({
    mutationFn: sellMobileApi.createQuote,
    retry: false,
    onSuccess: (result, variables) => {
      if (variantId !== variables.variantId || cityId !== variables.cityId ||
          questionnaire.data?.id !== variables.questionnaireVersionId ||
          JSON.stringify(answers) !== JSON.stringify(variables.answers) ||
          JSON.stringify(selectedDefects) !== JSON.stringify(variables.defects ?? [])) return;
      setQuote(result);
      setRequestResult(null);
    },
    onSettled: () => {
      quoteSubmissionInFlight.current = false;
    },
  });
  const requestMutation = useMutation({
    mutationFn: ({ input, key }: { input: SellingRequestInput; key: string }) => sellMobileApi.createRequest(input, key),
    onSuccess: result => {
      setRequestResult({ id: result.id, status: result.status });
    },
  });
  const serviceabilityMutation = useMutation({
    mutationFn: sellMobileApi.checkServiceability,
    onSuccess: (result, variables) => {
      if (variables.cityId !== cityId || variables.pinCode !== pinCode) return;
      setIsServiceable(result.serviceable);
      setServiceabilityMessage(result.message ?? (result.serviceable
        ? "Pickup is available for this PIN code."
        : "Pickup is not available for this PIN code."));
    },
  });
  useEffect(() => {
    setAnswers({});
    setQuote(null);
  }, [questionnaire.data?.id]);

  function submitQuote(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!questionnaire.data || !variantId || !cityId ||
        quoteSubmissionInFlight.current || quoteMutation.isPending) return;
    quoteSubmissionInFlight.current = true;
    quoteMutation.mutate({
      variantId,
      cityId,
      questionnaireVersionId: questionnaire.data.id,
      answers,
      defects: selectedDefects,
    });
  }

  function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isCustomerAuthenticated || !quote || !consent || !isServiceable) return;
    const input: SellingRequestInput = {
      quoteId: quote.id,
      customerName,
      phoneNumber,
      ...(email.trim() ? { email: email.trim() } : {}),
      cityId,
      pinCode,
      addressLine1,
      ...(addressLine2.trim() ? { addressLine2: addressLine2.trim() } : {}),
      pickupDate,
      pickupSlot,
      consent: true,
    };
    const fingerprint = JSON.stringify(input);
    if (requestKey.current?.fingerprint !== fingerprint) {
      requestKey.current = { fingerprint, value: newIdempotencyKey() };
    }
    requestMutation.mutate({ input, key: requestKey.current.value });
  }

  function checkServiceability(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cityId || !/^\d{6}$/.test(pinCode)) return;
    setIsServiceable(false);
    setServiceabilityMessage("");
    serviceabilityMutation.mutate({ cityId, pinCode });
  }

  function changeBrand(value: string) {
    setBrandId(value);
    setModelId("");
    setVariantId("");
    setAnswers({});
    setQuote(null);
  }

  function changeModel(value: string) {
    setModelId(value);
    setVariantId("");
    setAnswers({});
    setQuote(null);
  }

  if (featureState.isPending) {
    return <main className="sell-mobile"><p role="status">Checking Sell Mobile availability...</p></main>;
  }
  if (featureState.isError) {
    const failure = sellMobileErrorPresentation(featureState.error);
    return (
      <main className="sell-mobile">
        <header className="sell-mobile-heading">
          <p className="sell-mobile-eyebrow">Sell with MobieDoor</p>
          <h1>Sell Mobile could not load</h1>
        </header>
        <section className="sell-mobile-panel" role="alert">
          <h2>{failure.heading}</h2>
          <p>{failure.message}</p>
          <button type="button" className="sell-mobile-button" disabled={featureState.isFetching} onClick={() => void featureState.refetch()}>
            {featureState.isFetching ? "Retrying…" : "Retry"}
          </button>
        </section>
      </main>
    );
  }
  if (!enabled) {
    return (
      <main className="sell-mobile">
        <header className="sell-mobile-heading">
          <p className="sell-mobile-eyebrow">Sell with MobieDoor</p>
          <h1>Sell Mobile is not enabled</h1>
        </header>
        <section className="sell-mobile-panel" role="status">
          <h2>Service activation required</h2>
          <p>The Sell Mobile catalogue is not enabled for this environment. No price estimate is being shown.</p>
        </section>
      </main>
    );
  }

  const questions = questionnaire.data?.definition.questions ?? [];
  const requiredQuestionsAnswered = questions.every(question =>
    !question.required || answers[question.id] !== undefined,
  );
  const selectedBrand = (brands.data ?? []).find(brand => brand.id === brandId);
  const modelList = models.data?.pages.flatMap(page => page) ?? [];
  const selectedModel = modelList.find(model => model.id === modelId);
  const selectedVariant = (variants.data ?? []).find(variant => variant.id === variantId);
  const conditionSummary = questions.flatMap(question => {
    const answer = answers[question.id];
    if (answer === undefined) return [];
    if (typeof answer === "boolean") return [`${question.label}: ${answer ? "Yes" : "No"}`];
    const option = question.options.find(item => item.value === answer);
    return [`${question.label}: ${option?.label ?? answer}`];
  });
  const defectOptions = [
    "Broken or scratched screen",
    "Dead pixels",
    "Visible lines",
    "Screen discoloration",
    "Scratches or dents on body",
    "Missing or broken panel",
    "Camera or speaker defect",
  ];
  return (
    <main className="sell-mobile">
      <header className="sell-mobile-heading">
        <p className="sell-mobile-eyebrow">Sell with MobieDoor</p>
        <h1>Tell us about your mobile phone</h1>
        <p>We will review your device details and condition before making an offer.</p>
      </header>

      <section className="sell-mobile-journey" aria-label="Sell Mobile journey">
        <ol className="sell-mobile-progress sell-mobile-progress-cards" aria-label="Selling request progress">
          {["Brand", "Model", "Variant", "City", "Condition", "Defects", "Value"].map((label, index) => (
            <li key={label} aria-current={journeyStep === index + 1 ? "step" : undefined}>
              <span>{index + 1}</span>{label}
            </li>
          ))}
        </ol>

        {journeyStep === 1 && (
          <div className="sell-mobile-panel">
            <h2>Select Your Mobile Brand</h2>
            <p>Choose your brand to get started with selling your mobile.</p>
            <label className="sell-mobile-search"><Search size={18} /><input aria-label="Search mobile brands" placeholder="Search mobile brands" value={brandSearch} onChange={event => setBrandSearch(event.target.value)} /></label>
            <div className="sell-mobile-brand-grid">
              {(brands.data ?? []).map(brand => {
                return (
                  <button type="button" key={brand.id} data-brand={brand.name} className={`sell-mobile-brand-card${brandId === brand.id ? " is-selected" : ""}`}
                    onClick={() => { changeBrand(brand.id); setJourneyStep(2); }} aria-pressed={brandId === brand.id}>
                    <BrandMark name={brand.name} />
                    <strong>{brand.name}</strong>
                    {brandId === brand.id && <Check size={16} />}
                  </button>
                );
              })}
            </div>
            {brands.isPending && <div className="sell-mobile-skeleton-grid" aria-label="Loading brands">{Array.from({ length: 8 }, (_, index) => <span key={index} />)}</div>}
            {brands.isError && <div role="alert"><p>{sellMobileErrorPresentation(brands.error).message}</p><button type="button" className="sell-mobile-secondary-button" disabled={brands.isFetching} onClick={() => void brands.refetch()}>{brands.isFetching ? "Retrying…" : "Retry"}</button></div>}
            {brands.data?.length === 0 && (
              <div role="status">
                <p>No active brands are available in the Sell Mobile catalogue yet. Please try again later.</p>
                <button type="button" className="sell-mobile-secondary-button" disabled={brands.isFetching} onClick={() => void brands.refetch()}>
                  {brands.isFetching ? "Refreshing…" : "Refresh catalogue"}
                </button>
              </div>
            )}
          </div>
        )}

        {journeyStep === 2 && (
          <div className="sell-mobile-panel">
            <button type="button" className="sell-mobile-back" onClick={() => setJourneyStep(1)}><ArrowLeft size={16} />Change brand</button>
            <h2>Select {selectedBrand?.name ?? "your"} model</h2>
            <label className="sell-mobile-search"><Search size={18} /><input aria-label="Search models" placeholder="Search model" value={modelSearch} onChange={event => setModelSearch(event.target.value)} /></label>
            {models.isPending && <div className="sell-mobile-skeleton-grid" aria-label="Loading models">{Array.from({ length: 6 }, (_, index) => <span key={index} />)}</div>}
            <div className="sell-mobile-model-grid">
              {modelList.map(model => (
                <button type="button" key={model.id} className={`sell-mobile-model-card${modelId === model.id ? " is-selected" : ""}`}
                  onClick={() => { changeModel(model.id); setJourneyStep(3); }} aria-pressed={modelId === model.id}>
                  <span className="sell-mobile-phone-visual"><Smartphone size={42} /></span>
                  <strong>{model.name}</strong>
                  <span>{selectedBrand?.name}</span>
                  {modelId === model.id && <Check size={16} />}
                </button>
              ))}
            </div>
            {models.isError && <div role="alert"><p>{sellMobileErrorPresentation(models.error).message}</p><button type="button" className="sell-mobile-secondary-button" disabled={models.isFetching} onClick={() => void models.refetch()}>{models.isFetching ? "Retrying…" : "Retry"}</button></div>}
            {!models.isPending && !models.isError && modelList.length === 0 && <p role="status">No models match “{modelSearch}” for {selectedBrand?.name}. Try another search.</p>}
            {models.hasNextPage && <button type="button" className="sell-mobile-secondary-button" disabled={models.isFetchingNextPage} onClick={() => void models.fetchNextPage()}>{models.isFetchingNextPage ? "Loading more models…" : "Load more models"}</button>}
          </div>
        )}

        {journeyStep === 3 && (
          <div className="sell-mobile-panel">
            <button type="button" className="sell-mobile-back" onClick={() => setJourneyStep(2)}><ArrowLeft size={16} />Change model</button>
            <h2>Select storage variant</h2>
            <div className="sell-mobile-variant-layout">
              <div className="sell-mobile-device-preview"><span><Smartphone size={72} /></span><div><strong>{selectedModel?.name}</strong><small>{selectedBrand?.name}</small></div></div>
              <div className="sell-mobile-variant-grid">
                {(variants.data ?? []).map(variant => (
                  <button type="button" key={variant.id} className={`sell-mobile-variant-card${variantId === variant.id ? " is-selected" : ""}`}
                    onClick={() => { setVariantId(variant.id); setQuote(null); setJourneyStep(4); }} aria-pressed={variantId === variant.id}>
                    <strong>{variant.storageGb} GB</strong><span>{variant.ramGb} GB RAM</span>{variantId === variant.id && <Check size={16} />}
                  </button>
                ))}
              </div>
            </div>
            {variants.isPending && <p role="status">Loading available RAM and storage variants…</p>}
            {variants.isError && <div role="alert"><p>{sellMobileErrorPresentation(variants.error).message}</p><button type="button" className="sell-mobile-secondary-button" disabled={variants.isFetching} onClick={() => void variants.refetch()}>{variants.isFetching ? "Retrying…" : "Retry"}</button></div>}
            {variants.data?.length === 0 && <p role="status">No active RAM/storage variants are listed for this model yet.</p>}
          </div>
        )}

        {journeyStep === 4 && (
          <form className="sell-mobile-panel" onSubmit={event => event.preventDefault()}>
            <button type="button" className="sell-mobile-back" onClick={() => setJourneyStep(3)}><ArrowLeft size={16} />Change variant</button>
            <h2>Select your city</h2>
            <label>City
              <select value={cityId} onChange={event => { setCityId(event.target.value); setQuote(null); setIsServiceable(false); setServiceabilityMessage(""); }}>
                <option value="">Select a city</option>
                {(cities.data ?? []).map(city => <option key={city.id} value={city.id}>{city.name}, {city.state}</option>)}
              </select>
            </label>
            {cities.isPending && <p role="status">Loading available cities…</p>}
            {cities.isError && <div role="alert"><p>{sellMobileErrorPresentation(cities.error).message}</p><button type="button" className="sell-mobile-secondary-button" disabled={cities.isFetching} onClick={() => void cities.refetch()}>{cities.isFetching ? "Retrying…" : "Retry"}</button></div>}
            {variantId && cityId && (
              <div className="sell-mobile-device-preview sell-mobile-device-summary">
                <span><Smartphone size={72} /></span>
                <div><strong>{selectedModel?.name}</strong><small>{selectedBrand?.name} · {selectedVariant?.ramGb} GB RAM · {selectedVariant?.storageGb} GB</small></div>
              </div>
            )}
            <button type="button" className="sell-mobile-button" disabled={!cityId} onClick={() => setJourneyStep(5)}>Continue <ArrowRight size={16} /></button>
          </form>
        )}

        {journeyStep === 5 && (
          <form className="sell-mobile-panel" onSubmit={submitQuote}>
            <button type="button" className="sell-mobile-back" onClick={() => setJourneyStep(4)}><ArrowLeft size={16} />Change city</button>
            <h2>Device condition</h2>
            {questionnaire.isPending && variantId && <p role="status">Loading published condition questions…</p>}
            {questionnaire.isError && <div role="alert"><p>{sellMobileErrorPresentation(questionnaire.error).message}</p><button type="button" className="sell-mobile-secondary-button" disabled={questionnaire.isFetching} onClick={() => void questionnaire.refetch()}>{questionnaire.isFetching ? "Retrying…" : "Retry"}</button></div>}
            {questionnaire.data && (
              <div className="sell-mobile-questions">
                {questionnaire.data.definition.description && <p>{questionnaire.data.definition.description}</p>}
                {questions.map(question => (
                  <fieldset key={question.id} className="sell-mobile-answer-card">
                    <legend>{question.label}{question.required ? " *" : ""}</legend>
                    <div className="sell-mobile-answer-grid">
                      {(question.type === "boolean" ? [{ value: "true", label: "Yes" }, { value: "false", label: "No" }] : question.options).map(option => {
                        const value = option.value;
                        const selected = question.type === "boolean"
                          ? typeof answers[question.id] === "boolean" && String(answers[question.id]) === value
                          : answers[question.id] === value;
                        return (
                          <button type="button" key={value} className={selected ? "is-selected" : ""}
                            aria-pressed={selected}
                            onClick={() => { setAnswers(previous => ({ ...previous, [question.id]: question.type === "boolean" ? value === "true" : value })); setQuote(null); setRequestResult(null); }}>
                            {option.label}<Check size={16} />
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                ))}
              </div>
            )}
            <button type="button" className="sell-mobile-button" disabled={!questionnaire.data || !requiredQuestionsAnswered} onClick={() => setJourneyStep(6)}>Select defects <ChevronRight size={16} /></button>
          </form>
        )}

        {journeyStep === 6 && (
          <div className="sell-mobile-panel">
            <button type="button" className="sell-mobile-back" onClick={() => setJourneyStep(5)}><ArrowLeft size={16} />Back to condition</button>
            <h2>Select applicable defects</h2>
            <p>You can select more than one. If none apply, continue with no defects selected.</p>
            <div className="sell-mobile-defect-grid">
              {defectOptions.map(defect => {
                const selected = selectedDefects.includes(defect);
                return <button type="button" key={defect} className={selected ? "is-selected" : ""} aria-pressed={selected}
                  onClick={() => { setSelectedDefects(previous => selected ? previous.filter(item => item !== defect) : [...previous, defect]); setQuote(null); }}>
                  <span><ShieldCheck size={22} /></span><strong>{defect}</strong>{selected && <Check size={16} />}
                </button>;
              })}
            </div>
            <button type="button" className="sell-mobile-button" onClick={() => setJourneyStep(7)}>Review valuation <ArrowRight size={16} /></button>
          </div>
        )}

        {journeyStep === 7 && (
          <div className="sell-mobile-panel sell-mobile-value-panel">
            <button type="button" className="sell-mobile-back" onClick={() => setJourneyStep(6)}><ArrowLeft size={16} />Change defects</button>
            <h2>Check your estimated value</h2>
            {!quote && (
              <button type="button" className="sell-mobile-button" disabled={!variantId || !cityId || !questionnaire.data || !requiredQuestionsAnswered || quoteMutation.isPending}
                onClick={() => submitQuote()}>
                {quoteMutation.isPending ? "Reviewing details…" : "Check estimated value"}
              </button>
            )}
            {quoteMutation.isError && <p role="alert">{errorMessage(quoteMutation.error)}</p>}
            {quote && <QuoteResult quote={quote}
              brandName={selectedBrand?.name}
              modelName={selectedModel?.name}
              variantLabel={selectedVariant ? `${selectedVariant.ramGb} GB RAM · ${selectedVariant.storageGb} GB storage` : undefined}
              cityName={(cities.data ?? []).find(city => city.id === cityId)?.name}
              conditionSummary={conditionSummary}
              defects={selectedDefects} />}
          </div>
        )}
      </section>

      {quote && <section className="sell-mobile-form" aria-labelledby="sell-mobile-request-title">
        <fieldset>
          <legend id="sell-mobile-request-title">Your contact details</legend>
          {authState.status === "loading" && <p role="status">Checking your sign-in session...</p>}
          {authState.status === "unauthenticated" && (
            <p><Link to="/login">Sign in</Link> or <Link to="/register">Create an account</Link> to submit a selling request.</p>
          )}
          {authState.status === "unavailable" && (
            <div role="alert">
              <p>Your sign-in session could not be checked.</p>
              <button type="button" className="sell-mobile-secondary-button" onClick={() => void authUserQuery.refetch()}>
                Retry session check
              </button>
            </div>
          )}
          {authState.status === "authenticated" && !isCustomerAuthenticated && (
            <p role="alert">A customer account is required to submit a selling request. Please sign in with a customer account.</p>
          )}
          {isCustomerAuthenticated && <p role="status">You are signed in with a customer account.</p>}
          <label>Name<input value={customerName} onChange={event => setCustomerName(event.target.value)} required minLength={2} maxLength={100} /></label>
          <label>
            Mobile number
            <input type="tel" inputMode="tel" autoComplete="tel" value={phoneNumber} onChange={event => setPhoneNumber(event.target.value)} required minLength={7} maxLength={25} />
          </label>
          <label>Email (optional)<input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} maxLength={254} /></label>
        </fieldset>

        <form className="sell-mobile-form" onSubmit={checkServiceability}>
          <fieldset>
            <legend>Pickup address and availability</legend>
            <p>We will confirm the collection after checking the PIN code and arranging an inspection.</p>
            <label>Address line 1<input value={addressLine1} onChange={event => setAddressLine1(event.target.value)} autoComplete="address-line1" required minLength={5} maxLength={180} /></label>
            <label>Address line 2 (optional)<input value={addressLine2} onChange={event => setAddressLine2(event.target.value)} autoComplete="address-line2" maxLength={180} /></label>
            <label>PIN code<input value={pinCode} onChange={event => { setPinCode(event.target.value.replace(/\D/g, "").slice(0, 6)); setIsServiceable(false); setServiceabilityMessage(""); }} inputMode="numeric" autoComplete="postal-code" pattern="[0-9]{6}" minLength={6} maxLength={6} required /></label>
            <button className="sell-mobile-secondary-button" type="submit" formNoValidate disabled={!cityId || !/^\d{6}$/.test(pinCode) || serviceabilityMutation.isPending}>
              {serviceabilityMutation.isPending ? "Checking…" : "Check pickup availability"}
            </button>
            {serviceabilityMessage && <p role={isServiceable ? "status" : "alert"}>{serviceabilityMessage}</p>}
            {serviceabilityMutation.isError && <p role="alert">{errorMessage(serviceabilityMutation.error)}</p>}
            <div className="sell-mobile-form-grid">
              <label>Preferred pickup date<input type="date" value={pickupDate} onChange={event => setPickupDate(event.target.value)} min={new Date().toISOString().slice(0, 10)} required /></label>
              <label>Preferred time slot
                <select value={pickupSlot} onChange={event => setPickupSlot(event.target.value)} required>
                  <option value="">Select a time slot</option>
                  <option value="MORNING">Morning (9 am–12 pm)</option>
                  <option value="AFTERNOON">Afternoon (12 pm–4 pm)</option>
                  <option value="EVENING">Evening (4 pm–7 pm)</option>
                </select>
              </label>
            </div>
          </fieldset>
        </form>

        <form className="sell-mobile-form" onSubmit={submitRequest}>
          <fieldset>
            <legend>Submit selling request</legend>
            <p>Your request is not a purchase or a guaranteed offer. MobieDoor will review your details, inspect the device and provide a separate final offer.</p>
            <label className="sell-mobile-consent">
              <input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} required />
              I agree that MobieDoor may contact me about this selling request and arrange the requested pickup.
            </label>
          </fieldset>
          <button className="sell-mobile-button" type="submit"
            disabled={!isCustomerAuthenticated || !consent || !isServiceable || !addressLine1 || !pickupDate || !pickupSlot || requestMutation.isPending}>
            {requestMutation.isPending ? "Submitting…" : "Submit selling request"}
          </button>
          {requestMutation.isError && <p role="alert">{errorMessage(requestMutation.error)} <Link to="/login">Sign in</Link> if you have not already.</p>}
          {requestResult && <p role="status">Request received. Reference: {requestResult.id} ({requestResult.status}).</p>}
        </form>
      </section>}

    </main>
  );
}
