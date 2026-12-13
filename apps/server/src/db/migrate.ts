import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db } from "./client.js";

const here = path.dirname(fileURLToPath(import.meta.url));
// src/db -> ../../drizzle  and  dist/db -> ../../drizzle
const migrationsFolder = path.resolve(here, "../../drizzle");

export async function runMigrations(): Promise<void> {
  await migrate(db, { migrationsFolder });
}
