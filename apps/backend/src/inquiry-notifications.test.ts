import { describe, expect, it, vi } from "vitest";
import {
  createOwnerInquiryNotifier,
  createOwnerRepairBookingNotifier,
  ResendApiError,
  type OwnerInquiryNotification,
  type OwnerRepairBookingNotification,
} from "./inquiry-notifications.js";

const inquiry: OwnerInquiryNotification = {
  id: "inquiry-test-123",
  category: "General contact",
  customerName: "Sample Customer",
  phoneNumber: "+1 555 010 0200",
  email: "sample@example.test",
  description: "First line\nSecond line <script>alert('no')</script>",
  submittedAt: new Date("2026-03-01T10:30:00.000Z"),
  adminDashboardUrl: "https://www.example.test/admin#operations",
};

const repairBooking: OwnerRepairBookingNotification = {
  id: "repair-booking-test-123",
  bookingReference: "MB-RP-1234567890ABCDEF",
  customerName: "Repair Customer",
  phoneNumber: "9876543210",
  deviceBrand: "Samsung",
  deviceModel: "Galaxy S21",
  repairIssue: "Screen damage",
  issueDescription: "Display glass is cracked",
  preferredAppointmentDate: new Date("2026-03-02T00:00:00.000Z"),
  preferredAppointmentTime: "10:30",
  customerAddress: "42 <Hill> Road, Pune",
};

