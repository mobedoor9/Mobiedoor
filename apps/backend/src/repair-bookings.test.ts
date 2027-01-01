import { createHash } from "node:crypto";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { strFromU8, unzipSync } from "fflate";
import { app, fingerprintRepairBookingPayload, generateRepairBookingReference, normalizeIndianMobile, validateFutureRepairAppointment } from "./server.js";
import { prisma } from "./lib/prisma.js";
import { logger } from "./logger.js";
import { MAX_REPAIR_BOOKING_EXPORT_ROWS } from "./repair-booking-export.js";

vi.mock("./auth.js", async importOriginal => {
  const actual = await importOriginal<typeof import("./auth.js")>();
  return { ...actual, cleanupExpiredSessions: vi.fn().mockResolvedValue({ count: 0 }) };
});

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

  it("returns the saved booking when owner email delivery times out", async () => {
    const savedBooking = persistedRepairBooking();
    vi.spyOn(prisma.repairBooking, "create").mockResolvedValue(savedBooking as never);
    ownerRepairBookingNotificationMock.mockRejectedValue(new DOMException("Timed out", "TimeoutError"));
    const logError = vi.spyOn(logger, "error").mockImplementation(() => undefined);

    const response = await request(app).post("/repair-bookings").send(validRepairBookingInput());

    expect(response.status).toBe(201);
    expect(response.body.data.bookingReference).toBe(savedBooking.bookingReference);
    expect(logError).toHaveBeenCalledWith(
      "Owner repair booking notification failed after booking persistence",
      undefined,
      expect.objectContaining({ bookingId: savedBooking.id }),
    );
  });

  it("logs unavailable owner notification configuration without failing the booking", async () => {
    const savedBooking = persistedRepairBooking();
    vi.spyOn(prisma.repairBooking, "create").mockResolvedValue(savedBooking as never);
    ownerRepairBookingNotificationMock.mockResolvedValue("not-configured");
    const logError = vi.spyOn(logger, "error").mockImplementation(() => undefined);

    const response = await request(app).post("/repair-bookings").send(validRepairBookingInput());

    expect(response.status).toBe(201);
    expect(response.body.data.bookingReference).toBe(savedBooking.bookingReference);
    expect(logError).toHaveBeenCalledWith(
      "Owner repair booking notification is not configured",
      undefined,
      expect.objectContaining({
        bookingId: savedBooking.id,
        bookingReference: savedBooking.bookingReference,
      }),
    );
  });

  it("returns a matching prior repair booking for an idempotency retry without notifying again", async () => {
    const key = "repair-idempotency-key-123";
    const prior = { ...persistedRepairBooking(), status: "CONFIRMED" };
    const input = validRepairBookingInput();
    const findUnique = vi.spyOn(prisma.repairBooking, "findUnique").mockResolvedValue({
      ...prior,
      payloadHash: fingerprintRepairBookingPayload(input, null),
      customerUserId: null,
    } as never);
    const create = vi.spyOn(prisma.repairBooking, "create").mockResolvedValue(prior as never);

    const response = await request(app)
      .post("/repair-bookings")
      .set("Idempotency-Key", key)
      .send(validRepairBookingInput());

    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({
      id: prior.id,
      bookingReference: prior.bookingReference,
      status: "PENDING",
    });
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { idempotencyKey: key },
    }));
    expect(findUnique.mock.calls[0]?.[0].where).toEqual({ idempotencyKey: key });
    expect(response.body.data).not.toHaveProperty("payloadHash");
    expect(response.body.data).not.toHaveProperty("customerUserId");
    expect(create).not.toHaveBeenCalled();
    expect(ownerRepairBookingNotificationMock).not.toHaveBeenCalled();
  });

  it("replays an idempotent booking after its appointment date has passed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2100-01-15T00:00:00.000Z"));
      const key = "repair-idempotency-key-123";
      const prior = persistedRepairBooking();
      const input = validRepairBookingInput();
      const findUnique = vi.spyOn(prisma.repairBooking, "findUnique").mockResolvedValue({
        ...prior,
        payloadHash: fingerprintRepairBookingPayload(input, null),
        customerUserId: null,
      } as never);
      const create = vi.spyOn(prisma.repairBooking, "create").mockResolvedValue(prior as never);

      const response = await request(app)
        .post("/repair-bookings")
        .set("Idempotency-Key", key)
        .send(input);

      expect(response.status).toBe(201);
      expect(response.body.data).toMatchObject({
        id: prior.id,
        bookingReference: prior.bookingReference,
        status: "PENDING",
      });
      expect(findUnique).toHaveBeenCalledOnce();
      expect(create).not.toHaveBeenCalled();
      expect(ownerRepairBookingNotificationMock).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns the same booking for an idempotency key with different casing", async () => {
    const key = "repair-idempotency-key-123";
    const prior = persistedRepairBooking();
    const input = validRepairBookingInput();
    const findUnique = vi.spyOn(prisma.repairBooking, "findUnique").mockResolvedValue({
      ...prior,
      payloadHash: fingerprintRepairBookingPayload(input, null),
      customerUserId: null,
    } as never);
    const create = vi.spyOn(prisma.repairBooking, "create").mockResolvedValue(prior as never);

    const response = await request(app)
      .post("/repair-bookings")
      .set("Idempotency-Key", "REPAIR-IDEMPOTENCY-KEY-123")
      .send(validRepairBookingInput());

    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({
      id: prior.id,
      bookingReference: prior.bookingReference,
    });
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { idempotencyKey: key },
    }));
    expect(create).not.toHaveBeenCalled();
    expect(ownerRepairBookingNotificationMock).not.toHaveBeenCalled();
  });

  it("persists canonical lowercase idempotency keys", async () => {
    vi.spyOn(prisma.repairBooking, "findUnique").mockResolvedValue(null);
    const create = vi.spyOn(prisma.repairBooking, "create").mockResolvedValue(persistedRepairBooking() as never);

    const response = await request(app)
      .post("/repair-bookings")
      .set("Idempotency-Key", "Repair-Key-ABCDEFGHI")
      .send(validRepairBookingInput());

    expect(response.status).toBe(201);
    expect(create.mock.calls[0]?.[0].data).toMatchObject({
      idempotencyKey: "repair-key-abcdefghi",
      payloadHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
  });

  it("rejects an idempotency key reused with a different payload", async () => {
    const key = "repair-idempotency-key-123";
    const prior = persistedRepairBooking();
    const originalInput = validRepairBookingInput();
    const changedInput = { ...originalInput, repairIssue: "Battery damage" };
    const findUnique = vi.spyOn(prisma.repairBooking, "findUnique").mockResolvedValue({
      ...prior,
      payloadHash: fingerprintRepairBookingPayload(originalInput, null),
      customerUserId: null,
    } as never);
    const create = vi.spyOn(prisma.repairBooking, "create").mockResolvedValue(prior as never);

    const response = await request(app)
      .post("/repair-bookings")
      .set("Idempotency-Key", key)
      .send(changedInput);

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("IDEMPOTENCY_CONFLICT");
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { idempotencyKey: key },
    }));
    expect(create).not.toHaveBeenCalled();
    expect(ownerRepairBookingNotificationMock).not.toHaveBeenCalled();
  });

  it.each([
    { provider: "PostgreSQL", target: "repair_bookings_idempotency_key_key" },
    { provider: "MySQL", target: ["idempotency_key"] },
  ])("resolves concurrent idempotency creates using $provider constraint metadata", async ({ target }) => {
    const key = "repair-idempotency-key-123";
    const savedBooking = persistedRepairBooking();
    const input = validRepairBookingInput();
    const duplicate = {
      ...savedBooking,
      status: "CONFIRMED",
      payloadHash: fingerprintRepairBookingPayload(input, null),
      customerUserId: null,
    };
    const uniqueError = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
      code: "P2002",
      clientVersion: "test",
      meta: { target },
    });
    vi.spyOn(prisma.repairBooking, "findUnique")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(duplicate as never);
    const create = vi.spyOn(prisma.repairBooking, "create")
      .mockResolvedValueOnce(savedBooking as never)
      .mockRejectedValueOnce(uniqueError);

    const [first, retry] = await Promise.all([
      request(app).post("/repair-bookings").set("Idempotency-Key", key).send(input),
      request(app).post("/repair-bookings").set("Idempotency-Key", key).send(input),
    ]);

    expect(first.status).toBe(201);
    expect(retry.status).toBe(201);
    expect(create).toHaveBeenCalledTimes(2);
    expect(first.body.data.bookingReference).toBe(retry.body.data.bookingReference);
    expect(retry.body.data.status).toBe("PENDING");
    expect(retry.body.data).not.toHaveProperty("payloadHash");
    expect(retry.body.data).not.toHaveProperty("customerUserId");
    expect(ownerRepairBookingNotificationMock).toHaveBeenCalledOnce();
  });

  it("conflicts when concurrent requests use the same key with different payloads", async () => {
    const key = "repair-idempotency-key-123";
    const originalInput = validRepairBookingInput();
    const conflictingInput = { ...originalInput, repairIssue: "Battery damage" };
    const savedBooking = persistedRepairBooking();
    const existing = {
      ...savedBooking,
      payloadHash: fingerprintRepairBookingPayload(originalInput, null),
      customerUserId: null,
    };
    const uniqueError = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
      code: "P2002",
      clientVersion: "test",
      meta: { target: "idempotency_key" },
    });
    vi.spyOn(prisma.repairBooking, "findUnique")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(existing as never);
    vi.spyOn(prisma.repairBooking, "create")
      .mockResolvedValueOnce(savedBooking as never)
      .mockRejectedValueOnce(uniqueError);

    const [original, conflicting] = await Promise.all([
      request(app).post("/repair-bookings").set("Idempotency-Key", key).send(originalInput),
      request(app).post("/repair-bookings").set("Idempotency-Key", key).send(conflictingInput),
    ]);

    expect(original.status).toBe(201);
    expect(conflicting.status).toBe(409);
    expect(conflicting.body.error.code).toBe("IDEMPOTENCY_CONFLICT");
    expect(ownerRepairBookingNotificationMock).toHaveBeenCalledOnce();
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
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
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

  it.each(["STAFF", "ADMIN", "FOUNDER"] as const)("persists an active %s assignee with technician assignment atomically", async role => {
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession("admin-token", "ADMIN") as never);
    vi.spyOn(prisma.repairBooking, "findUnique").mockResolvedValue({
      id: "repair-1",
      status: "TECHNICIAN_ASSIGNED",
    } as never);
    const callOrder: string[] = [];
    const lockQueries: string[] = [];
    const queryRaw = vi.fn(async (query: TemplateStringsArray, _assigneeId: string) => {
      callOrder.push("lock-assignee");
      lockQueries.push(query.join(" "));
      return [{ id: "technician-1", role, is_active: true }];
    });
    const updateBooking = vi.fn(async () => {
      callOrder.push("update-booking");
      return { count: 1 };
    });
    const createActivity = vi.fn(async () => {
      callOrder.push("write-audit");
      return { id: "activity-1" };
    });
    const transaction = {
      repairBooking: {
        findFirst: vi.fn().mockResolvedValue({ id: "repair-1", status: "CONFIRMED", assigneeId: null }),
        updateMany: updateBooking,
      },
      $queryRaw: queryRaw,
      activityLog: { create: createActivity },
    };
    vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transaction as never));

    const response = await request(app)
      .patch("/admin/repair-bookings/repair-1/status")
      .set("Cookie", "mobiedoor_session=admin-token")
      .send({ status: "TECHNICIAN_ASSIGNED", assigneeId: "technician-1", expectedStatus: "CONFIRMED" });

    expect(response.status).toBe(200);
    expect(queryRaw).toHaveBeenCalledOnce();
    expect(lockQueries[0]).toContain("SELECT id, role, is_active");
    expect(lockQueries[0]).toContain("FOR UPDATE");
    expect(queryRaw.mock.calls[0]?.[1]).toBe("technician-1");
    expect(updateBooking).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: "TECHNICIAN_ASSIGNED", assigneeId: "technician-1" }),
    }));
    expect(createActivity).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        userId: "repair-user",
        action: "UPDATE_STATUS",
        entity: "REPAIR_BOOKING",
        entityId: "repair-1",
        metadata: expect.objectContaining({
          previousStatus: "CONFIRMED",
          newStatus: "TECHNICIAN_ASSIGNED",
          administratorId: "repair-user",
          assignedTechnicianId: "technician-1",
        }),
      }),
    }));
    expect(callOrder).toEqual(["lock-assignee", "update-booking", "write-audit"]);
  });

  it.each([
    { description: "missing", lockedRows: [] },
    { description: "inactive", lockedRows: [{ id: "technician-1", role: "STAFF", is_active: false }] },
    { description: "inactive-mysql-boolean", lockedRows: [{ id: "technician-1", role: "STAFF", is_active: 0 }] },
    { description: "disallowed-role", lockedRows: [{ id: "technician-1", role: "CUSTOMER", is_active: true }] },
  ])("rejects $description technician assignment", async ({ lockedRows }) => {
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession("admin-token", "ADMIN") as never);
    const queryRaw = vi.fn(async (_query: TemplateStringsArray, _assigneeId: string) => lockedRows);
    const updateBooking = vi.fn();
    const createActivity = vi.fn();
    const transaction = {
      repairBooking: {
        findFirst: vi.fn().mockResolvedValue({ id: "repair-1", status: "CONFIRMED", assigneeId: null }),
        updateMany: updateBooking,
      },
      $queryRaw: queryRaw,
      activityLog: { create: createActivity },
    };
    vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transaction as never));

    const response = await request(app)
      .patch("/admin/repair-bookings/repair-1/status")
      .set("Cookie", "mobiedoor_session=admin-token")
      .send({ status: "TECHNICIAN_ASSIGNED", assigneeId: "technician-1" });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_ASSIGNEE");
    expect(queryRaw).toHaveBeenCalledOnce();
    expect(updateBooking).not.toHaveBeenCalled();
    expect(createActivity).not.toHaveBeenCalled();
  });

  it("rejects technician assignment when no assignee is supplied", async () => {
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession("admin-token", "ADMIN") as never);
    const queryRaw = vi.fn();
    const updateBooking = vi.fn();
    const transaction = {
      repairBooking: {
        findFirst: vi.fn().mockResolvedValue({ id: "repair-1", status: "CONFIRMED", assigneeId: null }),
        updateMany: updateBooking,
      },
      $queryRaw: queryRaw,
      activityLog: { create: vi.fn() },
    };
    vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transaction as never));

    const response = await request(app)
      .patch("/admin/repair-bookings/repair-1/status")
      .set("Cookie", "mobiedoor_session=admin-token")
      .send({ status: "TECHNICIAN_ASSIGNED" });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_ASSIGNEE");
    expect(queryRaw).not.toHaveBeenCalled();
    expect(updateBooking).not.toHaveBeenCalled();
  });

  it("preserves an existing assignee when moving an assigned booking forward", async () => {
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession("admin-token", "ADMIN") as never);
    const transaction = {
      repairBooking: {
        findFirst: vi.fn().mockResolvedValue({
          id: "repair-1",
          status: "TECHNICIAN_ASSIGNED",
          assigneeId: "technician-1",
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      activityLog: { create: vi.fn().mockResolvedValue({ id: "activity-1" }) },
    };
    vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transaction as never));

    const response = await request(app)
      .patch("/admin/repair-bookings/repair-1/status")
      .set("Cookie", "mobiedoor_session=admin-token")
      .send({ status: "IN_PROGRESS", expectedStatus: "TECHNICIAN_ASSIGNED" });

    expect(response.status).toBe(200);
    expect(transaction.repairBooking.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.not.objectContaining({ assigneeId: expect.anything() }),
    }));
  });

  it("rejects an assignee supplied for a status other than technician assignment", async () => {
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession("admin-token", "ADMIN") as never);
    const updateBooking = vi.fn();
    const transaction = {
      repairBooking: {
        findFirst: vi.fn().mockResolvedValue({ id: "repair-1", status: "PENDING", assigneeId: null }),
        updateMany: updateBooking,
      },
      $queryRaw: vi.fn(),
      activityLog: { create: vi.fn() },
    };
    vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transaction as never));

    const response = await request(app)
      .patch("/admin/repair-bookings/repair-1/status")
      .set("Cookie", "mobiedoor_session=admin-token")
      .send({ status: "CONFIRMED", assigneeId: "technician-1" });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_ASSIGNEE");
    expect(transaction.$queryRaw).not.toHaveBeenCalled();
    expect(updateBooking).not.toHaveBeenCalled();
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
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: MAX_REPAIR_BOOKING_EXPORT_ROWS + 1,
      });
      expect(query).not.toHaveProperty("skip");
      expect(query?.select).not.toHaveProperty("id");
      expect(query?.select).not.toHaveProperty("adminNotes");
    }
  });

  it("allows exports at the row limit and rejects larger exports before serialization", async () => {
    const token = "admin-export-limit-token";
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession(token, "ADMIN") as never);
    const booking = {
      bookingReference: "MB-RP-1234567890ABCDEF",
      customerName: "Boundary Customer",
      phoneNumber: "9876543210",
      deviceBrand: "Samsung",
      deviceModel: "Galaxy S21",
      repairIssue: "Screen damage",
      issueDescription: null,
      customerAddress: "12 Example Road",
      preferredAppointmentDate: new Date("2099-01-15T00:00:00.000Z"),
      preferredAppointmentTime: "10:30",
      status: "PENDING",
      createdAt: new Date("2026-12-25T10:00:00.000Z"),
      updatedAt: new Date("2026-12-25T11:00:00.000Z"),
    };
    const findMany = vi.spyOn(prisma.repairBooking, "findMany");

    findMany.mockResolvedValue(Array.from({ length: MAX_REPAIR_BOOKING_EXPORT_ROWS }, () => booking) as never);
    const atLimit = await request(app)
      .get("/admin/repair-bookings/export?format=csv")
      .set("Cookie", `mobiedoor_session=${token}`);
    expect(atLimit.status).toBe(200);
    expect(findMany.mock.calls[0]?.[0]).toMatchObject({ take: MAX_REPAIR_BOOKING_EXPORT_ROWS + 1 });

    findMany.mockResolvedValue(Array.from({ length: MAX_REPAIR_BOOKING_EXPORT_ROWS + 1 }, () => booking) as never);
    const overLimit = await request(app)
      .get("/admin/repair-bookings/export?format=xlsx")
      .set("Cookie", `mobiedoor_session=${token}`);
    expect(overLimit.status).toBe(413);
    expect(overLimit.body.error.code).toBe("EXPORT_LIMIT_EXCEEDED");
    expect(overLimit.body.error.message).toContain(`${MAX_REPAIR_BOOKING_EXPORT_ROWS} records`);
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  it("removes XML-forbidden controls while preserving Unicode and valid XLSX structure", async () => {
    const token = "admin-export-xml-token";
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue(authenticatedSession(token, "ADMIN") as never);
    const invalidControls = "\u0000\u0001\u0008\u000B\u000C\u001F";
    vi.spyOn(prisma.repairBooking, "findMany").mockResolvedValue([{
      bookingReference: "MB-RP-1234567890ABCDEF",
      customerName: `Zoë 李 🚲${invalidControls} & <Repair>`,
      phoneNumber: "9876543210",
      deviceBrand: "Samsung",
      deviceModel: "Galaxy S21",
      repairIssue: "Screen damage",
      issueDescription: null,
      customerAddress: "12 Example Road",
      preferredAppointmentDate: new Date("2099-01-15T00:00:00.000Z"),
      preferredAppointmentTime: "10:30",
      status: "PENDING",
      createdAt: new Date("2026-12-25T10:00:00.000Z"),
      updatedAt: new Date("2026-12-25T11:00:00.000Z"),
    }] as never);

    const response = await request(app)
      .get("/admin/repair-bookings/export?format=xlsx")
      .set("Cookie", `mobiedoor_session=${token}`)
      .buffer()
      .parse(xlsxResponseParser);

    expect(response.status).toBe(200);
    const archive = unzipSync(response.body as Buffer);
    expect(Object.keys(archive).sort()).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/_rels/workbook.xml.rels",
      "xl/workbook.xml",
      "xl/worksheets/sheet1.xml",
    ]);
    const worksheet = strFromU8(archive["xl/worksheets/sheet1.xml"]!);
    expect(worksheet).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u);
    expect(worksheet).toContain("Zoë 李 🚲");
    expect(worksheet).toContain("&amp; &lt;Repair&gt;");
    expect(worksheet).toMatch(/<worksheet\b[^>]*><sheetData>[\s\S]*<\/sheetData><\/worksheet>$/u);
    expect(worksheet.match(/<row\b/g)?.length).toBe(2);
    expect(worksheet.match(/<\/row>/g)?.length).toBe(2);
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
