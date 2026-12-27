import { createHash } from "node:crypto";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { strFromU8, unzipSync } from "fflate";
import { app, generateRepairBookingReference, normalizeIndianMobile, validateFutureRepairAppointment } from "./server.js";
import { prisma } from "./lib/prisma.js";
import { logger } from "./logger.js";

const { ownerRepairBookingNotificationMock } = vi.hoisted(() => ({
  ownerRepairBookingNotificationMock: vi.fn(),
}));
vi.mock("./repair-booking-notifications.js", () => ({
  sendOwnerRepairBookingNotification: ownerRepairBookingNotificationMock,
}));

function futureDate() {
  return "2099-01-15";
}

function validRepairBookingInput() {
  return {
    customerName: "Repair Customer",
    phoneNumber: "+91 98765 43210",
    deviceBrand: "Samsung",
    deviceModel: "Galaxy S21",
    repairIssue: "Screen damage",
    issueDescription: "Cracked display",
    customerAddress: "123 Test Road, Pune",
    preferredAppointmentDate: futureDate(),
    preferredAppointmentTime: "10:30",
  };
}

function persistedRepairBooking() {
  return {
    id: "repair-notification-1",
    bookingReference: "MB-RP-1234567890ABCDEF",
    customerName: "Repair Customer",
    phoneNumber: "9876543210",
    deviceBrand: "Samsung",
    deviceModel: "Galaxy S21",
    repairIssue: "Screen damage",
    issueDescription: "Cracked display",
    customerAddress: "123 Test Road, Pune",
    preferredAppointmentDate: new Date(`${futureDate()}T00:00:00.000Z`),
    preferredAppointmentTime: "10:30",
    status: "PENDING",
    createdAt: new Date("2026-12-25T00:00:00.000Z"),
  };
}

