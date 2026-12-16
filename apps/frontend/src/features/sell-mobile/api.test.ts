import { afterEach, describe, expect, it, vi } from "vitest";
import { sellMobileApi } from "./api";

function apiResponse(data: unknown) {
  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Sell Mobile API client", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("surfaces state and brand endpoint failures instead of converting them to empty data", async () => {
    const unavailable = () => new Response(JSON.stringify({
      error: { code: "DATABASE_UNAVAILABLE", message: "Database unavailable." },
    }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
    const fetchMock = vi.fn().mockResolvedValue(unavailable());
    vi.stubGlobal("fetch", fetchMock);

    await expect(sellMobileApi.getFeatureState()).rejects.toMatchObject({
      status: 503,
      code: "DATABASE_UNAVAILABLE",
    });
    await expect(sellMobileApi.getBrands()).rejects.toMatchObject({
      status: 503,
      code: "DATABASE_UNAVAILABLE",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("times out stalled catalogue reads and allows a later read to recover", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((_url: RequestInfo | URL, options?: RequestInit) => {
      if (fetchMock.mock.calls.length > 1) {
        return Promise.resolve(apiResponse({ customerJourneyEnabled: false, numericValuationEnabled: false }));
      }
      return new Promise<Response>((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () => reject(options.signal?.reason), { once: true });
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const pending = sellMobileApi.getFeatureState().then(
      () => undefined,
      error => error,
    );
    await vi.advanceTimersByTimeAsync(15_000);

    await expect(pending).resolves.toMatchObject({ status: 408 });
    await expect(sellMobileApi.getFeatureState()).resolves.toMatchObject({ customerJourneyEnabled: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("uses backend verification and serviceability operations before request submission", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(apiResponse({ serviceable: true, message: "Pickup is available." }))
      .mockResolvedValueOnce(apiResponse({ id: "verification-1", status: "PENDING", expiresAt: "2026-12-01T00:00:00.000Z" }))
      .mockResolvedValueOnce(apiResponse({ id: "verification-1", status: "VERIFIED" }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(sellMobileApi.checkServiceability({ cityId: "city-1", pinCode: "560001" }))
      .resolves.toMatchObject({ serviceable: true });
    await expect(sellMobileApi.startPhoneVerification({ phoneNumber: "+919999999999" }))
      .resolves.toMatchObject({ status: "PENDING" });
    await expect(sellMobileApi.confirmPhoneVerification("verification-1", "123456"))
      .resolves.toMatchObject({ status: "VERIFIED" });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/sell-mobile/serviceability");
    expect(String(fetchMock.mock.calls[1][0])).toContain("/sell-mobile/phone-verifications");
    expect(String(fetchMock.mock.calls[2][0])).toContain("/verification-1/confirm");
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toEqual({ code: "123456" });
  });

  it("submits customer requests with an idempotency key and addresses admin workflow APIs", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(apiResponse({ id: "request-1", status: "NEW", createdAt: "2026-11-29T00:00:00.000Z" }))
      .mockResolvedValueOnce(apiResponse([]));
    vi.stubGlobal("fetch", fetchMock);

    await sellMobileApi.createRequest({
      quoteId: "quote-1",
      customerName: "Seller Example",
      phoneNumber: "+919999999999",
      cityId: "city-1",
      pinCode: "560001",
      addressLine1: "Example road, building 1",
      pickupDate: "2026-12-01",
      pickupSlot: "MORNING",
      consent: true,
    }, "request-key-123456");
    await sellMobileApi.getAdminRequests("NEW");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/sell-mobile/requests");
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("Idempotency-Key")).toBe("request-key-123456");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).not.toHaveProperty("phoneVerificationId");
    expect(String(fetchMock.mock.calls[1][0])).toContain("/sell-mobile/admin/requests?status=NEW");
  });

  it("uploads inspection evidence through the feature-specific admin endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue(apiResponse({
      id: "evidence-1",
      kind: "SCREEN",
      createdAt: "2026-11-29T00:00:00.000Z",
    }));
    vi.stubGlobal("fetch", fetchMock);
    const file = new File(["image-bytes"], "inspection.png", { type: "image/png" });

    await expect(sellMobileApi.uploadInspectionEvidence("request-1", file))
      .resolves.toMatchObject({ id: "evidence-1", kind: "SCREEN" });

    expect(String(fetchMock.mock.calls[0][0])).toContain("/sell-mobile/admin/requests/request-1/evidence");
    expect(fetchMock.mock.calls[0][1]?.body).toBeInstanceOf(FormData);
  });

  it("uses the reviewed pricing-policy approval endpoint and records the reviewer reason", async () => {
    const fetchMock = vi.fn().mockResolvedValue(apiResponse({ approvalStatus: "APPROVED" }));
    vi.stubGlobal("fetch", fetchMock);

    await sellMobileApi.approvePricingPolicy({ decision: "APPROVED", reason: "Evidence and policy reviewed." });

    expect(String(fetchMock.mock.calls[0][0])).toContain("/sell-mobile/admin/pricing-policy/approval");
    expect(fetchMock.mock.calls[0][1]?.method).toBe("PATCH");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      decision: "APPROVED",
      reason: "Evidence and policy reviewed.",
    });
  });
});
