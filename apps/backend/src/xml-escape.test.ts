import { describe, expect, it } from "vitest";
import { escapeXmlText } from "./xml-escape.js";

describe("XML text escaping", () => {
  it("removes forbidden controls, noncharacters, and unpaired UTF-16 surrogates", () => {
    expect(escapeXmlText("A\u0000\u0008\u000B\u000C\u001F\uFFFE\uFFFF\uD800B\uDC00C")).toBe("ABC");
  });

  it("preserves valid Telugu and international Unicode while escaping XML markup", () => {
    expect(escapeXmlText("తెలుగు 日本語 😀 & <Repair>"))
      .toBe("తెలుగు 日本語 😀 &amp; &lt;Repair&gt;");
  });

  it("preserves the XML 1.0 whitespace characters", () => {
    expect(escapeXmlText("tab\tline\nreturn\r")).toBe("tab\tline\nreturn\r");
  });
});
