/**
 * Seed SRD 5.2 monsters into the database (monsters_srd).
 * Safe to run again: existing rows are updated (upsert).
 *
 *   docker compose exec app node dist/scripts/seed-srd.js
 */
import cliProgress from "cli-progress";
import { sql } from "drizzle-orm";
import { monsters } from "@cozytavern/srd";
import { db, pool } from "../db/client.js";
import { monstersSrd } from "../db/schema.js";
import { runMigrations } from "../db/migrate.js";

const BATCH = 25;

async function main(): Promise<void> {
  await runMigrations();

  const all = monsters();
  console.log(`Seeding ${all.length} SRD 5.2 monsters...`);

  const bar = new cliProgress.SingleBar(
    {
      format: " {bar} {percentage}% | {value}/{total} | ETA: {eta_formatted} | {last}",
      hideCursor: true,
      noTTYOutput: true,     // also show progress in `docker compose logs`
      notTTYSchedule: 500,
    },
    cliProgress.Presets.shades_classic,
  );
  bar.start(all.length, 0, { last: "" });

  for (let i = 0; i < all.length; i += BATCH) {
    const chunk = all.slice(i, i + BATCH);
    await db
      .insert(monstersSrd)
      .values(chunk.map((m) => ({ key: m.index, name: m.name, cr: m.challenge_rating, statBlock: m })))
      .onConflictDoUpdate({
        target: monstersSrd.key,
        set: { name: sql`excluded.name`, cr: sql`excluded.cr`, statBlock: sql`excluded.stat_block` },
      });
    bar.increment(chunk.length, { last: chunk[chunk.length - 1]!.name });
  }
  bar.stop();

  const res = await db.execute<{ n: string }>(sql`select count(*)::text as n from monsters_srd`);
  console.log(`Done. monsters_srd now has ${res.rows[0]?.n} rows.`);
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => pool.end());
