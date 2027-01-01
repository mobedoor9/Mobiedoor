import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { resolveDeploymentEnvironment, resolveFrontendOrigins } from "./frontend-origins.js";

const canonicalProductionOrigin = "https://www.mobedoor.com";
const vercelProductionOrigin = "https://mobiedoor.vercel.app";
const productionDeploymentOrigin = "https://mobiedoor-lvf37fmf7-manojadepu17s-projects.vercel.app";
const requiredProductionOrigins = [
  canonicalProductionOrigin,
  vercelProductionOrigin,
  productionDeploymentOrigin,
] as const;
const previewDeploymentOrigin = "https://mobiedoor-git-fix-tidb-sell-mobil-c2626b-manojadepu17s-projects.vercel.app";

describe("frontend origin configuration", () => {
  it.each([canonicalProductionOrigin, vercelProductionOrigin, productionDeploymentOrigin])(
    "allows the exact three Production origins when FRONTEND_URL is %s without a deployment flag",
    frontendUrl => {
      const deploymentEnvironment = resolveDeploymentEnvironment("production", undefined, frontendUrl);
      const result = resolveFrontendOrigins(frontendUrl, deploymentEnvironment, true, undefined);

      expect(deploymentEnvironment).toBe("production");
      expect(result.frontendUrl).toBe(frontendUrl);
      expect([...result.frontendOrigins].sort()).toEqual([...requiredProductionOrigins].sort());
    }
  );

  it("starts Production config with the documented variables and no deployment flag", () => {
    const environment = { ...process.env };
    delete environment.DEPLOYMENT_ENV;
    delete environment.FRONTEND_ALLOWED_ORIGINS;
    Object.assign(environment, {
      NODE_ENV: "production",
      FRONTEND_URL: `${canonicalProductionOrigin}/`,
      DATABASE_URL: "mysql://test.invalid/mobiedoor",
      CLOUDINARY_CLOUD_NAME: "test-cloud",
      CLOUDINARY_API_KEY: "test-key",
      CLOUDINARY_API_SECRET: "test-secret",
      RESEND_API_KEY: "test-resend-key",
      INQUIRY_NOTIFICATION_FROM: "notifications@example.test",
      DOTENV_CONFIG_PATH: join(tmpdir(), `mobiedoor-missing-${process.pid}.env`),
    });

    expect(() => execFileSync(
      process.execPath,
      ["--import", "tsx", "--input-type=module", "-e", "await import('./src/config.ts')"],
      { cwd: fileURLToPath(new URL("../", import.meta.url)), env: environment, stdio: "pipe" },
    )).not.toThrow();
  });

  it("does not allow arbitrary, apex, Preview, or lookalike origins in Production", () => {
    const result = resolveFrontendOrigins(
      canonicalProductionOrigin,
      resolveDeploymentEnvironment("production", undefined, canonicalProductionOrigin),
      true,
      undefined,
    );

    expect(result.frontendOrigins).not.toContain("https://mobedoor.com");
    expect(result.frontendOrigins).not.toContain("https://mobiedoor.com");
    expect(result.frontendOrigins).not.toContain(previewDeploymentOrigin);
    expect(result.frontendOrigins).not.toContain(`${canonicalProductionOrigin}.attacker.invalid`);
  });

  it("does not add Production origins in Preview even with a production Node runtime", () => {
    const deploymentEnvironment = resolveDeploymentEnvironment("production", undefined, previewDeploymentOrigin);
    const result = resolveFrontendOrigins(
      previewDeploymentOrigin,
      deploymentEnvironment,
      true,
      undefined,
    );

    expect(deploymentEnvironment).toBe("preview");
    expect(result.frontendOrigins).toEqual([previewDeploymentOrigin]);
    expect(result.frontendOrigins).not.toContain("https://mobedoor.com");
    for (const origin of requiredProductionOrigins) {
      expect(result.frontendOrigins).not.toContain(origin);
    }
  });

  it("allows only exact, explicitly configured Preview origins", () => {
    const result = resolveFrontendOrigins(
      "https://preview.example.test",
      "preview",
      true,
      "https://preview-branch.example.test",
    );

    expect(result.frontendOrigins).toEqual([
      "https://preview.example.test",
      "https://preview-branch.example.test",
    ]);
    expect(result.frontendOrigins).not.toContain("https://preview-branch.example.test.attacker.invalid");
  });

  it("rejects Production origins explicitly configured for Preview", () => {
    for (const productionOrigin of requiredProductionOrigins) {
      expect(() => resolveFrontendOrigins(
        "https://preview.example.test",
        "preview",
        true,
        productionOrigin,
      )).toThrow("Preview frontend origins must not include a Production origin.");
      expect(() => resolveFrontendOrigins(
        productionOrigin,
        "preview",
        true,
        undefined,
      )).toThrow("Preview frontend origins must not use a Production origin.");
    }
  });

  it("rejects a Preview origin configured for Production", () => {
    expect(() => resolveDeploymentEnvironment("production", "production", previewDeploymentOrigin)).toThrow(
      "Production deployments must use a known Production frontend origin.",
    );
    expect(() => resolveDeploymentEnvironment("production", "production", "https://untrusted.example")).toThrow(
      "Production deployments must use a known Production frontend origin.",
    );
  });

  it("preserves development localhost compatibility without Production origins", () => {
    const result = resolveFrontendOrigins("http://localhost:5173", "development", false, undefined);

    expect(result.frontendOrigins).not.toContain("https://www.mobedoor.com");
    expect(result.frontendOrigins).toContain("http://localhost:5173");
    expect(result.frontendOrigins).toContain("http://127.0.0.1:5173");
  });

  it("rejects wildcard frontend URLs", () => {
    expect(() => resolveFrontendOrigins("https://*.example.test", "production", true, undefined)).toThrow(
      "FRONTEND_URL must contain valid HTTP or HTTPS origins.",
    );
  });

  it("rejects malformed frontend URLs", () => {
    expect(() => resolveFrontendOrigins("not a url", "production", true, undefined)).toThrow(
      "FRONTEND_URL must contain valid HTTP or HTTPS origins.",
    );
  });

  it("rejects paths and queries in FRONTEND_URL", () => {
    expect(() => resolveFrontendOrigins("https://mobiedoor.vercel.app/path", "production", true, undefined)).toThrow(
      "FRONTEND_URL must contain an exact origin without paths or queries.",
    );
    expect(() => resolveFrontendOrigins("https://mobiedoor.vercel.app/?next=/account", "production", true, undefined)).toThrow(
      "FRONTEND_URL must contain an exact origin without paths or queries.",
    );
  });

  it("preserves the HTTPS requirement for Production frontend URLs", () => {
    expect(() => resolveFrontendOrigins("http://mobiedoor.vercel.app", "preview", true, undefined)).toThrow(
      "FRONTEND_URL must use HTTPS in production.",
    );
  });

  it("rejects Preview origin configuration outside the Preview deployment", () => {
    expect(() => resolveFrontendOrigins(
      "https://mobiedoor.vercel.app",
      "production",
      true,
      "https://preview.example.test",
    )).toThrow("FRONTEND_ALLOWED_ORIGINS can only be configured for Preview deployments.");
  });

  it("rejects malformed, wildcard, or path-bearing Preview origins", () => {
    expect(() => resolveFrontendOrigins(
      "https://preview.example.test",
      "preview",
      true,
      "https://*.example.test",
    )).toThrow("FRONTEND_ALLOWED_ORIGINS must contain valid HTTP or HTTPS origins.");
    expect(() => resolveFrontendOrigins(
      "https://preview.example.test",
      "preview",
      true,
      "not a url",
    )).toThrow("FRONTEND_ALLOWED_ORIGINS must contain valid HTTP or HTTPS origins.");
    expect(() => resolveFrontendOrigins(
      "https://preview.example.test",
      "preview",
      true,
      "https://preview-branch.example.test/path",
    )).toThrow("FRONTEND_ALLOWED_ORIGINS must contain exact origins without paths or queries.");
  });

  it("validates an optional deployment environment without requiring it", () => {
    expect(resolveDeploymentEnvironment("production", "production", canonicalProductionOrigin)).toBe("production");
    expect(resolveDeploymentEnvironment("production", "preview", previewDeploymentOrigin)).toBe("preview");
    expect(() => resolveDeploymentEnvironment("production", "staging", canonicalProductionOrigin)).toThrow(
      "DEPLOYMENT_ENV must be development, test, preview, or production.",
    );
    expect(() => resolveDeploymentEnvironment("production", "development", canonicalProductionOrigin)).toThrow(
      "DEPLOYMENT_ENV must be preview or production when NODE_ENV=production.",
    );
    expect(() => resolveDeploymentEnvironment("development", "preview", "http://localhost:5173")).toThrow(
      "Preview and Production deployments must use NODE_ENV=production.",
    );
    expect(() => resolveDeploymentEnvironment("production", undefined, "https://unknown.example")).toThrow(
      "FRONTEND_URL must identify a known Production or Preview origin when NODE_ENV=production.",
    );
  });
});
