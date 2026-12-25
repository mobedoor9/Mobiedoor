import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Download, RefreshCw, X } from "lucide-react";
import { apiRequest, getApiRequestUrl, type ApiEnvelope } from "./api-client";

export type RepairBookingStatus =
  | "PENDING"
  | "CONFIRMED"
  | "TECHNICIAN_ASSIGNED"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "CANCELLED"
  | "REJECTED";

export type RepairBookingSummary = {
  id: string;
  bookingReference: string;
  customerName: string;
  deviceBrand: string;
  deviceModel: string;
  preferredAppointmentDate: string;
  preferredAppointmentTime: string;
  status: RepairBookingStatus;
  createdAt: string;
};

export type RepairBookingDetails = RepairBookingSummary & {
  phoneNumber: string;
  repairIssue: string;
  issueDescription: string | null;
  customerAddress: string;
  adminNotes: string | null;
};

export const repairBookingStatusLabels: Record<RepairBookingStatus, string> = {
  PENDING: "Pending",
  CONFIRMED: "Confirmed",
  TECHNICIAN_ASSIGNED: "Technician assigned",
  IN_PROGRESS: "In progress",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  REJECTED: "Rejected",
};

const nextRepairBookingStatuses: Record<RepairBookingStatus, RepairBookingStatus[]> = {
  PENDING: ["CONFIRMED", "CANCELLED", "REJECTED"],
  CONFIRMED: ["TECHNICIAN_ASSIGNED", "CANCELLED", "REJECTED"],
  TECHNICIAN_ASSIGNED: ["IN_PROGRESS", "CANCELLED", "REJECTED"],
  IN_PROGRESS: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
  REJECTED: [],
};

export function canManageRepairBookings(role: string) {
  return role === "ADMIN" || role === "FOUNDER";
}

export function getAdminOperationTabs(currentRole: string): Array<[string, string]> {
  const canManage = canManageRepairBookings(currentRole);
  const tabs: Array<[string, string]> = [
    ["enquiries", "Contact"],
    ["tradeins", "Trade-in"],
    ["partnerships", "Partnerships"],
    ["inventory", "Inventory"],
    ["history", "Inventory history"],
    ["activity", "Activity"],
    ["categories", "Categories"],
  ];
  if (canManage) {
    tabs.splice(2, 0, ["repair", "Repair"]);
    tabs.push(["staff", "Staff"], ["settings", "Content"]);
  }
  return tabs;
}

export function getNextRepairBookingStatuses(status: RepairBookingStatus) {
  return nextRepairBookingStatuses[status];
}

export function RepairAdminErrorNotice({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="repair-admin-error" role="alert">
      <span>{message}</span>
      <button type="button" className="small-action" onClick={onRetry}>Retry</button>
    </div>
  );
}

export function buildRepairBookingsQuery(input: {
  status: RepairBookingStatus | "ALL";
  search: string;
  appointmentDate: string;
  page: number;
}) {
  return new URLSearchParams({
    ...(input.status === "ALL" ? {} : { status: input.status }),
    ...(input.search.trim() ? { search: input.search.trim() } : {}),
    ...(input.appointmentDate ? { appointmentDate: input.appointmentDate } : {}),
    page: String(input.page),
    limit: "8",
  });
}

export function buildRepairBookingExportQuery(input: {
  status: RepairBookingStatus | "ALL";
  search: string;
  appointmentDate: string;
  format: "csv" | "xlsx";
}) {
  return new URLSearchParams({
    ...(input.status === "ALL" ? {} : { status: input.status }),
    ...(input.search.trim() ? { search: input.search.trim() } : {}),
    ...(input.appointmentDate ? { appointmentDate: input.appointmentDate } : {}),
    format: input.format,
  });
}

