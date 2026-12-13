import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  sellMobileBrand: { upsert: vi.fn().mockResolvedValue({ id: "brand" }) },
  sellMobileModel: { upsert: vi.fn().mockResolvedValue({ id: "model" }) },
  sellMobileVariant: { upsert: vi.fn().mockResolvedValue({ id: "variant" }) },
  sellMobileCity: { upsert: vi.fn().mockImplementation(({ where }: { where: { code: string } }) =>
    Promise.resolve({ id: where.code })) },
  sellMobileServiceabilityPin: { upsert: vi.fn().mockResolvedValue({ id: "pin" }) },
  sellMobileQuestionnaireVersion: { upsert: vi.fn().mockResolvedValue({ id: "questionnaire" }) },
  sellMobileFeatureState: { upsert: vi.fn() },
  $disconnect: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../lib/prisma.js", () => ({ prisma: prismaMock }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("Sell Mobile catalogue seed", () => {
  it("seeds active pickup pins without enabling the customer journey", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DATABASE_URL", "mysql://local:local@localhost:3306/mobiedoor_dev");
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await import("./seed-sell-mobile-catalog.js");
    await vi.waitFor(() => expect(prismaMock.$disconnect).toHaveBeenCalledOnce());

    expect(prismaMock.sellMobileServiceabilityPin.upsert).toHaveBeenCalledTimes(5);
    expect(prismaMock.sellMobileServiceabilityPin.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: { cityId: "HYD", pinCode: "500001", isActive: true },
        update: { isActive: true },
      }),
    );
    expect(prismaMock.sellMobileQuestionnaireVersion.upsert).toHaveBeenCalledOnce();
    expect(prismaMock.sellMobileFeatureState.upsert).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("Journey enablement was left unchanged."));
  });
});