describe("owner inquiry email notifications", () => {
  it("sends a complete, escaped message only to the configured owner with a record idempotency key", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(
      JSON.stringify({ id: "resend-email-123" }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ));
    const notify = createOwnerInquiryNotifier({
      apiKey: "test-resend-key",
      from: "Mobedoor <notifications@example.test>",
      fetcher,
    });

    await expect(notify(inquiry)).resolves.toBe("resend-email-123");

    expect(fetcher).toHaveBeenCalledOnce();
    const [url, options] = fetcher.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(options?.headers).toMatchObject({
      Authorization: "Bearer test-resend-key",
      "Idempotency-Key": "customer-inquiry/inquiry-test-123",
    });
    const body = JSON.parse(String(options?.body)) as {
      to: string[];
      subject: string;
      text: string;
      html: string;
    };
    expect(body.to).toEqual(["mobiedoor3@gmail.com"]);
    expect(body.subject).toBe("New Mobedoor Customer Inquiry — General contact");
    expect(body.text).toContain("Customer name:\nSample Customer");
    expect(body.text).toContain("Phone number:\n+1 555 010 0200");
    expect(body.text).toContain("Email address:\nsample@example.test");
    expect(body.text).toContain("First line\nSecond line <script>alert('no')</script>");
    expect(body.text).toContain("2026-03-01T10:30:00.000Z");
    expect(body.text).toContain("https://www.example.test/admin#operations");
    expect(body.html).toContain("&lt;script&gt;alert(&#39;no&#39;)&lt;/script&gt;");
    expect(body.html).not.toContain("<script>");
  });

  it("uses the same provider idempotency key when retrying the same saved inquiry", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(new Response(
      JSON.stringify({ id: "resend-email-123" }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )));
    const notify = createOwnerInquiryNotifier({
      apiKey: "test-resend-key",
      from: "notifications@example.test",
      fetcher,
    });

    await notify(inquiry);
    await notify(inquiry);

    expect(fetcher.mock.calls.map(([, options]) => new Headers(options?.headers).get("Idempotency-Key")))
      .toEqual(["customer-inquiry/inquiry-test-123", "customer-inquiry/inquiry-test-123"]);
  });

  it("surfaces unconfigured, rejected, and unconfirmed provider sends for the route to log", async () => {
    const unconfigured = createOwnerInquiryNotifier({ fetcher: vi.fn<typeof fetch>() });
    await expect(unconfigured(inquiry)).rejects.toThrow("RESEND_API_KEY and INQUIRY_NOTIFICATION_FROM");

    const rejected = createOwnerInquiryNotifier({
      apiKey: "test-resend-key",
      from: "notifications@example.test",
      fetcher: vi.fn<typeof fetch>().mockResolvedValue(new Response("{}", { status: 503 })),
    });
    await expect(rejected(inquiry)).rejects.toThrow("HTTP 503");

    const unconfirmed = createOwnerInquiryNotifier({
      apiKey: "test-resend-key",
      from: "notifications@example.test",
      fetcher: vi.fn<typeof fetch>().mockResolvedValue(new Response("{}", {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })),
    });
    await expect(unconfirmed(inquiry)).rejects.toThrow("did not confirm an email ID");
  });

  it("extracts safe diagnostics from a structured Resend rejection", async () => {
    const notify = createOwnerInquiryNotifier({
      apiKey: "test-resend-key",
      from: "notifications@mobedoor.com",
      fetcher: vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
        name: "validation_error",
        code: "invalid_from",
        message: "The sender notifications@mobedoor.com is not verified.",
      }), { status: 400 })),
    });

    await expect(notify(inquiry)).rejects.toMatchObject({
      name: "ResendApiError",
      httpStatus: 400,
      providerError: {
        name: "validation_error",
        code: "invalid_from",
        message: "The sender [redacted] is not verified.",
      },
    });
  });

  describe("owner repair booking email notifications", () => {
    it("sends the booking details only to the owner with escaped HTML and a record idempotency key", async () => {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(
        JSON.stringify({ id: "resend-repair-email-123" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ));
      const notify = createOwnerRepairBookingNotifier({
        apiKey: "test-resend-key",
        from: "Mobedoor <notifications@example.test>",
        fetcher,
      });

      await expect(notify(repairBooking)).resolves.toBe("resend-repair-email-123");

      expect(fetcher).toHaveBeenCalledOnce();
      const [url, options] = fetcher.mock.calls[0];
      expect(url).toBe("https://api.resend.com/emails");
      expect(options?.headers).toMatchObject({
        Authorization: "Bearer test-resend-key",
        "Idempotency-Key": "repair-booking/repair-booking-test-123",
      });
      const body = JSON.parse(String(options?.body)) as {
        to: string[];
        subject: string;
        text: string;
        html: string;
      };
      expect(body.to).toEqual(["mobiedoor3@gmail.com"]);
      expect(body.subject).toBe("New Mobedoor Repair Booking — MB-RP-1234567890ABCDEF");
      expect(body.text).toContain("Booking reference:\nMB-RP-1234567890ABCDEF");
      expect(body.text).toContain("Customer name:\nRepair Customer");
      expect(body.text).toContain("Customer mobile:\n9876543210");
      expect(body.text).toContain("Device:\nSamsung Galaxy S21");
      expect(body.text).toContain("Repair issue:\nScreen damage");
      expect(body.text).toContain("Additional issue details:\nDisplay glass is cracked");
      expect(body.text).toContain("Preferred appointment:\n2026-03-02 10:30");
      expect(body.text).toContain("Service address:\n42 <Hill> Road, Pune");
      expect(body.html).toContain("42 &lt;Hill&gt; Road, Pune");
      expect(body.html).not.toContain("42 <Hill> Road, Pune");
    });

    it("reuses the same provider idempotency key for retries of one persisted booking", async () => {
      const fetcher = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(new Response(
        JSON.stringify({ id: "resend-repair-email-123" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )));
      const notify = createOwnerRepairBookingNotifier({
        apiKey: "test-resend-key",
        from: "notifications@example.test",
        fetcher,
      });

      await notify(repairBooking);
      await notify(repairBooking);

      expect(fetcher.mock.calls.map(([, options]) => new Headers(options?.headers).get("Idempotency-Key")))
        .toEqual(["repair-booking/repair-booking-test-123", "repair-booking/repair-booking-test-123"]);
    });

    it("sanitizes provider diagnostics that echo Repair customer data", async () => {
      const notify = createOwnerRepairBookingNotifier({
        apiKey: "test-resend-key",
        from: "notifications@example.test",
        fetcher: vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
          message: `Rejected address ${repairBooking.customerAddress}`,
        }), { status: 400 })),
      });

      await expect(notify(repairBooking)).rejects.toMatchObject({
        httpStatus: 400,
        providerError: {
          message: "Provider error message unavailable or omitted for privacy.",
        },
      });
    });
  });

  it.each([
    ["malformed JSON", "{not-json"],
    ["empty response", ""],
  ])("handles %s rejection bodies without exposing them", async (_label, body) => {
    const notify = createOwnerInquiryNotifier({
      apiKey: "test-resend-key",
      from: "notifications@mobedoor.com",
      fetcher: vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status: 400 })),
    });

    await expect(notify(inquiry)).rejects.toMatchObject({
      httpStatus: 400,
      providerError: {
        message: "Provider error message unavailable or omitted for privacy.",
      },
    });
  });

  it("omits provider messages containing customer data or credentials", async () => {
    const apiKey = "opaque-test-resend-key";
    const privateInquiry = {
      ...inquiry,
      customerName: "Ｓａｍｐｌｅ Customer",
      email: "private.handle@example.test",
      phoneNumber: "＋１ ５５５ ０１０ ０２００",
      description: "First line\nＳｅｃｏｎｄ line <script>alert('no')</script>",
    };
    const privateFragments = [
      privateInquiry.customerName.match(/[\p{L}\p{N}]+/gu)?.[0].normalize("NFKC") ?? "",
      privateInquiry.email?.split("@")[0] ?? "",
      privateInquiry.phoneNumber.slice(-4),
      "Second line",
      apiKey,
    ];

    for (const fragment of privateFragments) {
      const notify = createOwnerInquiryNotifier({
        apiKey,
        from: "notifications@mobedoor.com",
        fetcher: vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
          message: `Provider rejected value: ${fragment}`,
        }), { status: 400 })),
      });
      const error = await notify(privateInquiry).catch(error => error);

      expect(error).toBeInstanceOf(ResendApiError);
      if (!(error instanceof ResendApiError)) throw error;
      expect(JSON.stringify(error)).not.toContain(fragment);
      expect(error.providerError.message)
        .toBe("Provider error message unavailable or omitted for privacy.");
    }
  });

  it("omits a provider message that echoes the configured API key", async () => {
    const apiKey = "opaque-api-secret";
    const notify = createOwnerInquiryNotifier({
      apiKey,
      from: "notifications@mobedoor.com",
      fetcher: vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
        message: `Invalid API key: ${apiKey}`,
      }), { status: 400 })),
    });

    await expect(notify(inquiry)).rejects.toMatchObject({
      providerError: {
        message: "Provider error message unavailable or omitted for privacy.",
      },
    });
  });

  it("redacts authorization credentials from provider messages", async () => {
    const authorizationValue = "opaque-header-secret";
    const notify = createOwnerInquiryNotifier({
      apiKey: "test-resend-key",
      from: "notifications@mobedoor.com",
      fetcher: vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
        message: `Authorization: Bearer ${authorizationValue}`,
      }), { status: 400 })),
    });

    const error = await notify(inquiry).catch(error => error);

    expect(error).toBeInstanceOf(ResendApiError);
    if (!(error instanceof ResendApiError)) throw error;
    expect(error.providerError.message).toBe("Authorization=[redacted]");
    expect(JSON.stringify(error)).not.toContain(authorizationValue);
    expect(JSON.stringify(error)).not.toContain("Bearer");
  });
});
