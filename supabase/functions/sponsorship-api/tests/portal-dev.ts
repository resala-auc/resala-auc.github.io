// A local copy of the sponsorship portal with sample data, for clicking through
// the pages (by hand or with a headless browser) before a deploy.
//
//   supabase start   (or: supabase db start)
//   SPONSORSHIP_TEST_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
//   deno run --no-config -A supabase/functions/sponsorship-api/tests/portal-dev.ts
//
// Then open http://localhost:8788/sponsorship/?api=http://127.0.0.1:8787 and
// sign in as a role with http://127.0.0.1:8787/dev-session?role=head (the page
// at /sponsorship/dev-signin.html does it for you).
//
// Wipes the sp_* tables of the database it is pointed at: LOCAL ONLY, like the
// integration tests. The session secret is made up at start and never printed.
import { approveDraft } from "../lib/approvals.ts";
import { type Caller, createSessionToken } from "../lib/auth.ts";
import { connect } from "../lib/db.ts";
import { handle } from "../lib/portal.ts";

const DB_URL = Deno.env.get("SPONSORSHIP_TEST_DB_URL") ?? "";
if (!/^postgres(ql)?:\/\/[^@]*@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) throw new Error("Set SPONSORSHIP_TEST_DB_URL to a LOCAL database.");
const SECRET = crypto.randomUUID() + crypto.randomUUID();
Deno.env.set("SUPABASE_DB_URL", DB_URL);
Deno.env.set("SPONSORSHIP_SESSION_SECRET", SECRET);
Deno.env.set("SPONSORSHIP_CRON_SECRET", crypto.randomUUID());
const { serve } = await import("../lib/server.ts");
const sql = connect(DB_URL);

const API_PORT = Number(Deno.env.get("PORTAL_DEV_API_PORT") ?? 8787);
const WEB_PORT = Number(Deno.env.get("PORTAL_DEV_WEB_PORT") ?? 8788);
const ROOT = new URL("../../../../", import.meta.url); // the repo, so ../forms.css resolves

export const people: Record<string, Caller> = {
  admin: { email: "president@aucegypt.edu", name: "Pres", role: "admin", via: "portal" },
  head: { email: "head@aucegypt.edu", name: "Hana", role: "head", via: "portal" },
  member: { email: "member@aucegypt.edu", name: "Nour", role: "member", via: "portal" },
  viewer: { email: "viewer@aucegypt.edu", name: "Vee", role: "viewer", via: "portal" },
};

const SRC = "https://example.com/csr";
const brief = (title: string, money: number) => ({
  title, one_liner: "8,000 food packs for families in Ramadan.", what_happens: "Packing days and distribution.", date: "Ramadan 2027",
  audience: { size: "8,000 families", who: "Families in need across Egypt" }, reach_channels: ["Instagram 40k", "Campus booths"],
  ask: { money_egp: money, in_kind: ["rice", "oil"] }, tiers: [], ideal_sponsor_profile: { sectors: ["FMCG", "Banking"], why: "Ramadan giving" },
  assumptions: [], theme: { name: "Lanterns", primary: "#0c2c80", secondary: "#eac262", source: "Flyer" },
});
const prospect = (name: string, domain: string, sector: string, fit: number) => ({
  name, domain, sector, fit_score: fit, previously_sponsored: domain === "cibeg.com", sponsor_type: "money",
  why_fit: `${name} runs Ramadan campaigns every year.`, source_urls: [SRC],
});
const sheet = (company: string, domain: string, sector: string) => ({
  company, domain, sector,
  what_they_fund: [{ text: "Funds education and food programmes", source_url: SRC }], csr_focus: [{ text: "Hunger", source_url: SRC }],
  past_student_or_ngo_sponsorships: [{ text: "Sponsored Enactus Egypt", source_url: SRC, date: "2024" }],
  size_signal: { text: "One of the largest in Egypt", source_url: SRC }, recent_news: [], unknowns: ["Budget for 2027"],
  angle_for_this_event: `${company}'s Ramadan giving, packed by students.`, angle_source_urls: [SRC], package_fit: "Gold",
  public_contacts: [{ channel: "email", value: `csr@${domain}`, label: "CSR office", source_url: SRC }],
});
const packages = {
  mode: "draft",
  basis: { total_ask_egp: 3360000, unit_costs: [{ item: "pack", cost_egp: 420, source: "organizer" }] },
  packages: [
    { name: "Gold", kind: "money", amount_egp: 420000, slots: 4, for_sponsor_types: ["banks"], benefits: [{ text: "Logo on every pack", needs_confirmation: true }], why_this_price: "1,000 packs x 420" },
    { name: "Rice partner", kind: "in_kind", in_kind: [{ item: "rice", quantity: "8 tons" }], slots: 1, for_sponsor_types: ["food"], benefits: [{ text: "Thanks post" }], why_this_price: "covers all rice" },
  ],
  covers_ask: "4 x 420,000 plus in-kind", rules: ["One bank per tier"], assumptions: [],
};
const pitch = {
  headline: "8,000 Ramadan packs", summary: "Students pack and deliver food to families in need.", the_need: "Food prices doubled.",
  what_sponsors_get: ["Logo on every pack", "A report with photos"], call_to_action: "A 20-minute call",
  proof_points: [{ text: "6,500 packs last year", source: "organizer" }],
  outreach_email: { subject: "Ramadan with [Company]", body: "Dear [contact's name], ..." },
};

