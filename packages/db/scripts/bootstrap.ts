import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "pg";

const TARGET_DATABASES = ["haatghor", "haatghor_test"] as const;

function loadEnvFileIfUnset(filePath: string): void {
  if (!existsSync(filePath)) {
    return;
  }
  const contents = readFileSync(filePath, "utf8");
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const separatorIdx = line.indexOf("=");
    if (separatorIdx <= 0) {
      continue;
    }
    const key = line.slice(0, separatorIdx).trim();
    const value = line.slice(separatorIdx + 1).trim();
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

function quoteLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

function extractPasswordFromUrl(
  connectionString: string | undefined,
  fallbackPassword: string,
): string {
  if (!connectionString) {
    return fallbackPassword;
  }
  try {
    const parsed = new URL(connectionString);
    return parsed.password ? decodeURIComponent(parsed.password) : fallbackPassword;
  } catch {
    return fallbackPassword;
  }
}

function withDatabase(adminUrl: string, databaseName: string): string {
  const parsed = new URL(adminUrl);
  parsed.pathname = `/${databaseName}`;
  return parsed.toString();
}

async function ensureRole(
  client: Client,
  roleName: string,
  optionsSql: string,
  password: string,
): Promise<void> {
  const existing = await client.query<{ exists: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS exists",
    [roleName],
  );
  const quotedRole = quoteIdentifier(roleName);
  const quotedPassword = quoteLiteral(password);
  const row = existing.rows[0];
  if (row?.exists) {
    await client.query(
      `ALTER ROLE ${quotedRole} WITH ${optionsSql} PASSWORD ${quotedPassword}`,
    );
    return;
  }
  await client.query(
    `CREATE ROLE ${quotedRole} WITH ${optionsSql} PASSWORD ${quotedPassword}`,
  );
}

async function ensureDatabase(client: Client, databaseName: string): Promise<void> {
  const existing = await client.query<{ exists: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1) AS exists",
    [databaseName],
  );
  const quotedDb = quoteIdentifier(databaseName);
  const row = existing.rows[0];
  if (!row?.exists) {
    await client.query(`CREATE DATABASE ${quotedDb} OWNER "haatghor_migrator"`);
  } else {
    await client.query(`ALTER DATABASE ${quotedDb} OWNER TO "haatghor_migrator"`);
  }
}

async function provisionDatabaseExtensionsAndPrivileges(
  adminUrl: string,
  databaseName: string,
): Promise<void> {
  const dbClient = new Client({
    connectionString: withDatabase(adminUrl, databaseName),
  });
  await dbClient.connect();
  try {
    await dbClient.query("CREATE EXTENSION IF NOT EXISTS pgcrypto");
    await dbClient.query("CREATE EXTENSION IF NOT EXISTS pg_trgm");
    await dbClient.query('ALTER SCHEMA public OWNER TO "haatghor_migrator"');
    await dbClient.query('GRANT USAGE ON SCHEMA public TO "haatghor_app"');
    await dbClient.query(
      'ALTER DEFAULT PRIVILEGES FOR ROLE "haatghor_migrator" IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "haatghor_app"',
    );
    await dbClient.query(
      'ALTER DEFAULT PRIVILEGES FOR ROLE "haatghor_migrator" IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO "haatghor_app"',
    );
  } finally {
    await dbClient.end();
  }
}

async function main(): Promise<void> {
  const repoRoot = resolve(import.meta.dirname, "../../..");
  loadEnvFileIfUnset(resolve(repoRoot, ".env.local"));
  loadEnvFileIfUnset(resolve(repoRoot, ".env"));

  const adminUrl = process.env.DATABASE_ADMIN_URL;
  if (!adminUrl) {
    throw new Error(
      "DATABASE_ADMIN_URL is required to run idempotent PostgreSQL bootstrap.",
    );
  }

  const migratorPassword = extractPasswordFromUrl(
    process.env.DATABASE_MIGRATOR_URL,
    "haatghor_migrator_dev",
  );
  const appPassword = extractPasswordFromUrl(
    process.env.DATABASE_URL,
    "haatghor_app_dev",
  );

  const adminClient = new Client({ connectionString: adminUrl });
  await adminClient.connect();
  try {
    await ensureRole(
      adminClient,
      "haatghor_migrator",
      "LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE",
      migratorPassword,
    );
    await ensureRole(
      adminClient,
      "haatghor_app",
      "LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS",
      appPassword,
    );

    await adminClient.query(`ALTER ROLE "haatghor_app" SET statement_timeout = '5000'`);
    await adminClient.query(
      `ALTER ROLE "haatghor_app" SET idle_in_transaction_session_timeout = '10000'`,
    );
    await adminClient.query(`ALTER ROLE "haatghor_app" SET lock_timeout = '2000'`);

    for (const dbName of TARGET_DATABASES) {
      await ensureDatabase(adminClient, dbName);
    }
  } finally {
    await adminClient.end();
  }

  for (const dbName of TARGET_DATABASES) {
    await provisionDatabaseExtensionsAndPrivileges(adminUrl, dbName);
  }

  process.stdout.write(
    `Bootstrapped PostgreSQL roles (haatghor_migrator, haatghor_app) and databases (${TARGET_DATABASES.join(", ")}).\n`,
  );
}

main().catch((error: unknown) => {
  console.error("PostgreSQL bootstrap failed:", error);
  process.exitCode = 1;
});
