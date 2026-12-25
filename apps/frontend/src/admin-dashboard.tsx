import { repairBookingStatusLabels, type RepairBookingStatus } from "./repair-admin";

export type AdminDashboardRepairRequest = {
  bookingReference: string;
  deviceBrand: string;
  deviceModel: string;
  status: RepairBookingStatus;
  preferredAppointmentDate: string;
  preferredAppointmentTime: string;
  createdAt: string;
};

export type AdminDashboardData = {
  totalProducts: number;
  publishedProducts: number;
  inventoryUnits: number;
  newContacts: number;
  newTradeIns: number;
  newPartnerships: number;
  repairBookings?: {
    totalRequests: number;
    pendingRequests: number;
    confirmedRequests: number;
    inProgressRepairs: number;
    completedRepairs: number;
    recentRequests: AdminDashboardRepairRequest[];
  };
};

export function AdminDashboardOverview({ data, canManageRepairs }: {
  data: AdminDashboardData;
  canManageRepairs: boolean;
}) {
  const repairBookings = canManageRepairs ? data.repairBookings : undefined;
  const metrics: Array<[string, number]> = [
    ["Total products", data.totalProducts],
    ["Published", data.publishedProducts],
    ["Inventory units", data.inventoryUnits],
    ["New contact enquiries", data.newContacts],
    ["Trade-in requests", data.newTradeIns],
  ];
  if (repairBookings) {
    metrics.push(
      ["Repair requests", repairBookings.totalRequests],
      ["Pending repairs", repairBookings.pendingRequests],
      ["Confirmed repairs", repairBookings.confirmedRequests],
      ["In-progress repairs", repairBookings.inProgressRepairs],
      ["Completed repairs", repairBookings.completedRepairs],
    );
  }
  metrics.push(["Partnership requests", data.newPartnerships]);

  const signals: Array<[string, number]> = [
    ["Published products", data.publishedProducts],
    ["Inventory units", data.inventoryUnits],
    ["Contact enquiries", data.newContacts],
    ["Trade-in requests", data.newTradeIns],
  ];
  if (repairBookings) signals.push(["Repair requests", repairBookings.totalRequests]);
  signals.push(["Partnership requests", data.newPartnerships]);
  const largestSignal = Math.max(1, ...signals.map(([, value]) => value));

  return (
    <>
      <div className="admin-stats">
        {metrics.map(([label, value]) => (
          <div className="admin-stat" key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <section className="admin-panel">
        <div className="admin-panel-heading">
          <div><p className="eyebrow">Live overview</p><h2>Business signals</h2></div>
        </div>
        <div className="admin-chart">
          {signals.map(([label, value]) => (
            <div className="chart-row" key={label}>
              <span>{label}</span>
              <div className="chart-track">
                <i style={{ width: `${value === 0 ? 0 : Math.max(8, value / largestSignal * 100)}%` }} />
              </div>
              <strong>{value}</strong>
            </div>
          ))}
        </div>
        {repairBookings && (
          <section className="admin-recent-repairs" aria-labelledby="admin-recent-repairs-title">
            <h3 id="admin-recent-repairs-title">Recent repair requests</h3>
            <p>{repairBookings.pendingRequests} pending booking{repairBookings.pendingRequests === 1 ? "" : "s"} need review.</p>
            {repairBookings.recentRequests.length ? (
              <div className="admin-recent-repairs-list">
                {repairBookings.recentRequests.map(booking => (
                  <article className="admin-recent-repair" key={booking.bookingReference}>
                    <div>
                      <strong>{booking.bookingReference}</strong>
                      <small>{booking.deviceBrand} {booking.deviceModel} · Appointment {formatDashboardDate(booking.preferredAppointmentDate)} at {booking.preferredAppointmentTime}</small>
                    </div>
                    <span className={`repair-admin-status status-${booking.status.toLowerCase()}`}>
                      {repairBookingStatusLabels[booking.status]}
                    </span>
                  </article>
                ))}
              </div>
            ) : <p>No repair booking activity yet.</p>}
          </section>
        )}
      </section>
    </>
  );
}

function formatDashboardDate(value: string) {
  return new Date(value).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
