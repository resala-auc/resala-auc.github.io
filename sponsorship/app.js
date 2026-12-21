// Never run inside someone else's frame: an invisible portal under a fake page
// could trick a click on "Allow" or "Approve" (clickjacking).
if (window.top !== window.self) {
  document.documentElement.innerHTML = "";
  throw new Error("The sponsorship portal can't be shown inside another page.");
}

// The sponsorship portal. Loaded as a file (not inline) so the page's
// Content-Security-Policy can refuse every script that isn't ours or Google's.
/* ---------- Config ---------- */
const PROD_API = "https://upnmxdgqdkvgzfwqaicb.supabase.co/functions/v1/sponsorship-api";
// A different API only on a developer's own machine: elsewhere a crafted
// link could send your Google sign-in to someone else's server.
const LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);
const API = (LOCAL && new URLSearchParams(location.search).get("api")) || PROD_API;
// Sign-in lives only in this tab (sessionStorage): closing the tab signs out,
// so a sign-in never sits in the browser for hours.
const SESSION_KEY = "resala-sponsorship-session";
try { localStorage.removeItem(SESSION_KEY); } catch {} // left over from the first version
const STAGES = ["approved", "contacted", "in_discussion", "deck_sent", "won", "lost"];
const STAGE_LABEL = { approved: "Approved", contacted: "Contacted", in_discussion: "In discussion", deck_sent: "Deck sent", won: "Won", lost: "Lost" };
const INTERESTS = ["unknown", "interested", "maybe", "not_interested", "no_reply"];
const INTEREST_LABEL = { unknown: "Not known yet", interested: "Interested", maybe: "Maybe", not_interested: "Not interested", no_reply: "No reply" };
const INTEREST_CHIP = { interested: "green", maybe: "gold", not_interested: "red", no_reply: "grey" };
const DECK_STATES = ["none", "pending", "approved", "ready", "sent"];
const DECK_LABEL = { none: "No deck yet", pending: "Deck waiting approval", approved: "Deck to build", ready: "Deck ready, not sent", sent: "Deck sent" };
const KIND_LABEL = { event_brief: "Event brief", prospect_list: "Prospect list", fact_sheet: "Fact sheet", prospect_angle: "Angle", general_pitch: "General pitch", personalized_deck: "Deck", sponsorship_packages: "Packages" };
const RANK = { viewer: 0, member: 1, head: 2, admin: 3 };
// Skills offered as downloads for the Claude app (built into skills/*.zip).
const SKILLS = ["event-brief", "sponsorship-packages", "prospect-list", "fact-sheet", "general-pitch", "log-update", "personalized-deck", "update-deck"];

/* ---------- Safe HTML: everything interpolated is escaped unless it is already Safe ---------- */
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = (v) => String(v ?? "").replace(/[&<>"'`]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" }[c]));
const part = (v) => v instanceof Safe ? v.s : Array.isArray(v) ? v.map(part).join("") : v == null || v === false ? "" : esc(v);
const html = (strings, ...values) => new Safe(strings.reduce((out, s, i) => out + part(values[i - 1]) + s));
const safeUrl = (u) => { try { const x = new URL(String(u)); return x.protocol === "https:" || x.protocol === "http:" ? x.href : ""; } catch { return ""; } };
const link = (u, text) => { const href = safeUrl(u); return href ? html`<a class="src" href="${href}" target="_blank" rel="noopener noreferrer">${text ?? href}</a>` : html`<span class="src">${u}</span>`; };
const day = (v) => { if (!v) return ""; const d = new Date(v); return isNaN(d) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }); };
const isoDay = (v) => v ? new Date(v).toISOString().slice(0, 10) : "";

/* ---------- Session ---------- */
let session = null;
try { session = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "null"); } catch {}
if (!session || session.expiresAt < Date.now() + 60_000) session = null;
const saveSession = (s) => { session = s; try { s ? sessionStorage.setItem(SESSION_KEY, JSON.stringify(s)) : sessionStorage.removeItem(SESSION_KEY); } catch {} };
let me = null;
const can = (role) => me && RANK[me.role] >= RANK[role];

async function call(action, body = {}) {
  const res = await fetch(`${API}/portal`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(session ? { Authorization: `Bearer ${session.token}` } : {}) },
    body: JSON.stringify({ action, ...body }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && action !== "signin") { saveSession(null); me = null; render(); throw new Error("Sign in again."); }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}

/* ---------- Rendering ---------- */
const app = document.getElementById("app");
const set = (el, content) => { el.innerHTML = part(content); };
const flash = (el, ok, text) => set(el, html`<span class="${ok ? "ok-msg" : "err-msg"}" role="status">${text}</span>`);
let inboxCount = null; // drafts waiting for approval; null until first known

// The slim bar at the top: who is signed in, and Sign out. The big banner is
// only for the sign-in page.
function setHeader() {
  document.body.classList.toggle("signed-in", Boolean(me));
  const who = document.getElementById("who");
  if (!who) return;
  set(who, me ? html`<span class="who-name">${me.name || me.email} <span class="who-role">${me.role}</span></span>
    <button type="button" class="btn-link" id="signout">Sign out</button>` : "");
}
document.addEventListener("click", (event) => {
  if (event.target.id !== "signout") return;
  saveSession(null); me = null; inboxCount = null; window.google?.accounts?.id?.disableAutoSelect?.(); render();
});

function shell(active, body) {
  const tab = (hash, label, extra = "") => html`<a href="#${hash}" ${active === hash ? new Safe('aria-current="page"') : ""}>${label}${extra}</a>`;
  return html`
    <nav class="tabs" aria-label="Sections">
      ${tab("inbox", "Approvals", inboxCount ? html`<span class="count" aria-label="${inboxCount} waiting">${inboxCount}</span>` : "")}
      ${tab("events", "Events")}
      ${tab("library", "Companies")}
      ${tab("setup", "Connect Claude")}
      ${can("admin") ? tab("team", "Team") : ""}
    </nav>
    ${body}`;
}

let lastHash = null;
const homeView = () => (can("head") ? "inbox" : "events");

async function render() {
  if (!session || !me) {
    if (session && !me) {
      try { me = await call("me"); } catch { return; }
    } else { setHeader(); return renderSignIn(); }
  }
  setHeader();
  if (connectRequest) return renderConnect();
  const [view, ...rest] = (location.hash.slice(1) || homeView()).split("/");
  const arg = rest.map(decodeURIComponent);
  const tabOf = (v) => v === "event" ? "events" : v === "company" ? "library" : v;
  // Redrawing the same page (after a save): keep open companies and the scroll place.
  const same = location.hash === lastHash && app.querySelector("nav.tabs");
  const keepOpen = same ? [...app.querySelectorAll("details.prospect[open]")].map((d) => d.dataset.prospect) : [];
  const keepScroll = same ? window.scrollY : null;
  lastHash = location.hash;
  if (!same) set(app, shell(tabOf(view), html`<div class="card"><p class="muted">Loading…</p></div>`));
  try {
    const views = { inbox: viewInbox, events: viewEvents, event: viewEvent, library: viewLibrary, company: viewCompany, setup: viewSetup, team: viewTeam };
    if (inboxCount === null && view !== "inbox") {
      call("inbox").then((rows) => { inboxCount = rows.length; refreshTabs(); }).catch(() => {});
    }
    const body = await (views[view] ?? views[homeView()])(...arg);
    set(app, shell(tabOf(view), body));
    for (const id of keepOpen) { const d = app.querySelector(`details.prospect[data-prospect="${CSS.escape(id)}"]`); if (d) d.open = true; }
    afterRender();
    if (keepScroll !== null) window.scrollTo(0, keepScroll);
  } catch (error) {
    set(app, shell(tabOf(view), html`<div class="card"><p class="err-msg">${error.message}</p></div>`));
  }
}
window.addEventListener("hashchange", render);

// Updates the Approvals count without redrawing the page.
function refreshTabs() {
  const tab = app.querySelector('nav.tabs a[href="#inbox"]');
  if (!tab) return;
  tab.querySelector(".count")?.remove();
  if (inboxCount) tab.insertAdjacentHTML("beforeend", part(html`<span class="count" aria-label="${inboxCount} waiting">${inboxCount}</span>`));
}

// Runs once a page is on screen: restores filters, opens a linked company.
let openAfterRender = null;
function afterRender() {
  const search = document.getElementById("pipe-search");
  if (search) search.value = filters.pipeQ ?? "";
  if (document.getElementById("pipe-rows")) applyPipelineFilter();
  if (document.getElementById("draft-list")) applyDraftFilter();
  if (openAfterRender) {
    const row = app.querySelector(`[data-domain="${CSS.escape(openAfterRender)}"]`);
    openAfterRender = null;
    if (row) { row.open = true; row.scrollIntoView({ block: "start" }); }
  }
}

/* ---------- "Allow Claude?" (the Claude app connecting; see oauth.ts on the server) ---------- */
// The server signs the request (10 minutes, can't be altered); the portal just
// passes it back with the person's answer.
const connectRequest = new URLSearchParams(location.search).get("connect");
const leaveConnect = () => { location.replace(location.pathname + "#setup"); };

async function renderConnect() {
  const fail = (message) => set(app, html`
    <div class="card"><h2>Connect Claude</h2><p class="err-msg">${message}</p>
      <div class="row-actions"><button type="button" class="btn btn-ghost" data-action="connect-leave">Go to the portal</button></div></div>`);
  let info;
  try { info = await call("connect_info", { connect: connectRequest }); }
  catch (error) { return fail(error.message); }
  set(app, html`
    <div class="card">
      <h2>Connect ${info.app}?</h2>
      <p>${info.app} wants to use the sponsorship system as <strong>${info.email}</strong> (${info.role}).</p>
      <ul>
        <li>It can read events, the company library and approved fact sheets.</li>
        ${RANK[info.role] >= RANK.member ? html`<li>It can save drafts (a Head approves them) and log updates as you.</li>` : html`<li>As a viewer, it can only read.</li>`}
        <li>It never sees contact details or notes.</li>
      </ul>
      <p class="notice">Only click Allow if <strong>you</strong> just clicked Connect in ${info.app}. If someone sent you this link, click Cancel.</p>
      <div class="row-actions">
        <button type="button" class="btn btn-primary" data-action="connect-allow">Allow</button>
        <button type="button" class="btn btn-ghost" data-action="connect-deny">Cancel</button>
        <span data-msg id="connect-msg"></span>
      </div>
      <p class="small muted">You can disconnect it any time under Connect Claude.</p>
    </div>`);
}

async function decideConnect(approve) {
  try {
    const { redirect } = await call("connect_decide", { connect: connectRequest, approve });
    location.assign(redirect);
  } catch (error) { flash(document.getElementById("connect-msg"), false, error.message); }
}