function formatRepairDate(date: string) {
  return new Date(date).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatRepairDateTime(date: string) {
  return new Date(date).toLocaleString("en-IN");
}

export function RepairBookingDetailFields({ booking }: { booking: RepairBookingDetails }) {
  return (
    <div className="repair-admin-detail-grid">
      <div><span>Customer</span><strong>{booking.customerName}</strong></div>
      <div><span>Mobile</span><a href={`tel:${booking.phoneNumber}`}>{booking.phoneNumber}</a></div>
      <div><span>Device</span><strong>{booking.deviceBrand} {booking.deviceModel}</strong></div>
      <div><span>Repair issue</span><strong>{booking.repairIssue}</strong></div>
      <div><span>Issue description</span><p>{booking.issueDescription || "No additional description provided."}</p></div>
      <div><span>Preferred appointment</span><strong>{formatRepairDate(booking.preferredAppointmentDate)} · {booking.preferredAppointmentTime}</strong></div>
      <div><span>Customer address</span><address>{booking.customerAddress}</address></div>
      <div><span>Booking created</span><strong>{formatRepairDateTime(booking.createdAt)}</strong></div>
      {booking.adminNotes && <div><span>Internal notes</span><p>{booking.adminNotes}</p></div>}
    </div>
  );
}

export function RepairBookingsPanel() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<RepairBookingStatus | "ALL">("ALL");
  const [search, setSearch] = useState("");
  const [appointmentDate, setAppointmentDate] = useState("");
  const [page, setPage] = useState(1);
  const [selectedIdentifier, setSelectedIdentifier] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean } | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<"csv" | "xlsx" | null>(null);
  const queryParams = buildRepairBookingsQuery({ status, search, appointmentDate, page });
  const bookings = useQuery<ApiEnvelope<RepairBookingSummary[]>>({
    queryKey: ["admin-repair-bookings", status, search, appointmentDate, page],
    queryFn: () => apiRequest<RepairBookingSummary[]>(`/admin/repair-bookings?${queryParams}`),
  });
  const detail = useQuery<RepairBookingDetails>({
    queryKey: ["admin-repair-booking", selectedIdentifier],
    queryFn: async () => {
      if (!selectedIdentifier) throw new Error("Select a repair booking to view its details.");
      const response = await apiRequest<RepairBookingDetails>(
        `/admin/repair-bookings/${encodeURIComponent(selectedIdentifier)}`,
      );
      return response.data;
    },
    enabled: selectedIdentifier !== null,
  });
  const updateStatus = useMutation<
    RepairBookingDetails,
    Error,
    { identifier: string; status: RepairBookingStatus; expectedStatus: RepairBookingStatus }
  >({
    mutationFn: async ({ identifier, status: nextStatus, expectedStatus }) => {
      const response = await apiRequest<RepairBookingDetails>(
        `/admin/repair-bookings/${encodeURIComponent(identifier)}/status`,
        {
          method: "PATCH",
          body: JSON.stringify({ status: nextStatus, expectedStatus }),
        },
      );
      return response.data;
    },
    onSuccess: async (updatedBooking, variables) => {
      setFeedback({
        message: `${updatedBooking.bookingReference} is now ${repairBookingStatusLabels[updatedBooking.status]}.`,
        error: false,
      });
      queryClient.setQueryData(["admin-repair-booking", variables.identifier], updatedBooking);
      await queryClient.invalidateQueries({ queryKey: ["admin-repair-bookings"] });
    },
    onError: error => setFeedback({
      message: error.message || "The repair booking status could not be updated.",
      error: true,
    }),
  });
  const totalPages = bookings.data?.meta?.totalPages ?? 0;
  const rows = bookings.data?.data ?? [];

  async function downloadRepairBookings(format: "csv" | "xlsx") {
    setExportOpen(false);
    setFeedback(null);
    setExportingFormat(format);
    try {
      const params = buildRepairBookingExportQuery({ status, search, appointmentDate, format });
      const response = await fetch(getApiRequestUrl(`/admin/repair-bookings/export?${params}`), { credentials: "include" });
      if (!response.ok) {
        let message = `The Repair export failed with HTTP ${response.status}.`;
        try {
          const body = await response.json() as { error?: { message?: string } };
          if (body.error?.message) message = body.error.message;
        } catch {
          message = `The Repair export failed with HTTP ${response.status}; the error response could not be read.`;
        }
        setFeedback({ message, error: true });
        return;
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      const filename = /filename="?([^";]+)"?/i.exec(response.headers.get("content-disposition") ?? "")?.[1];
      anchor.href = objectUrl;
      anchor.download = filename ?? `repair-requests-${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      setFeedback({ message: `Filtered Repair requests downloaded as ${format.toUpperCase()}.`, error: false });
    } catch (error) {
      setFeedback({
        message: error instanceof Error ? error.message : "The Repair export could not be created.",
        error: true,
      });
    } finally {
      setExportingFormat(null);
    }
  }

  return (
    <section className="repair-admin">
      <header className="repair-admin-heading">
        <div>
          <p className="eyebrow">Service operations</p>
          <h2>Repair bookings</h2>
          <p>Review appointment requests and keep each booking status up to date.</p>
        </div>
        <div className="repair-admin-actions">
          <div className="repair-admin-export">
            <button
              type="button"
              className="repair-admin-export-trigger"
              aria-haspopup="menu"
              aria-expanded={exportOpen}
              aria-controls="repair-export-menu"
              disabled={exportingFormat !== null}
              onClick={() => setExportOpen(open => !open)}
            >
              <Download size={15} aria-hidden="true" />
              {exportingFormat ? "Preparing export…" : "Download / Export Repair Requests"}
              <ChevronDown size={14} aria-hidden="true" />
            </button>
            {exportOpen && (
              <div id="repair-export-menu" className="repair-admin-export-menu" role="menu" aria-label="Export Repair requests">
                <button type="button" role="menuitem" disabled={exportingFormat !== null} onClick={() => void downloadRepairBookings("xlsx")}>Download as Excel (.xlsx)</button>
                <button type="button" role="menuitem" disabled={exportingFormat !== null} onClick={() => void downloadRepairBookings("csv")}>Download as CSV (.csv)</button>
              </div>
            )}
          </div>
          <button
            type="button"
            className="repair-admin-refresh"
            onClick={() => void bookings.refetch()}
            disabled={bookings.isFetching}
          >
            <RefreshCw size={15} aria-hidden="true" />
            {bookings.isFetching ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </header>

      <div className="repair-admin-filters">
        <label>
          Search bookings
          <input
            type="search"
            value={search}
            onChange={event => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder="Reference, customer, mobile, brand or model"
          />
        </label>
        <label>
          Status
          <select
            value={status}
            onChange={event => {
              setStatus(event.target.value as RepairBookingStatus | "ALL");
              setPage(1);
            }}
          >
            <option value="ALL">All statuses</option>
            {Object.entries(repairBookingStatusLabels).map(([value, label]) => (
              <option value={value} key={value}>{label}</option>
            ))}
          </select>
        </label>
        <label>
          Appointment date
          <input
            type="date"
            value={appointmentDate}
            onChange={event => {
              setAppointmentDate(event.target.value);
              setPage(1);
            }}
          />
        </label>
      </div>
      <p className="repair-admin-export-note">Exports all booking pages matching the current search, status, and appointment-date filters.</p>

      {feedback && (
        <p className={`repair-admin-feedback${feedback.error ? " is-error" : ""}`} role={feedback.error ? "alert" : "status"}>
          {feedback.message}
        </p>
      )}
      {bookings.isError && (
        <RepairAdminErrorNotice
          message={bookings.error instanceof Error ? bookings.error.message : "Repair bookings could not be loaded."}
          onRetry={() => void bookings.refetch()}
        />
      )}

      {bookings.isLoading ? (
        <p className="repair-admin-loading" role="status">Loading repair bookings…</p>
      ) : rows.length ? (
        <div className="repair-admin-list">
          {rows.map(booking => (
            <article className="repair-admin-row" key={booking.id}>
              <div className="repair-admin-reference">
                <strong>{booking.bookingReference}</strong>
                <span>{formatRepairDate(booking.createdAt)}</span>
              </div>
              <div className="repair-admin-customer">
                <strong>{booking.customerName}</strong>
                <span>{booking.deviceBrand} {booking.deviceModel}</span>
              </div>
              <div className="repair-admin-appointment">
                <span>{formatRepairDate(booking.preferredAppointmentDate)}</span>
                <small>{booking.preferredAppointmentTime}</small>
              </div>
              <span className={`repair-admin-status status-${booking.status.toLowerCase()}`}>
                {repairBookingStatusLabels[booking.status]}
              </span>
              <button
                type="button"
                className="small-action"
                aria-label={`View details for ${booking.bookingReference}`}
                onClick={() => {
                  setSelectedIdentifier(booking.bookingReference);
                  setFeedback(null);
                }}
              >
                View details
              </button>
            </article>
          ))}
        </div>
      ) : !bookings.isError ? (
        <div className="repair-admin-empty">
          <strong>{bookings.data?.meta?.total === 0 ? "No repair bookings yet" : "No bookings match these filters"}</strong>
          <span>Try changing the search, status, or appointment date.</span>
        </div>
      ) : null}

      <nav className="repair-admin-pagination" aria-label="Repair booking pages">
        <span>
          {bookings.data?.meta?.total ?? 0} bookings · Page {totalPages === 0 ? 0 : page} of {totalPages}
        </span>
        <div>
          <button type="button" disabled={page <= 1 || bookings.isFetching} onClick={() => setPage(current => current - 1)}>
            Previous
          </button>
          <button type="button" disabled={page >= totalPages || bookings.isFetching} onClick={() => setPage(current => current + 1)}>
            Next
          </button>
        </div>
      </nav>

      {selectedIdentifier && (
        <section className="repair-admin-detail" aria-labelledby="repair-admin-detail-title" aria-busy={detail.isFetching}>
          <header>
            <div>
              <p className="eyebrow">Booking details</p>
              <h3 id="repair-admin-detail-title">{selectedIdentifier}</h3>
            </div>
            <button type="button" className="repair-admin-close" aria-label="Close booking details" onClick={() => setSelectedIdentifier(null)}>
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          {detail.isLoading ? (
            <p className="repair-admin-loading" role="status">Loading booking details…</p>
          ) : detail.isError ? (
            <RepairAdminErrorNotice
              message={detail.error instanceof Error ? detail.error.message : "Booking details could not be loaded."}
              onRetry={() => void detail.refetch()}
            />
          ) : detail.data ? (
            <>
              <RepairBookingDetailFields booking={detail.data} />
              <div className="repair-admin-status-action">
                <label htmlFor="repair-admin-status">Update status</label>
                <select
                  id="repair-admin-status"
                  value={detail.data.status}
                  disabled={updateStatus.isPending || getNextRepairBookingStatuses(detail.data.status).length === 0}
                  onChange={event => {
                    const currentBooking = detail.data;
                    if (!currentBooking) return;
                    setFeedback(null);
                    updateStatus.mutate({
                      identifier: currentBooking.bookingReference,
                      status: event.target.value as RepairBookingStatus,
                      expectedStatus: currentBooking.status,
                    });
                  }}
                >
                  <option value={detail.data.status}>{repairBookingStatusLabels[detail.data.status]}</option>
                  {getNextRepairBookingStatuses(detail.data.status).map(nextStatus => (
                    <option value={nextStatus} key={nextStatus}>{repairBookingStatusLabels[nextStatus]}</option>
                  ))}
                </select>
                {updateStatus.isPending && <span role="status">Saving status…</span>}
              </div>
            </>
          ) : null}
        </section>
      )}
    </section>
  );
}
