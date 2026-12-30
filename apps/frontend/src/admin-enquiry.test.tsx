import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AdminEnquiryDetails, phoneCallHref, type AdminEnquiry } from "./admin-enquiry.js";

const baseEnquiry: AdminEnquiry = {
  id: "enquiry-1",
  status: "NEW",
  createdAt: "2026-03-01T10:30:00.000Z",
  name: "Sample Customer",
  email: "sample@example.test",
  phoneNumber: "+1 (555) 010-0200",
  message: "I would like to know more about your services.",
};

describe("admin enquiry details", () => {
  it("shows inquiry category, contact details, submission time, and a click-to-call link", () => {
    const markup = renderToStaticMarkup(
      <AdminEnquiryDetails enquiry={baseEnquiry} categoryLabel="General contact" />,
    );

    expect(markup).toContain("Sample Customer");
    expect(markup).toContain("General contact");
    expect(markup).toContain("sample@example.test");
    expect(markup).toContain('href="tel:+15550100200"');
    expect(markup).toContain("+1 (555) 010-0200");
    expect(markup).toContain("Submitted");
    expect(markup).toContain("I would like to know more about your services.");
    expect(markup).not.toContain("View full message");
  });

  it("keeps long multiline descriptions available in full and shows trade and partnership details", () => {
    const longMessage = `${"A detailed customer message. ".repeat(12)}\nSecond line with the full description.`;
    const tradeMarkup = renderToStaticMarkup(<AdminEnquiryDetails
      enquiry={{
        ...baseEnquiry,
        customerName: "Trade Customer",
        name: undefined,
        deviceBrand: "Example",
        deviceModel: "Phone",
        deviceCondition: "Good",
        purchaseYear: 2022,
        city: "Sample City",
        additionalDescription: longMessage,
        message: undefined,
      }}
      categoryLabel="Trade-in"
    />);
    const partnershipMarkup = renderToStaticMarkup(<AdminEnquiryDetails
      enquiry={{
        ...baseEnquiry,
        name: undefined,
        contactName: "Business Contact",
        companyName: "Example Company",
        city: "Sample City",
      }}
      categoryLabel="Partnership"
    />);

    expect(tradeMarkup).toContain("Trade-in");
    expect(tradeMarkup).toContain("Device: Example Phone");
    expect(tradeMarkup).toContain("Condition: Good");
    expect(tradeMarkup).toContain("Purchase year: 2022");
    expect(tradeMarkup).toContain("City: Sample City");
    expect(tradeMarkup).toContain("View full message");
    expect(tradeMarkup).toContain("Second line with the full description.");
    expect(partnershipMarkup).toContain("Business Contact");
    expect(partnershipMarkup).toContain("Example Company");
    expect(partnershipMarkup).toContain("Partnership");
  });

  it("does not make malformed phone values callable", () => {
    expect(phoneCallHref("+91 98765 43210")).toBe("tel:+919876543210");
    expect(phoneCallHref("call me at 9876543210")).toBeNull();
    expect(phoneCallHref("123")).toBeNull();
  });
});