/* ---------- Sign in ---------- */
async function renderSignIn() {
  set(app, html`
    <div class="card">
      <h2>Sign in</h2>
      <p>For the sponsorship team. Sign in with the Google account the President added to the team.${connectRequest ? " Then you'll be asked to allow Claude to connect." : ""}</p>
      <div class="signin-box" id="gsi"></div>
      <p id="signin-msg"></p>
    </div>`);
  const msg = document.getElementById("signin-msg");
  try {
    const { googleClientId } = await fetch(`${API}/config`).then((r) => r.json());
    if (!googleClientId) throw new Error("Google sign-in is not set up on the server yet.");
    await new Promise((resolve, reject) => {
      if (window.google?.accounts?.id) return resolve();
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client"; s.async = true; s.onload = resolve;
      s.onerror = () => reject(new Error("Could not load Google sign-in. Check your connection or ad blocker."));
      document.head.appendChild(s);
    });
    google.accounts.id.initialize({
      client_id: googleClientId, auto_select: false,
      callback: async ({ credential }) => {
        try {
          const r = await call("signin", { credential });
          saveSession({ token: r.token, expiresAt: r.expiresAt });
          me = r.me;
          render();
        } catch (error) { flash(msg, false, error.message); }
      },
    });
    google.accounts.id.renderButton(document.getElementById("gsi"), { theme: "outline", size: "large", shape: "pill", width: 260 });
  } catch (error) { flash(msg, false, error.message); }
}

/* ---------- Approvals inbox ---------- */
let inbox = [];
async function viewInbox() {
  inbox = await call("inbox");
  inboxCount = inbox.length;
  if (!inbox.length) return html`<div class="card"><h2>Approvals</h2><p class="empty">Nothing waiting. Everything Claude saved has been reviewed.<br><a href="#events">Go to the events</a></p></div>`;
  const kinds = [...new Set(inbox.map((d) => d.kind))];
  const events = [...new Set(inbox.map((d) => d.event_title))];
  if (filters.draftEvent !== "all" && !events.includes(filters.draftEvent)) filters.draftEvent = "all";
  if (filters.draftKind !== "all" && !kinds.includes(filters.draftKind)) filters.draftKind = "all";
  const n = (k, v) => inbox.filter((d) => d[k] === v).length;
  const opt = (value, label, current) => html`<option value="${value}" ${value === current ? new Safe("selected") : ""}>${label}</option>`;
  return html`
    <div class="card">
      <h2>Approvals <span class="h-count">${inbox.length} waiting</span></h2>
      <p class="small muted">Check the facts and open the sources before approving: nothing reaches the companies list or the pipeline until a Head approves it.</p>
      ${can("head") ? "" : html`<p class="notice">You can read drafts. Only a Head or the President can approve them.</p>`}
      <div class="toolbar-row">
        <label class="select-label">Event
          <select data-select="draftEvent">${opt("all", `All events (${inbox.length})`, filters.draftEvent)}${events.map((e) => opt(e, `${e} (${n("event_title", e)})`, filters.draftEvent))}</select></label>
        <label class="select-label">Type
          <select data-select="draftKind">${opt("all", "All types", filters.draftKind)}${kinds.map((k) => opt(k, `${KIND_LABEL[k] ?? k} (${n("kind", k)})`, filters.draftKind))}</select></label>
      </div>
      ${can("head") ? html`
        <div class="bulk-bar">
          <label class="inline"><input type="checkbox" id="pick-all"> Select all shown</label>
          <button type="button" class="btn btn-primary" data-action="approve-picked" disabled>Approve selected</button>
          <span id="bulk-msg" role="status"></span>
        </div>` : ""}
      <div id="draft-list">${inbox.map(draftCard)}</div>
      <p class="empty" id="draft-none" hidden>No drafts match.</p>
    </div>`;
}

// Filters are kept while you stay in the portal.
const filters = { draftEvent: "all", draftKind: "all", pipe: "all", pipeQ: "" };

function applyDraftFilter() {
  let shown = 0;
  for (const card of app.querySelectorAll("#draft-list [data-draft]")) {
    card.hidden = (filters.draftEvent !== "all" && card.dataset.event !== filters.draftEvent)
      || (filters.draftKind !== "all" && card.dataset.kind !== filters.draftKind);
    if (card.hidden) { const box = card.querySelector("[data-pick]"); if (box) box.checked = false; } else shown++;
  }
  const none = document.getElementById("draft-none");
  if (none) none.hidden = shown > 0;
  updatePicked();
}

// The visible drafts that are ticked for approving together.
const pickedCards = () => [...app.querySelectorAll("#draft-list [data-draft]:not([hidden])")].filter((c) => c.querySelector("[data-pick]")?.checked);
function updatePicked() {
  const btn = app.querySelector('[data-action="approve-picked"]');
  if (!btn) return;
  const n = pickedCards().length;
  btn.disabled = n === 0;
  btn.textContent = n ? `Approve ${n} selected` : "Approve selected";
  const shown = [...app.querySelectorAll("#draft-list [data-draft]:not([hidden]) [data-pick]")];
  const all = document.getElementById("pick-all");
  if (all) { all.checked = shown.length > 0 && shown.every((b) => b.checked); all.indeterminate = n > 0 && !all.checked; }
}

function claims(title, list) {
  if (!list?.length) return "";
  return html`<p><strong>${title}</strong></p><ul class="claims">${list.map((c) => html`<li>${c.text}${c.date ? html` <span class="muted">(${c.date})</span>` : ""}<br>${link(c.source_url)}</li>`)}</ul>`;
}

// How to reach a company: published channels only, each with the page it came from.
const CHANNEL_LABEL = { email: "Email", phone: "Phone", linkedin: "LinkedIn", website: "Website", form: "Form", other: "Other" };
function reachValue(c) {
  if (c.channel === "email") return /^[^\s@"<>]+@[^\s@"<>]+\.[A-Za-z]{2,}$/.test(c.value) ? html`<a href="mailto:${c.value}">${c.value}</a>` : c.value;
  if (c.channel === "phone") return html`<a href="tel:${c.value.replace(/[^\d+]/g, "")}">${c.value}</a>`;
  return safeUrl(c.value) ? link(c.value, c.value.replace(/^https?:\/\/(www\.)?/, "").slice(0, 60)) : c.value;
}
function reach(list, title = "How to reach them") {
  if (!list?.length) return "";
  return html`<p><strong>${title}</strong> <span class="small muted">(published, so check before using)</span></p><ul class="claims">${list.map((c) => html`<li><span class="chip">${CHANNEL_LABEL[c.channel] ?? c.channel}</span> ${reachValue(c)}${c.label ? html` · ${c.label}` : ""}<br>${link(c.source_url, "where it's published")}</li>`)}</ul>`;
}

// A proof point's source: a link, or "event brief" / "organizer" as text.
const proof = (list) => list?.length ? html`<ul class="claims">${list.map((x) => html`<li>${x.text}<br>${safeUrl(x.source) ? link(x.source) : html`<span class="small muted">from the ${x.source}</span>`}</li>`)}</ul>` : "";

// An event design's colors, read from its flyer. Hex is checked before it goes into a style.
const swatch = (hex) => /^#[0-9a-f]{6}$/i.test(hex ?? "") ? html`<span class="swatch" style="background:${hex}" title="${hex}"></span>` : "";
function themeLine(t, label = "Design") {
  if (!t) return "";
  return html`<p class="small"><strong>${label}</strong>: ${swatch(t.primary)}${swatch(t.secondary)}${swatch(t.accent)} ${t.name ?? ""}${t.source ? html` <span class="muted">(from ${t.source})</span>` : ""}<br><span class="muted">Decks blend these colors with Resala's brand.</span></p>`;
}

const egp = (n) => n || n === 0 ? `EGP ${Number(n).toLocaleString("en")}` : "";
const KIND_NAME = { money: "Money", in_kind: "In kind", mixed: "Money + in kind" };

function packagesBody(p) {
  return html`
    ${p.mode === "review" && p.changes?.length ? html`<p class="notice"><strong>Review of the approved packages.</strong> Changes:</p>
      <ul>${p.changes.map((c) => html`<li><strong>${c.change}</strong>: ${c.reason} ${c.source_urls.map((u, n) => html`${link(u, `source ${n + 1}`)} `)}</li>`)}</ul>` : ""}
    <div class="small grid-form">
      <div><strong>Ask</strong><br>${egp(p.basis.total_ask_egp) || "—"}</div>
      <div><strong>Costs used</strong><br>${p.basis.unit_costs.length ? p.basis.unit_costs.map((u) => html`${u.item}: ${egp(u.cost_egp)} <span class="muted">(${u.source})</span><br>`) : "—"}</div>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Package</th><th>Gives</th><th>Slots</th><th>For</th><th>They get</th></tr></thead>
      <tbody>${p.packages.map((k) => html`<tr>
        <td><strong>${k.name}</strong><br><span class="chip">${KIND_NAME[k.kind] ?? k.kind}</span></td>
        <td>${k.amount_egp !== undefined ? html`${egp(k.amount_egp)}<br>` : ""}${k.in_kind.map((i) => html`${i.quantity} ${i.item}${i.value_egp ? ` (${egp(i.value_egp)})` : ""}<br>`)}${k.floor_egp !== undefined ? html`<span class="small muted">lowest: ${egp(k.floor_egp)}</span>` : ""}</td>
        <td>${k.slots}</td>
        <td class="small">${k.for_sponsor_types.join(", ")}</td>
        <td class="small"><ul>${k.benefits.map((b) => html`<li>${b.text}${b.needs_confirmation ? html` <span class="chip gold">confirm</span>` : ""}</li>`)}</ul><span class="muted">${k.why_this_price}</span></td></tr>`)}</tbody>
    </table></div>
    <p><strong>Covers the ask</strong>: ${p.covers_ask}</p>
    ${p.rules.length ? html`<p><strong>Rules</strong></p><ul>${p.rules.map((t) => html`<li>${t}</li>`)}</ul>` : ""}
    ${p.assumptions.length ? html`<p><strong>Claude assumed</strong></p><ul>${p.assumptions.map((t) => html`<li>${t}</li>`)}</ul>` : ""}`;
}

function pitchBody(p) {
  return html`
    <p><strong>${p.headline}</strong></p>
    <p>${p.summary}</p>
    <p><strong>The need</strong><br>${p.the_need}</p>
    <p><strong>What sponsors get</strong></p><ul>${p.what_sponsors_get.map((t) => html`<li>${t}</li>`)}</ul>
    ${p.proof_points?.length ? html`<p><strong>Proof</strong></p>${proof(p.proof_points)}` : ""}
    <p><strong>We ask</strong>: ${p.call_to_action}</p>
    <details><summary class="small">First-contact email</summary>
      <p><strong>Subject:</strong> ${p.outreach_email.subject}</p>
      <div class="update" style="white-space:pre-wrap">${p.outreach_email.body}</div>
    </details>`;
}

function deckBody(p) {
  const pkg = p.package;
  return html`
    <p><strong>${p.title}</strong></p>
    <p><strong>Why ${p.company}</strong><br>${p.why_you}</p>
    <p><strong>What matters to them</strong></p><ul>${p.their_priorities.map((x) => html`<li><strong>${x.priority}</strong>: ${x.how_we_meet_it}</li>`)}</ul>
    <p><strong>Offer: ${pkg.name}</strong>${pkg.based_on ? html` <span class="small muted">(adapted from “${pkg.based_on}”)</span>` : html` <span class="chip gold">custom package</span>`}${pkg.amount_egp ? ` (EGP ${Number(pkg.amount_egp).toLocaleString("en")})` : ""}${pkg.in_kind?.length ? html`<br><span class="small">In kind: ${pkg.in_kind.join(", ")}</span>` : ""}</p>
    <ul>${pkg.benefits.map((t) => html`<li>${t}</li>`)}</ul>
    ${p.proof_points?.length ? html`<p><strong>Proof</strong></p>${proof(p.proof_points)}` : ""}
    ${p.concerns_answered?.length ? html`<p><strong>Their concerns, answered</strong></p><ul>${p.concerns_answered.map((x) => html`<li><strong>${x.concern}</strong>: ${x.answer}</li>`)}</ul>` : ""}
    <p><strong>Next step</strong>: ${p.next_step}</p>
    ${p.theme ? themeLine(p.theme, "Design for this deck") : ""}
    ${(p.source_urls ?? []).length ? html`<p class="small">${p.source_urls.map((u, n) => html`${link(u, `source ${n + 1}`)} `)}</p>` : ""}`;
}

