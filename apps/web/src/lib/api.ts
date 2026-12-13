export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); }
}

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const res = await fetch(path, {
    credentials: "same-origin",
    ...rest,
    headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(data?.error ?? `HTTP ${res.status}`, res.status, data?.code);
  return data as T;
}

export const usd = (n: number | string, digits = 4) => {
  const v = Number(n);
  if (!Number.isFinite(v)) return "-";
  if (v > 0 && v < 0.0001) return "<$0.0001";
  return `$${v.toFixed(digits)}`;
};

export interface User { id: string; username: string; displayName: string; isAdmin: boolean }
export interface AuthStatus { setupNeeded: boolean; user: User | null }
export interface Budget { spentUsd: number; capUsd: number; warnPct: number; pct: number; warn: boolean; blocked: boolean; monthStart: string }
