import "dotenv/config";
import { resolveDeploymentEnvironment, resolveFrontendOrigins } from "./frontend-origins.js";

const nodeEnv = process.env.NODE_ENV ?? "development";
if (!["development", "test", "production"].includes(nodeEnv)) {
  throw new Error("NODE_ENV must be development, test, or production.");
}
const isProduction = nodeEnv === "production";

function required(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function parsePort(value: string | undefined) {
  const port = Number(value ?? "4000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }
  return port;
}

function parseTrustProxy(value: string | undefined): false | number {
  if (value === undefined || value.trim() === "") return isProduction ? 1 : false;
  if (value === "false" || value === "0") return false;
  const hops = Number(value);
  if (Number.isInteger(hops) && hops > 0) return hops;
  throw new Error("TRUST_PROXY must be false or a positive integer.");
}

export function assertLocalDevelopmentDatabaseUrl(value: string) {
  let hostname: string;
  try {
    const url = new URL(value);
    if (url.protocol !== "mysql:") throw new Error();
    hostname = url.hostname.toLowerCase();
  } catch {
    throw new Error("Development DATABASE_URL must be a valid local MySQL connection URL.");
  }
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname)) {
    throw new Error("Development DATABASE_URL must target a local MySQL database.");
  }
}

const msg91AuthKey = process.env.MSG91_AUTH_KEY?.trim();
const msg91OtpTemplateId = process.env.MSG91_OTP_TEMPLATE_ID?.trim();
const sellMobileOtpHmacSecret = process.env.SELL_MOBILE_OTP_HMAC_SECRET?.trim();
const aiMarketValuationEndpoint = process.env.SELL_MOBILE_AI_ENDPOINT?.trim();
const aiMarketValuationApiKey = process.env.SELL_MOBILE_AI_API_KEY?.trim();
const aiMarketValuationModel = process.env.SELL_MOBILE_AI_MODEL?.trim();
if (Boolean(aiMarketValuationEndpoint) !== Boolean(aiMarketValuationApiKey) ||
    Boolean(aiMarketValuationEndpoint) !== Boolean(aiMarketValuationModel)) {
  throw new Error("SELL_MOBILE_AI_ENDPOINT, SELL_MOBILE_AI_API_KEY, and SELL_MOBILE_AI_MODEL must be configured together.");
}
if (Boolean(msg91AuthKey) !== Boolean(msg91OtpTemplateId)) {
  throw new Error("MSG91_AUTH_KEY and MSG91_OTP_TEMPLATE_ID must be configured together.");
}
const cloudinaryCloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
const cloudinaryApiKey = process.env.CLOUDINARY_API_KEY?.trim();
const cloudinaryApiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
if (Boolean(cloudinaryCloudName) !== Boolean(cloudinaryApiKey) ||
    Boolean(cloudinaryCloudName) !== Boolean(cloudinaryApiSecret)) {
  throw new Error("CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET must be configured together.");
}
if (sellMobileOtpHmacSecret && sellMobileOtpHmacSecret.length < 32) {
  throw new Error("SELL_MOBILE_OTP_HMAC_SECRET must be at least 32 characters.");
}
const databaseUrl = isProduction ? required("DATABASE_URL") : process.env.DATABASE_URL;
const frontendUrl = isProduction ? required("FRONTEND_URL") : (process.env.FRONTEND_URL ?? "http://localhost:5173");
const deploymentEnvironment = resolveDeploymentEnvironment(nodeEnv, process.env.DEPLOYMENT_ENV, frontendUrl);
if (nodeEnv === "development" && databaseUrl) assertLocalDevelopmentDatabaseUrl(databaseUrl);
const { frontendUrl: parsedFrontendUrl, frontendOrigins } = resolveFrontendOrigins(
  frontendUrl,
  deploymentEnvironment,
  isProduction,
  process.env.FRONTEND_ALLOWED_ORIGINS,
);
if (isProduction && databaseUrl && !databaseUrl.startsWith("mysql://")) {
  throw new Error("DATABASE_URL must be a MySQL connection URL in production.");
}

export const config = {
  isProduction,
  isTest: nodeEnv === "test",
  deploymentEnvironment,
  msg91AuthKey,
  msg91OtpTemplateId,
  sellMobileOtpHmacSecret,
  databaseUrl,
  frontendUrl: parsedFrontendUrl,
  frontendOrigins,
  port: parsePort(process.env.PORT),
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  initialSetupSecret: process.env.INITIAL_SETUP_SECRET?.trim(),
  cloudinaryCloudName,
  cloudinaryApiKey,
  cloudinaryApiSecret,
  sellMobileAiEndpoint: aiMarketValuationEndpoint,
  sellMobileAiApiKey: aiMarketValuationApiKey,
  sellMobileAiModel: aiMarketValuationModel,
};

if (isProduction && (!config.cloudinaryCloudName || !config.cloudinaryApiKey || !config.cloudinaryApiSecret)) {
  throw new Error("CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET are required in production.");
}
