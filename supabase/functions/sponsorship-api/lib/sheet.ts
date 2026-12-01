// Read-only Google Sheet mirror of the pipeline, for people who live in Sheets.
// It NEVER includes contact details or notes. The database stays the source of
// truth; the mirror is overwritten on every run (nightly, or a portal button).
import { b64urlFromBytes } from "./auth.ts";
import type { Row, Sql } from "./db.ts";
import { InputError } from "./text.ts";

const TABS = ["Pipeline", "Library", "Events"] as const;
type Tabs = Record<typeof TABS[number], string[][]>;

const day = (value: unknown) => (value ? new Date(String(value)).toISOString().slice(0, 10) : "");

/** Pure: database rows -> sheet values. Contacts and notes are never selected. */
export function buildMirror(events: Row[], prospects: Row[], companies: Row[], now = new Date()): Tabs {
  const stamp = `Read-only copy, updated ${now.toISOString().slice(0, 16).replace("T", " ")} UTC. Edit in the sponsorship portal.`;
  return {
    Pipeline: [
      [stamp],
      ["Event", "Company", "Domain", "Sector", "Fit (1-5)", "Type", "Stage", "Suggested stage", "Owner", "Last contact", "Next step", "Next step date", "Why they fit", "Angle"],
      ...prospects.map((p) => [
        p.event_title, p.company, p.domain, p.sector, String(p.fit_score ?? ""), p.sponsor_type, p.stage,
        p.proposed_stage ?? "", p.owner_email ?? "", day(p.last_contact), p.next_step ?? "", day(p.next_step_date),
        p.why_fit, p.angle,
      ]),
    ],
    Library: [
      [stamp],
      ["Company", "Domain", "Sector", "Sponsored us before", "Fact sheet verified", "Fact sheet stale"],
      ...companies.map((c) => [
        c.name, c.domain, c.sector, c.previously_sponsored ? "yes" : "no", day(c.verified_at),
        c.verified_at ? (c.stale ? "yes" : "no") : "",
      ]),
    ],
    Events: [
      [stamp],
      ["Event", "Short name", "Date", "Status", "Prospects", "Won"],
      ...events.map((e) => [e.title, e.slug, day(e.event_date), e.status, String(e.prospects), String(e.won)]),
    ],
  };
}

export async function loadMirror(sql: Sql): Promise<Tabs> {
  const events = await sql`
    select e.title, e.slug, e.event_date, e.status,
           (select count(*)::int from sp_prospects p where p.event_id = e.id) as prospects,
           (select count(*)::int from sp_prospects p where p.event_id = e.id and p.stage = 'won') as won
    from sp_events e where not e.archived order by e.created_at desc`;
  const prospects = await sql`
    select e.title as event_title, c.name as company, c.domain, c.sector, p.fit_score, p.sponsor_type, p.stage,
           p.proposed_stage, p.owner_email, p.last_contact, p.why_fit, p.angle, u.next_step, u.next_step_date
    from sp_prospects p
    join sp_events e on e.id = p.event_id and not e.archived
    join sp_companies c on c.id = p.company_id
    left join lateral (select next_step, next_step_date from sp_updates x
                       where x.prospect_id = p.id order by created_at desc limit 1) u on true
    order by e.created_at desc, p.fit_score desc nulls last, c.name`;
  const companies = await sql`
    select c.name, c.domain, c.sector, c.previously_sponsored, f.verified_at, (f.stale_after < now()) as stale
    from sp_companies c
    left join lateral (select verified_at, stale_after from sp_fact_sheets s
                       where s.company_id = c.id order by verified_at desc limit 1) f on true
    where c.approved and not c.archived order by c.name`;
  return buildMirror(events, prospects, companies);
}

/* ---------- Google service account (copied from functions/submit) ---------- */

