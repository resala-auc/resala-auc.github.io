// Usage limits, counted in Cairo time (so "today" is the team's day). They
// are not there to slow people down: a normal day never comes near them.
// They stop a Claude session that loops, or that was tricked by a web page
// or a pasted message, from flooding the inbox, and they slow down anyone
// guessing at sign-in.
import type { Sql, Tx } from "./db.ts";
import { InputError } from "./text.ts";

/** Over a limit. The server answers 429; Claude gets the message as text. */
export class RateLimited extends InputError {}

type Window = "minute" | "hour" | "day";
type Rule = { per: Window; max: number; message: string };

export const LIMITS: Record<"save" | "read" | "signin" | "oauth" | "oauth_register_all" | "upload", Rule[]> = {
  save: [
    { per: "minute", max: 30, message: "That's 30 saves in a minute, the most allowed. Wait a minute, then try again." },
    { per: "day", max: 300, message: "That's 300 saves today, the most allowed in a day. Try again tomorrow; if this is real work, tell the President." },
  ],
  read: [
    { per: "minute", max: 120, message: "That's 120 reads in a minute, the most allowed. Wait a minute, then try again." },
  ],
  signin: [
    // Generous: a whole campus can share one IP.
    { per: "minute", max: 60, message: "Too many sign-in attempts. Wait a minute, then try again." },
  ],
  // Claude app connection steps: registrations per IP, token requests per app registration.
  oauth: [
    { per: "minute", max: 30, message: "Too many connection attempts. Wait a minute, then try again." },
  ],
  oauth_register_all: [
    { per: "hour", max: 200, message: "Too many new connections right now. Try again later." },
  ],
  // Deck file uploads, per IP (each also needs a one-time link).
  upload: [
    { per: "minute", max: 20, message: "Too many uploads in a minute. Wait a minute, then try again." },
  ],
};

/** New events one person can start in a day (each one shows up for the whole team). */
export const NEW_EVENTS_PER_DAY = 5;

/** Counts one use against every window of `kind`; throws RateLimited when one is over. */
export async function hit(sql: Sql | Tx, kind: keyof typeof LIMITS, who: string): Promise<void> {
  for (const rule of LIMITS[kind]) {
    const [row] = await sql`
      insert into sp_rate (bucket, window_start, hits)
      values (${`${kind}|${rule.per}|${who}`}, date_trunc(${rule.per}, now(), 'Africa/Cairo'), 1)
      on conflict (bucket, window_start) do update set hits = sp_rate.hits + 1
      returning hits`;
    if (row.hits > rule.max) throw new RateLimited(rule.message);
  }
}

/** Deletes counters older than two days (run nightly). */
export async function pruneLimits(sql: Sql): Promise<void> {
  await sql`delete from sp_rate where window_start < now() - interval '2 days'`;
}

/**
 * The caller's IP, for per-IP limits. Cloudflare (in front of Supabase) sets
 * cf-connecting-ip itself, so a client can't fake it; x-forwarded-for is the
 * fallback. The all-users caps above don't depend on this being right.
 */
export function clientIp(request: Request): string {
  return request.headers.get("cf-connecting-ip")?.trim() ||
    (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
}
