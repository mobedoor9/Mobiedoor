import { describe, expect, it } from "vitest";
import {
  buildContactEnquiriesQuery,
  formatContactEnquiryCount,
  formatContactEnquiryDate,
  getVisibleContactEnquirySelection,
  selectVisibleContactEnquiries,
  toggleVisibleContactEnquiry,
} from "./admin-contact-inquiries";

describe("contact enquiry queries", () => {
  it("builds a trimmed, paginated newest-first query with the default status omitted", () => {
    expect(buildContactEnquiriesQuery({
      status: "ALL",
      search: "  phone  ",
      page: 2,
      sort: "newest",
    }).toString()).toBe("search=phone&page=2&limit=8&sort=newest");
  });

  describe("contact enquiry bulk-delete count", () => {
    it("uses the exact selected count in confirmation labels", () => {
      expect(formatContactEnquiryCount(1)).toBe("1 contact enquiry");
      expect(formatContactEnquiryCount(3)).toBe("3 contact enquiries");
    });
  });

  it("includes the selected status and oldest-first order", () => {
    expect(buildContactEnquiriesQuery({
      status: "RESOLVED",
      search: " ",
      page: 1,
      sort: "oldest",
    }).toString()).toBe("status=RESOLVED&page=1&limit=8&sort=oldest");
  });
});

describe("contact enquiry page selection", () => {
  it("selects only the visible page and clears that selection when Select All is unchecked", () => {
    const selected = selectVisibleContactEnquiries(["page-1", "page-2"], true);
    expect([...selected]).toEqual(["page-1", "page-2"]);
    expect([...selectVisibleContactEnquiries(["page-3"], false)]).toEqual([]);
  });

  it("keeps individual selection limited to currently visible rows", () => {
    const selected = toggleVisibleContactEnquiry(
      new Set(["hidden-page-id"]),
      ["visible-1", "visible-2"],
      "visible-2",
      true,
    );
    expect([...selected]).toEqual(["visible-2"]);
    expect([...toggleVisibleContactEnquiry(selected, ["visible-2"], "hidden-page-id", true)]).toEqual(["visible-2"]);
  });

  it("reports selected, partial, all, and empty page states", () => {
    expect(getVisibleContactEnquirySelection([], new Set())).toEqual({
      selectedCount: 0,
      allSelected: false,
      partiallySelected: false,
    });
    expect(getVisibleContactEnquirySelection(["one", "two"], new Set(["one"]))).toEqual({
      selectedCount: 1,
      allSelected: false,
      partiallySelected: true,
    });
    expect(getVisibleContactEnquirySelection(["one", "two"], new Set(["one", "two"]))).toEqual({
      selectedCount: 2,
      allSelected: true,
      partiallySelected: false,
    });
  });
});

describe("contact enquiry dates", () => {
  it("formats valid creation timestamps and safely handles missing or invalid dates", () => {
    expect(formatContactEnquiryDate("2026-12-29T00:00:00.000Z")).not.toBe("Date unavailable");
    expect(formatContactEnquiryDate(undefined)).toBe("Date unavailable");
    expect(formatContactEnquiryDate("not-a-date")).toBe("Date unavailable");
  });
});
