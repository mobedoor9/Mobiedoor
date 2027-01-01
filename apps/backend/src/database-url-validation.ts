export type DatabaseProvider = "mysql" | "postgresql";

export function parseDatabaseUrl(value: string): { provider: DatabaseProvider; hostname: string; port: string; pathname: string } {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error("Invalid database connection URL.");
  }

  const protocol = parsed.protocol.toLowerCase();
  let provider: DatabaseProvider;
  if (protocol === "mysql:") provider = "mysql";
  else if (protocol === "postgres:" || protocol === "postgresql:") provider = "postgresql";
  else throw new Error("Unsupported database connection URL protocol.");

  return {
    provider,
    hostname: parsed.hostname.toLowerCase(),
    port: parsed.port,
    pathname: parsed.pathname,
  };
}

export function isLoopbackHostname(hostname: string): boolean {
  return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(hostname.toLowerCase());
}

export function assertLocalDevelopmentDatabaseUrl(value: string): DatabaseProvider {
  let parsed: ReturnType<typeof parseDatabaseUrl>;
  try {
    parsed = parseDatabaseUrl(value);
  } catch {
    throw new Error("Development DATABASE_URL must be a valid local MySQL or PostgreSQL connection URL.");
  }
  if (!isLoopbackHostname(parsed.hostname)) {
    throw new Error("Development DATABASE_URL must target a local MySQL or PostgreSQL database.");
  }
  return parsed.provider;
}
