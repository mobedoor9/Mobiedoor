import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  HOME_DESCRIPTION,
  IT_DESCRIPTION,
  ORGANIZATION_SCHEMA,
  resolveSeoMetadata,
} from "./seo";

describe("SEO route metadata", () => {
  it("uses the approved home metadata and preferred canonical URL", () => {
    expect(HOME_DESCRIPTION).toBe(
      "MOB-E-DOOR Technologies Private Limited brings technology and convenience together through pre-owned electronics, mobile resale and device trade-in services. Discover smarter ways to buy and sell with Mobedoor at www.mobedoor.com.",
    );
    expect(resolveSeoMetadata("/")).toEqual({
      title: "MOB-E-DOOR Technologies Private Limited | Official Website",
      description: HOME_DESCRIPTION,
      canonical: "https://www.mobedoor.com/",
      robots: "index, follow",
    });
  });

  describe("Organization JSON-LD", () => {
    it("preserves the approved organization details and includes only the official Instagram profile", () => {
      expect(ORGANIZATION_SCHEMA).toEqual({
        "@context": "https://schema.org",
        "@type": "Organization",
        name: "Mobedoor",
        legalName: "MOB-E-DOOR Technologies Private Limited",
        url: "https://www.mobedoor.com/",
        description: HOME_DESCRIPTION,
        logo: "https://cdn.corenexis.com/f/4qi65m9f.jpeg",
        sameAs: ["https://www.instagram.com/mob_e_door"],
      });
    });
  });

  it("uses the approved IT services description on the services route", () => {
    expect(IT_DESCRIPTION).toBe(
      "MOB-E-DOOR Technologies Private Limited is committed to advancing businesses through comprehensive IT services, innovative software solutions and emerging technologies. From digital product development to intelligent technology integration, we create impactful solutions that simplify operations, enhance experiences and support sustainable digital growth.",
    );
    expect(resolveSeoMetadata("/services").description).toBe(IT_DESCRIPTION);
  });

  it("publishes the dedicated Repair booking page", () => {
    expect(resolveSeoMetadata("/repair-booking")).toMatchObject({
      title: "Book a Device Repair | Mobedoor",
      canonical: "https://www.mobedoor.com/repair-booking",
      robots: "index, follow",
    });
  });

  it("normalizes public aliases and trailing slashes", () => {
    expect(resolveSeoMetadata("/devices/").canonical).toBe(
      "https://www.mobedoor.com/products",
    );
    expect(resolveSeoMetadata("/about/").canonical).toBe(
      "https://www.mobedoor.com/about",
    );
    expect(resolveSeoMetadata("/products/example-device").robots).toBe(
      "index, follow",
    );
  });

  it.each([
    "/login",
    "/admin/login",
    "/admin/sell-mobile",
    "/staff/users",
    "/register",
    "/setup",
    "/account",
    "/unlisted",
  ])("marks private or unknown route %s as noindex", (pathname) => {
    expect(resolveSeoMetadata(pathname)).toMatchObject({
      canonical: null,
      robots: "noindex, nofollow",
    });
  });

  it("lists every public static route in the sitemap and advertises it in robots.txt", () => {
    const sitemap = readFileSync(
      new URL("../public/sitemap.xml", import.meta.url),
      "utf8",
    );
    const robots = readFileSync(
      new URL("../public/robots.txt", import.meta.url),
      "utf8",
    );
    const listedUrls = sitemap.match(/<loc>[^<]+<\/loc>/g) ?? [];
    const listedPaths = listedUrls.map((entry) =>
      entry.slice(5, -6).replace("https://www.mobedoor.com", ""),
    );

    expect(listedPaths).toEqual([
      "/",
      "/about",
      "/services",
      "/products",
      "/trade-in",
      "/repair-booking",
      "/partnership",
      "/contact",
      "/how-it-works",
      "/sell-mobile",
    ]);
    expect(robots).toContain("User-agent: *");
    expect(robots).toContain("Allow: /");
    expect(robots).toContain("Sitemap: https://www.mobedoor.com/sitemap.xml");
  });
});
