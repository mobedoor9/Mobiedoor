import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AdminDashboardOverview, type AdminDashboardData } from "./admin-dashboard";

const dashboardData: AdminDashboardData = {
  totalProducts: 8,
  publishedProducts: 6,
  inventoryUnits: 14,
  newContacts: 2,
  newTradeIns: 5,
  newPartnerships: 3,
  repairBookings: {
    totalRequests: 10,
    pendingRequests: 4,
    confirmedRequests: 2,
    inProgressRepairs: 1,
    completedRepairs: 1,
    recentRequests: [{
      bookingReference: "MB-RP-DASHBOARD123456",
      deviceBrand: "Samsung",
      deviceModel: "Galaxy S21",
      status: "PENDING",
      preferredAppointmentDate: "2099-01-15T00:00:00.000Z",
      preferredAppointmentTime: "10:30",
      createdAt: "2026-12-25T10:00:00.000Z",
    }],
  },
};

describe("Admin Repair dashboard overview", () => {
  it("renders API-provided Repair metrics and recent pending requests", () => {
    const markup = renderToStaticMarkup(
      <AdminDashboardOverview data={dashboardData} canManageRepairs />,
    );

    expect(markup).toContain("<span>Repair requests</span><strong>10</strong>");
    expect(markup).toContain("<span>Pending repairs</span><strong>4</strong>");
    expect(markup).toContain("<span>Confirmed repairs</span><strong>2</strong>");
    expect(markup).toContain("<span>In-progress repairs</span><strong>1</strong>");
    expect(markup).toContain("<span>Completed repairs</span><strong>1</strong>");
    expect(markup).toContain("Business signals");
    expect(markup).toContain("Recent repair requests");
    expect(markup).toContain("4 pending bookings need review.");
    expect(markup).toContain("MB-RP-DASHBOARD123456");
    expect(markup).toContain("Samsung Galaxy S21");
    expect(markup).toContain("Pending");
    expect(markup).toContain("<span>Trade-in requests</span><strong>5</strong>");
  });

  it("does not render Repair metrics or request data for Staff", () => {
    const markup = renderToStaticMarkup(
      <AdminDashboardOverview data={dashboardData} canManageRepairs={false} />,
    );

    expect(markup).toContain("Partnership requests");
    expect(markup).toContain("<span>Trade-in requests</span><strong>5</strong>");
    expect(markup).not.toContain("Repair requests");
    expect(markup).not.toContain("MB-RP-DASHBOARD123456");
  });
});
