import "dotenv/config";
import { prisma } from "../lib/prisma.js";

const supportedBrandNames = [
  "Apple",
  "Samsung",
  "Xiaomi",
  "Redmi",
  "Vivo",
  "OPPO",
  "OnePlus",
  "Realme",
  "Motorola",
  "iQOO",
  "Nothing",
  "POCO",
  "Google Pixel",
  "Infinix",
  "Tecno",
] as const;

const supportedCatalog: Record<string, Array<{ name: string; variants: Array<[number, number]> }>> = {
  Apple: [
    { name: "iPhone 15", variants: [[6, 128], [6, 256], [6, 512]] },
    { name: "iPhone 15 Plus", variants: [[6, 128], [6, 256], [6, 512]] },
    { name: "iPhone 15 Pro", variants: [[8, 128], [8, 256], [8, 512], [8, 1024]] },
  ],
  Samsung: [
    { name: "Galaxy S24", variants: [[8, 128], [8, 256], [8, 512]] },
    { name: "Galaxy S24 Ultra", variants: [[12, 256], [12, 512], [12, 1024]] },
  ],
  OnePlus: [
    { name: "OnePlus 12", variants: [[12, 256], [16, 512]] },
    { name: "OnePlus 12R", variants: [[8, 128], [16, 256]] },
  ],
  Xiaomi: [
    { name: "Xiaomi 14", variants: [[12, 256], [16, 512]] },
    { name: "Xiaomi 14 Ultra", variants: [[16, 512]] },
  ],
  Redmi: [
    { name: "Redmi Note 13 Pro", variants: [[8, 128], [8, 256], [12, 256]] },
  ],
  POCO: [
    { name: "POCO X6 Pro", variants: [[8, 256], [12, 512]] },
  ],
  Realme: [
    { name: "Realme 12 Pro", variants: [[8, 128], [8, 256]] },
  ],
  OPPO: [
    { name: "OPPO Reno 11", variants: [[8, 128], [8, 256]] },
  ],
  Vivo: [
    { name: "Vivo V30", variants: [[8, 128], [12, 256]] },
  ],
  Motorola: [
    { name: "Motorola Edge 50", variants: [[8, 256], [12, 512]] },
  ],
  Nothing: [
    { name: "Nothing Phone (2)", variants: [[8, 128], [12, 256], [12, 512]] },
  ],
  iQOO: [
    { name: "iQOO 12", variants: [[12, 256], [16, 512]] },
  ],
  "Google Pixel": [
    { name: "Pixel 8", variants: [[8, 128], [8, 256]] },
    { name: "Pixel 8 Pro", variants: [[12, 128], [12, 256], [12, 512]] },
  ],
  Infinix: [
    { name: "Infinix Note 40", variants: [[8, 256]] },
  ],
  Tecno: [
    { name: "TECNO Camon 30", variants: [[8, 256]] },
  ],
};

const supportedCities = [
  ["HYD", "Hyderabad", "Telangana"],
  ["BLR", "Bengaluru", "Karnataka"],
  ["CHE", "Chennai", "Tamil Nadu"],
  ["DEL", "New Delhi", "Delhi"],
  ["MUM", "Mumbai", "Maharashtra"],
] as const;

