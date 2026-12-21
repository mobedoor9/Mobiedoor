import { describe, expect, it, vi } from "vitest";
import {
  createOwnerInquiryNotifier,
  type OwnerInquiryNotification,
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
});
