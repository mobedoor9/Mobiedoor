import { describe, expect, it } from "vitest";
import { resolveNotificationSettings } from "./notification-config.js";

describe("notification configuration", () => {
  it("allows production startup when Repair Booking notifications are not configured", () => {
    expect(resolveNotificationSettings({})).toEqual({});
  });

  it("reads shared sender settings and the Repair Booking-specific recipient", () => {
    expect(resolveNotificationSettings({
      RESEND_API_KEY: "test-key",
      INQUIRY_NOTIFICATION_FROM: " sender@example.test ",
      REPAIR_BOOKING_NOTIFICATION_EMAIL: " owner@example.test ",
    })).toEqual({
      apiKey: "test-key",
      from: "sender@example.test",
      repairBookingRecipient: "owner@example.test",
    });
  });

  it("ignores a recipient configured for a different notification feature", () => {
    expect(resolveNotificationSettings({
      OWNER_NOTIFICATION_EMAIL: "inquiry-owner@example.test",
    })).toEqual({});
  });
});