async function seed() {
  tokens.clear();
  await sql`truncate sp_updates, sp_prospects, sp_fact_sheets, sp_drafts, sp_companies, sp_events, sp_tokens, sp_exports, sp_rate, sp_oauth_codes, sp_oauth_clients, sp_users cascade`;
  for (const u of Object.values(people)) await sql`insert into sp_users (email, name, role) values (${u.email}, ${u.name}, ${u.role})`;
  const { member, head, admin } = people;
  const save = async (kind: string, args: Record<string, unknown>) => {
    const r = await mcpTool(member, kind, args);
    if (r.isError) throw new Error(`${kind}: ${r.text}`);
    return r.value as { draft_id: string; event_slug?: string };
  };
  // Event 1: well along. Brief, packages, pitch approved; 6 companies; sheets for some.
  const b1 = await save("save_event_brief", { brief: brief("Ramadan Packs 2027", 3360000) });
  await approveDraft(sql, head, b1.draft_id, {}, 90);
  const slug = b1.event_slug!;
  const companies = [
    ["Banque Misr", "banquemisr.com", "Banking", 5], ["CIB", "cibeg.com", "Banking", 4], ["Edita Food Industries", "edita.com.eg", "Food", 4],
    ["Juhayna", "juhayna.com", "Food", 3], ["Vodafone Egypt", "vodafone.com.eg", "Telecom", 3], ["Orascom Construction", "orascom.com", "Construction", 2],
  ] as const;
  const list = await save("save_prospect_list", { event_slug: slug, list: { prospects: companies.map(([n, d, s, f]) => prospect(n, d, s, f)) } });
  await approveDraft(sql, head, list.draft_id, {}, 90);
  await approveDraft(sql, head, (await save("save_sponsorship_packages", { event_slug: slug, packages })).draft_id, {}, 90);
  await approveDraft(sql, head, (await save("save_general_pitch", { event_slug: slug, pitch })).draft_id, {}, 90);
  for (const [n, d, s] of companies.slice(0, 3)) {
    await approveDraft(sql, head, (await save("save_fact_sheet", { event_slug: slug, sheet: sheet(n, d, s) })).draft_id, {}, 90);
  }
  // Waiting for a Head: one fact sheet and one angle.
  await save("save_fact_sheet", { event_slug: slug, sheet: sheet("Juhayna", "juhayna.com", "Food") });
  // Pipeline state: owners, stages, an update with a next step.
  const ids = Object.fromEntries((await sql`select c.domain, p.id from sp_prospects p join sp_companies c on c.id = p.company_id`).map((r) => [r.domain, r.id]));
  await handle(sql, head, "prospect_update", { id: ids["banquemisr.com"], owner_email: member.email, stage: "in_discussion", interest: "interested", last_contact: "2026-12-10" });
  await handle(sql, head, "prospect_update", { id: ids["cibeg.com"], owner_email: member.email, stage: "contacted", last_contact: "2026-12-01" });
  await handle(sql, head, "prospect_update", { id: ids["edita.com.eg"], owner_email: head.email, stage: "won" });
  await handle(sql, head, "prospect_remove", { id: ids["orascom.com"], reason: "Not a fit this year" });
  // People at the companies (typed by the team; dev data only).
  await handle(sql, member, "person_save", { domain: "banquemisr.com", name: "Sara Nabil", role: "CSR manager", email: "sara@example.com", phone: "0100 000 0001", prospect_id: ids["banquemisr.com"] });
  await handle(sql, member, "person_save", { domain: "banquemisr.com", name: "Omar Fathy", role: "Marketing", email: "omar@example.com" });
  await handle(sql, member, "person_save", { domain: "cibeg.com", name: "Hany Fouad", role: "CSR lead", phone: "0122 000 0002", prospect_id: ids["cibeg.com"] });
  await handle(sql, head, "prospect_update", { id: ids["edita.com.eg"], amount_egp: 150000 });
  const up = await mcpTool(member, "save_update", { event_slug: slug, domain: "banquemisr.com", update: {
    summary: "Met the CSR team. They like the packs idea and want numbers.", next_step: "Send the deck with last year's photos", next_step_date: "2026-12-20",
    proposed_stage: "deck_sent", discussion: { sponsor_priorities: ["Visible impact"], objections: [], asks: ["Logo on the bags"] },
  } });
  if (up.isError) throw new Error(up.text);
  // Event 2: just started (brief only, nothing else).
  await approveDraft(sql, head, (await save("save_event_brief", { brief: brief("Winter Blankets 2027", 900000) })).draft_id, {}, 90);
  // Event 3: brief waiting for approval.
  await save("save_event_brief", { brief: { ...brief("Back to School 2027", 500000), date: "September 2027" } });
  // A company only in the library.
  await handle(sql, admin, "company_create", { name: "Talaat Moustafa Group", domain: "tmg.com.eg", sector: "Real estate" });
}

