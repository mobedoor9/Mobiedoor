import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  getNextRepairBookingDateInIndia,
  normalizeRepairMobile,
  RepairBookingPage,
  validateRepairBooking,
} from "./repair-booking";

const validBooking = {
  customerName: "Asha Customer",
  phoneNumber: "+91 98765 43210",
  deviceBrand: "Samsung",
  deviceModel: "Galaxy S21",
  repairIssue: "Screen damage",
  issueDescription: "",
  customerAddress: "12 Example Road, Pune",
  preferredAppointmentDate: "2099-01-15",
  preferredAppointmentTime: "10:30",
};

describe("Repair Booking form validation", () => {
  it("shows the appointment form without the oversized introductory hero", () => {
    const markup = renderToStaticMarkup(createElement(RepairBookingPage));

    expect(markup).toContain('<div class="repair-booking-page">');
    expect(markup).toContain("<h1 id=\"repair-form-title\">A little detail goes a long way.</h1>");
    expect(markup).toContain("Your appointment request");
    expect(markup).toContain("Fields marked ");
    expect(markup).toContain("Step 1 of 1");
    expect(markup).toContain("Request a repair");
    expect(markup).toContain("Choose a future appointment between 9:00 AM and 6:00 PM.");
    expect(markup).toContain("Certified Technicians");
    expect(markup).toContain("Genuine Replacement Parts");
    expect(markup).toContain("Secure &amp; Encrypted Data");
    expect(markup).not.toContain("Let’s get your device");
    expect(markup).not.toContain("A simpler repair journey");
  });

  it("uses the reference field order, full-width lower fields, and secure footer", () => {
    const markup = renderToStaticMarkup(createElement(RepairBookingPage));

    const fieldIds = [
      "customerName",
      "phoneNumber",
      "deviceBrand",
      "deviceModel",
      "repairIssue",
      "preferredAppointmentDate",
      "preferredAppointmentTime",
      "customerAddress",
      "issueDescription",
    ];
    const fieldPositions = fieldIds.map(id => markup.indexOf(`id="${id}"`));
    expect(fieldPositions.every(position => position >= 0)).toBe(true);
    expect(fieldPositions).toEqual([...fieldPositions].sort((a, b) => a - b));
    expect(markup).toContain('class="repair-field repair-field-wide"');
    expect(markup).toContain("Your details are used securely to manage this repair request.");
    expect(markup).toContain("repair-indian-flag");
  });

  it("accepts valid details and normalizes supported Indian mobile numbers", () => {
    expect(validateRepairBooking(validBooking, "2099-01-01")).toEqual({});
    expect(normalizeRepairMobile("+91 98765 43210")).toBe("9876543210");
    expect(normalizeRepairMobile("9876543210")).toBe("9876543210");
  });

  it("reports all missing required details", () => {
    expect(Object.keys(validateRepairBooking({
      customerName: "",
      phoneNumber: "",
      deviceBrand: "",
      deviceModel: "",
      repairIssue: "",
      issueDescription: "",
      customerAddress: "",
      preferredAppointmentDate: "",
      preferredAppointmentTime: "",
    }, "2099-01-01"))).toEqual([
      "customerName",
      "phoneNumber",
      "deviceBrand",
      "deviceModel",
      "repairIssue",
      "customerAddress",
      "preferredAppointmentDate",
      "preferredAppointmentTime",
    ]);
  });

  it("rejects unsupported mobile numbers and invalid appointment dates or times", () => {
    expect(normalizeRepairMobile("(98765) 43210")).toBeUndefined();
    expect(validateRepairBooking({
      ...validBooking,
      phoneNumber: "12345",
      preferredAppointmentDate: "2020-02-30",
      preferredAppointmentTime: "18:30",
    }, "2099-01-01")).toMatchObject({
      phoneNumber: expect.any(String),
      preferredAppointmentDate: expect.any(String),
      preferredAppointmentTime: expect.any(String),
    });
  });

  it("sets the date picker minimum to tomorrow in India time", () => {
    expect(getNextRepairBookingDateInIndia(new Date("2026-12-25T18:31:00.000Z"))).toBe("2026-12-27");
  });
});
