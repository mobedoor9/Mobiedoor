import "dotenv/config";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanupIntegrationTestFixtures, trackIntegrationFixtureDependents, type IntegrationFixtureIds } from "./integration-fixture-cleanup.js";
import { validateTestDatabaseUrl } from "./integration-test-database.js";

const configuredTestDatabaseUrl = process.env.TEST_DATABASE_URL;
const testDatabaseUrl = configuredTestDatabaseUrl?.trim()
  ? validateTestDatabaseUrl(configuredTestDatabaseUrl)
  : undefined;

if (!testDatabaseUrl) {
  throw new Error("TEST_DATABASE_URL is required for database integration tests.");
} else {
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.NODE_ENV = "test";

  const { app } = await import("./server.js");
  const { hashPassword, verifyPassword } = await import("./auth.js");
  const { prisma } = await import("./lib/prisma.js");
  app.set("trust proxy", 1);
  const fixturePrefix = `integration-${Date.now()}`;
  const password = "Integration-password-2026!";
  const users: Record<"founder" | "admin" | "staff" | "customer" | "inactive" | "lastAdmin", { id: string; email: string }> = {} as never;
  const fixtureIds: IntegrationFixtureIds = {
    productIds: [],
    userIds: [],
    enquiryIds: [],
    repairBookingIds: [],
    sessionIds: [],
    activityLogIds: [],
    inventoryAdjustmentIds: [],
  };
  const productIds = fixtureIds.productIds;
  const enquiryIds = fixtureIds.enquiryIds;
  const tradeEnquiryIds: string[] = [];
  const partnershipEnquiryIds: string[] = [];
  const categoryIds: string[] = [];
  const settingKeys: string[] = [];
  let loginRequestId = 0;

  async function login(email: string) {
    const agent = request.agent(app);
    const response = await agent.post("/auth/login")
      .set("X-Forwarded-For", `198.51.100.${++loginRequestId}`)
      .send({ email, password });
    expect(response.status).toBe(200);
    expect(response.headers["set-cookie"]).toHaveLength(1);
    expect(response.headers["set-cookie"][0]).toContain("mobiedoor_session=");
    expect(response.headers["set-cookie"][0]).toContain("HttpOnly");
    expect(response.headers["set-cookie"][0]).toContain("SameSite=Lax");
    expect(response.headers["set-cookie"][0]).toContain("Max-Age=28800");
    expect((await agent.get("/auth/me")).status).toBe(200);
    const user = Object.values(users).find(candidate => candidate.email === email);
    if (user) {
      const sessions = await prisma.session.findMany({ where: { userId: user.id }, select: { id: true } });
      fixtureIds.sessionIds.push(...sessions.map(session => session.id));
    }
    return agent;
  }

  async function createProduct(agent: ReturnType<typeof request.agent>, suffix: string) {
    const response = await agent.post("/admin/products").send({
      name: `${fixturePrefix} ${suffix}`,
      sku: `${fixturePrefix}-${suffix}`.slice(0, 80),
      brand: "MobieDoor Test",
      model: suffix,
      slug: `${fixturePrefix}-${suffix}`.toLowerCase(),
      description: "Controlled integration-test product record.",
      priceInPaise: 6_500_000,
      originalPriceInPaise: 10_000_000,
      condition: "EXCELLENT",
      category: "Integration",
      stockQuantity: 2,
      specifications: {},
      imageUrls: [],
      isPublished: false,
    });
    if (typeof response.body.data?.id === "string") productIds.push(response.body.data.id);
    expect(response.status).toBe(201);
    expect(response.body.data.priceInPaise).toBe(6_500_000);
    expect(response.body.data.originalPriceInPaise).toBe(10_000_000);
    return response.body.data.id as string;
  }

  async function createPasswordTestUser(suffix: string, role: "ADMIN" | "STAFF") {
    const user = await prisma.user.create({
      data: {
        name: `${fixturePrefix} ${suffix}`,
        email: `${fixturePrefix}-${suffix}@example.test`,
        passwordHash: await hashPassword(password),
        role,
      },
      select: { id: true, email: true },
    });
    fixtureIds.userIds.push(user.id);
    return user;
  }

  async function createRepairBooking(suffix: string) {
    const bookingReference = `MB-RP-${Date.now().toString(36)}-${suffix.slice(0, 5)}-${Math.random().toString(36).slice(2, 10)}`;
    const booking = await prisma.repairBooking.create({
      data: {
        bookingReference,
        customerName: `${fixturePrefix} Repair Customer`,
        phoneNumber: "9876543210",
        deviceBrand: "Integration Test",
        deviceModel: "Concurrency Fixture",
        repairIssue: "Screen damage",
        issueDescription: "Controlled integration-test booking.",
        customerAddress: "Integration Test Address",
        preferredAppointmentDate: new Date("2099-01-15T00:00:00.000Z"),
        preferredAppointmentTime: "10:30",
        status: "CONFIRMED",
      },
    });
    fixtureIds.repairBookingIds.push(booking.id);
    return booking;
  }

  async function cleanupPasswordTestUser(userId: string) {
    const userFixtureIds: IntegrationFixtureIds = {
      productIds: [],
      userIds: [userId],
      enquiryIds: [],
      repairBookingIds: [],
      sessionIds: [],
      activityLogIds: [],
      inventoryAdjustmentIds: [],
    };
    const dependents = await trackIntegrationFixtureDependents(prisma, userFixtureIds);
    await cleanupIntegrationTestFixtures(prisma, { ...userFixtureIds, ...dependents });
    const trackedIndex = fixtureIds.userIds.indexOf(userId);
    if (trackedIndex !== -1) fixtureIds.userIds.splice(trackedIndex, 1);
  }

  beforeAll(async () => {
    const existingPrivilegedUsers = await prisma.user.count({ where: { role: { in: ["FOUNDER", "ADMIN"] } } });
    if (existingPrivilegedUsers > 0) {
      throw new Error("Backend integration tests require a test database without pre-existing Founder or Admin accounts.");
    }
    const passwordHash = await hashPassword(password);
    users.founder = await prisma.user.create({ data: { name: `${fixturePrefix} Founder`, email: `${fixturePrefix}-founder@example.test`, passwordHash, role: "FOUNDER" }, select: { id: true, email: true } });
    fixtureIds.userIds.push(users.founder.id);
    users.admin = await prisma.user.create({ data: { name: `${fixturePrefix} Admin`, email: `${fixturePrefix}-admin@example.test`, passwordHash, role: "ADMIN" }, select: { id: true, email: true } });
    fixtureIds.userIds.push(users.admin.id);
    users.staff = await prisma.user.create({ data: { name: `${fixturePrefix} Staff`, email: `${fixturePrefix}-staff@example.test`, passwordHash, role: "STAFF" }, select: { id: true, email: true } });
    fixtureIds.userIds.push(users.staff.id);
    users.customer = await prisma.user.create({ data: { name: `${fixturePrefix} Customer`, email: `${fixturePrefix}-customer@example.test`, passwordHash, role: "CUSTOMER" }, select: { id: true, email: true } });
    fixtureIds.userIds.push(users.customer.id);
    users.inactive = await prisma.user.create({ data: { name: `${fixturePrefix} Inactive`, email: `${fixturePrefix}-inactive@example.test`, passwordHash, role: "STAFF", isActive: false }, select: { id: true, email: true } });
    fixtureIds.userIds.push(users.inactive.id);
    users.lastAdmin = await prisma.user.create({ data: { name: `${fixturePrefix} Last Admin`, email: `${fixturePrefix}-last-admin@example.test`, passwordHash, role: "ADMIN" }, select: { id: true, email: true } });
    fixtureIds.userIds.push(users.lastAdmin.id);
  });

  afterAll(async () => {
    try {
      const dependents = await trackIntegrationFixtureDependents(prisma, fixtureIds);
      fixtureIds.sessionIds.push(...dependents.sessionIds);
      fixtureIds.activityLogIds.push(...dependents.activityLogIds);
      fixtureIds.inventoryAdjustmentIds.push(...dependents.inventoryAdjustmentIds);
      await prisma.$transaction([
        prisma.tradeInEnquiry.deleteMany({ where: { id: { in: tradeEnquiryIds } } }),
        prisma.partnershipEnquiry.deleteMany({ where: { id: { in: partnershipEnquiryIds } } }),
        prisma.category.deleteMany({ where: { id: { in: categoryIds } } }),
        prisma.websiteSetting.deleteMany({ where: { key: { in: settingKeys } } }),
      ]);
      await cleanupIntegrationTestFixtures(prisma, fixtureIds);
    } finally {
      await prisma.$disconnect();
    }
  });

  describe("authenticated database workflows", () => {
    it("supports login, session lookup, logout, and invalidation", async () => {
      const agent = await login(users.founder.email);
      expect((await agent.get("/auth/me")).status).toBe(200);
      expect((await agent.post("/auth/logout")).status).toBe(204);
      expect((await agent.get("/auth/me")).status).toBe(401);
    });

    it("keeps simultaneous sessions for the same account independent", async () => {
      const before = await prisma.session.count({ where: { userId: users.customer.id } });
      const firstDevice = await login(users.customer.email);
      const secondDevice = await login(users.customer.email);

      expect(await prisma.session.count({ where: { userId: users.customer.id } })).toBe(before + 2);
      expect((await firstDevice.get("/auth/me")).status).toBe(200);
      expect((await secondDevice.get("/auth/me")).status).toBe(200);
      expect((await firstDevice.post("/auth/logout")).status).toBe(204);
      expect((await firstDevice.get("/auth/me")).status).toBe(401);
      expect((await secondDevice.get("/auth/me")).status).toBe(200);
    });

    it("atomically changes an isolated staff fixture password without affecting the shared staff fixture", async () => {
      const targetStaff = await createPasswordTestUser("password-revocation-staff", "STAFF");
      const administrator = await login(users.admin.email);
      const otherAdministratorSession = await login(users.admin.email);
      const targetFirstSession = await login(targetStaff.email);
      const targetSecondSession = await login(targetStaff.email);
      const otherUserSession = await login(users.customer.email);
      const previousHash = (await prisma.user.findUniqueOrThrow({
        where: { id: targetStaff.id },
        select: { passwordHash: true },
      })).passwordHash;
      const sharedStaffHash = (await prisma.user.findUniqueOrThrow({
        where: { id: users.staff.id },
        select: { passwordHash: true },
      })).passwordHash;
      const firstReplacement = "replacement-password-one-2026!";
      const secondReplacement = "replacement-password-two-2026!";

      const responses = await Promise.all([
        administrator.patch(`/admin/staff/${targetStaff.id}`).send({ password: firstReplacement }),
        administrator.patch(`/admin/staff/${targetStaff.id}`).send({ password: secondReplacement }),
      ]);

      expect(responses.map(response => response.status)).toEqual([200, 200]);
      expect(responses.every(response => !("passwordHash" in response.body.data))).toBe(true);
      expect(responses.every(response => !JSON.stringify(response.body).includes("replacement-password"))).toBe(true);
      expect((await targetFirstSession.get("/auth/me")).status).toBe(401);
      expect((await targetSecondSession.get("/auth/me")).status).toBe(401);
      expect((await administrator.get("/auth/me")).status).toBe(200);
      expect((await otherAdministratorSession.get("/auth/me")).status).toBe(200);
      expect((await otherUserSession.get("/auth/me")).status).toBe(200);
      expect(await prisma.session.count({ where: { userId: targetStaff.id } })).toBe(0);

      const updatedHash = (await prisma.user.findUniqueOrThrow({
        where: { id: targetStaff.id },
        select: { passwordHash: true },
      })).passwordHash;
      expect(updatedHash).not.toBe(previousHash);
      expect(
        await verifyPassword(firstReplacement, updatedHash) ||
        await verifyPassword(secondReplacement, updatedHash),
      ).toBe(true);

      const firstLogin = await request(app).post("/auth/login").send({
        email: targetStaff.email,
        password: firstReplacement,
      });
      const secondLogin = await request(app).post("/auth/login").send({
        email: targetStaff.email,
        password: secondReplacement,
      });
      expect([firstLogin.status, secondLogin.status].sort()).toEqual([200, 401]);
      expect((await prisma.user.findUniqueOrThrow({
        where: { id: users.staff.id },
        select: { passwordHash: true },
      })).passwordHash).toBe(sharedStaffHash);
      const sharedStaffSession = await login(users.staff.email);
      expect((await sharedStaffSession.get("/auth/me")).status).toBe(200);
    }, 20_000);

    it("revokes the administrator's own sessions when they change their own password", async () => {
      const selfAdministrator = await createPasswordTestUser("self-password-change-admin", "ADMIN");
      try {
        const sharedAdminHash = (await prisma.user.findUniqueOrThrow({
          where: { id: users.lastAdmin.id },
          select: { passwordHash: true },
        })).passwordHash;
        const administrator = await login(selfAdministrator.email);
        const otherDevice = await login(selfAdministrator.email);
        const replacementPassword = "self-password-change-2026!";

        const changed = await administrator.patch(`/admin/staff/${selfAdministrator.id}`)
          .send({ password: replacementPassword });
        expect(changed.status).toBe(200);
        expect((await administrator.get("/auth/me")).status).toBe(401);
        expect((await otherDevice.get("/auth/me")).status).toBe(401);

        const replacementDevice = request.agent(app);
        const replacementLogin = await replacementDevice.post("/auth/login").send({
          email: selfAdministrator.email,
          password: replacementPassword,
        });
        expect(replacementLogin.status).toBe(200);

        const restored = await replacementDevice.patch(`/admin/staff/${selfAdministrator.id}`).send({ password });
        expect(restored.status).toBe(200);
        expect((await replacementDevice.get("/auth/me")).status).toBe(401);
        const restoredUser = await prisma.user.findUniqueOrThrow({
          where: { id: selfAdministrator.id },
          select: { passwordHash: true },
        });
        expect(await verifyPassword(password, restoredUser.passwordHash)).toBe(true);
        expect((await prisma.user.findUniqueOrThrow({
          where: { id: users.lastAdmin.id },
          select: { passwordHash: true },
        })).passwordHash).toBe(sharedAdminHash);
        const sharedAdminSession = await login(users.lastAdmin.email);
        expect((await sharedAdminSession.get("/auth/me")).status).toBe(200);
      } finally {
        await cleanupPasswordTestUser(selfAdministrator.id);
      }
    }, 10_000);

    it("rolls back the password and session changes together when the transaction fails", async () => {
      const targetStaff = await createPasswordTestUser("password-rollback-staff", "STAFF");
      const targetSession = await login(targetStaff.email);
      const before = await prisma.user.findUniqueOrThrow({
        where: { id: targetStaff.id },
        select: { passwordHash: true },
      });
      const sessionCountBefore = await prisma.session.count({ where: { userId: targetStaff.id } });
      const replacementHash = await hashPassword("rollback-password-2026!");

      await expect(prisma.$transaction(async transaction => {
        await transaction.user.update({
          where: { id: targetStaff.id },
          data: { passwordHash: replacementHash },
        });
        await transaction.session.deleteMany({ where: { userId: targetStaff.id } });
        throw new Error("Force the test transaction to roll back.");
      })).rejects.toThrow("Force the test transaction to roll back.");

      const after = await prisma.user.findUniqueOrThrow({
        where: { id: targetStaff.id },
        select: { passwordHash: true },
      });
      expect(after.passwordHash).toBe(before.passwordHash);
      expect(await prisma.session.count({ where: { userId: targetStaff.id } })).toBe(sessionCountBefore);
      expect((await targetSession.get("/auth/me")).status).toBe(200);
    });

    it("removes an expired persisted session when the user refreshes", async () => {
      const previousSessionIds = new Set((await prisma.session.findMany({
        where: { userId: users.customer.id },
        select: { id: true },
      })).map(session => session.id));
      const agent = await login(users.customer.email);
      const session = (await prisma.session.findMany({
        where: { userId: users.customer.id },
        select: { id: true },
      })).find(candidate => !previousSessionIds.has(candidate.id));
      expect(session).toBeDefined();
      if (!session) throw new Error("Login did not create an independent session.");

      await prisma.session.update({ where: { id: session.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await agent.get("/auth/me")).status).toBe(401);
      expect(await prisma.session.findUnique({ where: { id: session.id } })).toBeNull();
    });

    it("rejects inactive users before creating a session", async () => {
      const response = await request(app).post("/auth/login").send({ email: users.inactive.email, password });
      expect(response.status).toBe(403);
      expect(response.body.error).toMatchObject({ code: "ACCOUNT_INACTIVE" });
      expect(response.body.error.message).toContain("inactive");
      expect(response.headers["set-cookie"]).toBeUndefined();
      expect(await prisma.session.count({ where: { userId: users.inactive.id } })).toBe(0);
    });

    it("deactivates a customer after password reauthentication, revokes sessions, and preserves account history", async () => {
      const customerPassword = password;
      const customer = await prisma.user.create({
        data: {
          name: `${fixturePrefix} Deactivation Customer`,
          email: `${fixturePrefix}-deactivation@example.test`,
          passwordHash: await hashPassword(customerPassword),
          role: "CUSTOMER",
        },
        select: { id: true, name: true, email: true },
      });
      fixtureIds.userIds.push(customer.id);
      const enquiry = await prisma.contactEnquiry.create({
        data: {
          name: customer.name,
          email: customer.email,
          phoneNumber: "9999999999",
          message: "Preserve this enquiry after account deactivation.",
        },
        select: { id: true },
      });
      enquiryIds.push(enquiry.id);

      const firstDevice = await login(customer.email);
      const secondDevice = await login(customer.email);
      expect(await prisma.session.count({ where: { userId: customer.id } })).toBe(2);

      const wrongPassword = await firstDevice.post("/auth/deactivate").send({ password: "incorrect-customer-password-2026!" });
      expect(wrongPassword.status).toBe(401);
      expect(wrongPassword.body.error.code).toBe("INVALID_CREDENTIALS");
      expect((await prisma.user.findUniqueOrThrow({ where: { id: customer.id }, select: { isActive: true } })).isActive).toBe(true);
      expect(await prisma.session.count({ where: { userId: customer.id } })).toBe(2);
      expect(await prisma.activityLog.count({ where: { userId: customer.id, action: "DEACTIVATE" } })).toBe(0);

      const deactivated = await firstDevice.post("/auth/deactivate").send({ password: customerPassword });
      expect(deactivated.status).toBe(204);
      expect(deactivated.headers["set-cookie"][0]).toContain("Max-Age=0");

      expect(await prisma.user.findUniqueOrThrow({
        where: { id: customer.id },
        select: { name: true, email: true, role: true, isActive: true },
      })).toEqual({ name: customer.name, email: customer.email, role: "CUSTOMER", isActive: false });
      expect(await prisma.session.count({ where: { userId: customer.id } })).toBe(0);
      expect((await firstDevice.get("/auth/me")).status).toBe(401);
      expect((await secondDevice.get("/auth/me")).status).toBe(401);

      const subsequentLogin = await request(app).post("/auth/login").send({
        email: customer.email,
        password: customerPassword,
      });
      expect(subsequentLogin.status).toBe(403);
      expect(subsequentLogin.body.error.code).toBe("ACCOUNT_INACTIVE");
      expect(subsequentLogin.headers["set-cookie"]).toBeUndefined();
      expect(await prisma.session.count({ where: { userId: customer.id } })).toBe(0);

      expect(await prisma.activityLog.count({
        where: { userId: customer.id, action: "DEACTIVATE", entity: "ACCOUNT", entityId: customer.id },
      })).toBe(1);
      expect(await prisma.contactEnquiry.findUniqueOrThrow({
        where: { id: enquiry.id },
        select: { name: true, email: true, message: true },
      })).toEqual({
        name: customer.name,
        email: customer.email,
        message: "Preserve this enquiry after account deactivation.",
      });
    }, 10_000);

    it("gives Founder and Admin equivalent product and inventory permissions", async () => {
      for (const [role, email] of [["founder", users.founder.email], ["admin", users.admin.email]] as const) {
        const agent = await login(email);
        const productId = await createProduct(agent, role);
        const edited = await agent.patch(`/admin/products/${productId}`).send({
          description: `Edited by ${role}`,
          priceInPaise: 6_500_000,
          originalPriceInPaise: 10_000_000,
        });
        expect(edited.status).toBe(200);
        expect(edited.body.data).toMatchObject({ priceInPaise: 6_500_000, originalPriceInPaise: 10_000_000 });
        const published = await agent.patch(`/admin/products/${productId}/publish`).send({ isPublished: true });
        expect(published.status).toBe(200);
        expect(published.body.data).toMatchObject({ priceInPaise: 6_500_000, originalPriceInPaise: 10_000_000 });
        const catalogue = await request(app).get("/products");
        expect(catalogue.status).toBe(200);
        expect(catalogue.body.data.some((product: { id: string }) => product.id === productId)).toBe(true);
        const filteredCatalogue = await request(app).get("/products?category=Integration&sort=price_asc");
        expect(filteredCatalogue.status).toBe(200);
        expect(filteredCatalogue.body.data.some((product: { id: string }) => product.id === productId)).toBe(true);
        const publicProduct = await request(app).get(`/products/${published.body.data.slug}`);
        expect(publicProduct.status).toBe(200);
        expect(publicProduct.body.data).toMatchObject({ priceInPaise: 6_500_000, originalPriceInPaise: 10_000_000 });
        expect((await agent.patch(`/admin/products/${productId}/publish`).send({ isPublished: false })).status).toBe(200);
        expect((await agent.post(`/admin/products/${productId}/inventory`).send({ quantity: 3, reason: `${role} stock receipt` })).status).toBe(200);
        const history = await agent.get("/admin/inventory/history");
        expect(history.status).toBe(200);
        expect(history.body.data.some((item: { product: { name: string } }) => item.product.name.includes(`${fixturePrefix} ${role}`))).toBe(true);
      }
    }, 20_000);

    it("applies inventory adjustments atomically and records the resulting stock", async () => {
      const agent = await login(users.founder.email);
      const productId = await createProduct(agent, "inventory-atomic");

      const increased = await agent.post(`/admin/products/${productId}/inventory`).send({ quantity: 5, reason: "Stock receipt" });
      expect(increased.status).toBe(200);
      expect(increased.body.data).toMatchObject({ stockQuantity: 7, availability: "IN_STOCK" });

      const decreased = await agent.post(`/admin/products/${productId}/inventory`).send({ quantity: -4, reason: "Stock correction" });
      expect(decreased.status).toBe(200);
      expect(decreased.body.data).toMatchObject({ stockQuantity: 3, availability: "LOW_STOCK" });

      const rejected = await agent.post(`/admin/products/${productId}/inventory`).send({ quantity: -4, reason: "Invalid stock reduction" });
      expect(rejected.status).toBe(400);
      expect(rejected.body.error).toMatchObject({ code: "INVALID_INVENTORY", message: "Inventory cannot become negative." });
      expect((await prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { stockQuantity: true } })).stockQuantity).toBe(3);

      const adjustments = await prisma.inventoryAdjustment.findMany({
        where: { productId },
        select: { quantity: true, stockQuantityAfter: true },
      });
      expect(adjustments).toHaveLength(2);
      expect(adjustments).toEqual(expect.arrayContaining([
        { quantity: 5, stockQuantityAfter: 7 },
        { quantity: -4, stockQuantityAfter: 3 },
      ]));
      const history = await agent.get(`/admin/inventory/history?productId=${productId}`);
      expect(history.status).toBe(200);
      expect(history.body.data).toEqual(expect.arrayContaining([
        expect.objectContaining({ quantity: 5, stockQuantityAfter: 7 }),
        expect.objectContaining({ quantity: -4, stockQuantityAfter: 3 }),
      ]));
    }, 20_000);

    it("serializes concurrent inventory adjustments and keeps history consistent", async () => {
      const agent = await login(users.admin.email);
      const productId = await createProduct(agent, "inventory-concurrent");

      const responses = await Promise.all([
        agent.post(`/admin/products/${productId}/inventory`).send({ quantity: -1, reason: "Concurrent reduction" }),
        agent.post(`/admin/products/${productId}/inventory`).send({ quantity: 3, reason: "Concurrent receipt" }),
      ]);
      expect(responses.map(response => response.status)).toEqual([200, 200]);
      expect([
        [1, 4],
        [4, 5],
      ]).toContainEqual(responses.map(response => response.body.data.stockQuantity).sort((a: number, b: number) => a - b));

      const product = await prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { stockQuantity: true } });
      expect(product.stockQuantity).toBe(4);
      const adjustments = await prisma.inventoryAdjustment.findMany({
        where: { productId },
        select: { quantity: true, stockQuantityAfter: true },
      });
      expect(adjustments).toHaveLength(2);
      const recordedTransitions = adjustments.map(({ quantity, stockQuantityAfter }) => `${quantity}:${stockQuantityAfter}`).sort();
      expect([
        ["-1:1", "3:4"],
        ["-1:4", "3:5"],
      ]).toContainEqual(recordedTransitions);
    }, 20_000);

    it("preserves both simultaneous stock increases and their resulting balances", async () => {
      const agent = await login(users.admin.email);
      const productId = await createProduct(agent, "inventory-concurrent-increases");
      const responses = await Promise.all([
        agent.post(`/admin/products/${productId}/inventory`).send({ quantity: 2, reason: "Concurrent receipt A" }),
        agent.post(`/admin/products/${productId}/inventory`).send({ quantity: 3, reason: "Concurrent receipt B" }),
      ]);

      expect(responses.map(response => response.status)).toEqual([200, 200]);
      const product = await prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { stockQuantity: true } });
      expect(product.stockQuantity).toBe(7);
      const adjustments = await prisma.inventoryAdjustment.findMany({
        where: { productId },
        select: { quantity: true, stockQuantityAfter: true },
      });
      expect(adjustments).toHaveLength(2);
      expect(adjustments.map(item => item.quantity).sort((a, b) => a - b)).toEqual([2, 3]);
      const recordedBalances = adjustments.map(item => item.stockQuantityAfter).filter((value): value is number => value !== null);
      expect(recordedBalances).toHaveLength(2);
      expect([[4, 7], [5, 7]]).toContainEqual(recordedBalances.sort((a, b) => a - b));
      const byQuantity = new Map(adjustments.map(item => [item.quantity, item.stockQuantityAfter]));
      expect(byQuantity.has(2)).toBe(true);
      expect(byQuantity.has(3)).toBe(true);
      expect([4, 7]).toContain(byQuantity.get(2));
      expect([5, 7]).toContain(byQuantity.get(3));
      expect(Math.max(...recordedBalances)).toBe(product.stockQuantity);
      expect(adjustments.reduce((total, item) => total + item.quantity, 2)).toBe(product.stockQuantity);
    });

    it("preserves simultaneous stock decreases when sufficient stock exists", async () => {
      const agent = await login(users.admin.email);
      const productId = await createProduct(agent, "inventory-concurrent-decreases");
      await agent.post(`/admin/products/${productId}/inventory`).send({ quantity: 5, reason: "Prepare sufficient stock" });

      const responses = await Promise.all([
        agent.post(`/admin/products/${productId}/inventory`).send({ quantity: -2, reason: "Concurrent reduction A" }),
        agent.post(`/admin/products/${productId}/inventory`).send({ quantity: -3, reason: "Concurrent reduction B" }),
      ]);
      expect(responses.map(response => response.status)).toEqual([200, 200]);
      const product = await prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { stockQuantity: true } });
      expect(product.stockQuantity).toBe(2);
      const adjustments = await prisma.inventoryAdjustment.findMany({
        where: { productId },
        select: { quantity: true, stockQuantityAfter: true },
      });
      const reductions = adjustments.filter(item => item.quantity < 0);
      expect(reductions).toHaveLength(2);
      expect(reductions.map(item => item.quantity).sort((a, b) => a - b)).toEqual([-3, -2]);
      const recordedBalances = reductions.map(item => item.stockQuantityAfter).filter((value): value is number => value !== null);
      expect(recordedBalances).toHaveLength(2);
      expect([
        [2, 5],
        [2, 4],
      ]).toContainEqual(recordedBalances.sort((a, b) => a - b));
      expect([
        ["-2:5", "-3:2"],
        ["-2:2", "-3:4"],
      ]).toContainEqual(reductions.map(item => `${item.quantity}:${item.stockQuantityAfter}`).sort());
      expect(product.stockQuantity).toBe(7 + reductions.reduce((total, item) => total + item.quantity, 0));
    }, 20_000);

    it("allows only valid concurrent reductions when requests compete for insufficient stock", async () => {
      const agent = await login(users.admin.email);
      const productId = await createProduct(agent, "inventory-concurrent-insufficient");

      const responses = await Promise.all([
        agent.post(`/admin/products/${productId}/inventory`).send({ quantity: -1, reason: "Concurrent reduction A" }),
        agent.post(`/admin/products/${productId}/inventory`).send({ quantity: -2, reason: "Concurrent reduction B" }),
      ]);
      expect(responses.map(response => response.status).sort()).toEqual([200, 400]);
      const succeededIndex = responses.findIndex(response => response.status === 200);
      const rejected = responses.find(response => response.status === 400);
      expect(rejected?.body.error.code).toBe("INVALID_INVENTORY");

      const product = await prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { stockQuantity: true } });
      const adjustments = await prisma.inventoryAdjustment.findMany({
        where: { productId },
        select: { quantity: true, stockQuantityAfter: true },
      });
      expect(adjustments).toHaveLength(1);
      expect(adjustments[0].quantity).toBe([-1, -2][succeededIndex]);
      expect(adjustments[0].stockQuantityAfter).toBe(2 + adjustments[0].quantity);
      expect(product.stockQuantity).toBe(adjustments[0].stockQuantityAfter);
      expect([0, 1]).toContain(product.stockQuantity);
      expect(adjustments.every(item => (item.stockQuantityAfter ?? -1) >= 0)).toBe(true);
    });

    it("keeps stock changes on product edits disabled while allowing unrelated edits", async () => {
      const agent = await login(users.founder.email);
      const productId = await createProduct(agent, "inventory-edit-guard");

      const stockEdit = await agent.patch(`/admin/products/${productId}`).send({ stockQuantity: 50 });
      expect(stockEdit.status).toBe(400);
      expect(stockEdit.body.error.code).toBe("INVALID_INVENTORY");
      expect((await prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { stockQuantity: true } })).stockQuantity).toBe(2);
      expect(await prisma.inventoryAdjustment.count({ where: { productId } })).toBe(0);

      const unrelatedEdit = await agent.patch(`/admin/products/${productId}`).send({ description: "Updated without changing stock." });
      expect(unrelatedEdit.status).toBe(200);
      expect(unrelatedEdit.body.data).toMatchObject({ description: "Updated without changing stock.", stockQuantity: 2 });
      expect(await prisma.inventoryAdjustment.count({ where: { productId } })).toBe(0);
    });

    it("deletes products without inventory history", async () => {
      const agent = await login(users.admin.email);
      const productId = await createProduct(agent, "delete-without-history");

      const deleted = await agent.delete(`/admin/products/${productId}`);

      expect(deleted.status).toBe(204);
      expect(await prisma.product.findUnique({ where: { id: productId } })).toBeNull();
      expect(await prisma.inventoryAdjustment.count({ where: { productId } })).toBe(0);
    });

    it("rejects product deletion with inventory history and preserves that history", async () => {
      const agent = await login(users.admin.email);
      const productId = await createProduct(agent, "delete-with-history");
      const adjustment = await agent.post(`/admin/products/${productId}/inventory`).send({ quantity: 3, reason: "Preserve deletion history" });
      expect(adjustment.status).toBe(200);
      const historyBefore = await prisma.inventoryAdjustment.findMany({
        where: { productId },
        orderBy: { createdAt: "asc" },
        select: { id: true, productId: true, userId: true, quantity: true, stockQuantityAfter: true, reason: true, createdAt: true },
      });

      const deleted = await agent.delete(`/admin/products/${productId}`);

      expect(deleted.status).toBe(409);
      expect(deleted.body.error).toMatchObject({
        code: "PRODUCT_HAS_INVENTORY_HISTORY",
        message: "Products with inventory adjustment history cannot be deleted.",
      });
      expect(await prisma.product.findUnique({ where: { id: productId } })).not.toBeNull();
      expect(await prisma.inventoryAdjustment.findMany({
        where: { productId },
        orderBy: { createdAt: "asc" },
        select: { id: true, productId: true, userId: true, quantity: true, stockQuantityAfter: true, reason: true, createdAt: true },
      })).toEqual(historyBefore);
    });

    it("rejects Staff product deletion", async () => {
      const admin = await login(users.admin.email);
      const productId = await createProduct(admin, "staff-delete-restriction");
      const agent = await login(users.staff.email);

      const deleted = await agent.delete(`/admin/products/${productId}`);

      expect(deleted.status).toBe(403);
      expect(await prisma.product.findUnique({ where: { id: productId } })).not.toBeNull();
    });

    it("persists enquiry status, notes, and activity records", async () => {
      const agent = await login(users.admin.email);
      const created = await request(app).post("/enquiries").send({ name: `${fixturePrefix} Customer`, email: `${fixturePrefix}@example.test`, phoneNumber: "9999999999", message: "Controlled integration enquiry." });
      if (typeof created.body.data?.id === "string") enquiryIds.push(created.body.data.id);
      expect(created.status).toBe(201);
      const updated = await agent.patch(`/admin/enquiries/${created.body.data.id}`).send({ status: "IN_PROGRESS", adminNotes: "Fixture note" });
      expect(updated.status).toBe(200);
      expect(updated.body.data).toMatchObject({ status: "IN_PROGRESS", adminNotes: "Fixture note" });
      const activity = await agent.get("/admin/activity?action=UPDATE_STATUS");
      expect(activity.status).toBe(200);
      expect(activity.body.data.some((item: { entityId?: string }) => item.entityId === created.body.data.id)).toBe(true);
    });

    it("rejects Staff from restricted direct API operations", async () => {
      const agent = await login(users.staff.email);
      expect((await agent.post("/admin/products").send({})).status).toBe(403);
      expect((await agent.post("/admin/staff").send({})).status).toBe(403);
      expect((await agent.patch(`/admin/staff/${users.admin.id}`).send({ password: "unauthorized-password-2026!" })).status).toBe(403);
      expect((await agent.post("/admin/categories").send({ name: `${fixturePrefix} Category` })).status).toBe(403);
      expect((await agent.put("/admin/settings/integration-test").send({ value: "not allowed" })).status).toBe(403);
      expect((await agent.patch(`/admin/products/${productIds[0]}/publish`).send({ isPublished: true })).status).toBe(403);
      expect((await agent.post(`/admin/products/${productIds[0]}/inventory`).send({ quantity: 1, reason: "not allowed" })).status).toBe(403);
    });

    it("limits customer search, promotes eligible customers, and protects Founder accounts from Admins", async () => {
      const agent = await login(users.founder.email);
      const administrator = await login(users.admin.email);
      const listed = await agent.get("/admin/staff");
      expect(listed.status).toBe(200);
      expect(listed.body.data.every((user: { role: string }) => ["FOUNDER", "ADMIN", "STAFF"].includes(user.role))).toBe(true);
      expect(listed.body.data.some((user: { id: string }) => user.id === users.customer.id)).toBe(false);
      expect(listed.body.data.some((user: { id: string }) => user.id === users.founder.id)).toBe(true);
      expect((await administrator.get("/admin/staff")).status).toBe(200);

      try {
        const selfDemotion = await agent.patch(`/admin/staff/${users.founder.id}`).send({ role: "ADMIN" });
        expect(selfDemotion.status).toBe(403);
        expect(selfDemotion.body.error.code).toBe("SELF_ROLE_CHANGE_FORBIDDEN");
        const selfDeactivation = await agent.patch(`/admin/staff/${users.founder.id}`).send({ isActive: false });
        expect(selfDeactivation.status).toBe(403);
        expect(selfDeactivation.body.error.code).toBe("SELF_DEACTIVATION_FORBIDDEN");

        const customerSearch = await agent.get(`/admin/staff?role=CUSTOMER&search=${encodeURIComponent(fixturePrefix)}`);
        expect(customerSearch.status).toBe(200);
        expect(customerSearch.body.data.some((user: { id: string }) => user.id === users.customer.id)).toBe(true);
        expect(customerSearch.body.data[0]).not.toHaveProperty("passwordHash");
        expect((await agent.get("/admin/staff?role=CUSTOMER")).status).toBe(400);

        const founderPromotion = await agent.patch(`/admin/staff/${users.customer.id}`).send({ role: "ADMIN" });
        expect(founderPromotion.status).toBe(200);
        expect(founderPromotion.body.data).toMatchObject({
          id: users.customer.id,
          name: `${fixturePrefix} Customer`,
          email: users.customer.email,
          role: "ADMIN",
        });
        expect(await prisma.user.findUniqueOrThrow({
          where: { id: users.customer.id },
          select: { name: true, email: true, role: true },
        })).toEqual({ name: `${fixturePrefix} Customer`, email: users.customer.email, role: "ADMIN" });
        const promotionActivity = await prisma.activityLog.findFirst({
          where: { userId: users.founder.id, action: "UPDATE", entity: "STAFF", entityId: users.customer.id },
          orderBy: { createdAt: "desc" },
        });
        expect(promotionActivity).toMatchObject({
          userId: users.founder.id,
          action: "UPDATE",
          entity: "STAFF",
          entityId: users.customer.id,
          metadata: { fields: ["role"] },
        });
        await prisma.user.update({ where: { id: users.customer.id }, data: { role: "CUSTOMER" } });

        const adminPromotionDenied = await administrator.patch(`/admin/staff/${users.customer.id}`).send({ role: "ADMIN" });
        expect(adminPromotionDenied.status).toBe(403);
        expect(adminPromotionDenied.body.error.code).toBe("ADMIN_ROLE_ASSIGNMENT_FORBIDDEN");
        const adminPromotion = await administrator.patch(`/admin/staff/${users.customer.id}`).send({ role: "STAFF" });
        expect(adminPromotion.status).toBe(200);
        expect(adminPromotion.body.data.role).toBe("STAFF");
        await prisma.user.update({ where: { id: users.customer.id }, data: { role: "CUSTOMER" } });

        const deactivateFounder = await administrator.patch(`/admin/staff/${users.founder.id}`).send({ isActive: false });
        expect(deactivateFounder.status).toBe(403);
        expect(deactivateFounder.body.error.code).toBe("FOUNDER_PROTECTED");
        expect((await prisma.user.findUniqueOrThrow({ where: { id: users.founder.id }, select: { isActive: true } })).isActive).toBe(true);
        const deleteFounder = await administrator.delete(`/admin/staff/${users.founder.id}`);
        expect(deleteFounder.status).toBe(403);
        expect(deleteFounder.body.error.code).toBe("FOUNDER_PROTECTED");
      } finally {
        await prisma.user.update({ where: { id: users.customer.id }, data: { role: "CUSTOMER" } });
      }
    });

    it("rolls back a customer promotion when the database rejects its activity-log actor", async () => {
      const actor = await createPasswordTestUser("promotion-audit-failure-actor", "ADMIN");
      const target = await prisma.user.create({
        data: {
          name: `${fixturePrefix} Promotion Rollback Target`,
          email: `${fixturePrefix}-promotion-rollback@example.test`,
          passwordHash: await hashPassword(password),
          role: "CUSTOMER",
        },
        select: { id: true },
      });
      fixtureIds.userIds.push(target.id);
      const administrator = await login(actor.email);
      let markActorLocked!: () => void;
      const actorLocked = new Promise<void>(resolve => { markActorLocked = resolve; });
      let releaseActorDelete!: () => void;
      const actorDeleteRelease = new Promise<void>(resolve => { releaseActorDelete = resolve; });
      const actorDeletion = prisma.$transaction(async transaction => {
        await transaction.$queryRaw`SELECT id FROM users WHERE id = ${actor.id} FOR UPDATE`;
        markActorLocked();
        await actorDeleteRelease;
        await transaction.session.deleteMany({ where: { userId: actor.id } });
        await transaction.activityLog.deleteMany({ where: { userId: actor.id } });
        await transaction.user.delete({ where: { id: actor.id } });
      }).catch(error => {
        markActorLocked();
        throw error;
      });
      await actorLocked;
      let markTargetLocked!: () => void;
      const targetLocked = new Promise<void>(resolve => { markTargetLocked = resolve; });
      let releaseTargetLock!: () => void;
      const targetLockRelease = new Promise<void>(resolve => { releaseTargetLock = resolve; });
      const targetLock = prisma.$transaction(async transaction => {
        await transaction.$queryRaw`SELECT id FROM users WHERE id = ${target.id} FOR UPDATE`;
        markTargetLocked();
        await targetLockRelease;
      }).catch(error => {
        markTargetLocked();
        throw error;
      });
      await targetLocked;
      let promotionFinished = false;
      const promotion = administrator.patch(`/admin/staff/${target.id}`)
        .send({ role: "STAFF" })
        .then(response => {
          promotionFinished = true;
          return response;
        });

      try {
        await new Promise(resolve => setTimeout(resolve, 100));
        expect(promotionFinished).toBe(false);
        releaseTargetLock();
        await targetLock;
        await new Promise(resolve => setTimeout(resolve, 100));
        expect(promotionFinished).toBe(false);
      } finally {
        releaseTargetLock();
        await targetLock;
        releaseActorDelete();
        await actorDeletion;
      }

      const response = await promotion;
      expect(response.status).toBe(500);
      expect(response.body.error.code).toBe("INTERNAL_ERROR");
      expect(await prisma.user.findUniqueOrThrow({
        where: { id: target.id },
        select: { role: true },
      })).toEqual({ role: "CUSTOMER" });
      expect(await prisma.activityLog.findFirst({
        where: { userId: actor.id, action: "UPDATE", entity: "STAFF", entityId: target.id },
      })).toBeNull();
    }, 20_000);

    it.each([
      { description: "deactivation", change: { isActive: false } },
      { description: "role change", change: { role: "CUSTOMER" } },
    ] as const)("serializes Repair Booking assignment against concurrent technician $description", async ({ description, change }) => {
      const technician = await createPasswordTestUser(`repair-assignment-${description}`, "STAFF");
      const booking = await createRepairBooking(`race-${Date.now().toString(36)}`);
      const administrator = await login(users.admin.email);
      let markTechnicianLocked!: () => void;
      const technicianLocked = new Promise<void>(resolve => { markTechnicianLocked = resolve; });
      let releaseTechnicianLock!: () => void;
      const technicianLockRelease = new Promise<void>(resolve => { releaseTechnicianLock = resolve; });
      const staffChange = prisma.$transaction(async transaction => {
        await transaction.$queryRaw`SELECT id FROM users WHERE id = ${technician.id} FOR UPDATE`;
        markTechnicianLocked();
        await technicianLockRelease;
        await transaction.user.update({ where: { id: technician.id }, data: change });
      }).catch(error => {
        markTechnicianLocked();
        throw error;
      });
      await technicianLocked;
      let assignmentFinished = false;
      const assignment = administrator.patch(`/admin/repair-bookings/${booking.id}/status`)
        .send({ status: "TECHNICIAN_ASSIGNED", assigneeId: technician.id, expectedStatus: "CONFIRMED" })
        .then(response => {
          assignmentFinished = true;
          return response;
        });

      try {
        await new Promise(resolve => setTimeout(resolve, 100));
        expect(assignmentFinished).toBe(false);
      } finally {
        releaseTechnicianLock();
        await staffChange;
      }

      const response = await assignment;
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("INVALID_ASSIGNEE");
      expect(await prisma.user.findUniqueOrThrow({
        where: { id: technician.id },
        select: { role: true, isActive: true },
      })).toMatchObject(change);
      expect(await prisma.repairBooking.findUniqueOrThrow({
        where: { id: booking.id },
        select: { status: true, assigneeId: true },
      })).toEqual({ status: "CONFIRMED", assigneeId: null });
      expect(await prisma.activityLog.findFirst({
        where: { entity: "REPAIR_BOOKING", entityId: booking.id },
      })).toBeNull();
    }, 20_000);

    it("allows only Founders to create or promote Founder accounts", async () => {
      const founder = await login(users.founder.email);
      const admin = await login(users.admin.email);
      const founderFixtureIds: string[] = [];
      try {
        const createdAdmin = await founder.post("/admin/staff").send({
          name: `${fixturePrefix} New Admin`,
          email: `${fixturePrefix}-new-admin@example.test`,
          password,
          role: "ADMIN",
        });
        if (typeof createdAdmin.body.data?.id === "string") {
          fixtureIds.userIds.push(createdAdmin.body.data.id);
          founderFixtureIds.push(createdAdmin.body.data.id);
        }
        expect(createdAdmin.status).toBe(201);
        expect(createdAdmin.body.data.role).toBe("ADMIN");
        const createdAdminPassword = await prisma.user.findUniqueOrThrow({
          where: { id: createdAdmin.body.data.id },
          select: { passwordHash: true },
        });
        expect(await verifyPassword(password, createdAdminPassword.passwordHash)).toBe(true);

        const adminCreatedStaff = await admin.post("/admin/staff").send({
          name: `${fixturePrefix} Admin-Created Staff`,
          email: `${fixturePrefix}-admin-created-staff@example.test`,
          password,
          role: "STAFF",
        });
        if (typeof adminCreatedStaff.body.data?.id === "string") fixtureIds.userIds.push(adminCreatedStaff.body.data.id);
        expect(adminCreatedStaff.status).toBe(201);
        expect(adminCreatedStaff.body.data.role).toBe("STAFF");
        const adminDeniedCreation = await admin.post("/admin/staff").send({
          name: `${fixturePrefix} Admin-Created Admin`,
          email: `${fixturePrefix}-admin-created-admin@example.test`,
          password,
          role: "ADMIN",
        });
        expect(adminDeniedCreation.status).toBe(403);
        expect(adminDeniedCreation.body.error.code).toBe("ADMIN_ROLE_ASSIGNMENT_FORBIDDEN");
        const duplicateCustomerEmail = await founder.post("/admin/staff").send({
          name: `${fixturePrefix} Duplicate Customer Email`,
          email: users.customer.email,
          password,
          role: "STAFF",
        });
        expect(duplicateCustomerEmail.status).toBe(409);
        expect(duplicateCustomerEmail.body.error.code).toBe("EMAIL_ALREADY_REGISTERED");
        expect(await prisma.user.findUniqueOrThrow({
          where: { id: users.customer.id },
          select: { role: true, name: true },
        })).toEqual({ role: "CUSTOMER", name: `${fixturePrefix} Customer` });

        const created = await founder.post("/admin/staff").send({
          name: `${fixturePrefix} New Founder`,
          email: `${fixturePrefix}-new-founder@example.test`,
          password,
          role: "FOUNDER",
        });
        if (typeof created.body.data?.id === "string") {
          fixtureIds.userIds.push(created.body.data.id);
          founderFixtureIds.push(created.body.data.id);
        }
        expect(created.status).toBe(201);
        expect(created.body.data.role).toBe("FOUNDER");
        expect(await prisma.user.findUniqueOrThrow({
          where: { id: created.body.data.id },
          select: { role: true, email: true },
        })).toEqual({ role: "FOUNDER", email: `${fixturePrefix}-new-founder@example.test` });

        const staff = await founder.post("/admin/staff").send({
          name: `${fixturePrefix} Promoted Founder`,
          email: `${fixturePrefix}-promoted-founder@example.test`,
          password,
          role: "STAFF",
        });
        if (typeof staff.body.data?.id === "string") {
          fixtureIds.userIds.push(staff.body.data.id);
          founderFixtureIds.push(staff.body.data.id);
        }
        expect(staff.status).toBe(201);
        const promoted = await founder.patch(`/admin/staff/${staff.body.data.id}`).send({ role: "FOUNDER" });
        expect(promoted.status).toBe(200);
        expect(promoted.body.data.role).toBe("FOUNDER");
        expect((await prisma.user.findUniqueOrThrow({ where: { id: staff.body.data.id }, select: { role: true } })).role).toBe("FOUNDER");

        const founderEdit = await founder.patch(`/admin/staff/${staff.body.data.id}`).send({
          name: `${fixturePrefix} Edited Founder`,
          email: `${fixturePrefix}-edited-founder@example.test`,
        });
        expect(founderEdit.status).toBe(200);
        expect(founderEdit.body.data).toMatchObject({
          id: staff.body.data.id,
          name: `${fixturePrefix} Edited Founder`,
          email: `${fixturePrefix}-edited-founder@example.test`,
          role: "FOUNDER",
        });
        expect(await prisma.user.findUniqueOrThrow({
          where: { id: staff.body.data.id },
          select: { name: true, email: true, role: true },
        })).toEqual({
          name: `${fixturePrefix} Edited Founder`,
          email: `${fixturePrefix}-edited-founder@example.test`,
          role: "FOUNDER",
        });

        expect((await founder.patch(`/admin/staff/${staff.body.data.id}`).send({ isActive: false })).status).toBe(200);
        expect((await founder.delete(`/admin/staff/${staff.body.data.id}`)).status).toBe(204);
        expect(await prisma.activityLog.findFirst({
          where: {
            userId: users.founder.id,
            action: "DELETE",
            entity: "STAFF",
            entityId: staff.body.data.id,
          },
        })).not.toBeNull();
        expect(await prisma.user.findUnique({ where: { id: staff.body.data.id } })).toBeNull();
        const deletedFounderIndex = founderFixtureIds.indexOf(staff.body.data.id);
        if (deletedFounderIndex >= 0) founderFixtureIds.splice(deletedFounderIndex, 1);

        const listed = await founder.get("/admin/staff");
        expect(listed.body.data.some((user: { id: string }) => user.id === created.body.data.id)).toBe(true);
        expect(listed.body.data.some((user: { id: string }) => user.id === staff.body.data.id)).toBe(false);

        const adminTarget = await founder.post("/admin/staff").send({
          name: `${fixturePrefix} Admin Promotion Target`,
          email: `${fixturePrefix}-admin-promotion-target@example.test`,
          password,
          role: "STAFF",
        });
        if (typeof adminTarget.body.data?.id === "string") fixtureIds.userIds.push(adminTarget.body.data.id);
        expect(adminTarget.status).toBe(201);
        const denied = await admin.post("/admin/staff").send({
          name: `${fixturePrefix} Unauthorized Founder`,
          email: `${fixturePrefix}-unauthorized-founder@example.test`,
          password,
          role: "FOUNDER",
        });
        expect(denied.status).toBe(403);
        expect(denied.body.error.code).toBe("FOUNDER_ROLE_FORBIDDEN");
        expect(await prisma.user.count({ where: { email: `${fixturePrefix}-unauthorized-founder@example.test` } })).toBe(0);

        const deniedAdminPromotion = await admin.patch(`/admin/staff/${adminTarget.body.data.id}`).send({ role: "FOUNDER" });
        expect(deniedAdminPromotion.status).toBe(403);
        expect(deniedAdminPromotion.body.error.code).toBe("FOUNDER_ROLE_FORBIDDEN");
        expect((await prisma.user.findUniqueOrThrow({
          where: { id: adminTarget.body.data.id },
          select: { role: true },
        })).role).toBe("STAFF");

        const staffAgent = await login(users.staff.email);
        const deniedStaffCreation = await staffAgent.post("/admin/staff").send({
          name: `${fixturePrefix} Staff-Created Founder`,
          email: `${fixturePrefix}-staff-created-founder@example.test`,
          password,
          role: "FOUNDER",
        });
        expect(deniedStaffCreation.status).toBe(403);
        expect(await prisma.user.count({ where: { email: `${fixturePrefix}-staff-created-founder@example.test` } })).toBe(0);

        const deniedStaffPromotion = await staffAgent.patch(`/admin/staff/${adminTarget.body.data.id}`).send({ role: "FOUNDER" });
        expect(deniedStaffPromotion.status).toBe(403);
        expect((await prisma.user.findUniqueOrThrow({
          where: { id: adminTarget.body.data.id },
          select: { role: true },
        })).role).toBe("STAFF");
      } finally {
        await prisma.user.updateMany({ where: { id: { in: founderFixtureIds } }, data: { isActive: false } });
      }
    }, 20_000);

    it("deletes individual enquiries from each supported management queue", async () => {
      const agent = await login(users.admin.email);
      const contact = await request(app).post("/enquiries").send({ name: `${fixturePrefix} Delete contact`, email: `${fixturePrefix}-contact@example.test`, phoneNumber: "9999999999", message: "Delete this controlled contact enquiry." });
      enquiryIds.push(contact.body.data.id);
      const tradeIn = await request(app).post("/trade-in").send({ customerName: `${fixturePrefix} Delete trade`, email: `${fixturePrefix}-trade@example.test`, phoneNumber: "9999999999", city: "Pune", deviceBrand: "Test", deviceModel: "Device", deviceCondition: "Good" });
      tradeEnquiryIds.push(tradeIn.body.data.id);
      const partnership = await request(app).post("/partnerships").send({ companyName: `${fixturePrefix} Delete partner`, contactName: "Test contact", email: `${fixturePrefix}-partner@example.test`, phoneNumber: "9999999999", city: "Pune", message: "Delete this controlled partnership enquiry." });
      partnershipEnquiryIds.push(partnership.body.data.id);
      expect([contact.status, tradeIn.status, partnership.status]).toEqual([201, 201, 201]);

      expect((await agent.delete(`/admin/enquiries/${contact.body.data.id}`)).status).toBe(204);
      expect((await agent.delete(`/admin/trade-ins/${tradeIn.body.data.id}`)).status).toBe(204);
      expect((await agent.delete(`/admin/partnerships/${partnership.body.data.id}`)).status).toBe(204);
      expect(await prisma.contactEnquiry.findUnique({ where: { id: contact.body.data.id } })).toBeNull();
      expect(await prisma.tradeInEnquiry.findUnique({ where: { id: tradeIn.body.data.id } })).toBeNull();
      expect(await prisma.partnershipEnquiry.findUnique({ where: { id: partnership.body.data.id } })).toBeNull();
      expect(await prisma.activityLog.count({ where: { entityId: { in: [contact.body.data.id, tradeIn.body.data.id, partnership.body.data.id] }, action: "DELETE" } })).toBe(3);
    });

    it("only removes the latest inventory adjustment and restores its stock effect", async () => {
      const agent = await login(users.admin.email);
      const productId = await createProduct(agent, "safe-history-delete");
      const first = await agent.post(`/admin/products/${productId}/inventory`).send({ quantity: 3, reason: "First tracked adjustment" });
      const second = await agent.post(`/admin/products/${productId}/inventory`).send({ quantity: 2, reason: "Latest tracked adjustment" });
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      const history = await prisma.inventoryAdjustment.findMany({ where: { productId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });

      const olderDelete = await agent.delete(`/admin/inventory/history/${history[1].id}`);
      expect(olderDelete.status).toBe(409);
      expect(await prisma.inventoryAdjustment.count({ where: { productId } })).toBe(2);
      const latestDelete = await agent.delete(`/admin/inventory/history/${history[0].id}`);
      expect(latestDelete.status).toBe(204);
      expect((await prisma.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity).toBe(5);
      expect(await prisma.inventoryAdjustment.count({ where: { productId } })).toBe(1);
    });

    it("blocks deletion of referenced categories and deletes unused categories and content", async () => {
      const agent = await login(users.admin.email);
      const categoryName = `${fixturePrefix} protected`;
      const category = await prisma.category.create({ data: { name: categoryName } });
      categoryIds.push(category.id);
      const productId = await createProduct(agent, "category-delete-guard");
      await prisma.product.update({ where: { id: productId }, data: { category: categoryName } });
      const protectedDelete = await agent.delete(`/admin/categories/${category.id}`);
      expect(protectedDelete.status).toBe(409);
      expect(protectedDelete.body.error.code).toBe("CATEGORY_IN_USE");

      const unused = await prisma.category.create({ data: { name: `${fixturePrefix} unused` } });
      categoryIds.push(unused.id);
      expect((await agent.delete(`/admin/categories/${unused.id}`)).status).toBe(204);
      expect(await prisma.category.findUnique({ where: { id: unused.id } })).toBeNull();

      const key = `${fixturePrefix}-content`;
      settingKeys.push(key);
      await prisma.websiteSetting.create({ data: { key, value: "Controlled test content" } });
      expect((await agent.delete(`/admin/settings/${key}`)).status).toBe(204);
      expect(await prisma.websiteSetting.findUnique({ where: { key } })).toBeNull();
    });

    it("protects staff history and safely deletes an unreferenced staff account", async () => {
      const founder = await login(users.founder.email);
      const admin = await login(users.admin.email);
      const createStaff = async (suffix: string) => {
        const created = await founder.post("/admin/staff").send({ name: `${fixturePrefix} ${suffix}`, email: `${fixturePrefix}-${suffix}@example.test`, password, role: "STAFF" });
        expect(created.status).toBe(201);
        fixtureIds.userIds.push(created.body.data.id);
        return created.body.data.id as string;
      };
      const referencedId = await createStaff("referenced-delete");
      const referencedAgent = await login(`${fixturePrefix}-referenced-delete@example.test`);
      expect((await founder.delete(`/admin/staff/${referencedId}`)).status).toBe(409);
      expect((await founder.delete(`/admin/staff/${referencedId}`)).body.error.code).toBe("ACTIVE_ACCOUNT_DELETE_FORBIDDEN");
      expect((await founder.patch(`/admin/staff/${referencedId}`).send({ isActive: false })).status).toBe(200);
      expect(await prisma.session.count({ where: { userId: referencedId } })).toBe(0);
      expect((await referencedAgent.get("/auth/me")).status).toBe(401);
      expect((await founder.patch(`/admin/staff/${referencedId}`).send({ isActive: true })).status).toBe(200);
      expect((await referencedAgent.get("/auth/me")).status).toBe(401);
      expect((await founder.patch(`/admin/staff/${referencedId}`).send({ isActive: false })).status).toBe(200);
      await prisma.activityLog.create({ data: { userId: referencedId, action: "TEST", entity: "STAFF", entityId: referencedId } });
      const blockedDelete = await founder.delete(`/admin/staff/${referencedId}`);
      expect(blockedDelete.status).toBe(409);
      expect(blockedDelete.body.error.code).toBe("ACCOUNT_HAS_HISTORY");
      expect(await prisma.user.findUnique({ where: { id: referencedId } })).not.toBeNull();

      const unreferencedId = await createStaff("unreferenced-delete");
      expect((await admin.patch(`/admin/staff/${unreferencedId}`).send({ isActive: false })).status).toBe(200);
      expect((await admin.delete(`/admin/staff/${unreferencedId}`)).status).toBe(204);
      expect(await prisma.activityLog.findFirst({
        where: {
          userId: users.admin.id,
          action: "DELETE",
          entity: "STAFF",
          entityId: unreferencedId,
        },
      })).not.toBeNull();
      expect(await prisma.user.findUnique({ where: { id: unreferencedId } })).toBeNull();
    });

    it("does not delete an account reactivated while deletion waits for its row lock", async () => {
      const founder = await login(users.founder.email);
      const created = await founder.post("/admin/staff").send({
        name: `${fixturePrefix} concurrent-delete`,
        email: `${fixturePrefix}-concurrent-delete@example.test`,
        password,
        role: "STAFF",
      });
      expect(created.status).toBe(201);
      const userId = created.body.data.id as string;
      fixtureIds.userIds.push(userId);
      expect((await founder.patch(`/admin/staff/${userId}`).send({ isActive: false })).status).toBe(200);

      let markRowLocked!: () => void;
      const rowLocked = new Promise<void>(resolve => { markRowLocked = resolve; });
      let releaseRowLock!: () => void;
      const rowLockRelease = new Promise<void>(resolve => { releaseRowLock = resolve; });
      const reactivation = prisma.$transaction(async transaction => {
        await transaction.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
        markRowLocked();
        await rowLockRelease;
        await transaction.user.update({ where: { id: userId }, data: { isActive: true } });
      });

      await rowLocked;
      let deletionFinished = false;
      const deletion = founder.delete(`/admin/staff/${userId}`).then(response => {
        deletionFinished = true;
        return response;
      });
      try {
        await new Promise(resolve => setTimeout(resolve, 100));
        expect(deletionFinished).toBe(false);
      } finally {
        releaseRowLock();
      }

      await reactivation;
      const response = await deletion;
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("ACTIVE_ACCOUNT_DELETE_FORBIDDEN");
      expect(await prisma.user.findUnique({
        where: { id: userId },
        select: { isActive: true },
      })).toEqual({ isActive: true });
    });

    it("prevents disabling the last active Founder or Admin", async () => {
      await prisma.user.updateMany({
        where: { id: { in: [users.founder.id, users.admin.id] } },
        data: { isActive: false },
      });
      try {
        expect(await prisma.user.count({
          where: { role: { in: ["FOUNDER", "ADMIN"] }, isActive: true },
        })).toBe(1);
        const agent = await login(users.lastAdmin.email);
        const response = await agent.patch(`/admin/staff/${users.lastAdmin.id}`).send({ isActive: false });
        expect(response.status).toBe(409);
        expect(response.body.error.code).toBe("LAST_ACTIVE_ADMIN");
        expect((await prisma.user.findUniqueOrThrow({ where: { id: users.lastAdmin.id }, select: { isActive: true } })).isActive).toBe(true);
        const deletion = await agent.delete(`/admin/staff/${users.lastAdmin.id}`);
        expect(deletion.status).toBe(409);
        expect(deletion.body.error.code).toBe("LAST_ACTIVE_ADMIN");
        expect(await prisma.user.findUnique({ where: { id: users.lastAdmin.id } })).not.toBeNull();
      } finally {
        await prisma.user.updateMany({
          where: { id: { in: [users.founder.id, users.admin.id] } },
          data: { isActive: true },
        });
      }
    });
  });
}