function normalizedKey(value: string) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function assertLocalDevelopmentDatabase(value: string | undefined) {
  if (!value) {
    throw new Error("DATABASE_URL is required.");
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Sell Mobile catalogue seeding requires a valid local MySQL database URL.");
  }
  const databaseName = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  if (url.protocol !== "mysql:" ||
      !["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname.toLowerCase()) ||
      (url.port && url.port !== "3306") ||
      !["mobiedoor", "mobiedoor_dev"].includes(databaseName)) {
    throw new Error("Sell Mobile catalogue seeding only permits local mobiedoor or mobiedoor_dev development databases.");
  }
}

async function main() {
  if ((process.env.NODE_ENV ?? "development") !== "development") {
    throw new Error("Sell Mobile catalogue seeding is permitted only in development.");
  }
  assertLocalDevelopmentDatabase(process.env.DATABASE_URL);

  let upserted = 0;
  for (const name of supportedBrandNames) {
    const brand = await prisma.sellMobileBrand.upsert({
      where: { normalizedKey: normalizedKey(name) },
      create: { name, normalizedKey: normalizedKey(name), isActive: true },
      update: { isActive: true },
      select: { id: true },
    });
    upserted += 1;
    for (const modelDefinition of supportedCatalog[name] ?? []) {
      const model = await prisma.sellMobileModel.upsert({
        where: {
          brandId_normalizedKey: {
            brandId: brand.id,
            normalizedKey: normalizedKey(modelDefinition.name),
          },
        },
        create: {
          brandId: brand.id,
          name: modelDefinition.name,
          normalizedKey: normalizedKey(modelDefinition.name),
          isActive: true,
        },
        update: { isActive: true },
        select: { id: true },
      });
      for (const [ramGb, storageGb] of modelDefinition.variants) {
        await prisma.sellMobileVariant.upsert({
          where: {
            modelId_ramGb_storageGb_regionCode: {
              modelId: model.id,
              ramGb,
              storageGb,
              regionCode: "IN",
            },
          },
          create: { modelId: model.id, ramGb, storageGb, regionCode: "IN", isActive: true },
          update: { isActive: true },
        });
      }
    }
  }
  for (const [code, name, state] of supportedCities) {
    const city = await prisma.sellMobileCity.upsert({
      where: { code },
      create: { code, name, state, isActive: true },
      update: { name, state, isActive: true },
      select: { id: true },
    });
    const pinCode = code === "HYD" ? "500001"
      : code === "BLR" ? "560001"
      : code === "CHE" ? "600001"
      : code === "DEL" ? "110001"
      : "400001";
    await prisma.sellMobileServiceabilityPin.upsert({
      where: { cityId_pinCode: { cityId: city.id, pinCode } },
      create: { cityId: city.id, pinCode, isActive: true },
      update: { isActive: true },
    });
  }
  await prisma.sellMobileQuestionnaireVersion.upsert({
    where: {
      questionnaireKey_scopeKey_version: {
        questionnaireKey: "mobile-condition",
        scopeKey: "global",
        version: 1,
      },
    },
    create: {
      questionnaireKey: "mobile-condition",
      scopeKey: "global",
      version: 1,
      status: "PUBLISHED",
      publishedAt: new Date(),
      definition: {
        title: "Mobile condition",
        description: "Answer each question about the phone you want to sell.",
        questions: [
          { id: "calls", label: "Can the device make and receive calls?", type: "boolean", required: true, options: [] },
          { id: "touchscreen", label: "Is the touchscreen working properly?", type: "boolean", required: true, options: [] },
          { id: "original_screen", label: "Is the screen original?", type: "boolean", required: true, options: [] },
          { id: "warranty", label: "Is the device under manufacturer warranty?", type: "boolean", required: true, options: [] },
          { id: "gst_bill", label: "Do you have a valid GST bill with the same IMEI?", type: "boolean", required: true, options: [] },
          { id: "esim_support", label: "How many eSIMs does the device support?", type: "single_select", required: true, options: [
            { value: "0", label: "0 eSIMs" },
            { value: "1", label: "1 eSIM" },
            { value: "2", label: "2 eSIMs" },
          ] },
        ],
      },
    },
    update: {},
  });
  console.log(`Sell Mobile local catalogue seed complete: ${upserted} brands, real models and variants, 5 cities, 5 active pickup pins and a published questionnaire. Journey enablement was left unchanged.`);
  await prisma.$disconnect();
}

main().catch(async error => {
  console.error(error instanceof Error ? error.message : "Sell Mobile catalogue seed failed.");
  await prisma.$disconnect();
  process.exit(1);
});