// What a sponsor said in a discussion (logged with /log-update).
function discussion(dt) {
  if (!dt || !Object.keys(dt).length) return "";
  const list = (title, items) => items?.length ? html`<br><strong>${title}:</strong> ${items.join("; ")}` : "";
  return html`<span class="small">
    ${list("They care about", dt.sponsor_priorities)}
    ${dt.objections?.length ? html`<br><strong>Concerns:</strong> ${dt.objections.map((o) => `${o.concern}${o.our_answer ? ` (we said: ${o.our_answer})` : ""}${o.resolved ? " ✓" : ""}`).join("; ")}` : ""}
    ${list("They asked for", dt.asks)}
    ${dt.budget_signal ? html`<br><strong>Budget:</strong> ${dt.budget_signal}` : ""}
    ${dt.decision_process ? html`<br><strong>How they decide:</strong> ${dt.decision_process}` : ""}</span>`;
}

function draftBody(d) {
  return html`${d.kind !== "prospect_list" && d.archived_domains?.length
    ? html`<p class="notice">${d.archived_domains[0]} is archived. Restore it under Companies first, or reject this.</p>` : ""}${draftDetails(d)}`;
}

function draftDetails(d) {
  const p = d.payload;
  if (d.kind === "prospect_list") {
    return html`
      <p class="small muted">Untick any company you don't want in the pipeline.</p>
      <div class="table-wrap"><table>
        <thead><tr><th>Keep</th><th>Company</th><th>Fit</th><th>Type</th><th>Why they fit</th><th>Sources</th></tr></thead>
        <tbody>${p.prospects.map((x, i) => html`
          <tr>
            <td><input type="checkbox" checked data-keep="${i}" aria-label="Keep ${x.name}"></td>
            <td><strong>${x.name}</strong><br><span class="small muted">${x.domain} · ${x.sector}</span>${x.previously_sponsored ? html`<br><span class="chip gold">Sponsored us before</span>` : ""}${x.package_fit ? html`<br><span class="chip">Fits: ${x.package_fit}</span>` : ""}${d.archived_domains?.includes(x.domain) ? html`<br><span class="chip red">Archived: will be skipped</span>` : ""}${d.removed_domains?.includes(x.domain) ? html`<br><span class="chip red">Removed from this event: stays off</span>` : ""}</td>
            <td>${x.fit_score}/5</td>
            <td>${x.sponsor_type}</td>
            <td>${x.why_fit}</td>
            <td>${x.source_urls.map((u, n) => html`${link(u, `source ${n + 1}`)}<br>`)}</td>
          </tr>`)}</tbody>
      </table></div>
      ${p.not_included?.length ? html`<details><summary class="small">Considered but left out (${p.not_included.length})</summary><ul>${p.not_included.map((t) => html`<li>${t}</li>`)}</ul></details>` : ""}`;
  }
  if (d.kind === "fact_sheet") {
    return html`
      ${d.library_verified_at ? html`<p class="notice">The library already has an older sheet for this company (verified ${day(d.library_verified_at)}). Approving replaces it.</p>` : ""}
      ${claims("What they fund", p.what_they_fund)}
      ${claims("CSR focus", p.csr_focus)}
      ${claims("Past student / NGO sponsorships", p.past_student_or_ngo_sponsorships)}
      ${p.size_signal ? claims("Size", [p.size_signal]) : ""}
      ${claims("Recent news", p.recent_news)}
      ${reach(p.public_contacts)}
      ${p.unknowns?.length ? html`<p><strong>Couldn't find</strong></p><ul class="claims">${p.unknowns.map((t) => html`<li>${t}</li>`)}</ul>` : ""}
      <p><strong>Angle for ${d.event_title}</strong><br>${p.angle_for_this_event}</p>
      ${p.package_fit ? html`<p class="small"><strong>Fits package</strong>: ${p.package_fit}</p>` : ""}
      ${(p.angle_source_urls ?? []).map((u) => html`${link(u)}<br>`)}`;
  }
  if (d.kind === "general_pitch") return pitchBody(p);
  if (d.kind === "sponsorship_packages") {
    return html`<p class="small muted">Check the prices against the real costs, and that the team can deliver every benefit marked “confirm”.</p>${packagesBody(p)}`;
  }
  if (d.kind === "personalized_deck") {
    if (!d.file_url) {
      return html`<p class="notice">No slides attached: Claude couldn't upload the file. Approving keeps the text; then ask Claude to build the deck file. Or reject and ask for the slides.</p>${deckBody(p)}`;
    }
    return html`
      ${slidesPreview(d.file_url, `Slides for ${d.company}`)}
      <p class="row-actions" style="margin-top:8px"><a class="btn btn-navy" href="${safeUrl(d.file_url)}" target="_blank" rel="noopener noreferrer">Open the slides ↗</a>
        <span class="small muted">Approve and the deck is ready to send. Something to change? Reject with a comment: Claude updates the slides (<code>/update-deck</code>).</span></p>
      <details class="small"><summary>The deck's text and sources</summary>${deckBody(p)}</details>`;
  }
  if (d.kind === "prospect_angle") {
    return html`<p><strong>Angle for ${d.event_title}</strong><br>${p.angle}</p>${p.package_fit ? html`<p class="small"><strong>Fits package</strong>: ${p.package_fit}</p>` : ""}${(p.source_urls ?? []).map((u) => html`${link(u)}<br>`)}
      <p class="small muted">Uses the company's current library fact sheet. <a href="#company/${encodeURIComponent(d.domain)}">Open it</a>.</p>`;
  }
  // event_brief
  return html`
    <p><strong>${p.one_liner}</strong></p>
    <p>${p.what_happens}</p>
    <div class="grid-form small">
      <div><strong>When</strong><br>${p.date || "—"}</div>
      <div><strong>Audience</strong><br>${p.audience.size} · ${p.audience.who}</div>
      <div><strong>Money ask</strong><br>${p.ask.money_egp ? `EGP ${Number(p.ask.money_egp).toLocaleString("en")}` : "—"}</div>
      <div><strong>In-kind</strong><br>${p.ask.in_kind.join(", ") || "—"}</div>
    </div>
    ${p.reach_channels.length ? html`<p><strong>Reach</strong>: ${p.reach_channels.join(" · ")}</p>` : ""}
    ${p.tiers.length ? html`<p><strong>Tiers</strong></p><ul>${p.tiers.map((t) => html`<li><strong>${t.name}</strong>${t.amount_egp ? ` (EGP ${Number(t.amount_egp).toLocaleString("en")})` : ""}: ${t.benefits.join("; ")}</li>`)}</ul>` : ""}
    <p><strong>Ideal sponsors</strong>: ${p.ideal_sponsor_profile.sectors.join(", ")}. ${p.ideal_sponsor_profile.why}</p>
    ${p.assumptions.length ? html`<p><strong>Claude assumed</strong></p><ul>${p.assumptions.map((t) => html`<li>${t}</li>`)}</ul>` : ""}
    ${themeLine(p.theme, "Event design")}`;
}

// A look at the slides inside the page (Google shows it to people in the team's Shared Drive).
function slidesPreview(url, title) {
  const id = /\/d\/([A-Za-z0-9_-]{10,})/.exec(url)?.[1];
  if (!id) return "";
  const src = url.includes("/presentation/")
    ? `https://docs.google.com/presentation/d/${id}/embed?start=false&loop=false`
    : `https://drive.google.com/file/d/${id}/preview`;
  return html`<div class="slides-frame"><iframe src="${src}" title="${title}" loading="lazy" allowfullscreen></iframe></div>
    <p class="small muted">Can't see the slides? Sign in to Google with the account in the team's Shared Drive, or use Open the slides.</p>`;
}

function draftCard(d) {
  const title = d.kind === "event_brief" ? d.payload.title : d.company ? `${d.company} (${d.domain})` : d.event_title;
  return html`
    <article class="draft" data-draft="${d.id}" data-kind="${d.kind}" data-event="${d.event_title}">
      ${can("head") ? html`<label class="pick"><input type="checkbox" data-pick aria-label="Select ${title}"> Select</label>` : ""}
      <span class="chip">${KIND_LABEL[d.kind]}</span> <span class="small muted">${d.event_title} · saved by ${d.created_by} on ${day(d.created_at)}</span>
      <h3>${title}</h3>
      ${draftBody(d)}
      ${can("head") ? html`
        ${d.kind === "personalized_deck" && d.file_url ? "" : html`<details class="small advanced"><summary>Advanced: edit the raw data before approving</summary>
          <p class="small muted">Change any text inside the quotes. The server checks the format again when you approve.</p>
          <textarea class="json" data-edit aria-label="Draft data">${JSON.stringify(d.payload, null, 2)}</textarea>
        </details>`}
        <div class="action-bar">
          <div class="row-actions">
            <button type="button" class="btn btn-primary" data-action="approve" data-id="${d.id}">Approve</button>
            <button type="button" class="btn btn-ghost" data-action="reject-open" aria-expanded="false">Reject…</button>
            ${d.domain && ["fact_sheet", "prospect_angle", "personalized_deck"].includes(d.kind) ? html`<button type="button" class="btn btn-ghost danger" data-action="remove-from-event" data-id="${d.id}" data-company="${d.company}" title="No comment needed. Put it back any time from the pipeline.">Remove from this event</button>` : ""}
            <span data-msg></span>
          </div>
          <div class="row-actions" data-reject-box hidden>
            <input type="text" data-reason placeholder="What should change? Claude reads this to fix it" maxlength="1000" aria-label="Why reject" style="flex:1;min-width:220px">
            <button type="button" class="btn btn-ghost danger" data-action="reject" data-id="${d.id}">Send back to Claude</button>
          </div>
        </div>` : ""}
    </article>`;
}

// What to send to approve one draft: the edits and unticked companies on its card.
function approveBody(id, card) {
  const d = inbox.find((x) => x.id === id);
  const body = { id };
  const editor = card.querySelector("[data-edit]");
  if (editor && editor.value.trim() !== JSON.stringify(d.payload, null, 2)) {
    try { body.payload = JSON.parse(editor.value); } catch { throw new Error("The edited data is not valid JSON. Check commas and quotes."); }
  }
  if (d.kind === "prospect_list") {
    body.remove = [...card.querySelectorAll("[data-keep]")].filter((c) => !c.checked).map((c) => Number(c.dataset.keep));
    // Untick positions refer to the original list; an edited list may be reordered.
    if (body.payload && body.remove.length) throw new Error("Either untick companies or edit the data, not both. To drop companies while editing, delete them in the data.");
  }
  return body;
}

