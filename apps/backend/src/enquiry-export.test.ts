import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { createEnquiryCsv, createEnquiryXlsx, ENQUIRY_EXPORT_HEADERS } from "./enquiry-export.js";

describe("enquiry exports", () => {
  it("writes a UTF-8 CSV with escaped quotes, separators, multiline text, and formula-safe values", () => {
    const csv = createEnquiryCsv([{
      Name: 'A "quoted", customer',
      Message: "First line\r\nSecond line",
      Email: "=HYPERLINK(\"https://example.test\")",
      Status: "NEW",
    }]);

    expect(csv.startsWith("\ufeff")).toBe(true);
    expect(csv).toContain('"A ""quoted"", customer"');
    expect(csv).toContain('"First line\r\nSecond line"');
    expect(csv).toContain(`"'=HYPERLINK(""https://example.test"")"`);
    expect(csv).toContain("Submitted at");
  });

  it("creates a valid Excel package with headers for empty results", () => {
    const files = unzipSync(createEnquiryXlsx([]));
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);

    expect(Object.keys(files)).toContain("[Content_Types].xml");
    expect(sheet).toContain('<row r="1">');
    expect(sheet).toContain("Admin notes");
  });

  it("creates an Excel package containing all supplied rows and keeps formula-like values as text", () => {
    const files = unzipSync(createEnquiryXlsx([
      { Name: "Customer One", Email: "one@example.test", Message: "=1+1" },
      { Name: "Customer Two", Email: "two@example.test", Status: "RESOLVED", "Admin notes": "R&D <review>\u0000" },
    ]));
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);

    expect(sheet).toContain('<row r="1">');
    expect(sheet).toContain('<row r="2">');
    expect(sheet).toContain('<row r="3">');
    expect(sheet).toContain("Customer One");
    expect(sheet).toContain("Customer Two");
    expect(sheet).toContain("=1+1");
    expect(sheet).not.toContain("<f>");
    expect(sheet).toContain("R&amp;D &lt;review&gt;");
    expect(sheet).not.toContain("\u0000");
    expect(sheet).toContain("Admin notes");
    expect(Array.from(ENQUIRY_EXPORT_HEADERS)).toContain("Submitted at");
  });
});
