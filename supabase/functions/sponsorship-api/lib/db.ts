// Database access. The function connects as the database owner through
// SUPABASE_DB_URL (set automatically on Supabase), which is the only way into
// the sp_* tables: they have RLS on with no policies and no API-role grants.
import { postgres } from "./deps.ts";
import { type Caller, hashToken, looksLikeConnectorToken, normalizeEmail, type Role } from "./auth.ts";

export type Sql = ReturnType<typeof postgres>;
// deno-lint-ignore no-explicit-any
export type Tx = any; // postgres.js TransactionSql; its generic types are not worth fighting here.
// deno-lint-ignore no-explicit-any
export type Row = Record<string, any>;

let client: Sql | null = null;

export function db(): Sql {
  if (!client) client = connect(Deno.env.get("SUPABASE_DB_URL") ?? "");
  return client;
}

export function connect(url: string): Sql {
  if (!url) throw new Error("SUPABASE_DB_URL is not set.");
  // prepare:false keeps it compatible with Supabase's transaction pooler.
  return postgres(url, { prepare: false, max: 3, idle_timeout: 20, connect_timeout: 10 });
}

/** The active portal user with this email, or null. Roles are read live on every request. */
export async function callerByEmail(sql: Sql, email: string, via: Caller["via"]): Promise<Caller | null> {
  const [user] = await sql`
    select email, name, role from sp_users where email = ${normalizeEmail(email)} and active`;
  return user ? { email: user.email, name: user.name, role: user.role as Role, via } : null;
}

/** The owner of a valid (unrevoked, unexpired) connector token, if still active. */
export async function callerByToken(sql: Sql, token: string): Promise<Caller | null> {
  if (!looksLikeConnectorToken(token)) return null;
  const [row] = await sql`
    select t.id, t.last_used_at, u.email, u.name, u.role
    from sp_tokens t join sp_users u on u.email = t.email
    where t.token_hash = ${await hashToken(token)}
      and t.revoked_at is null and t.expires_at > now() and u.active`;
  if (!row) return null;
  // Record use at most hourly, so busy sessions don't write on every call.
  if (!row.last_used_at || Date.now() - new Date(row.last_used_at).getTime() > 3600_000) {
    await sql`update sp_tokens set last_used_at = now() where id = ${row.id}`;
  }
  return { email: row.email, name: row.name, role: row.role as Role, via: "connector" };
}

export function staleDays(): number {
  const days = Number(Deno.env.get("SPONSORSHIP_STALE_DAYS") ?? 90);
  return Number.isFinite(days) && days > 0 ? Math.floor(days) : 90;
}
