import { createHash } from "node:crypto";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { app } from "./server.js";
import { prisma } from "./lib/prisma.js";

vi.mock("./auth.js", async importOriginal => {
  const actual = await importOriginal<typeof import("./auth.js")>();
  return { ...actual, cleanupExpiredSessions: vi.fn().mockResolvedValue({ count: 0 }) };
});

function authenticateAs(role: "FOUNDER" | "ADMIN" | "STAFF" | "CUSTOMER") {
  const token = `${role.toLowerCase()}-contact-enquiry-token`;
  vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
    id: `${role.toLowerCase()}-session`,
    tokenHash: createHash("sha256").update(token).digest("hex"),
    userId: "contact-admin",
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    user: {
      id: "contact-admin",
      name: "Contact Admin",
      email: "contact-admin@example.test",
      role,
      isActive: true,
    },
  } as never);
  return `mobiedoor_session=${token}`;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("contact enquiry date ordering", () => {
  it("defaults to newest first and uses an ID tie-breaker", async () => {
    const cookie = authenticateAs("ADMIN");
    const findMany = vi.spyOn(prisma.contactEnquiry, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.contactEnquiry, "count").mockResolvedValue(0);

    const response = await request(app).get("/admin/enquiries").set("Cookie", cookie);

    expect(response.status).toBe(200);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: 0,
      take: 8,
    }));
  });

  it("sorts oldest first after applying filters and pagination", async () => {
    const cookie = authenticateAs("FOUNDER");
    const findMany = vi.spyOn(prisma.contactEnquiry, "findMany").mockResolvedValue([] as never);
    const count = vi.spyOn(prisma.contactEnquiry, "count").mockResolvedValue(0);

    const response = await request(app)
      .get("/admin/enquiries")
      .query({ status: "RESOLVED", search: "  phone  ", page: 3, limit: 4, sort: "oldest" })
      .set("Cookie", cookie);

    expect(response.status).toBe(200);
    const where = {
      status: "RESOLVED",
      OR: [
        { name: { contains: "phone" } },
        { email: { contains: "phone" } },
        { message: { contains: "phone" } },
      ],
    };
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      skip: 8,
      take: 4,
    }));
    expect(count).toHaveBeenCalledWith({ where });
  });

  it("rejects unsupported sort values", async () => {
    const cookie = authenticateAs("ADMIN");
    const findMany = vi.spyOn(prisma.contactEnquiry, "findMany");

    const response = await request(app).get("/admin/enquiries?sort=random").set("Cookie", cookie);

    expect(response.status).toBe(400);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe("contact enquiry individual deletion", () => {
  it.each(["ADMIN", "FOUNDER"] as const)("allows %s to delete and log one enquiry atomically", async role => {
    const cookie = authenticateAs(role);
    const transaction = {
      contactEnquiry: { delete: vi.fn().mockResolvedValue({ id: "contact-1" }) },
      activityLog: { create: vi.fn().mockResolvedValue({ id: "activity-1" }) },
    };
    const transactionSpy = vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transaction as never));

    const response = await request(app).delete("/admin/enquiries/contact-1").set("Cookie", cookie);

    expect(response.status).toBe(204);
    expect(transaction.contactEnquiry.delete).toHaveBeenCalledWith({ where: { id: "contact-1" } });
    expect(transaction.activityLog.create).toHaveBeenCalledWith({
      data: { userId: "contact-admin", action: "DELETE", entity: "CONTACT_ENQUIRY", entityId: "contact-1" },
    });
    expect(transactionSpy).toHaveBeenCalledOnce();
  });

  it("rejects Staff and customers before starting deletion", async () => {
    for (const role of ["STAFF", "CUSTOMER"] as const) {
      const cookie = authenticateAs(role);
      const transactionSpy = vi.spyOn(prisma, "$transaction");

      const response = await request(app).delete("/admin/enquiries/contact-1").set("Cookie", cookie);

      expect(response.status).toBe(403);
      expect(transactionSpy).not.toHaveBeenCalled();
      vi.restoreAllMocks();
    }
  });

  it("returns a safe not-found response when the selected enquiry is stale", async () => {
    const cookie = authenticateAs("ADMIN");
    const transaction = {
      contactEnquiry: { delete: vi.fn().mockRejectedValue(new Prisma.PrismaClientKnownRequestError("not found", { code: "P2025", clientVersion: "test" })) },
      activityLog: { create: vi.fn() },
    };
    vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transaction as never));

    const response = await request(app).delete("/admin/enquiries/stale-id").set("Cookie", cookie);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("CONTACT_ENQUIRY_NOT_FOUND");
    expect(response.body.error.message).not.toContain("P2025");
    expect(transaction.activityLog.create).not.toHaveBeenCalled();
  });
});

