import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ITServicesSection } from "./it-services-section";
import { IT_DESCRIPTION } from "./seo";

const APPROVED_DESCRIPTION =
  "MOB-E-DOOR Technologies Private Limited is committed to advancing businesses through comprehensive IT services, innovative software solutions and emerging technologies. From digital product development to intelligent technology integration, we create impactful solutions that simplify operations, enhance experiences and support sustainable digital growth.";

describe("IT services section", () => {
  it("renders the approved heading and exact paragraph in a separate semantic section", () => {
    const markup = renderToStaticMarkup(<ITServicesSection />);

    expect(IT_DESCRIPTION).toBe(APPROVED_DESCRIPTION);
    expect(markup).toContain(
      '<section class="section" aria-labelledby="it-services-heading">',
    );
    expect(markup).toContain(
      "<h2 id=\"it-services-heading\">IT Services &amp; Technology Solutions</h2>",
    );
    expect(markup).toContain(
      `<p class="section-lead">${APPROVED_DESCRIPTION}</p>`,
    );
  });

  it("is mounted on /services after the existing service steps and before its CTA", () => {
    const mainSource = readFileSync(
      new URL("./main.tsx", import.meta.url),
      "utf8",
    );
    const servicesStart = mainSource.indexOf("function Services()");
    const productsStart = mainSource.indexOf("function Products()", servicesStart);
    const servicesSource = mainSource.slice(servicesStart, productsStart);

    expect(mainSource).toContain(
      '<Route path="/services" element={<Services />} />',
    );
    expect(servicesSource).toContain("<ITServicesSection />");
    expect(servicesSource.indexOf('className="service-list"')).toBeLessThan(
      servicesSource.indexOf("<ITServicesSection />"),
    );
    expect(servicesSource.indexOf("<ITServicesSection />")).toBeLessThan(
      servicesSource.indexOf('className="cta-band"'),
    );
  });

});
