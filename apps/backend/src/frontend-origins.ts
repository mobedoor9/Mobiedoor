const canonicalProductionFrontendOrigin = "https://www.mobedoor.com";
const vercelProductionFrontendOrigin = "https://mobiedoor.vercel.app";
const productionDeploymentOrigin = "https://mobiedoor-lvf37fmf7-manojadepu17s-projects.vercel.app";
const previewFrontendOrigin = "https://mobiedoor-git-fix-tidb-sell-mobil-c2626b-manojadepu17s-projects.vercel.app";
const explicitlyApprovedProductionOrigins = [
  canonicalProductionFrontendOrigin,
  vercelProductionFrontendOrigin,
  productionDeploymentOrigin,
] as const;
const knownProductionFrontendOrigins = new Set([
  canonicalProductionFrontendOrigin,
  ...explicitlyApprovedProductionOrigins,
]);
const knownPreviewFrontendOrigins = new Set([previewFrontendOrigin]);

export function resolveDeploymentEnvironment(
  nodeEnv: string,
  configuredEnvironment: string | undefined,
  frontendUrl: string,
) {
  const frontendOrigin = parseOrigin(frontendUrl, "FRONTEND_URL").origin;
  let deploymentEnvironment = configuredEnvironment?.trim();

  if (!deploymentEnvironment) {
    if (nodeEnv !== "production") {
      deploymentEnvironment = nodeEnv;
    } else if (knownProductionFrontendOrigins.has(frontendOrigin)) {
      deploymentEnvironment = "production";
    } else if (knownPreviewFrontendOrigins.has(frontendOrigin)) {
      deploymentEnvironment = "preview";
    } else {
      throw new Error("FRONTEND_URL must identify a known Production or Preview origin when NODE_ENV=production.");
    }
  }
  if (!["development", "test", "preview", "production"].includes(deploymentEnvironment)) {
    throw new Error("DEPLOYMENT_ENV must be development, test, preview, or production.");
  }
  if (nodeEnv === "production" && !["preview", "production"].includes(deploymentEnvironment)) {
    throw new Error("DEPLOYMENT_ENV must be preview or production when NODE_ENV=production.");
  }
  if (nodeEnv !== "production" && ["preview", "production"].includes(deploymentEnvironment)) {
    throw new Error("Preview and Production deployments must use NODE_ENV=production.");
  }
  if (nodeEnv === "production" && deploymentEnvironment === "production" &&
      !knownProductionFrontendOrigins.has(frontendOrigin)) {
    throw new Error("Production deployments must use a known Production frontend origin.");
  }
  if (nodeEnv === "production" && deploymentEnvironment === "preview" &&
      knownProductionFrontendOrigins.has(frontendOrigin)) {
    throw new Error("Preview deployments must not use a Production frontend origin.");
  }
  return deploymentEnvironment;
}

function parseOrigin(value: string, settingName: string) {
  let url: URL;
  try {
    if (value.includes("*")) throw new Error();
    url = new URL(value);
  } catch {
    throw new Error(`${settingName} must contain valid HTTP or HTTPS origins.`);
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error(`${settingName} must contain valid HTTP or HTTPS origins.`);
  }
  return url;
}

export function resolveFrontendOrigins(
  frontendUrl: string,
  deploymentEnvironment: string,
  isProductionRuntime: boolean,
  additionalOrigins: string | undefined,
) {
  const primaryUrl = parseOrigin(frontendUrl, "FRONTEND_URL");
  const frontendOrigins = new Set([primaryUrl.origin]);

  if (primaryUrl.pathname !== "/" || primaryUrl.search || primaryUrl.hash) {
    throw new Error("FRONTEND_URL must contain an exact origin without paths or queries.");
  }
  if (isProductionRuntime && primaryUrl.protocol !== "https:") {
    throw new Error("FRONTEND_URL must use HTTPS in production.");
  }

  if (!isProductionRuntime && ["localhost", "127.0.0.1"].includes(primaryUrl.hostname)) {
    const loopbackAlias = new URL(primaryUrl);
    loopbackAlias.hostname = primaryUrl.hostname === "localhost" ? "127.0.0.1" : "localhost";
    frontendOrigins.add(loopbackAlias.origin);
  }

  if (deploymentEnvironment === "preview" && knownProductionFrontendOrigins.has(primaryUrl.origin)) {
    throw new Error("Preview frontend origins must not use a Production origin.");
  }

  if (deploymentEnvironment === "production") {
    for (const origin of explicitlyApprovedProductionOrigins) {
      frontendOrigins.add(origin);
    }
  }

  if (additionalOrigins?.trim()) {
    if (deploymentEnvironment !== "preview") {
      throw new Error("FRONTEND_ALLOWED_ORIGINS can only be configured for Preview deployments.");
    }

    for (const value of additionalOrigins.split(",")) {
      const originValue = value.trim();
      if (!originValue) {
        throw new Error("FRONTEND_ALLOWED_ORIGINS must contain only exact origins.");
      }
      const url = parseOrigin(originValue, "FRONTEND_ALLOWED_ORIGINS");
      if (url.pathname !== "/" || url.search || url.hash) {
        throw new Error("FRONTEND_ALLOWED_ORIGINS must contain exact origins without paths or queries.");
      }
      if (isProductionRuntime && url.protocol !== "https:") {
        throw new Error("FRONTEND_ALLOWED_ORIGINS must use HTTPS in production.");
      }
      if (knownProductionFrontendOrigins.has(url.origin)) {
        throw new Error("Preview frontend origins must not include a Production origin.");
      }
      frontendOrigins.add(url.origin);
    }
  }

  return {
    frontendUrl: primaryUrl.origin,
    frontendOrigins: [...frontendOrigins],
  };
}