function credentials(): { clientEmail: string; privateKey: string } {
  const raw = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_KEY") ?? "";
  if (raw) {
    const text = raw.trim().startsWith("{") ? raw : new TextDecoder().decode(Uint8Array.from(atob(raw), (c) => c.charCodeAt(0)));
    const parsed = JSON.parse(text);
    if (parsed.client_email && parsed.private_key) return { clientEmail: parsed.client_email, privateKey: parsed.private_key };
  }
  const email = Deno.env.get("GOOGLE_CLIENT_EMAIL") ?? "";
  const key = Deno.env.get("GOOGLE_PRIVATE_KEY") ?? "";
  if (email && key) return { clientEmail: email, privateKey: key.replace(/\\n/g, "\n") };
  throw new Error("Google service account credentials are not configured.");
}

async function accessToken(): Promise<string> {
  const { clientEmail, privateKey } = credentials();
  const now = Math.floor(Date.now() / 1000);
  const enc = (value: unknown) => b64urlFromBytes(new TextEncoder().encode(JSON.stringify(value)));
  const unsigned = `${enc({ alg: "RS256", typ: "JWT" })}.${enc({
    iss: clientEmail, scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token", exp: now + 3600, iat: now,
  })}`;
  const der = Uint8Array.from(
    atob(privateKey.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s/g, "")),
    (c) => c.charCodeAt(0),
  );
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)));
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64urlFromBytes(signature)}` }),
  });
  const body = await response.json();
  if (!response.ok || !body.access_token) throw new Error(`Google auth failed (${response.status}).`);
  return body.access_token;
}

async function sheets(token: string, path: string, init: RequestInit = {}): Promise<Row> {
  const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  });
  if (!response.ok) throw new Error(`Google Sheets ${response.status}: ${(await response.text()).slice(0, 300)}`);
  return await response.json();
}

/** Overwrites the mirror tabs, creating any that are missing. Logs the run in sp_exports. */
export async function exportMirror(sql: Sql, triggeredBy: string): Promise<{ ok: true; rows: number }> {
  const sheetId = Deno.env.get("SPONSORSHIP_SHEET_ID") ?? "";
  // One export at a time (the nightly run and "Update now" could overlap).
  const [run] = await sql`
    insert into sp_exports (triggered_by)
    select ${triggeredBy}
    where not exists (select 1 from sp_exports where finished_at is null and started_at > now() - interval '5 minutes')
    returning id`;
  if (!run) throw new InputError("The Google Sheet is already being updated. Try again in a minute.");
  try {
    if (!sheetId) throw new Error("SPONSORSHIP_SHEET_ID is not set.");
    const tabs = await loadMirror(sql);
    const token = await accessToken();
    const id = encodeURIComponent(sheetId);
    const meta = await sheets(token, `${id}?fields=sheets.properties.title`);
    const have = new Set((meta.sheets ?? []).map((s: Row) => s.properties.title));
    const missing = TABS.filter((t) => !have.has(t));
    if (missing.length) {
      await sheets(token, `${id}:batchUpdate`, {
        method: "POST",
        body: JSON.stringify({ requests: missing.map((title) => ({ addSheet: { properties: { title } } })) }),
      });
    }
    // Write first, then clear only what is left below the new rows, so a
    // failure part-way never leaves the Sheet empty.
    await sheets(token, `${id}/values:batchUpdate`, {
      method: "POST",
      // RAW: nothing a company or Claude wrote is ever evaluated as a formula.
      body: JSON.stringify({ valueInputOption: "RAW", data: TABS.map((t) => ({ range: `${t}!A1`, values: tabs[t] })) }),
    });
    await sheets(token, `${id}/values:batchClear`, {
      method: "POST",
      body: JSON.stringify({ ranges: TABS.map((t) => `${t}!A${tabs[t].length + 1}:ZZ`) }),
    });
    await sql`update sp_exports set finished_at = now(), ok = true where id = ${run.id}`;
    return { ok: true, rows: TABS.reduce((n, t) => n + tabs[t].length - 2, 0) };
  } catch (error) {
    await sql`update sp_exports set finished_at = now(), ok = false, error = ${String((error as Error).message).slice(0, 500)} where id = ${run.id}`;
    throw error;
  }
}
