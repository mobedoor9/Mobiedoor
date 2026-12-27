import { useEffect } from "react";
import { useLocation } from "react-router-dom";

const SITE_URL = "https://www.mobedoor.com";
const COMPANY_NAME = "MOB-E-DOOR Technologies Private Limited";
const HOME_TITLE = "MOB-E-DOOR Technologies Private Limited | Official Website";
const ORGANIZATION_LOGO = "https://cdn.corenexis.com/f/4qi65m9f.jpeg";
const INSTAGRAM_PROFILE = "https://www.instagram.com/mob_e_door";

export const HOME_DESCRIPTION =
  "MOB-E-DOOR Technologies Private Limited brings technology and convenience together through pre-owned electronics, mobile resale and device trade-in services. Discover smarter ways to buy and sell with Mobedoor at www.mobedoor.com.";

export const IT_DESCRIPTION =
  "MOB-E-DOOR Technologies Private Limited is committed to advancing businesses through comprehensive IT services, innovative software solutions and emerging technologies. From digital product development to intelligent technology integration, we create impactful solutions that simplify operations, enhance experiences and support sustainable digital growth.";

export const ORGANIZATION_SCHEMA = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "Mobedoor",
  legalName: COMPANY_NAME,
  url: `${SITE_URL}/`,
  description: HOME_DESCRIPTION,
  logo: ORGANIZATION_LOGO,
  sameAs: [INSTAGRAM_PROFILE],
} as const;

const PAGE_METADATA: Record<string, { title: string; description: string }> = {
  "/": {
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
  },
  "/about": {
    title: "About Us | MOB-E-DOOR Technologies Private Limited",
    description:
      "MOB-E-DOOR Technologies Private Limited works to make technology more accessible through pre-owned electronics, mobile resale, trade-in services and innovative technology solutions.",
  },
  "/services": {
    title: "IT Services & Technology Solutions | Mobedoor",
    description: IT_DESCRIPTION,
  },
  "/products": {
    title: "Shop Pre-Owned Electronics & Devices | Mobedoor",
    description:
      "Explore Mobedoor's catalogue of pre-owned electronics. Compare device details, condition grades, prices and current availability.",
  },
  "/trade-in": {
    title: "Device Trade-In Services | Mobedoor",
    description:
      "Submit your device details to Mobedoor and let our team review your trade-in enquiry.",
  },
  "/repair-booking": {
    title: "Book a Device Repair | Mobedoor",
    description:
      "Request a Mobedoor device repair appointment. Share your device details, describe the issue and choose a preferred date and time.",
  },
  "/partnership": {
    title: "Business Partnerships | MOB-E-DOOR Technologies",
    description:
      "Explore partnership opportunities with MOB-E-DOOR Technologies Private Limited for device resale and technology services.",
  },
  "/contact": {
    title: "Contact Us | MOB-E-DOOR Technologies Private Limited",
    description:
      "Contact the Mobedoor team for questions about devices, trade-ins, partnerships and technology services.",
  },
  "/how-it-works": {
    title: "How It Works | Mobedoor",
    description:
      "Discover how Mobedoor handles device collection, diagnostics, refurbishment and verification.",
  },
  "/sell-mobile": {
    title: "Sell Your Mobile Phone | Mobedoor",
    description:
      "Start your mobile resale journey with Mobedoor. Select your phone, check serviceability and submit a selling request.",
  },
};

const PRIVATE_PATHS = [
  "/login",
  "/admin/login",
  "/register",
  "/setup",
  "/account",
  "/admin",
  "/staff",
];

export interface SeoMetadata {
  title: string;
  description: string;
  canonical: string | null;
  robots: "index, follow" | "noindex, nofollow";
}

export function resolveSeoMetadata(pathname: string): SeoMetadata {
  const normalizedPath =
    pathname.length > 1 ? pathname.replace(/\/+$/, "") : "/";
  const isPrivate = PRIVATE_PATHS.some(
    (path) =>
      normalizedPath === path || normalizedPath.startsWith(`${path}/`),
  );
  const isProductDetail = /^\/products\/[^/]+$/.test(normalizedPath);
  const isDevicesAlias = normalizedPath === "/devices";
  const page = PAGE_METADATA[normalizedPath];
  const isKnownPublicPage =
    Boolean(page) || isProductDetail || isDevicesAlias;

  if (isPrivate || !isKnownPublicPage) {
    return {
      title: HOME_TITLE,
      description: "Mobedoor website.",
      canonical: null,
      robots: "noindex, nofollow",
    };
  }

  const canonicalPath = isDevicesAlias ? "/products" : normalizedPath;
  return {
    title: isProductDetail
      ? "Device Details | Mobedoor"
      : page?.title ?? PAGE_METADATA["/products"].title,
    description: isProductDetail
      ? "View device details and availability in the Mobedoor catalogue."
      : page?.description ?? PAGE_METADATA["/products"].description,
    canonical: `${SITE_URL}${canonicalPath === "/" ? "/" : canonicalPath}`,
    robots: "index, follow",
  };
}

function setMeta(attribute: "name" | "property", key: string, content: string) {
  let element = document.head.querySelector<HTMLMetaElement>(
    `meta[${attribute}="${key}"]`,
  );

  if (!element) {
    element = document.createElement("meta");
    element.setAttribute(attribute, key);
    document.head.appendChild(element);
  }

  element.content = content;
}

function setCanonical(href: string) {
  let element = document.head.querySelector<HTMLLinkElement>(
    'link[rel="canonical"]',
  );

  if (!element) {
    element = document.createElement("link");
    element.rel = "canonical";
    document.head.appendChild(element);
  }

  element.href = href;
}

function removeCanonical() {
  document.head.querySelector('link[rel="canonical"]')?.remove();
}

function setOrganizationSchema() {
  let script = document.getElementById(
    "mobedoor-organization-schema",
  ) as HTMLScriptElement | null;

  if (!script) {
    script = document.createElement("script");
    script.id = "mobedoor-organization-schema";
    script.type = "application/ld+json";
    document.head.appendChild(script);
  }

  script.textContent = JSON.stringify(ORGANIZATION_SCHEMA);
}

export function SeoManager() {
  const { pathname } = useLocation();

  useEffect(() => {
    const metadata = resolveSeoMetadata(pathname);
    const normalizedPath =
      pathname.length > 1 ? pathname.replace(/\/+$/, "") : "/";

    document.title = metadata.title;
    setMeta("name", "description", metadata.description);
    setMeta("name", "robots", metadata.robots);

    if (metadata.canonical) {
      setCanonical(metadata.canonical);
    } else {
      removeCanonical();
    }

    setMeta("property", "og:title", metadata.title);
    setMeta("property", "og:description", metadata.description);
    setMeta("property", "og:type", "website");
    setMeta("property", "og:site_name", "Mobedoor");
    setMeta("name", "twitter:card", "summary");
    setMeta("name", "twitter:title", metadata.title);
    setMeta("name", "twitter:description", metadata.description);

    if (metadata.canonical) {
      setMeta("property", "og:url", metadata.canonical);
    } else {
      document.head.querySelector('meta[property="og:url"]')?.remove();
    }

    if (normalizedPath === "/" && metadata.canonical) {
      setOrganizationSchema();
    } else {
      document.getElementById("mobedoor-organization-schema")?.remove();
    }
  }, [pathname]);

  return null;
}
