import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AdminDashboardOverview, AdminDashboardQueryStatus, AdminQueryError, type AdminDashboardData } from "./admin-dashboard";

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

describe("Admin dashboard query status", () => {
  it("keeps Products and Operations visible when summary loading fails and offers retry", () => {
    const markup = renderToStaticMarkup(
      <AdminDashboardQueryStatus
        isLoading={false}
        isError
        isFetching={false}
        onRetry={() => undefined}
      >
        <section>Products</section>
        <section>Operations</section>
      </AdminDashboardQueryStatus>,
    );

    expect(markup).toContain("Dashboard data could not be loaded.");
    expect(markup).toContain("Retry dashboard");
    expect(markup).toContain("<section>Products</section>");
    expect(markup).toContain("<section>Operations</section>");
  });

  it("disables summary retry while a request is in progress", () => {
    const markup = renderToStaticMarkup(
      <AdminDashboardQueryStatus
        isLoading={false}
        isError
        isFetching
        onRetry={() => undefined}
      >
        <section>Products</section>
      </AdminDashboardQueryStatus>,
    );

    expect(markup).toContain("Retrying...");
    expect(markup).toContain('disabled=""');
  });

  it("provides a disabled-aware retry action for product load failures", () => {
    const markup = renderToStaticMarkup(
      <AdminQueryError
        message="Products could not be loaded."
        retryLabel="Retry products"
        isFetching={false}
        onRetry={() => undefined}
      />,
    );

    expect(markup).toContain("Products could not be loaded.");
    expect(markup).toContain("Retry products");
    expect(markup).not.toContain('disabled=""');
  });
});
