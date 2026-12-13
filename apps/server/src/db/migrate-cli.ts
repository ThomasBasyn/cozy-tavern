import { runMigrations } from "./migrate.js";
import { pool } from "./client.js";

runMigrations()
  .then(() => { console.log("Migrations applied."); })
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => pool.end());