// A Drive problem in a reply (e.g. the server's account lacks a role in the
// Shared Drive) stays on screen until it's dismissed, instead of flashing by.
const driveProblem = (message) => /Drive problem/.test(message ?? "");
function showDriveProblem(message) {
  const box = document.getElementById("drive-problem") ?? document.createElement("div");
  box.id = "drive-problem"; box.className = "notice error"; box.setAttribute("role", "alert");
  set(box, html`<strong>Google Drive:</strong> ${message.replace(/^.*?Drive problem:\s*/, "")}
    <button type="button" class="btn-link" data-action="dismiss-drive-problem">OK</button>`);
  app.prepend(box);
}
function afterChange(msg, message, delay = 900) {
  flash(msg, true, message);
  if (driveProblem(message)) { render().then(() => showDriveProblem(message)); return; }
  setTimeout(render, delay);
}

async function approve(id, card) {
  const msg = card.querySelector("[data-msg]");
  let body;
  try { body = approveBody(id, card); } catch (error) { return flash(msg, false, error.message); }
  const r = await call("approve", body);
  afterChange(msg, r.message);
}

// Approves the ticked drafts one after another. A draft that fails stays on
// the page with its reason; the approved ones disappear.
async function approvePicked(btn) {
  const cards = pickedCards();
  const msg = document.getElementById("bulk-msg");
  let ok = 0;
  const failed = [];
  const problems = [];
  for (const [i, card] of cards.entries()) {
    set(msg, `Approving ${i + 1} of ${cards.length}…`);
    try {
      const r = await call("approve", approveBody(card.dataset.draft, card));
      if (driveProblem(r.message)) problems.push(r.message);
      ok++;
      card.remove();
    } catch (error) {
      failed.push(card);
      flash(card.querySelector("[data-msg]"), false, error.message);
    }
  }
  inboxCount = app.querySelectorAll("#draft-list [data-draft]").length;
  refreshTabs();
  const head = app.querySelector(".card h2 .h-count");
  if (head) head.textContent = `${inboxCount} waiting`;
  if (!failed.length) {
    flash(msg, true, `Approved ${ok}.`);
    if (problems.length) render().then(() => showDriveProblem(problems.join(" ")));
    else setTimeout(render, 900);
    return;
  }
  if (problems.length) showDriveProblem(problems.join(" "));
  flash(msg, false, `Approved ${ok}. ${failed.length} couldn't be approved: see the message on ${failed.length === 1 ? "it" : "each"} below.`);
  failed[0].scrollIntoView({ behavior: "smooth", block: "start" });
  btn.disabled = false;
  updatePicked();
}

async function reject(id, card) {
  const reason = card.querySelector("[data-reason]").value.trim();
  const msg = card.querySelector("[data-msg]");
  if (!reason) return flash(msg, false, "Write why, so it can be fixed.");
  const r = await call("reject", { id, reason });
  afterChange(msg, r.message ?? "Rejected.", 700);
}

/* ---------- Events and pipeline ---------- */
async function viewEvents() {
  const events = await call("events");
  return html`
    <div class="card">
      <h2>Events</h2>
      ${events.length ? html`<div class="table-wrap"><table class="events">
        <thead><tr><th>Event</th><th class="num">Companies</th><th class="num">Decks</th><th class="num">Won</th><th class="num">To approve</th></tr></thead>
        <tbody>${events.map((e) => html`<tr>
          <td><a class="row-link" href="#event/${encodeURIComponent(e.slug)}"><strong>${e.title}</strong></a>
            <br><span class="small muted">${e.event_date ? day(e.event_date) : "No date yet"}</span>
            <span class="chip">${e.status}</span>${e.has_brief ? "" : html` <span class="chip gold">brief not approved</span>`}${e.archived ? html` <span class="chip">archived</span>` : ""}</td>
          <td class="num">${e.prospects}</td><td class="num">${e.decks ?? ""}</td><td class="num">${e.won ?? ""}</td>
          <td class="num">${e.awaiting_approval ? html`<a href="#inbox">${e.awaiting_approval}</a>` : ""}</td></tr>`)}</tbody>
      </table></div>` : html`<p class="empty">No events yet.</p>`}
      <p class="small muted" style="margin-top:12px">New event? Ask Claude to write the event brief (<code>/event-brief</code>). It shows here once saved.</p>
    </div>`;
}

let pipeline = null;
// Where each event is up to, as steps. A missing step says what to ask Claude.
function eventSteps(event, prospects) {
  const n = prospects.length;
  const sheets = prospects.filter((p) => p.has_fact_sheet).length;
  const files = prospects.filter((p) => p.deck_url).length;
  const sent = prospects.filter((p) => p.deck_sent_on).length;
  const keen = prospects.filter((p) => p.interest === "interested").length;
  const won = prospects.filter((p) => p.stage === "won").length;
  return [
    { key: "brief", label: "Brief", value: event.brief ? "Approved" : "Not yet", done: Boolean(event.brief), panel: Boolean(event.brief),
      next: "Ask Claude to write the event brief (/event-brief)." },
    { key: "packages", label: "Packages", value: event.packages ? `${event.packages.packages.length} approved` : "Not yet", done: Boolean(event.packages), panel: Boolean(event.packages),
      next: "Ask Claude for the sponsorship packages (/sponsorship-packages)." },
    { key: "prospects", label: "Companies", value: n ? `${n}` : "None yet", done: n > 0, filter: "all",
      next: "Ask Claude for a prospect list (/prospect-list)." },
    { key: "sheets", label: "Fact sheets", value: n ? `${sheets} of ${n}` : "—", done: n > 0 && sheets === n, filter: n && sheets < n ? "nosheet" : null,
      next: "Ask Claude for fact sheets on the companies without one (/fact-sheet)." },
    { key: "pitch", label: "General pitch", value: event.pitch ? "Approved" : "Not yet", done: Boolean(event.pitch), panel: Boolean(event.pitch),
      next: "Ask Claude for the general pitch (/general-pitch)." },
    { key: "decks", label: "Decks", value: n ? `${files} of ${n}` : "—", done: n > 0 && files === n, filter: prospects.some((p) => deckState(p) === "approved") ? "deck:approved" : files ? "deck:ready" : null,
      next: "Ask Claude for a personalized deck for each company (/personalized-deck)." },
    { key: "sent", label: "Decks sent", value: n ? `${sent} of ${n}` : "—", done: n > 0 && sent === n, filter: sent ? "deck:sent" : null },
    { key: "keen", label: "Interested", value: `${keen}`, done: keen > 0, filter: keen ? "interest:interested" : null },
    { key: "won", label: "Won", value: `${won}`, done: won > 0, filter: won ? "stage:won" : null },
  ];
}

function stepPanel(key, event) {
  if (key === "brief") return html`<p><strong>${event.brief.one_liner}</strong></p><p>${event.brief.what_happens}</p>${themeLine(event.brief.theme, "Event design")}`;
  if (key === "packages") return packagesBody(event.packages);
  if (key === "pitch") return pitchBody(event.pitch);
  return "";
}

async function viewEvent(slug, openDomain) {
  if (pipeline?.event?.slug !== slug) { filters.pipe = "all"; filters.pipeQ = ""; }
  pipeline = await call("pipeline", { event_slug: slug });
  if (openDomain) openAfterRender = openDomain;
  const { event, prospects } = pipeline;
  const active = prospects.filter((p) => !p.removed_at);
  const steps = eventSteps(event, active);
  const library = can("head") ? await call("library", { include_archived: false }) : [];
  const onEvent = new Set(active.map((p) => p.domain));
  const next = steps.find((s) => !s.done && s.next);
  return html`
    <div class="card">
      <p class="section-head"><a href="#events">← All events</a></p>
      <h2>${event.title}</h2>
      <p class="muted small">${event.event_date ? day(event.event_date) : "No date yet"} · <span class="chip">${event.status}</span>${event.archived ? html` <span class="chip">archived</span>` : ""}</p>
      <ol class="flow" aria-label="Where this event is up to">
        ${steps.map((s) => html`<li class="${s.done ? "done" : ""}">
          ${s.panel || s.filter
            ? html`<button type="button" class="flow-step" data-action="${s.panel ? "step-panel" : "step-filter"}" data-key="${s.key}" data-value="${s.filter ?? ""}" ${s.panel ? new Safe('aria-expanded="false"') : ""}>`
            : html`<span class="flow-step">`}
            <span class="flow-label">${s.done ? "✓ " : ""}${s.label}</span><span class="flow-value">${s.value}</span>
          ${s.panel || s.filter ? new Safe("</button>") : new Safe("</span>")}
        </li>`)}
      </ol>
      ${next ? html`<p class="next-step"><strong>Next:</strong> ${next.next}</p>` : ""}
      ${can("admin") ? html`<p class="edit-bar small"><span class="muted">Edit:</span>
        ${[["event_brief", "Brief"], ["sponsorship_packages", "Packages"], ["general_pitch", "General pitch"]].map(([kind, label]) => editButton({ kind, event_slug: event.slug }, `${label}: ${event.title}`, label))}</p>` : ""}
      ${steps.filter((s) => s.panel).map((s) => html`<div class="step-panel" data-panel="${s.key}" hidden>
        <h3>${s.key === "brief" ? "Approved brief" : s.key === "packages" ? "Approved packages" : "Approved general pitch"}</h3>${stepPanel(s.key, event)}</div>`)}
      ${can("head") ? html`
        <details class="small settings"><summary>Event settings</summary>
          <div class="grid-form" data-event="${event.slug}">
            <label>Status <select data-field="status">${["planning", "active", "done"].map((s) => html`<option ${s === event.status ? new Safe("selected") : ""}>${s}</option>`)}</select></label>
            <label>Date <input type="date" data-field="event_date" value="${isoDay(event.event_date)}"></label>
            <label class="inline" style="align-self:end"><input type="checkbox" data-field="archived" ${event.archived ? new Safe("checked") : ""}> Archive this event</label>
            <div style="align-self:end"><button type="button" class="btn btn-ghost" data-action="save-event">Save</button> <span data-msg></span></div>
          </div>
        </details>` : ""}
    </div>
    <div class="card">
      <h2 id="pipeline">Pipeline <span class="h-count">${active.length} companies</span></h2>
      ${prospects.length ? html`
        <div class="toolbar-row">
          <input type="search" id="pipe-search" placeholder="Search company or sector" aria-label="Search companies">
          <label class="select-label">Show
            <select id="pipe-filter" aria-label="Show companies">${pipeOptions(prospects)}</select></label>
        </div>
        <div class="p-head p-cols-head" aria-hidden="true"><span>Company</span><span>Stage</span><span>Interest</span><span>Deck</span><span>Owner</span></div>
        <div id="pipe-rows">${prospects.map(prospectRow)}</div>
        <p class="empty" id="pipe-none" hidden>No companies match. <button type="button" class="btn-link" data-action="pipe-reset">Show all</button></p>`
      : html`<p class="empty">No approved companies yet. Ask Claude for a prospect list (<code>/prospect-list</code>).</p>`}
      ${can("head") ? html`
        <details class="small settings add-company"><summary>Add a company from the library</summary>
          <div class="grid-form" data-add-company="${event.slug}">
            <label>Company <input type="text" list="library-list" data-field="domain" placeholder="Type a name or domain" autocomplete="off"></label>
            <datalist id="library-list">${library.filter((c) => !onEvent.has(c.domain)).map((c) => html`<option value="${c.domain}">${c.name}</option>`)}</datalist>
            <label><span>Why they fit <span class="muted">(optional)</span></span><input type="text" data-field="why_fit" maxlength="800"></label>
            <div style="align-self:end"><button type="button" class="btn btn-ghost" data-action="add-company">Add to this event</button> <span data-msg></span></div>
          </div>
          <p class="small muted">Not in the library? ${can("admin") ? html`Add it on the <a href="#library">Companies</a> page` : "An admin can add it on the Companies page"}, or ask Claude for a prospect list (<code>/prospect-list</code>).</p>
        </details>` : ""}
    </div>
    <div class="card">
      <h2>Draft history</h2>
      <div data-history="${event.slug}"><button type="button" class="btn btn-ghost" data-action="history" data-slug="${event.slug}">Show every draft for this event</button></div>
    </div>`;
}