let rpc = 0;
const tokens = new Map<string, string>();
async function mcpTool(caller: Caller, name: string, args: unknown) {
  if (!tokens.has(caller.email)) tokens.set(caller.email, ((await handle(sql, caller, "token_create", { label: "dev" })) as { token: string }).token);
  const token = tokens.get(caller.email)!;
  const r = await serve(new Request("http://localhost/sponsorship-api/mcp", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpc, method: "tools/call", params: { name, arguments: args } }),
  }));
  const text = await r.text();
  const line = text.split("\n").find((l) => l.startsWith("data:"));
  const result = JSON.parse(line ? line.slice(5) : text).result;
  const out = result.content[result.content.length - 1].text;
  return { isError: Boolean(result.isError), text: out, value: result.isError ? null : JSON.parse(out) };
}

const TYPES: Record<string, string> = { html: "text/html", js: "text/javascript", css: "text/css", png: "image/png", md: "text/markdown", svg: "image/svg+xml" };

if (import.meta.main) {
  await seed();
  console.log("Seeded sample data.");
  Deno.serve({ port: API_PORT, hostname: "127.0.0.1" }, async (req) => {
    const url = new URL(req.url);
    if (url.pathname === "/dev-session") {
      const who = people[url.searchParams.get("role") ?? ""];
      if (!who) return new Response("role=admin|head|member|viewer", { status: 400 });
      return Response.json(await createSessionToken(who.email, SECRET), { headers: { "access-control-allow-origin": "*" } });
    }
    if (url.pathname === "/dev-reseed") { await seed(); return new Response("ok", { headers: { "access-control-allow-origin": "*" } }); }
    return serve(new Request(new URL(`/sponsorship-api${url.pathname}${url.search}`, url), req));
  });
  Deno.serve({ port: WEB_PORT, hostname: "127.0.0.1" }, async (req) => {
    let path = decodeURIComponent(new URL(req.url).pathname);
    if (path.includes("..")) return new Response("no", { status: 400 });
    if (path.endsWith("/")) path += "index.html";
    if (path === "/sponsorship/dev-signin.html") {
      return new Response(`<!doctype html><meta charset="utf-8"><title>Dev sign-in</title><body>${Object.keys(people).map((r) => `<p><a href="#" data-role="${r}">Sign in as ${r}</a></p>`).join("")}
<script type="module">for (const a of document.querySelectorAll("[data-role]")) a.onclick = async (e) => { e.preventDefault();
  const s = await (await fetch("http://127.0.0.1:${API_PORT}/dev-session?role=" + a.dataset.role)).json();
  sessionStorage.setItem("resala-sponsorship-session", JSON.stringify(s)); location.href = "/sponsorship/?api=http://127.0.0.1:${API_PORT}"; };</script>`, { headers: { "content-type": "text/html" } });
    }
    try {
      const body = await Deno.readFile(new URL(`.${path}`, ROOT));
      return new Response(body, { headers: { "content-type": TYPES[path.split(".").pop() ?? ""] ?? "application/octet-stream", "cache-control": "no-store" } });
    } catch { return new Response("Not found", { status: 404 }); }
  });
  console.log(`Portal: http://localhost:${WEB_PORT}/sponsorship/dev-signin.html`);
}
