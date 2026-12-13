import { sql, eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { settings, users } from "../db/schema.js";

export interface BudgetStatus {
  spentUsd: number;
  capUsd: number;
  warnPct: number;
  pct: number;
  warn: boolean;
  blocked: boolean;
  monthStart: string;
}

/** Settings of the owner (first admin). Single-user for now, multiplayer later. */
export async function ownerSettings() {
  const [row] = await db
    .select({ s: settings })
    .from(settings)
    .innerJoin(users, eq(users.id, settings.userId))
    .where(eq(users.isAdmin, true))
    .orderBy(users.createdAt)
    .limit(1);
  return row?.s;
}

export async function monthSpend(): Promise<{ spent: number; monthStart: Date }> {
  const res = await db.execute<{ spent: string | null; month_start: Date }>(sql`
    select coalesce(sum(cost_usd), 0)::text as spent, date_trunc('month', now()) as month_start
    from ai_calls where created_at >= date_trunc('month', now())
  `);
  const row = res.rows[0];
  return { spent: Number(row?.spent ?? 0), monthStart: new Date(row?.month_start ?? Date.now()) };
}

export async function budgetStatus(): Promise<BudgetStatus> {
  const s = await ownerSettings();
  const cap = Number(s?.budgetCapUsd ?? 5);
  const warnPct = s?.budgetWarnPct ?? 80;
  const { spent, monthStart } = await monthSpend();
  const pct = cap > 0 ? (spent / cap) * 100 : 0;
  return {
    spentUsd: Math.round(spent * 1e6) / 1e6,
    capUsd: cap,
    warnPct,
    pct: Math.round(pct * 10) / 10,
    warn: cap > 0 && pct >= warnPct,
    blocked: cap > 0 && spent >= cap,
    monthStart: monthStart.toISOString(),
  };
}