const deckState = (p) => p.deck_sent_on ? "sent" : p.deck_url ? "ready" : p.deck ? "approved" : p.deck_pending ? "pending" : "none";

// The "Show" list: groups of choices, each with how many companies match. Empty choices are left out.
const PIPE_TESTS = {
  all: () => true,
  mine: (p) => p.owner_email === me.email,
  noowner: (p) => !p.owner_email,
  nosheet: (p) => !p.has_fact_sheet,
  suggested: (p) => Boolean(p.proposed_stage),
};
function pipeTest(f) {
  if (f === "removed") return (p) => Boolean(p.removed_at);
  const test = pipeTestActive(f);
  return (p) => !p.removed_at && test(p);
}
function pipeTestActive(f) {
  if (PIPE_TESTS[f]) return PIPE_TESTS[f];
  const [k, v] = f.split(":");
  if (k === "stage") return (p) => p.stage === v;
  if (k === "interest") return (p) => (p.interest ?? "unknown") === v;
  if (k === "deck") return (p) => deckState(p) === v;
  return () => true;
}
function pipeOptions(prospects) {
  const opt = (value, label) => {
    const n = prospects.filter(pipeTest(value)).length;
    return n || value === "all" || value === filters.pipe ? html`<option value="${value}" ${value === filters.pipe ? new Safe("selected") : ""}>${label} (${n})</option>` : "";
  };
  return html`
    ${opt("all", "All companies")}
    <optgroup label="People">${opt("mine", "Mine")}${opt("noowner", "No owner")}</optgroup>
    <optgroup label="Stage">${STAGES.map((s) => opt(`stage:${s}`, STAGE_LABEL[s]))}${opt("suggested", "Claude suggests a new stage")}</optgroup>
    <optgroup label="Interest">${INTERESTS.map((i) => opt(`interest:${i}`, INTEREST_LABEL[i]))}</optgroup>
    <optgroup label="Deck">${DECK_STATES.map((d) => opt(`deck:${d}`, DECK_LABEL[d]))}</optgroup>
    <optgroup label="Research">${opt("nosheet", "No fact sheet")}</optgroup>
    ${opt("removed", "Removed from this event")}`;
}

function applyPipelineFilter() {
  filters.pipeQ = document.getElementById("pipe-search")?.value ?? "";
  const q = filters.pipeQ.trim().toLowerCase();
  const test = pipeTest(filters.pipe);
  const byId = new Map((pipeline?.prospects ?? []).map((p) => [p.id, p]));
  let shown = 0;
  for (const row of app.querySelectorAll("#pipe-rows details.prospect")) {
    const p = byId.get(row.dataset.prospect);
    row.hidden = !(p && test(p) && (!q || row.dataset.text.includes(q)));
    if (!row.hidden) shown++;
  }
  const none = document.getElementById("pipe-none");
  if (none) none.hidden = shown > 0;
  const select = document.getElementById("pipe-filter");
  if (select && select.value !== filters.pipe) {
    if (![...select.options].some((o) => o.value === filters.pipe)) select.insertAdjacentHTML("beforeend", `<option value="${esc(filters.pipe)}">${esc(filters.pipe)}</option>`);
    select.value = filters.pipe;
  }
}

const ownerName = (email) => email === me.email ? "You" : String(email).split("@")[0];

function deckCell(p) {
  const s = deckState(p);
  const open = p.deck_url ? html` <a class="deck-link" href="${safeUrl(p.deck_url)}" target="_blank" rel="noopener noreferrer" aria-label="Open the deck for ${p.company}">Open ↗</a>` : "";
  if (s === "sent") return html`<span class="chip green">Sent ${shortDay(p.deck_sent_on)}</span>${open}`;
  if (s === "ready") return html`<span class="chip">Ready</span>${open}`;
  if (s === "approved") return html`<span class="chip gold">To build</span>`;
  if (s === "pending") return html`<span class="chip grey">Waiting approval</span>`;
  return html`<span class="muted">—</span>`;
}
const shortDay = (v) => { if (!v) return ""; const d = new Date(v); return isNaN(d) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }); };
const interestChip = (i) => i && i !== "unknown" ? html`<span class="chip ${INTEREST_CHIP[i] ?? ""}">${INTEREST_LABEL[i]}</span>` : html`<span class="muted">—</span>`;

function prospectRow(p) {
  const mine = p.owner_email === me.email;
  const stageEditable = can("head") || mine;
  const contacts = "contact_email" in p;
  return html`
    <details class="prospect" data-prospect="${p.id}" data-domain="${p.domain}" data-stage="${p.stage}" data-owner="${p.owner_email ?? ""}"
      data-deck="${deckState(p)}" data-sheet="${p.has_fact_sheet ? "yes" : "no"}" data-text="${`${p.company} ${p.sector} ${p.domain}`.toLowerCase()}">
      <summary class="p-head">
        <span class="p-company">${p.removed_at ? html`<span class="chip red">Removed</span> ` : ""}<strong>${p.company}</strong><span class="small muted"> ${p.sector}${p.fit_score ? html` · <span title="How well they fit, out of 5">fit ${p.fit_score}/5</span>` : ""}</span>${p.package_fit ? html` <span class="chip">${p.package_fit}</span>` : ""}</span>
        <span class="p-stage"><span class="chip ${p.stage === "won" ? "green" : p.stage === "lost" ? "red" : ""}">${STAGE_LABEL[p.stage]}</span>${p.proposed_stage ? html` <span class="chip gold" title="Claude suggests this from a logged update">→ ${STAGE_LABEL[p.proposed_stage]}?</span>` : ""}</span>
        <span class="p-interest">${interestChip(p.interest)}</span>
        <span class="p-deck">${deckCell(p)}</span>
        <span class="small ${p.owner_email ? "" : "muted"} p-owner">${p.owner_email ? ownerName(p.owner_email) : "No owner"}</span>
      </summary>
      <div class="p-body">
        ${p.removed_at ? html`
          <div class="notice row-actions">
            <span>Removed from this event by ${ownerName(p.removed_by ?? "")} on ${day(p.removed_at)}${p.removed_reason ? html`: ${p.removed_reason}` : ""}. Claude doesn't see it, and new prospect lists keep it off.</span>
            ${can("head") ? html`<button type="button" class="btn btn-navy" data-action="restore-prospect" data-id="${p.id}">Put it back on the event</button>` : ""}
            <span data-msg></span>
          </div>` : ""}
        ${p.proposed_stage && stageEditable && !p.removed_at ? html`
          <div class="suggest row-actions">
            <span>Claude suggests moving this to <strong>${STAGE_LABEL[p.proposed_stage]}</strong>, from a logged update.</span>
            <button type="button" class="btn btn-primary" data-action="accept-stage" data-id="${p.id}">Move to ${STAGE_LABEL[p.proposed_stage]}</button>
            <button type="button" class="btn btn-ghost" data-action="dismiss-stage" data-id="${p.id}">Keep ${STAGE_LABEL[p.stage]}</button>
            <span data-msg></span>
          </div>` : ""}
        <div class="p-cols">
          <section>
            <h4>About</h4>
            <p><strong>Why they fit</strong>: ${p.why_fit || "—"}</p>
            <p><strong>Angle</strong>: ${p.angle || "—"}</p>
            ${can("admin") && !p.removed_at ? html`<p class="edit-bar small">${editButton({ kind: "prospect_angle", event_slug: pipeline.event.slug, domain: p.domain }, `Angle: ${p.company}`, "Edit angle")}${editButton({ kind: "fact_sheet", event_slug: pipeline.event.slug, domain: p.domain }, `Fact sheet: ${p.company}`, p.has_fact_sheet ? "Edit fact sheet" : "Write a fact sheet")}</p>` : ""}
            ${reach(p.public_contacts)}
            <p class="small">${p.has_fact_sheet ? html`<a href="#company/${encodeURIComponent(p.domain)}">Read the fact sheet</a>` : html`<span class="muted">No fact sheet yet. Ask Claude for one (<code>/fact-sheet</code>).</span>`}</p>
            ${deckSection(p, stageEditable)}
          </section>
          <section>
            <h4>Track</h4>
            ${can("member") ? html`
              <div class="grid-form one-col">
                ${stageEditable ? html`
                  <label>Stage <select data-field="stage">${STAGES.map((s) => html`<option value="${s}" ${s === p.stage ? new Safe("selected") : ""}>${STAGE_LABEL[s]}</option>`)}</select></label>
                  <label>Are they interested? <select data-field="interest">${INTERESTS.map((i) => html`<option value="${i}" ${i === (p.interest ?? "unknown") ? new Safe("selected") : ""}>${INTEREST_LABEL[i]}</option>`)}</select></label>
                  <label>Deck sent on <span class="small muted">(fills in when the stage becomes Deck sent)</span><input type="date" data-field="deck_sent_on" value="${isoDay(p.deck_sent_on)}"></label>`
                  : html`<p class="small muted">Stage: ${STAGE_LABEL[p.stage]} · ${INTEREST_LABEL[p.interest ?? "unknown"]} (the owner or a Head changes these)</p>`}
                ${can("head") ? html`<label>Owner <input type="email" data-field="owner_email" value="${p.owner_email ?? ""}" placeholder="name@aucegypt.edu"></label>` : ""}
                ${contacts ? html`
                  <p class="small muted">Your contacts below stay in the portal: Claude never sees them.</p>
                  <label>Contact name <input type="text" data-field="contact_name" value="${p.contact_name}" maxlength="200"></label>
                  <label>Contact email <input type="email" data-field="contact_email" value="${p.contact_email}" maxlength="200"></label>
                  <label>Contact phone <input type="text" data-field="contact_phone" value="${p.contact_phone}" maxlength="60"></label>
                  <label>Last contact <input type="date" data-field="last_contact" value="${isoDay(p.last_contact)}"></label>
                  <label>Notes <span class="small muted">(team only, never sent to Claude)</span><textarea data-field="notes" rows="3" maxlength="5000">${p.notes}</textarea></label>` : ""}
              </div>
              <div class="row-actions">
                <button type="button" class="btn btn-navy" data-action="save-prospect" data-id="${p.id}">Save changes</button>
                ${!p.owner_email && !can("head") ? html`<button type="button" class="btn btn-ghost" data-action="claim" data-id="${p.id}">I'll own this one</button>` : ""}
                ${can("head") && !p.removed_at ? html`<button type="button" class="btn btn-ghost danger" data-action="remove-ask" aria-expanded="false">Remove from this event…</button>` : ""}
                <span data-msg data-save-msg></span>
              </div>
              ${can("head") && !p.removed_at ? html`
                <div class="remove-box" hidden>
                  <label>Why remove ${p.company}? <span class="muted">(optional, the team sees it)</span>
                    <input type="text" data-remove-reason maxlength="500" placeholder="e.g. Not a fit this year, they asked us not to contact them"></label>
                  <p class="small muted">It leaves the pipeline and Claude stops seeing it. Its updates and deck are kept; you can put it back any time.</p>
                  <div class="row-actions">
                    <button type="button" class="btn btn-danger" data-action="remove-prospect" data-id="${p.id}">Remove ${p.company}</button>
                    <button type="button" class="btn btn-ghost" data-action="remove-ask">Cancel</button>
                    <span data-msg></span>
                  </div>
                </div>` : ""}` : html`<p class="small muted">Owner: ${p.owner_email ?? "none"}</p>`}
          </section>
        </div>
        <h4>Updates <span class="small muted">(log one by telling Claude what happened: <code>/log-update</code>)</span></h4>
        ${p.updates.length ? p.updates.map((u) => html`<div class="update">${u.summary}${discussion(u.details)}${u.next_step ? html`<br><strong>Next:</strong> ${u.next_step}${u.next_step_date ? ` by ${day(u.next_step_date)}` : ""}` : ""}<br><span class="small muted">${u.author_email} · ${day(u.happened_on ?? u.created_at)}</span></div>`) : html`<p class="small muted">None yet.</p>`}
      </div>
    </details>`;
}

