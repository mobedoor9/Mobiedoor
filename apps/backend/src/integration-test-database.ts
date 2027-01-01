import { isLoopbackHostname, parseDatabaseUrl } from "./database-url-validation.js";

const allowedHosts = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function validateLocalTestDatabaseUrl(
  value: string | undefined,
  variableName: string,
  databaseNames: readonly string[],
  allowPostgres = true,
) {
  const expectedDatabases = databaseNames.join(" or ");
  const errorMessage = allowPostgres
    ? `${variableName} must target a local MySQL or PostgreSQL database ${expectedDatabases}.`
    : `${variableName} must target local MySQL database ${expectedDatabases}.`;
  if (!value?.trim()) {
    throw new Error(`${variableName} is required for database integration tests.`);
  }

  const url = value.trim();
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(errorMessage);
  }

  const urlParts = url.match(/^[a-z][a-z\d+.-]*:\/\/([^/?#]*)([^?#]*)/i);
  if (!urlParts) throw new Error(errorMessage);
  let providerUrl;
  try {
    providerUrl = parseDatabaseUrl(url);
  } catch {
    throw new Error(errorMessage);
  }
  const hostname = providerUrl.hostname;
  const hasApprovedDatabasePath = databaseNames.some(databaseName => `/${databaseName}` === providerUrl.pathname);
  if (
    (providerUrl.provider !== "mysql" && (!allowPostgres || providerUrl.provider !== "postgresql")) ||
    !allowedHosts.has(hostname) ||
    !isLoopbackHostname(hostname) ||
    !hasApprovedDatabasePath ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) throw new Error(errorMessage);

  return url;
}

export function validateTestDatabaseUrl(value: string | undefined) {
  return validateLocalTestDatabaseUrl(value, "TEST_DATABASE_URL", ["mobiedoor_test", "mobedoor_feature_test"]);
}

export function validateSellMobileTestDatabaseUrl(value: string | undefined) {
  return validateLocalTestDatabaseUrl(value, "SELL_MOBILE_TEST_DATABASE_URL", ["mobiedoor_sell_test"], false);
}
