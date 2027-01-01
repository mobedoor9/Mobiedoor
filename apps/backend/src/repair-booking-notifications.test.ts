import { describe, expect, it, vi } from "vitest";
import {
  createOwnerRepairBookingNotifier,
  type OwnerRepairBookingNotification,
} from "./repair-booking-notifications.js";

const booking: OwnerRepairBookingNotification = {
  id: "booking-123",
  bookingReference: "MB-RP-1234567890ABCDEF",
  customerName: "Sample Customer",
  phoneNumber: "9876543210",
  deviceBrand: "Samsung",
  deviceModel: "Galaxy S21",
  repairIssue: "Screen damage",
  issueDescription: "Cracked display",
  preferredAppointmentDate: new Date("2026-12-30T00:00:00.000Z"),
  preferredAppointmentTime: "10:30",
  customerAddress: "12 Example Road",
};

describe("owner repair booking notifications", () => {
  it("does not send when notification settings are missing", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const notify = createOwnerRepairBookingNotifier({
      apiKey: "test-resend-key",
      from: "notifications@example.test",
      fetcher,
    });

    await expect(notify(booking)).resolves.toBe("not-configured");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("sends to the explicitly configured owner using the shared sender setting", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(
      JSON.stringify({ id: "resend-email-123" }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ));
    const notify = createOwnerRepairBookingNotifier({
      apiKey: "test-resend-key",
      from: "Mobedoor <notifications@example.test>",
      to: "owner@example.test",
      fetcher,
    });

    await expect(notify(booking)).resolves.toBe("resend-email-123");
    const [, options] = fetcher.mock.calls[0]!;
    expect(JSON.parse(String(options?.body))).toMatchObject({
      from: "Mobedoor <notifications@example.test>",
      to: ["owner@example.test"],
      subject: `New repair booking ${booking.bookingReference}`,
    });
    expect(options?.headers).toMatchObject({ Authorization: "Bearer test-resend-key" });
  });

  it.each([
    ["malformed JSON", "not-json"],
    ["missing provider ID", "{}"],
  ])("rejects a successful provider response with %s", async (_description, body) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    const notify = createOwnerRepairBookingNotifier({
      apiKey: "test-resend-key",
      from: "notifications@example.test",
      to: "owner@example.test",
      fetcher,
    });

    await expect(notify(booking)).rejects.toThrow();
  });

  it("aborts a provider request after the configured timeout", async () => {
    const fetcher = vi.fn<typeof fetch>((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
    }));
    const notify = createOwnerRepairBookingNotifier({
      apiKey: "test-resend-key",
      from: "notifications@example.test",
      to: "owner@example.test",
      fetcher,
      timeoutMs: 1,
    });

    await expect(notify(booking)).rejects.toMatchObject({ name: "TimeoutError" });
  });
});
