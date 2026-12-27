import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  buildRepairBookingsQuery,
  buildRepairBookingExportQuery,
  canManageRepairBookings,
  getAdminOperationTabs,
  getNextRepairBookingStatuses,
  RepairAdminErrorNotice,
  RepairBookingDetailFields,
  RepairBookingsPanel,
  repairBookingStatusLabels,
  type RepairBookingSummary,
} from "./repair-admin";

const listKey = ["admin-repair-bookings", "ALL", "", "", 1];

function createQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
}

function renderPanel(client: QueryClient) {
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <RepairBookingsPanel />
    </QueryClientProvider>,
  );
}

describe("Repair admin navigation and access", () => {
  it.each(["ADMIN", "FOUNDER"])("%s receives Repair instead of Trade-in and retains other admin tabs", role => {
    const labels = getAdminOperationTabs(role).map(([, label]) => label);

    expect(labels).toContain("Repair");
    expect(labels).not.toContain("Trade-in");
    expect(labels).toEqual(expect.arrayContaining([
      "Contact",
      "Partnerships",
      "Inventory",
      "Inventory history",
      "Activity",
      "Categories",
      "Staff",
      "Content",
    ]));
    expect(canManageRepairBookings(role)).toBe(true);
  });

  it.each(["STAFF", "CUSTOMER"])("%s cannot access Repair management", role => {
    expect(canManageRepairBookings(role)).toBe(false);
    expect(getAdminOperationTabs(role).map(([, label]) => label)).not.toContain("Repair");
  });
});

describe("Repair admin filters and status options", () => {
  it("builds the supported search, status, appointment-date, and pagination query", () => {
    expect(buildRepairBookingsQuery({
      status: "IN_PROGRESS",
      search: "  MB-RP-123  ",
      appointmentDate: "2099-01-15",
      page: 2,
    }).toString()).toBe("status=IN_PROGRESS&search=MB-RP-123&appointmentDate=2099-01-15&page=2&limit=8");
  });

  it("builds an export query from the active filters without limiting it to a page", () => {
    expect(buildRepairBookingExportQuery({
      status: "IN_PROGRESS",
      search: "  MB-RP-123  ",
      appointmentDate: "2099-01-15",
      format: "xlsx",
    }).toString()).toBe("status=IN_PROGRESS&search=MB-RP-123&appointmentDate=2099-01-15&format=xlsx");
    expect(buildRepairBookingExportQuery({
      status: "ALL",
      search: " ",
      appointmentDate: "",
      format: "csv",
    }).toString()).toBe("format=csv");
  });

  it("labels all statuses and offers only valid next transitions", () => {
    expect(Object.values(repairBookingStatusLabels)).toEqual([
      "Pending",
      "Confirmed",
      "Technician assigned",
      "In progress",
      "Completed",
      "Cancelled",
      "Rejected",
    ]);
    expect(getNextRepairBookingStatuses("PENDING")).toEqual(["CONFIRMED", "CANCELLED", "REJECTED"]);
    expect(getNextRepairBookingStatuses("IN_PROGRESS")).toEqual(["COMPLETED", "CANCELLED"]);
    expect(getNextRepairBookingStatuses("COMPLETED")).toEqual([]);
    expect(getNextRepairBookingStatuses("CANCELLED")).toEqual([]);
    expect(getNextRepairBookingStatuses("REJECTED")).toEqual([]);
  });
});

describe("Repair admin request states", () => {
  it("shows loading state before the request resolves", () => {
    const markup = renderPanel(createQueryClient());
    expect(markup).toContain("Loading repair bookings");
    expect(markup).toContain("Download / Export Repair Requests");
    expect(markup).toContain("all booking pages matching the current search, status, and appointment-date filters");
  });

  it("shows a clear API error and retry action", () => {
    const markup = renderToStaticMarkup(
      <RepairAdminErrorNotice message="Repair list unavailable" onRetry={() => undefined} />,
    );
    expect(markup).toContain("Repair list unavailable");
    expect(markup).toContain(">Retry<");
  });

  it("shows an empty state when the filtered list has no bookings", () => {
    const client = createQueryClient();
    client.setQueryData(listKey, {
      data: [],
      meta: { page: 1, limit: 8, total: 0, totalPages: 0 },
    });

    expect(renderPanel(client)).toContain("No repair bookings yet");
  });

  it("renders a booking summary and all status filters", () => {
    const client = createQueryClient();
    const booking: RepairBookingSummary = {
      id: "repair-1",
      bookingReference: "MB-RP-ABC1234567890DEF",
      customerName: "Test Customer",
      deviceBrand: "Samsung",
      deviceModel: "Galaxy S21",
      preferredAppointmentDate: "2099-01-15T00:00:00.000Z",
      preferredAppointmentTime: "10:30",
      status: "PENDING",
      createdAt: "2026-12-25T10:00:00.000Z",
    };
    client.setQueryData(listKey, {
      data: [booking],
      meta: { page: 1, limit: 8, total: 1, totalPages: 1 },
    });

    const markup = renderPanel(client);
    expect(markup).toContain("MB-RP-ABC1234567890DEF");
    expect(markup).toContain("Test Customer");
    expect(markup).toContain("Samsung Galaxy S21");
    for (const label of Object.values(repairBookingStatusLabels)) {
      expect(markup).toContain(label);
    }
  });

  it("renders customer contact, device, issue, address, appointment, and creation details", () => {
    const markup = renderToStaticMarkup(
      <RepairBookingDetailFields
        booking={{
          id: "repair-1",
          bookingReference: "MB-RP-ABC1234567890DEF",
          customerName: "Test Customer",
          phoneNumber: "9876543210",
          deviceBrand: "Samsung",
          deviceModel: "Galaxy S21",
          repairIssue: "Screen damage",
          issueDescription: "Cracked display",
          customerAddress: "123 Test Road, Pune",
          preferredAppointmentDate: "2099-01-15T00:00:00.000Z",
          preferredAppointmentTime: "10:30",
          status: "PENDING",
          createdAt: "2026-12-25T10:00:00.000Z",
          adminNotes: null,
        }}
      />,
    );

    for (const value of [
      "Test Customer",
      "9876543210",
      "Samsung Galaxy S21",
      "Screen damage",
      "Cracked display",
      "123 Test Road, Pune",
      "10:30",
      "Booking created",
    ]) {
      expect(markup).toContain(value);
    }
    expect(markup).toContain('href="tel:9876543210"');
  });
});
