import pg from "pg";
import { loadLocalEnv } from "./env.js";

const TEST_DB_NAME = "twiggy_test";

function withDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

function databaseName(url: string): string {
  return new URL(url).pathname.replace(/^\//, "");
}

export async function useIsolatedTestDatabase(): Promise<string> {
  loadLocalEnv();
  const source = process.env.DATABASE_URL_TEST ?? process.env.DATABASE_URL;
  if (!source) {
    throw new Error("DATABASE_URL is required");
  }

  const testUrl = process.env.DATABASE_URL_TEST ?? withDatabase(source, TEST_DB_NAME);
  const testName = databaseName(testUrl);
  if (!/^[a-z_][a-z0-9_]*$/.test(testName)) {
    throw new Error("test database name is invalid");
  }

  if (databaseName(source) !== testName) {
    const admin = new pg.Client({
      connectionString: withDatabase(source, databaseName(source) || "twiggy"),
    });
    await admin.connect();
    try {
      const existing = await admin.query(
        "SELECT 1 FROM pg_database WHERE datname = $1",
        [testName],
      );
      if (existing.rowCount === 0) {
        await admin.query(`CREATE DATABASE ${testName}`);
      }
    } finally {
      await admin.end();
    }
  }

  process.env.DATABASE_URL = testUrl;
  return testUrl;
}