function deckSection(p, canMake) {
  const ask = `Build the deck file for ${p.company} for ${pipeline?.event?.title ?? "this event"}`;
  if (!p.deck) {
    return html`<div class="deck-box"><p><strong>Deck</strong>: ${p.deck_pending
      ? html`a draft is waiting for a Head. <a href="#inbox">Open Approvals</a>`
      : html`<span class="muted">none yet. Ask Claude for a personalized deck for ${p.company} (<code>/personalized-deck</code>).</span>`}</p></div>`;
  }
  return html`
    <div class="deck-box">
      ${p.deck_url ? html`
        <p class="row-actions" style="margin-top:0"><strong>Deck</strong>
          <a class="btn btn-navy" href="${safeUrl(p.deck_url)}" target="_blank" rel="noopener noreferrer">Open deck ↗</a>
          <span class="small muted">made ${day(p.deck_made_at)}</span></p>` : html`
        <p style="margin-top:0"><strong>Deck</strong>: approved, no file yet. Ask Claude:</p>
        <div class="ask-box"><span data-ask>${ask}</span><button type="button" class="btn btn-navy" data-action="copy-ask">Copy</button></div>`}
      ${p.deck_pending ? html`<p class="small">A newer version is waiting for a Head. <a href="#inbox">Open Approvals</a></p>` : ""}
      <details class="small"><summary>What the deck says</summary>${deckBody(p.deck)}</details>
      ${can("admin") && !p.removed_at ? html`<p class="edit-bar small">${editButton({ kind: "personalized_deck", event_slug: pipeline.event.slug, domain: p.domain }, `Deck: ${p.company}`, p.deck_url ? "Change the deck" : "Edit deck text")}</p>` : ""}
      ${canMake ? html`<div class="row-actions">
        <button type="button" class="btn-link" data-action="deck-build" data-id="${p.id}" ${p.deck_url ? new Safe('data-again="true"') : ""}>${p.deck_url ? "Replace with a plain Google Slides version" : "Or make a quick plain Google Slides version"}</button>
        <span data-msg></span></div>` : ""}
    </div>`;
}

async function saveProspect(id, row, extra = null) {
  const msg = (extra ? (row.querySelector(".suggest [data-msg]") ?? row.querySelector("[data-save-msg]")) : row.querySelector("[data-save-msg]"));
  const p = pipeline.prospects.find((x) => x.id === id);
  const body = { id, ...(extra ?? {}) };
  if (!extra) {
    for (const el of row.querySelectorAll(".p-body [data-field]")) {
      const k = el.dataset.field;
      const v = el.value.trim();
      const isDate = k === "last_contact" || k === "deck_sent_on";
      const before = isDate ? isoDay(p[k]) : k === "interest" ? (p[k] ?? "unknown") : (p[k] ?? "");
      if (v !== before) body[k] = (isDate || k === "owner_email") && !v ? null : v;
    }
    if (Object.keys(body).length === 1) return flash(msg, true, "Nothing changed.");
  }
  await call("prospect_update", body);
  flash(msg, true, "Saved.");
  setTimeout(render, 600);
}

/* ---------- Library ---------- */
async function viewLibrary() {
  const rows = await call("library", { include_archived: false });
  const events = can("admin") ? (await call("events")).filter((e) => !e.archived) : [];
  return html`
    ${can("admin") ? html`<div class="card">
      <details class="add-new"><summary><strong>+ Add a company</strong> <span class="small muted">found without Claude</span></summary>
        <div class="grid-form" id="new-company">
          <label>Name <input type="text" data-field="name" maxlength="120" placeholder="e.g. Edita Food Industries"></label>
          <label>Website <input type="text" data-field="domain" maxlength="120" placeholder="e.g. edita.com.eg"></label>
          <label><span>Sector <span class="muted">(optional)</span></span><input type="text" data-field="sector" maxlength="80" placeholder="e.g. Food"></label>
          <label><span>Also add to event <span class="muted">(optional)</span></span><select data-field="event_slug"><option value="">No, just the library</option>${events.map((e) => html`<option value="${e.slug}">${e.title}</option>`)}</select></label>
          <label class="span-2"><span>Why they fit <span class="muted">(optional, shown in the pipeline)</span></span><input type="text" data-field="why_fit" maxlength="800"></label>
          <div class="row-actions span-2"><button type="button" class="btn btn-navy" data-action="new-company">Add company</button><span data-msg></span></div>
        </div>
        <p class="small muted">It's added as approved. Then ask Claude for its fact sheet (<code>/fact-sheet</code>), or write one with Edit fact sheet on the event's pipeline.</p>
      </details></div>` : ""}
    <div class="card">
      <h2>Companies <span class="h-count">${rows.length}</span></h2>
      <p class="small muted">Every company a Head approved, shared across events. A fact sheet goes stale after 90 days; Claude researches it again next time.</p>
      <input type="search" id="lib-filter" placeholder="Search name, website or sector" style="width:100%;margin-bottom:10px" aria-label="Search companies">
      <div class="table-wrap"><table>
        <thead><tr><th>Company</th><th>Sector</th><th>Fact sheet</th></tr></thead>
        <tbody id="lib-rows">${rows.map((c) => html`<tr data-text="${`${c.name} ${c.domain} ${c.sector}`.toLowerCase()}">
          <td><a href="#company/${encodeURIComponent(c.domain)}"><strong>${c.name}</strong></a><br><span class="small muted">${c.domain}</span>${c.previously_sponsored ? html` <span class="chip gold">Sponsored us before</span>` : ""}</td>
          <td>${c.sector}</td>
          <td>${c.verified_at ? html`${day(c.verified_at)} ${c.stale ? html`<span class="chip red">stale</span>` : html`<span class="chip green">current</span>`}` : html`<span class="muted">none</span>`}</td></tr>`)}</tbody>
      </table></div>
    </div>
    ${can("head") ? html`<div class="card"><h2>Google Sheet copy</h2><p>A read-only copy of the pipelines and companies (no contacts or notes) updates every night. Update it now if someone needs it fresh.</p>
      <button type="button" class="btn btn-ghost" data-action="export">Update the Sheet now</button> <span id="export-msg"></span></div>
    <div class="card"><h2>Decks in Drive</h2><p>Each event has its own folder in the team's Shared Drive, with one deck file per company. A new version is written into that same file, so its link never changes (Drive keeps older versions in the file's history).</p>
      <p class="small muted">Tidy puts every company's current deck in its event's folder and moves stray copies (for example from before this change) to the trash.</p>
      <div class="row-actions"><button type="button" class="btn btn-ghost" data-action="tidy-decks">Tidy the decks folder</button><span data-msg></span></div></div>` : ""}`;
}

async function viewCompany(domain) {
  const { company, sheets, events } = await call("company", { domain });
  const s = sheets[0];
  return html`
    <div class="card">
      <p class="section-head"><a href="#library">← All companies</a></p>
      <h2>${company.name}</h2>
      <p class="muted">${company.domain} · ${company.sector}${company.previously_sponsored ? " · sponsored us before" : ""}</p>
      ${events.length ? html`<div class="in-events"><strong>In events</strong>${events.map((e) => html`<a class="fchip" href="#event/${encodeURIComponent(e.slug)}/${encodeURIComponent(company.domain)}">${e.title} · ${e.removed_at ? "removed" : STAGE_LABEL[e.stage]}</a>`)}</div>` : ""}
      ${can("admin") ? html`<details class="small settings"><summary>Edit name and sector</summary>
        <div class="grid-form" data-company-edit="${company.domain}">
          <label>Name <input type="text" data-field="name" value="${company.name}" maxlength="120"></label>
          <label>Sector <input type="text" data-field="sector" value="${company.sector}" maxlength="80"></label>
          <div class="row-actions" style="align-self:end"><button type="button" class="btn btn-ghost" data-action="company-rename">Save</button><span data-msg></span></div>
        </div></details>` : ""}
      <h3>Fact sheet</h3>
      ${can("admin") ? (() => {
        const ev = events.find((e) => !e.removed_at);
        return ev ? html`<p class="edit-bar small">${editButton({ kind: "fact_sheet", event_slug: ev.slug, domain: company.domain }, `Fact sheet: ${company.name}`, s ? "Edit fact sheet" : "Write a fact sheet")} <span class="muted">(with its angle for ${ev.title})</span></p>`
          : html`<p class="small muted">Put it on an event to ${s ? "edit" : "write"} its fact sheet.</p>`;
      })() : ""}
      ${s ? html`
        <p class="small muted">Verified by ${s.verified_by} on ${day(s.verified_at)} · ${new Date(s.stale_after) < new Date() ? html`<span class="chip red">stale</span>` : html`current until ${day(s.stale_after)}`}</p>
        ${claims("What they fund", s.sheet.what_they_fund)}
        ${claims("CSR focus", s.sheet.csr_focus)}
        ${claims("Past student / NGO sponsorships", s.sheet.past_student_or_ngo_sponsorships)}
        ${s.sheet.size_signal ? claims("Size", [s.sheet.size_signal]) : ""}
        ${claims("Recent news", s.sheet.recent_news)}
        ${reach(s.sheet.public_contacts)}
        ${s.sheet.unknowns?.length ? html`<p><strong>Couldn't find</strong></p><ul class="claims">${s.sheet.unknowns.map((t) => html`<li>${t}</li>`)}</ul>` : ""}
        ${sheets.length > 1 ? html`<p class="small muted">${sheets.length - 1} older version(s) kept.</p>` : ""}` : html`<p class="notice">No approved fact sheet yet.</p>`}
      ${can("head") ? html`<div class="row-actions">
        <button type="button" class="btn btn-ghost" data-action="company-archive" data-domain="${company.domain}" data-value="${company.archived ? "false" : "true"}">${company.archived ? "Restore to the companies list" : "Archive company"}</button>
        <label class="inline"><input type="checkbox" data-action="company-sponsored" data-domain="${company.domain}" ${company.previously_sponsored ? new Safe("checked") : ""}> Sponsored us before</label>
        <span data-msg></span></div>` : ""}
    </div>`;
}