function xlsxResponseParser(stream: request.Response, callback: (error: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = [];
  stream.on("data", (chunk: Buffer | string) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
  stream.on("end", () => callback(null, Buffer.concat(chunks)));
}

beforeEach(() => {
  ownerRepairBookingNotificationMock.mockReset().mockResolvedValue("mock-resend-email-id");
});

function authenticatedSession(token: string, role: "FOUNDER" | "ADMIN" | "STAFF" | "CUSTOMER") {
  return {
    id: "repair-session",
    tokenHash: createHash("sha256").update(token).digest("hex"),
    userId: "repair-user",
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    user: {
      id: "repair-user",
      name: "Repair Test User",
      email: "repair@example.test",
      role,
      isActive: true,
    },
  };
}

describe("Repair booking backend", () => {
  it("normalizes supported Indian mobile numbers and rejects invalid values", () => {
    expect(normalizeIndianMobile("+91 98765 43210")).toBe("9876543210");
    expect(normalizeIndianMobile("919876543210")).toBe("9876543210");
    expect(normalizeIndianMobile("(98765)43210")).toBeUndefined();
    expect(normalizeIndianMobile("12345")).toBeUndefined();
  });

  it("validates future repair appointments", () => {
    expect(validateFutureRepairAppointment(futureDate(), "10:30")).toBe(true);
    expect(validateFutureRepairAppointment(futureDate(), "09:30")).toBe(true);
    expect(validateFutureRepairAppointment(futureDate(), "18:00")).toBe(true);
    expect(validateFutureRepairAppointment("2020-01-01", "10:30")).toBe(false);
    expect(validateFutureRepairAppointment(futureDate(), "18:30")).toBe(false);
  });

  it("generates unique-looking repair references", () => {
    expect(generateRepairBookingReference()).toMatch(/^MB-RP-[A-F0-9]{16}$/);
  });

  it("retries a repair reference collision and persists on a later unique reference", async () => {
    const duplicateError = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
      code: "P2002",
      clientVersion: "test",
    });
    const createSpy = vi.spyOn(prisma.repairBooking, "create")
      .mockRejectedValueOnce(duplicateError)
      .mockResolvedValueOnce({
        id: "repair-2",
        bookingReference: "MB-RP-DEF4567890ABCDEF",
        customerName: "Retry Customer",
        phoneNumber: "9876543210",
        deviceBrand: "Apple",
        deviceModel: "iPhone",
        repairIssue: "Battery",
        issueDescription: null,
        customerAddress: "456 Test Road, Pune",
        preferredAppointmentDate: new Date(`${futureDate()}T00:00:00.000Z`),
        preferredAppointmentTime: "11:00",
        status: "PENDING",
        createdAt: new Date(),
      } as never);
    const response = await request(app).post("/repair-bookings").send({
      customerName: "Retry Customer",
      phoneNumber: "9876543210",
      deviceBrand: "Apple",
      deviceModel: "iPhone",
      repairIssue: "Battery",
      customerAddress: "456 Test Road, Pune",
      preferredAppointmentDate: futureDate(),
      preferredAppointmentTime: "11:00",
    });
    expect(response.status).toBe(201);
    expect(createSpy).toHaveBeenCalledTimes(2);
    createSpy.mockRestore();
  });

  it("creates a valid repair booking and persists normalized data", async () => {
    const createSpy = vi.spyOn(prisma.repairBooking, "create").mockResolvedValue({
      id: "repair-1",
      bookingReference: "MB-RP-ABC1234567890DEF",
      customerName: "Repair Customer",
      phoneNumber: "9876543210",
      deviceBrand: "Samsung",
      deviceModel: "Galaxy S21",
      repairIssue: "Screen damage",
      issueDescription: "Cracked display",
      customerAddress: "123 Test Road, Pune",
      preferredAppointmentDate: new Date(`${futureDate()}T00:00:00.000Z`),
      preferredAppointmentTime: "10:30",
      status: "PENDING",
      createdAt: new Date(),
    } as never);

    const response = await request(app).post("/repair-bookings").send({
      customerName: "Repair Customer",
      phoneNumber: "+91 98765 43210",
      deviceBrand: "Samsung",
      deviceModel: "Galaxy S21",
      repairIssue: "Screen damage",
      issueDescription: "Cracked display",
      customerAddress: "123 Test Road, Pune",
      preferredAppointmentDate: futureDate(),
      preferredAppointmentTime: "10:30",
    });

    expect(response.status).toBe(201);
    expect(createSpy).toHaveBeenCalledOnce();
    expect(createSpy.mock.calls[0]?.[0].data).toMatchObject({
      phoneNumber: "9876543210",
      preferredAppointmentTime: "10:30",
    });
    createSpy.mockRestore();
  });

  it("notifies the owner with persisted booking details only after the booking is saved", async () => {
    const savedBooking = persistedRepairBooking();
    const createSpy = vi.spyOn(prisma.repairBooking, "create").mockResolvedValue(savedBooking as never);

    const response = await request(app).post("/repair-bookings").send(validRepairBookingInput());

    expect(response.status).toBe(201);
    expect(createSpy).toHaveBeenCalledOnce();
    expect(ownerRepairBookingNotificationMock).toHaveBeenCalledOnce();
    expect(ownerRepairBookingNotificationMock).toHaveBeenCalledWith(expect.objectContaining({
      id: savedBooking.id,
      bookingReference: savedBooking.bookingReference,
      customerName: savedBooking.customerName,
      phoneNumber: savedBooking.phoneNumber,
      deviceBrand: savedBooking.deviceBrand,
      deviceModel: savedBooking.deviceModel,
      repairIssue: savedBooking.repairIssue,
      issueDescription: savedBooking.issueDescription,
      preferredAppointmentDate: savedBooking.preferredAppointmentDate,
      preferredAppointmentTime: savedBooking.preferredAppointmentTime,
      customerAddress: savedBooking.customerAddress,
    }));
    const persistenceCallOrder = createSpy.mock.invocationCallOrder[0];
    const notificationCallOrder = ownerRepairBookingNotificationMock.mock.invocationCallOrder[0];
    if (persistenceCallOrder === undefined || notificationCallOrder === undefined) {
      throw new Error("Expected both persistence and notification calls");
    }
    expect(persistenceCallOrder).toBeLessThan(notificationCallOrder);
  });

  it("returns the saved booking when owner email delivery fails without exposing provider details", async () => {
    const savedBooking = persistedRepairBooking();
    vi.spyOn(prisma.repairBooking, "create").mockResolvedValue(savedBooking as never);
    const providerFailure = "raw-provider-secret-and-customer-data";
    ownerRepairBookingNotificationMock.mockRejectedValue(new Error(providerFailure));
    const logError = vi.spyOn(logger, "error").mockImplementation(() => undefined);

    const response = await request(app).post("/repair-bookings").send(validRepairBookingInput());

    expect(response.status).toBe(201);
    expect(response.body.data.bookingReference).toBe(savedBooking.bookingReference);
    expect(JSON.stringify(response.body)).not.toContain(providerFailure);
    expect(logError).toHaveBeenCalledWith(
      "Owner repair booking notification failed after booking persistence",
      undefined,
      expect.objectContaining({
        bookingId: savedBooking.id,
        bookingReference: savedBooking.bookingReference,
      }),
    );
    expect(JSON.stringify(logError.mock.calls)).not.toContain(providerFailure);
  });

  it("does not notify the owner when booking persistence fails", async () => {
    vi.spyOn(prisma.repairBooking, "create").mockRejectedValue(new Error("database write failed"));

    const response = await request(app).post("/repair-bookings").send(validRepairBookingInput());

    expect(response.status).toBe(500);
    expect(ownerRepairBookingNotificationMock).not.toHaveBeenCalled();
  });

  it("rejects missing fields and invalid mobile/appointment values", async () => {
    const createSpy = vi.spyOn(prisma.repairBooking, "create");
    const missing = await request(app).post("/repair-bookings").send({});
    const invalid = await request(app).post("/repair-bookings").send({
      customerName: "Repair Customer",
      phoneNumber: "12345",
      deviceBrand: "Samsung",
      deviceModel: "Galaxy S21",
      repairIssue: "Screen damage",
      customerAddress: "123 Test Road, Pune",
      preferredAppointmentDate: "2020-01-01",
      preferredAppointmentTime: "18:30",
    });
    expect(missing.status).toBe(400);
    expect(invalid.status).toBe(400);
    expect(createSpy).not.toHaveBeenCalled();
    createSpy.mockRestore();
  });

  it("blocks unauthenticated repair list access", async () => {
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(null);
    const response = await request(app).get("/admin/repair-bookings");
    expect(response.status).toBe(401);
  });

  it("blocks unauthenticated individual repair retrieval", async () => {
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(null);
    const response = await request(app).get("/admin/repair-bookings/MB-RP-ABC1234567");
    expect(response.status).toBe(401);
  });

  it.each(["ADMIN", "FOUNDER"] as const)("allows an authorized %s to retrieve an individual repair booking", async role => {
    const token = `${role.toLowerCase()}-token`;
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession(token, role) as never);
    const findBooking = vi.spyOn(prisma.repairBooking, "findFirst").mockResolvedValue({
      id: "repair-1",
      bookingReference: "MB-RP-ABC1234567890DEF",
      status: "PENDING",
    } as never);
    const response = await request(app)
      .get("/admin/repair-bookings/MB-RP-ABC1234567890DEF")
      .set("Cookie", `mobiedoor_session=${token}`);
    expect(response.status).toBe(200);
    expect(findBooking).toHaveBeenCalledWith(expect.objectContaining({
      select: expect.objectContaining({
        bookingReference: true,
        phoneNumber: true,
        repairIssue: true,
        issueDescription: true,
        customerAddress: true,
        createdAt: true,
      }),
    }));
    const detailCall = findBooking.mock.calls[0];
    if (!detailCall) throw new Error("Expected the detail lookup to run");
    const detailArgs = detailCall[0];
    if (!detailArgs) throw new Error("Expected detail lookup arguments");
    const detailSelect = detailArgs.select;
    if (!detailSelect) throw new Error("Expected the detail lookup to select dashboard fields");
    expect(detailSelect).not.toHaveProperty("customerUserId");
    expect(detailSelect).not.toHaveProperty("assigneeId");
  });

  it.each(["ADMIN", "FOUNDER"] as const)("supports paginated, filtered repair list access for %s", async role => {
    const token = `${role.toLowerCase()}-token`;
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession(token, role) as never);
    const findMany = vi.spyOn(prisma.repairBooking, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.repairBooking, "count").mockResolvedValue(1);
    vi.spyOn(prisma, "$transaction").mockResolvedValue([[], 1] as never);

    const response = await request(app)
      .get("/admin/repair-bookings")
      .set("Cookie", `mobiedoor_session=${token}`)
      .query({ page: 1, limit: 8, status: "PENDING", search: "Samsung", appointmentDate: futureDate() });

    expect(response.status).toBe(200);
    expect(response.body.meta).toEqual({ page: 1, limit: 8, total: 1, totalPages: 1 });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        status: "PENDING",
        preferredAppointmentDate: {
          gte: new Date(`${futureDate()}T00:00:00.000Z`),
          lt: new Date("2099-01-16T00:00:00.000Z"),
        },
        OR: expect.arrayContaining([
          { bookingReference: { contains: "Samsung" } },
          { customerName: { contains: "Samsung" } },
          { phoneNumber: { contains: "Samsung" } },
          { deviceBrand: { contains: "Samsung" } },
          { deviceModel: { contains: "Samsung" } },
        ]),
      }),
      select: expect.objectContaining({
        id: true,
        bookingReference: true,
        customerName: true,
        deviceBrand: true,
        deviceModel: true,
        status: true,
      }),
    }));
    const listQuery = findMany.mock.calls[0]?.[0];
    expect(listQuery).toBeDefined();
    expect(listQuery?.select).not.toHaveProperty("phoneNumber");
    expect(listQuery?.select).not.toHaveProperty("customerAddress");
  });

  it("rejects malformed appointment-date filters", async () => {
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession("admin-token", "ADMIN") as never);
    const response = await request(app)
      .get("/admin/repair-bookings")
      .set("Cookie", "mobiedoor_session=admin-token")
      .query({ appointmentDate: "2099-02-31" });

    expect(response.status).toBe(400);
  });

  it.each(["STAFF", "CUSTOMER"] as const)("blocks %s from listing or viewing Repair bookings", async role => {
    const token = `${role.toLowerCase()}-token`;
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession(token, role) as never);

    const listed = await request(app)
      .get("/admin/repair-bookings")
      .set("Cookie", `mobiedoor_session=${token}`);
    const viewed = await request(app)
      .get("/admin/repair-bookings/MB-RP-ABC1234567890DEF")
      .set("Cookie", `mobiedoor_session=${token}`);

    expect(listed.status).toBe(403);
    expect(viewed.status).toBe(403);
  });

  it.each(["STAFF", "CUSTOMER"] as const)("rejects %s status updates", async role => {
    const token = `${role.toLowerCase()}-token`;
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession(token, role) as never);
    const response = await request(app)
      .patch("/admin/repair-bookings/repair-1/status")
      .set("Cookie", `mobiedoor_session=${token}`)
      .send({ status: "CONFIRMED" });
    expect(response.status).toBe(403);
  });

  it("allows founder status updates and rejects invalid transitions", async () => {
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession("founder-token", "FOUNDER") as never);
    vi.spyOn(prisma.repairBooking, "findUnique").mockResolvedValue({
      id: "repair-1",
      status: "CONFIRMED",
    } as never);

    const transaction = {
      repairBooking: {
        findFirst: vi.fn().mockResolvedValue({ id: "repair-1", status: "PENDING" }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      activityLog: {
        create: vi.fn().mockResolvedValue({ id: "repair-activity-1" }),
      },
    };
    vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transaction as never));
    vi.spyOn(prisma.activityLog, "create").mockResolvedValue({ id: "activity-1" } as never);

    const allowed = await request(app)
      .patch("/admin/repair-bookings/repair-1/status")
      .set("Cookie", "mobiedoor_session=founder-token")
      .send({ status: "CONFIRMED" });
    expect(allowed.status).toBe(200);
    expect(transaction.activityLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        userId: "repair-user",
        action: "UPDATE_STATUS",
        entityId: "repair-1",
        metadata: expect.objectContaining({
          previousStatus: "PENDING",
          newStatus: "CONFIRMED",
          administratorId: "repair-user",
          timestamp: expect.any(String),
        }),
        createdAt: expect.any(Date),
      }),
    }));

    transaction.repairBooking.findFirst.mockResolvedValue({ id: "repair-1", status: "PENDING" });
    const invalid = await request(app)
      .patch("/admin/repair-bookings/repair-1/status")
      .set("Cookie", "mobiedoor_session=founder-token")
      .send({ status: "COMPLETED" });
    expect(invalid.status).toBe(400);
  });

  it("returns a conflict when Prisma reports a serialization or deadlock conflict", async () => {
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession("founder-token", "FOUNDER") as never);
    const serializationConflict = new Prisma.PrismaClientKnownRequestError("Transaction write conflict or deadlock", {
      code: "P2034",
      clientVersion: "test",
    });
    vi.spyOn(prisma, "$transaction").mockRejectedValue(serializationConflict);

    const response = await request(app)
      .patch("/admin/repair-bookings/repair-1/status")
      .set("Cookie", "mobiedoor_session=founder-token")
      .send({ status: "CONFIRMED", expectedStatus: "PENDING" });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("STATUS_CONFLICT");
  });

  it.each(["ADMIN", "FOUNDER"] as const)("exports filtered CSV and XLSX Repair requests for %s", async role => {
    const token = `${role.toLowerCase()}-export-token`;
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession(token, role) as never);
    const booking = {
      id: "must-not-export-id",
      bookingReference: "MB-RP-1234567890ABCDEF",
      customerName: '=HYPERLINK("https://example.test")',
      phoneNumber: "9876543210",
      deviceBrand: "Samsung",
      deviceModel: "Galaxy S21",
      repairIssue: "Screen damage",
      issueDescription: "Cracked display & touch issue",
      customerAddress: "12 Example Road, Pune",
      preferredAppointmentDate: new Date("2099-01-15T00:00:00.000Z"),
      preferredAppointmentTime: "10:30",
      status: "PENDING",
      createdAt: new Date("2026-12-25T10:00:00.000Z"),
      updatedAt: new Date("2026-12-25T11:00:00.000Z"),
      adminNotes: "must-not-export-admin-notes",
    };
    const findMany = vi.spyOn(prisma.repairBooking, "findMany").mockResolvedValue([booking] as never);

    for (const format of ["csv", "xlsx"] as const) {
      const exportRequest = request(app)
        .get("/admin/repair-bookings/export")
        .query({ status: "PENDING", search: " MB-RP-123 ", appointmentDate: futureDate(), format })
        .set("Cookie", `mobiedoor_session=${token}`);
      const response = format === "xlsx"
        ? await exportRequest.buffer().parse(xlsxResponseParser)
        : await exportRequest;

      expect(response.status).toBe(200);
      expect(response.headers["content-disposition"]).toMatch(/^attachment; filename="repair-requests-\d{4}-\d{2}-\d{2}\.(csv|xlsx)"$/);
      expect(response.headers["content-disposition"]).toContain(`.${format}"`);
      expect(response.headers["content-type"]).toContain(format === "csv" ? "text/csv" : "spreadsheetml.sheet");
      const exportedData = format === "csv"
        ? response.text as string
        : strFromU8(unzipSync(response.body as Buffer)["xl/worksheets/sheet1.xml"]);
      for (const field of [
        "Booking reference",
        "Customer name",
        "Mobile number",
        "Device brand",
        "Device model",
        "Repair issue",
        "Description",
        "Service address",
        "Preferred appointment date",
        "Preferred time slot",
        "Booking status",
        "Created date",
        "Last updated date",
        "MB-RP-1234567890ABCDEF",
        "Cracked display",
        "12 Example Road, Pune",
        "2026-12-25T11:00:00.000Z",
      ]) expect(exportedData).toContain(field);
      expect(exportedData).not.toContain("must-not-export-id");
      expect(exportedData).not.toContain("must-not-export-admin-notes");
      if (format === "csv") expect(exportedData).toContain(`'=HYPERLINK(""https://example.test"")`);
      else {
        expect(exportedData).toContain("t=\"inlineStr\"");
        expect(exportedData).toContain("&amp;");
      }
    }

    expect(findMany).toHaveBeenCalledTimes(2);
    for (const [query] of findMany.mock.calls) {
      expect(query).toMatchObject({
        where: {
          status: "PENDING",
          preferredAppointmentDate: {
            gte: new Date(`${futureDate()}T00:00:00.000Z`),
            lt: new Date("2099-01-16T00:00:00.000Z"),
          },
          OR: expect.arrayContaining([
            { bookingReference: { contains: "MB-RP-123" } },
            { customerName: { contains: "MB-RP-123" } },
            { phoneNumber: { contains: "MB-RP-123" } },
            { deviceBrand: { contains: "MB-RP-123" } },
            { deviceModel: { contains: "MB-RP-123" } },
            { repairIssue: { contains: "MB-RP-123" } },
          ]),
        },
        orderBy: { createdAt: "desc" },
      });
      expect(query).not.toHaveProperty("skip");
      expect(query).not.toHaveProperty("take");
      expect(query?.select).not.toHaveProperty("id");
      expect(query?.select).not.toHaveProperty("adminNotes");
    }
  });

  it.each(["STAFF", "CUSTOMER"] as const)("denies %s access to Repair exports", async role => {
    const token = `${role.toLowerCase()}-export-denied-token`;
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession(token, role) as never);
    const findMany = vi.spyOn(prisma.repairBooking, "findMany");

    const response = await request(app)
      .get("/admin/repair-bookings/export?format=csv")
      .set("Cookie", `mobiedoor_session=${token}`);

    expect(response.status).toBe(403);
    expect(findMany).not.toHaveBeenCalled();
  });

  it.each(["ADMIN", "FOUNDER"] as const)("includes Repair metrics and recent activity for %s dashboard access", async role => {
    const token = `${role.toLowerCase()}-dashboard-token`;
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession(token, role) as never);
    const recentRequest = {
      bookingReference: "MB-RP-DASHBOARD123456",
      deviceBrand: "Samsung",
      deviceModel: "Galaxy S21",
      status: "PENDING",
      preferredAppointmentDate: new Date("2099-01-15T00:00:00.000Z"),
      preferredAppointmentTime: "10:30",
      createdAt: new Date("2026-12-25T10:00:00.000Z"),
    };
    const transaction = vi.spyOn(prisma, "$transaction")
      .mockResolvedValueOnce([8, 6, { _sum: { stockQuantity: 14 } }, 2, 5, 3, []] as never)
      .mockResolvedValueOnce([10, 4, 2, 1, 1, [recentRequest]] as never);

    const response = await request(app)
      .get("/admin/dashboard")
      .set("Cookie", `mobiedoor_session=${token}`);

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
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
          bookingReference: recentRequest.bookingReference,
          deviceBrand: "Samsung",
          deviceModel: "Galaxy S21",
          status: "PENDING",
        }],
      },
    });
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it("keeps legacy dashboard metrics when only repair_bookings is missing", async () => {
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession("admin-missing-repair", "ADMIN") as never);
    vi.spyOn(prisma, "$transaction")
      .mockResolvedValueOnce([8, 6, { _sum: { stockQuantity: 14 } }, 2, 5, 3, []] as never)
      .mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError(
        "The table `repair_bookings` does not exist",
        { code: "P2021", clientVersion: "test", meta: { table: "repair_bookings" } },
      ));
    const logError = vi.spyOn(logger, "error").mockImplementation(() => undefined);

    const response = await request(app)
      .get("/admin/dashboard")
      .set("Cookie", "mobiedoor_session=admin-missing-repair");

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      totalProducts: 8,
      publishedProducts: 6,
      inventoryUnits: 14,
      newContacts: 2,
      newTradeIns: 5,
      newPartnerships: 3,
    });
    expect(response.body.data).not.toHaveProperty("repairBookings");
    expect(logError).toHaveBeenCalledWith(
      "Admin dashboard Repair dependency unavailable: repair_bookings table is missing",
      undefined,
      expect.objectContaining({ prismaCode: "P2021", missingTable: "repair_bookings" }),
    );
  });

  it("propagates unrelated dashboard database failures", async () => {
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession("admin-dashboard-error", "ADMIN") as never);
    vi.spyOn(prisma, "$transaction")
      .mockResolvedValueOnce([8, 6, { _sum: { stockQuantity: 14 } }, 2, 5, 3, []] as never)
      .mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError(
        "contact_enquiries query failed",
        { code: "P2024", clientVersion: "test" },
      ));

    const response = await request(app)
      .get("/admin/dashboard")
      .set("Cookie", "mobiedoor_session=admin-dashboard-error");

    expect(response.status).toBe(503);
  });

  it("omits Repair metrics and queries for Staff dashboard access", async () => {
    const token = "staff-dashboard-token";
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession(token, "STAFF") as never);
    vi.spyOn(prisma, "$transaction").mockResolvedValueOnce([8, 6, { _sum: { stockQuantity: 14 } }, 2, 5, 3, []] as never);
    const repairCount = vi.spyOn(prisma.repairBooking, "count");
    const repairFindMany = vi.spyOn(prisma.repairBooking, "findMany");

    const response = await request(app)
      .get("/admin/dashboard")
      .set("Cookie", `mobiedoor_session=${token}`);

    expect(response.status).toBe(200);
    expect(response.body.data.newTradeIns).toBe(5);
    expect(response.body.data).not.toHaveProperty("repairBookings");
    expect(repairCount).not.toHaveBeenCalled();
    expect(repairFindMany).not.toHaveBeenCalled();
  });
});