describe("contact enquiry bulk deletion", () => {
  function bulkTransaction(ids: string[]) {
    return {
      contactEnquiry: {
        findMany: vi.fn().mockResolvedValue(ids.map(id => ({ id }))),
        deleteMany: vi.fn().mockResolvedValue({ count: ids.length }),
      },
      activityLog: { createMany: vi.fn().mockResolvedValue({ count: ids.length }) },
    };
  }

  it.each(["ADMIN", "FOUNDER"] as const)("allows %s to bulk delete selected enquiries and record each deletion", async role => {
    const cookie = authenticateAs(role);
    const ids = ["contact-1", "contact-2"];
    const transaction = bulkTransaction(ids);
    vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transaction as never));

    const response = await request(app).delete("/admin/enquiries/bulk").set("Cookie", cookie).send({ ids });

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ deletedCount: 2 });
    expect(transaction.contactEnquiry.findMany).toHaveBeenCalledWith({
      where: { id: { in: ids } },
      select: { id: true },
    });
    expect(transaction.contactEnquiry.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ids } } });
    expect(transaction.activityLog.createMany).toHaveBeenCalledWith({
      data: ids.map(entityId => ({
        userId: "contact-admin",
        action: "DELETE",
        entity: "CONTACT_ENQUIRY",
        entityId,
      })),
    });
  });

  it("deduplicates IDs and rejects empty or oversized selections", async () => {
    const cookie = authenticateAs("ADMIN");
    const transaction = bulkTransaction(["contact-1"]);
    const transactionSpy = vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transaction as never));

    const duplicate = await request(app).delete("/admin/enquiries/bulk").set("Cookie", cookie).send({ ids: ["contact-1", "contact-1"] });
    const empty = await request(app).delete("/admin/enquiries/bulk").set("Cookie", cookie).send({ ids: [] });
    const tooMany = await request(app).delete("/admin/enquiries/bulk").set("Cookie", cookie).send({ ids: Array.from({ length: 51 }, (_, index) => `contact-${index}`) });

    expect(duplicate.status).toBe(200);
    expect(duplicate.body.data.deletedCount).toBe(1);
    expect(empty.status).toBe(400);
    expect(tooMany.status).toBe(400);
    expect(transactionSpy).toHaveBeenCalledOnce();
  });

  it("rejects Staff without starting a transaction", async () => {
    const cookie = authenticateAs("STAFF");
    const transactionSpy = vi.spyOn(prisma, "$transaction");

    const response = await request(app).delete("/admin/enquiries/bulk").set("Cookie", cookie).send({ ids: ["contact-1"] });

    expect(response.status).toBe(403);
    expect(transactionSpy).not.toHaveBeenCalled();
  });

  it("aborts the whole batch when a selected ID is stale", async () => {
    const cookie = authenticateAs("ADMIN");
    const transaction = bulkTransaction(["contact-1"]);
    vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transaction as never));

    const response = await request(app).delete("/admin/enquiries/bulk").set("Cookie", cookie).send({ ids: ["contact-1", "stale-id"] });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("CONTACT_ENQUIRIES_CHANGED");
    expect(response.body.error.message).toContain("no enquiries were deleted");
    expect(transaction.contactEnquiry.deleteMany).not.toHaveBeenCalled();
    expect(transaction.activityLog.createMany).not.toHaveBeenCalled();
  });

  it("rolls back if the deletion count changes before the transaction completes", async () => {
    const cookie = authenticateAs("ADMIN");
    const transaction = bulkTransaction(["contact-1", "contact-2"]);
    transaction.contactEnquiry.deleteMany.mockResolvedValue({ count: 1 });
    vi.spyOn(prisma, "$transaction").mockImplementation(async callback => callback(transaction as never));

    const response = await request(app).delete("/admin/enquiries/bulk").set("Cookie", cookie).send({ ids: ["contact-1", "contact-2"] });

    expect(response.status).toBe(409);
    expect(transaction.activityLog.createMany).not.toHaveBeenCalled();
  });

  it("returns a sanitized service error on database failure", async () => {
    const cookie = authenticateAs("ADMIN");
    vi.spyOn(prisma, "$transaction").mockRejectedValue(
      new Prisma.PrismaClientInitializationError("private connection detail", "6.19.3", "P1001"),
    );

    const response = await request(app).delete("/admin/enquiries/bulk").set("Cookie", cookie).send({ ids: ["contact-1"] });

    expect(response.status).toBe(503);
    expect(response.body.error.message).toBe("Contact enquiries are temporarily unavailable. Please try again.");
    expect(JSON.stringify(response.body)).not.toContain("private connection detail");
  });
});