/* ---------- Connect Claude ---------- */
let newToken = null;
async function viewSetup() {
  const tokens = await call("tokens");
  const fresh = newToken; newToken = null;
  return html`
    <div class="card">
      <h2>New here? Let Claude set it up</h2>
      <p>Download the <a href="CLAUDE-SETUP.md" download>setup guide</a>, attach it in a Claude chat and say “help me set this up”. Claude walks you through everything below, one step at a time.</p>
      <p class="small muted">To open the team's decks, your Google account must be in the team's Shared Drive: ask the President to add you.</p>
    </div>
    <div class="card">
      <h2>Connect the Claude app</h2>
      <p>For claude.ai, the Claude desktop app and the phone app. No key to copy: you sign in with Google.</p>
      <ol>
        <li>In Claude, open <strong>Settings → Connectors → Add custom connector</strong>.</li>
        <li>Name it <strong>Resala sponsorship</strong>, and paste this address:
          <div class="token-box">${API}/mcp</div></li>
        <li>Click <strong>Connect</strong>. Claude opens this portal: sign in and click <strong>Allow</strong>.</li>
        <li>In <strong>Settings → Capabilities</strong>, turn on <strong>Code execution and file creation</strong>. Under its network access, allow package managers and these two domains, so Claude can put decks in the team's Drive:
          <div class="token-box">${new URL(API).host}<br>resala-auc.github.io</div>
          <span class="small muted">On a Team plan only an owner can change this: ask the President. If you can't add domains, decks come as a file to drag into Drive.</span></li>
        <li>Add the sponsorship skills so Claude knows the team's way of working: download
          ${SKILLS.map((s, i) => html`${i ? ", " : ""}<a href="skills/${s}.zip" download>${s}</a>`)},
          then upload each in <strong>Settings → Capabilities → Skills</strong>. When a skill is updated, delete the old one and upload it again.</li>
        <li>Open a <strong>new chat</strong> (old chats keep the old tools) and ask “who am I in Resala sponsorship?”.</li>
      </ol>
      <p class="small muted">Using Claude with your organisation's plan? An owner may need to add the connector first.</p>
    </div>
    <div class="card">
      <h2>Connect Claude Code</h2>
      <p>Claude Code on your laptop saves its research here through a personal connection. Make one, then give it to Claude once.</p>
      <ol>
        <li>Install the plugin (once per laptop). In a terminal:
          <pre class="cmd">curl -fsSL https://raw.githubusercontent.com/resala-auc/resala-auc.github.io/main/plugins/sponsorship/setup.sh | bash</pre>
          <span class="small muted">Windows (PowerShell): <code>irm https://raw.githubusercontent.com/resala-auc/resala-auc.github.io/main/plugins/sponsorship/setup.ps1 | iex</code></span></li>
        <li>Make a connection below and copy it.</li>
        <li>In Claude Code, type <code>/plugin configure sponsorship@resala-auc</code> and paste it into <strong>Sponsorship connection</strong> (the setup script above can also ask you for it). Never paste it into the chat itself.</li>
        <li>Restart Claude Code, then type <code>/sponsorship-setup</code> to check it works.</li>
        <li>Building deck files? Install the PowerPoint library once: <code>python3 -m pip install --user python-pptx</code>. LibreOffice and the fonts Bebas Neue and Montserrat (fonts.google.com) let Claude check each slide by eye.</li>
      </ol>
      ${fresh ? html`
        <p class="notice"><strong>Copy this now.</strong> It is shown once. Anyone who has it can save drafts as you, so don't share it or paste it in a chat.</p>
        <div class="token-box" id="token-value">${fresh.token}</div>
        <div class="row-actions"><button type="button" class="btn btn-primary" data-action="copy-token">Copy</button><span data-msg id="copy-msg"></span></div>` : ""}
      <div class="row-actions">
        <input type="text" id="token-label" placeholder="Which laptop? e.g. My MacBook" maxlength="60">
        <button type="button" class="btn btn-navy" data-action="new-token">Make a connection</button>
        <span data-msg id="token-msg"></span>
      </div>
    </div>
    <div class="card">
      <h2>Your connections</h2>
      ${tokens.length ? html`<div class="table-wrap"><table>
        <thead><tr><th>Connection</th><th>Made</th><th>Last used</th><th>Expires</th><th></th></tr></thead>
        <tbody>${tokens.map((t) => html`<tr>
          <td>${t.label}</td><td>${day(t.created_at)}</td><td>${day(t.last_used_at) || "never"}</td>
          <td>${t.revoked_at ? html`<span class="chip red">revoked</span>` : t.active ? day(t.expires_at) : html`<span class="chip red">expired</span>`}</td>
          <td>${t.active ? html`<button type="button" class="btn btn-ghost" data-action="revoke" data-id="${t.id}">Revoke</button>` : ""}</td></tr>`)}</tbody>
      </table></div>` : html`<p class="empty">None yet.</p>`}
      <p class="small muted">Lost a laptop, or done with a Claude app connection? Revoke it here; it stops working at once.</p>
    </div>`;
}

/* ---------- Team (President) ---------- */
async function viewTeam() {
  const users = await call("users");
  const roleOpts = (cur) => ["admin", "head", "member", "viewer"].map((r) => html`<option ${r === cur ? new Safe("selected") : ""}>${r}</option>`);
  return html`
    <div class="card">
      <h2>Team</h2>
      <p><strong>head</strong> approves drafts and manages the pipeline · <strong>member</strong> runs Claude and edits prospects · <strong>viewer</strong> reads only, no contact details · <strong>admin</strong> has full access: edits any approved data, adds companies, manages the team. Give admin to anyone who needs it.</p>
      <div class="table-wrap"><table>
        <thead><tr><th>Person</th><th>Role</th><th>Active</th><th>Claude connections</th><th></th></tr></thead>
        <tbody>${users.map((u) => html`<tr data-user="${u.email}">
          <td><strong>${u.name || "—"}</strong><br><span class="small muted">${u.email}</span></td>
          <td><select data-field="role">${roleOpts(u.role)}</select></td>
          <td><input type="checkbox" data-field="active" ${u.active ? new Safe("checked") : ""} aria-label="Active"></td>
          <td>${u.active_tokens}</td>
          <td><button type="button" class="btn btn-ghost" data-action="save-user">Save</button> <span data-msg></span></td></tr>`)}</tbody>
      </table></div>
      <p class="small muted">Turning someone off revokes their Claude connections immediately.</p>
    </div>
    <div class="card">
      <h2>Add someone</h2>
      <div class="grid-form" id="add-user">
        <label>Google email <input type="email" data-field="email" placeholder="name@aucegypt.edu"></label>
        <label>Name <input type="text" data-field="name" maxlength="120"></label>
        <label>Role <select data-field="role">${roleOpts("member")}</select></label>
        <div style="align-self:end"><button type="button" class="btn btn-navy" data-action="add-user">Add</button> <span data-msg></span></div>
      </div>
    </div>`;
}

/* ---------- Admin edits: forms drawn from the server's rules (editor.js) ---------- */
// Saving makes a new approved version at once (the same checks as Claude's
// drafts, on the server); every version is kept and can be restored.
let editSchemas = null;
let editing = null; // { target, title, version, schema, history, locked }

const editButton = (target, title, label) =>
  html`<button type="button" class="btn-link edit-btn" data-action="edit-open" data-target="${JSON.stringify(target)}" data-title="${title}">✎ ${label}</button>`;

async function openEditor(target, title) {
  editSchemas ??= await call("edit_schemas");
  const data = await call("edit_get", target);
  editing = { target, title, version: data.version, schema: editSchemas[target.kind], history: data.history, locked: data.locked };
  let dlg = document.getElementById("editor");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "editor"; dlg.className = "editor"; dlg.setAttribute("aria-labelledby", "editor-title");
    dlg.addEventListener("close", () => { editing = null; });
  }
  app.appendChild(dlg); // inside #app, so the page's click handlers work in it
  drawEditor(dlg, data.value, data.empty);
  dlg.showModal();
  dlg.querySelector("#edit-fields [data-path]")?.focus();
}

function drawEditor(dlg, value, empty = value === null) {
  const e = editing;
  const versions = e.history.slice(1); // the first is what's current
  set(dlg, html`
    <div class="editor-head">
      <h2 id="editor-title">${e.title}</h2>
      <button type="button" class="btn-link editor-x" data-action="edit-close" aria-label="Close">✕</button>
    </div>
    ${e.locked ? html`<p class="notice">${e.locked}</p>` : html`
      <p class="small muted">Saves straight away as the approved version; Claude uses it from now on. The same checks as Claude's drafts apply (no private contact details). Earlier versions stay below.</p>
      <div class="f-root" id="edit-fields">${empty ? html`<p class="notice small">Nothing approved yet: fill it in here, or ask Claude for it.</p>` : ""}${new Safe(SchemaForm.render(e.schema, value))}</div>`}
    ${versions.length ? html`<details class="small versions"><summary>Earlier versions (${versions.length})</summary>
      <ul>${versions.map((v) => html`<li>${day(v.reviewed_at)} · ${v.created_via === "portal-edit" ? html`edited by ${ownerName(v.created_by)}` : html`Claude's draft, approved by ${ownerName(v.reviewed_by ?? "")}${v.edited ? " (with changes)" : ""}`}
        ${e.locked ? "" : html`<button type="button" class="btn-link" data-action="edit-restore" data-id="${v.id}">Restore this version</button>`}</li>`)}</ul></details>` : ""}
    <div class="editor-foot row-actions">
      ${e.locked ? "" : html`<button type="button" class="btn btn-primary" data-action="edit-save">Save</button>`}
      <button type="button" class="btn btn-ghost" data-action="edit-close">${e.locked ? "Close" : "Cancel"}</button>
      <span data-msg></span>
    </div>`);
}

const editRoot = () => document.getElementById("edit-fields");

// + Add, Remove and optional parts: read the form, change the value, draw the fields again.
function redrawFields(action, path) {
  const root = editRoot();
  const value = SchemaForm.change(SchemaForm.read(root, editing.schema), editing.schema, action, path);
  set(root, new Safe(SchemaForm.render(editing.schema, value)));
  if (action === "add") {
    const list = root.querySelector(`[data-list="${CSS.escape(JSON.stringify(path))}"]`);
    list?.querySelector(":scope > .f-item:last-of-type [data-path]")?.focus();
  }
}

async function saveEditor() {
  const msg = document.querySelector("#editor .editor-foot [data-msg]");
  let value;
  try { value = SchemaForm.read(editRoot(), editing.schema); } catch (error) { return flash(msg, false, error.message); }
  const r = await call("edit_save", { ...editing.target, value, version: editing.version });
  flash(msg, true, r.message);
  setTimeout(() => { document.getElementById("editor")?.close(); render(); }, 800);
}

/* ---------- Actions (one delegated listener) ---------- */
const handlers = {
  approve: (el) => approve(el.dataset.id, el.closest("[data-draft]")),
  reject: (el) => reject(el.dataset.id, el.closest("[data-draft]")),
  "approve-picked": (el) => approvePicked(el),
  "remove-from-event": async (el) => {
    // Two clicks, so a slip doesn't drop a company (it can be put back from the pipeline).
    if (el.dataset.sure !== "yes") {
      el.dataset.sure = "yes";
      el.textContent = `Click again to remove ${el.dataset.company}`;
      setTimeout(() => { if (el.isConnected) { el.dataset.sure = ""; el.textContent = "Remove from this event"; } }, 4000);
      return;
    }
    const r = await call("remove_from_event", { id: el.dataset.id });
    afterChange(el.closest("[data-draft]").querySelector("[data-msg]"), r.message, 1200);
  },
  "dismiss-drive-problem": () => document.getElementById("drive-problem")?.remove(),
  "edit-open": (el) => openEditor(JSON.parse(el.dataset.target), el.dataset.title),
  "edit-close": () => document.getElementById("editor")?.close(),
  "edit-save": () => saveEditor(),
  "edit-restore": async (el) => {
    const r = await call("edit_restore", { id: el.dataset.id });
    flash(document.querySelector("#editor .editor-foot [data-msg]"), true, r.message);
    setTimeout(() => { document.getElementById("editor")?.close(); render(); }, 800);
  },
  "new-company": async (el) => {
    const box = el.closest("#new-company");
    const f = (k) => box.querySelector(`[data-field="${k}"]`).value.trim();
    if (!f("name") || !f("domain")) return flash(box.querySelector("[data-msg]"), false, "Name and website are needed.");
    const r = await call("company_create", { name: f("name"), domain: f("domain"), sector: f("sector"), why_fit: f("why_fit"), ...(f("event_slug") ? { event_slug: f("event_slug") } : {}) });
    flash(box.querySelector("[data-msg]"), true, r.message);
    setTimeout(() => { location.hash = `#company/${encodeURIComponent(r.domain)}`; }, 1000);
  },
  "company-rename": async (el) => {
    const box = el.closest("[data-company-edit]");
    const f = (k) => box.querySelector(`[data-field="${k}"]`).value.trim();
    await call("company_update", { domain: box.dataset.companyEdit, name: f("name"), sector: f("sector") });
    flash(box.querySelector("[data-msg]"), true, "Saved.");
    setTimeout(render, 700);
  },
  "reject-open": (el) => {
    const box = el.closest("[data-draft]").querySelector("[data-reject-box]");
    box.hidden = !box.hidden;
    el.setAttribute("aria-expanded", String(!box.hidden));
    if (!box.hidden) box.querySelector("[data-reason]").focus();
  },
  "step-panel": (el) => {
    const panel = app.querySelector(`[data-panel="${el.dataset.key}"]`);
    const open = panel.hidden;
    for (const p of app.querySelectorAll("[data-panel]")) p.hidden = true;
    for (const b of app.querySelectorAll('[data-action="step-panel"]')) b.setAttribute("aria-expanded", "false");
    panel.hidden = !open;
    el.setAttribute("aria-expanded", String(open));
  },
  "step-filter": (el) => {
    filters.pipe = el.dataset.value || "all";
    applyPipelineFilter();
    document.getElementById("pipeline")?.scrollIntoView({ behavior: "smooth", block: "start" });
  },
  "pipe-reset": () => {
    filters.pipe = "all"; filters.pipeQ = "";
    const search = document.getElementById("pipe-search");
    if (search) search.value = "";
    applyPipelineFilter();
  },
  "tidy-decks": async (el) => {
    const msg = el.closest(".row-actions").querySelector("[data-msg]");
    set(msg, "Tidying… (can take a minute)");
    const r = await call("tidy_decks");
    flash(msg, true, r.message);
    if (driveProblem(r.message)) showDriveProblem(r.message);
  },
  "copy-ask": async (el) => {
    const text = el.closest(".ask-box").querySelector("[data-ask]").textContent.trim();
    await navigator.clipboard.writeText(text);
    el.textContent = "Copied";
    setTimeout(() => { el.textContent = "Copy"; }, 1500);
  },
  "save-prospect": (el) => saveProspect(el.dataset.id, el.closest("[data-prospect]")),
  "remove-ask": (el) => {
    const box = el.closest("[data-prospect]").querySelector(".remove-box");
    box.hidden = !box.hidden;
    el.closest("[data-prospect]").querySelector('[data-action="remove-ask"][aria-expanded]')?.setAttribute("aria-expanded", String(!box.hidden));
    if (!box.hidden) box.querySelector("[data-remove-reason]").focus();
  },
  "remove-prospect": async (el) => {
    const row = el.closest("[data-prospect]");
    await call("prospect_remove", { id: el.dataset.id, reason: row.querySelector("[data-remove-reason]").value.trim() });
    row.remove();
    setTimeout(render, 300);
  },
  "restore-prospect": async (el) => {
    const r = await call("prospect_restore", { id: el.dataset.id });
    flash(el.parentElement.querySelector("[data-msg]"), true, r.message);
    setTimeout(render, 700);
  },
  "add-company": async (el) => {
    const box = el.closest("[data-add-company]");
    const domain = box.querySelector('[data-field="domain"]').value.trim();
    const msg = box.querySelector("[data-msg]");
    if (!domain) return flash(msg, false, "Pick a company from the list.");
    const r = await call("prospect_add", { event_slug: box.dataset.addCompany, domain, why_fit: box.querySelector('[data-field="why_fit"]').value.trim() });
    flash(msg, true, r.message);
    setTimeout(render, 900);
  },
  "accept-stage": (el) => saveProspect(el.dataset.id, el.closest("[data-prospect]"), { accept_proposed: true }),
  "dismiss-stage": (el) => saveProspect(el.dataset.id, el.closest("[data-prospect]"), { dismiss_proposed: true }),
  claim: (el) => saveProspect(el.dataset.id, el.closest("[data-prospect]"), { owner_email: me.email }),
  "save-event": async (el) => {
    const box = el.closest("[data-event]");
    const f = (k) => box.querySelector(`[data-field="${k}"]`);
    await call("event_update", { event_slug: box.dataset.event, status: f("status").value, event_date: f("event_date").value || null, archived: f("archived").checked });
    if (f("archived").checked) location.hash = "#events"; else { flash(box.querySelector("[data-msg]"), true, "Saved."); }
  },
  history: async (el) => {
    const rows = await call("history", { event_slug: el.dataset.slug });
    set(el.closest("[data-history]"), html`<div class="table-wrap"><table>
      <thead><tr><th>Draft</th><th>Status</th><th>By</th><th>Reviewed</th></tr></thead>
      <tbody>${rows.map((r) => html`<tr><td>${KIND_LABEL[r.kind]}${r.domain ? ` · ${r.domain}` : ""}<br><span class="small muted">${day(r.created_at)}</span></td>
        <td>${r.status}${r.edited ? " (edited)" : ""}${r.removed_count ? ` (${r.removed_count} removed)` : ""}${r.reject_reason ? html`<br><span class="small">${r.reject_reason}</span>` : ""}</td>
        <td>${r.created_by}</td><td>${r.reviewed_by ?? ""}${r.reviewed_at ? html`<br><span class="small muted">${day(r.reviewed_at)}</span>` : ""}</td></tr>`)}</tbody></table></div>`);
  },
  export: async () => {
    const msg = document.getElementById("export-msg");
    set(msg, "Updating…");
    const r = await call("export_now");
    flash(msg, true, `Done: ${r.rows} rows.`);
  },
  "company-archive": async (el) => {
    await call("company_update", { domain: el.dataset.domain, archived: el.dataset.value === "true" });
    render();
  },
  "company-sponsored": async (el) => {
    await call("company_update", { domain: el.dataset.domain, previously_sponsored: el.checked });
    flash(el.closest(".row-actions").querySelector("[data-msg]"), true, "Saved.");
  },
  "new-token": async () => {
    newToken = await call("token_create", { label: document.getElementById("token-label").value.trim() });
    render();
  },
  "copy-token": async () => {
    await navigator.clipboard.writeText(document.getElementById("token-value").textContent.trim());
    flash(document.getElementById("copy-msg"), true, "Copied. Paste it into /plugin configure sponsorship@resala-auc.");
  },
  "deck-build": async (el) => {
    const msg = el.closest(".row-actions").querySelector("[data-msg]");
    set(msg, "Making the deck… (up to a minute)");
    const r = await call("deck_build", { id: el.dataset.id, again: el.dataset.again === "true" });
    afterChange(msg, r.message, 1200);
  },
  revoke: async (el) => { await call("token_revoke", { id: el.dataset.id }); render(); },
  "connect-allow": () => decideConnect(true),
  "connect-deny": () => decideConnect(false),
  "connect-leave": leaveConnect,
  "save-user": async (el) => {
    const row = el.closest("[data-user]");
    await call("user_save", { email: row.dataset.user, role: row.querySelector('[data-field="role"]').value, active: row.querySelector('[data-field="active"]').checked });
    flash(row.querySelector("[data-msg]"), true, "Saved.");
  },
  "add-user": async (_el) => {
    const box = document.getElementById("add-user");
    const f = (k) => box.querySelector(`[data-field="${k}"]`).value.trim();
    await call("user_save", { email: f("email"), name: f("name"), role: f("role"), active: true });
    render();
  },
};

app.addEventListener("click", async (event) => {
  const form = event.target.closest("[data-form-add], [data-form-remove]");
  if (form && editing) {
    try { redrawFields(form.dataset.formAdd ? "add" : "remove", JSON.parse(form.dataset.formAdd ?? form.dataset.formRemove)); }
    catch (error) { flash(document.querySelector("#editor .editor-foot [data-msg]"), false, error.message); }
    return;
  }
  const el = event.target.closest("[data-action]");
  if (!el || !handlers[el.dataset.action] || el.tagName === "INPUT") return;
  el.disabled = true;
  try { await handlers[el.dataset.action](el); }
  catch (error) {
    const msg = el.closest(".row-actions, [data-draft], [data-prospect], [data-user], .grid-form, .card")?.querySelector("[data-msg], #export-msg, #token-msg");
    if (msg) flash(msg, false, error.message); else alertBox(error.message);
  } finally { el.disabled = false; }
});
app.addEventListener("change", async (event) => {
  const el = event.target.closest('input[data-action="company-sponsored"]');
  if (!el) return;
  try { await handlers["company-sponsored"](el); } catch (error) { alertBox(error.message); }
});
// Filter lists (Approvals and Pipeline) and the approve-together ticks.
app.addEventListener("change", (event) => {
  const t = event.target;
  if (t.matches("[data-toggle]") && editing) {
    try { redrawFields(t.checked ? "toggle-on" : "toggle-off", JSON.parse(t.dataset.path)); }
    catch (error) { flash(document.querySelector("#editor .editor-foot [data-msg]"), false, error.message); }
    return;
  }
  if (t.dataset.select) { filters[t.dataset.select] = t.value; applyDraftFilter(); }
  else if (t.id === "pipe-filter") { filters.pipe = t.value; applyPipelineFilter(); }
  else if (t.id === "pick-all") {
    for (const box of app.querySelectorAll("#draft-list [data-draft]:not([hidden]) [data-pick]")) box.checked = t.checked;
    updatePicked();
  } else if (t.matches("[data-pick]")) updatePicked();
});
app.addEventListener("input", (event) => {
  if (event.target.id === "pipe-search") return applyPipelineFilter();
  if (event.target.id !== "lib-filter") return;
  const q = event.target.value.trim().toLowerCase();
  for (const row of document.querySelectorAll("#lib-rows tr")) row.hidden = q && !row.dataset.text.includes(q);
});
function alertBox(text) {
  const box = document.createElement("p");
  box.className = "form-alert"; box.setAttribute("role", "alert"); box.textContent = text;
  app.prepend(box); setTimeout(() => box.remove(), 6000);
}

render();
