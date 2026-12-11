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
const KIND_LABEL = { event_brief: "Event brief", prospect_list: "Prospect list", fact_sheet: "Fact sheet", prospect_angle: "Angle", general_pitch: "General pitch", personalized_deck: "Deck", sponsorship_packages: "Packages" };
const RANK = { viewer: 0, member: 1, head: 2, admin: 3 };
// Skills offered as downloads for the Claude app (built into skills/*.zip).
const SKILLS = ["event-brief", "sponsorship-packages", "prospect-list", "fact-sheet", "general-pitch", "log-update", "personalized-deck"];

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
let inboxCount = 0;

function shell(active, body) {
  const tab = (hash, label, extra = "") => html`<a href="#${hash}" ${active === hash ? new Safe('aria-current="page"') : ""}>${label}${extra}</a>`;
  return html`
    <div class="card">
      <div class="me">
        <span>Signed in as <strong>${me.name || me.email}</strong> · ${me.role}</span>
        <span class="spacer"></span>
        <button type="button" class="btn btn-ghost" data-action="signout">Sign out</button>
      </div>
    </div>
    <nav class="tabs" aria-label="Sections">
      ${tab("inbox", "Approvals", inboxCount ? html`<span class="count">${inboxCount}</span>` : "")}
      ${tab("events", "Events")}
      ${tab("library", "Library")}
      ${tab("setup", "Connect Claude")}
      ${can("admin") ? tab("team", "Team") : ""}
    </nav>
    ${body}`;
}

async function render() {
  if (!session || !me) {
    if (session && !me) {
      try { me = await call("me"); } catch { return; }
    } else return renderSignIn();
  }
  if (connectRequest) return renderConnect();
  const [view, ...rest] = (location.hash.slice(1) || "inbox").split("/");
  const arg = decodeURIComponent(rest.join("/"));
  set(app, shell(view, html`<div class="card"><p class="muted">Loading…</p></div>`));
  try {
    const views = { inbox: viewInbox, events: viewEvents, event: viewEvent, library: viewLibrary, company: viewCompany, setup: viewSetup, team: viewTeam };
    const body = await (views[view] ?? viewInbox)(arg);
    set(app, shell(view === "event" ? "events" : view === "company" ? "library" : view, body));
  } catch (error) {
    set(app, shell(view, html`<div class="card"><p class="err-msg">${error.message}</p></div>`));
  }
}
window.addEventListener("hashchange", render);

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
  if (!inbox.length) return html`<div class="card"><h2>Approvals</h2><p class="empty">Nothing waiting. Everything Claude saved has been reviewed.</p></div>`;
  return html`
    <div class="card">
      <h2>Approvals</h2>
      <p>Claude's drafts wait here until a Head approves them. Open the sources and check the facts before approving: nothing reaches the library or the pipeline until you do.</p>
      ${can("head") ? "" : html`<p class="notice">You can read drafts. Only a Head or the President can approve them.</p>`}
      ${inbox.map(draftCard)}
    </div>`;
}

function claims(title, list) {
  if (!list?.length) return "";
  return html`<p><strong>${title}</strong></p><ul class="claims">${list.map((c) => html`<li>${c.text}${c.date ? html` <span class="muted">(${c.date})</span>` : ""}<br>${link(c.source_url)}</li>`)}</ul>`;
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
    ? html`<p class="notice">${d.archived_domains[0]} is archived in the library. Restore it there first, or reject this.</p>` : ""}${draftDetails(d)}`;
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
            <td><strong>${x.name}</strong><br><span class="small muted">${x.domain} · ${x.sector}</span>${x.previously_sponsored ? html`<br><span class="chip gold">Sponsored us before</span>` : ""}${x.package_fit ? html`<br><span class="chip">Fits: ${x.package_fit}</span>` : ""}${d.archived_domains?.includes(x.domain) ? html`<br><span class="chip red">Archived: will be skipped</span>` : ""}</td>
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
    return html`<p class="small muted">Approving lets the owner or a Head make it into Google Slides from the pipeline.</p>${deckBody(p)}`;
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

function draftCard(d) {
  const title = d.kind === "event_brief" ? d.payload.title : d.company ? `${d.company} (${d.domain})` : d.event_title;
  return html`
    <article class="draft" data-draft="${d.id}">
      <span class="chip">${KIND_LABEL[d.kind]}</span> <span class="small muted">${d.event_title} · saved by ${d.created_by} on ${day(d.created_at)}</span>
      <h3>${title}</h3>
      ${draftBody(d)}
      ${can("head") ? html`
        <details class="small"><summary>Edit before approving</summary>
          <p class="small muted">Change any text below (it is the draft's data). The server checks the format again when you approve.</p>
          <textarea class="json" data-edit aria-label="Draft data">${JSON.stringify(d.payload, null, 2)}</textarea>
        </details>
        <div class="row-actions">
          <button type="button" class="btn btn-primary" data-action="approve" data-id="${d.id}">Approve</button>
          <input type="text" data-reason placeholder="Why reject? Claude reads this to fix it" maxlength="1000" style="flex:1;min-width:220px">
          <button type="button" class="btn btn-ghost" data-action="reject" data-id="${d.id}">Reject</button>
          <span data-msg></span>
        </div>` : ""}
    </article>`;
}

async function approve(id, card) {
  const d = inbox.find((x) => x.id === id);
  const msg = card.querySelector("[data-msg]");
  const body = { id };
  const editor = card.querySelector("[data-edit]");
  if (editor && editor.value.trim() !== JSON.stringify(d.payload, null, 2)) {
    try { body.payload = JSON.parse(editor.value); } catch { return flash(msg, false, "The edited data is not valid JSON. Check commas and quotes."); }
  }
  if (d.kind === "prospect_list") {
    body.remove = [...card.querySelectorAll("[data-keep]")].filter((c) => !c.checked).map((c) => Number(c.dataset.keep));
    // Untick positions refer to the original list; an edited list may be reordered.
    if (body.payload && body.remove.length) return flash(msg, false, "Either untick companies or edit the data, not both. To drop companies while editing, delete them in the data.");
  }
  const r = await call("approve", body);
  flash(msg, true, r.message);
  setTimeout(render, 900);
}

async function reject(id, card) {
  const reason = card.querySelector("[data-reason]").value.trim();
  const msg = card.querySelector("[data-msg]");
  if (!reason) return flash(msg, false, "Write why, so it can be fixed.");
  await call("reject", { id, reason });
  flash(msg, true, "Rejected.");
  setTimeout(render, 700);
}

/* ---------- Events and pipeline ---------- */
async function viewEvents() {
  const events = await call("events");
  return html`
    <div class="card">
      <h2>Events</h2>
      <p>To start a new event, run <code>/event-brief</code> in Claude Code. It appears here once saved.</p>
      ${events.length ? html`<div class="table-wrap"><table>
        <thead><tr><th>Event</th><th>Status</th><th>Prospects</th><th>Waiting approval</th></tr></thead>
        <tbody>${events.map((e) => html`<tr>
          <td><a href="#event/${encodeURIComponent(e.slug)}"><strong>${e.title}</strong></a><br><span class="small muted">${e.slug}${e.event_date ? ` · ${day(e.event_date)}` : ""}</span>${e.has_brief ? "" : html` <span class="chip gold">brief not approved</span>`}${e.archived ? html` <span class="chip">archived</span>` : ""}</td>
          <td>${e.status}</td><td>${e.prospects}</td><td>${e.awaiting_approval || ""}</td></tr>`)}</tbody>
      </table></div>` : html`<p class="empty">No events yet.</p>`}
    </div>`;
}

let pipeline = null;
async function viewEvent(slug) {
  pipeline = await call("pipeline", { event_slug: slug });
  const { event, prospects } = pipeline;
  const won = prospects.filter((p) => p.stage === "won").length;
  return html`
    <div class="card">
      <p class="section-head"><a href="#events">← Events</a></p>
      <h2>${event.title}</h2>
      <p class="muted">${event.slug} · ${event.status}${event.event_date ? ` · ${day(event.event_date)}` : ""} · ${prospects.length} prospects · ${won} won</p>
      ${event.brief ? html`<details><summary>Approved brief</summary><p><strong>${event.brief.one_liner}</strong></p><p>${event.brief.what_happens}</p>${themeLine(event.brief.theme, "Event design")}</details>` : html`<p class="notice">The brief isn't approved yet.</p>`}
      ${event.packages ? html`<details><summary>Approved packages (${event.packages.packages.length})</summary>${packagesBody(event.packages)}</details>` : event.brief ? html`<p class="small muted">No packages yet. Ask Claude for the sponsorship packages (<code>/sponsorship-packages</code>).</p>` : ""}
      ${event.pitch ? html`<details><summary>Approved general pitch</summary>${pitchBody(event.pitch)}</details>` : event.brief ? html`<p class="small muted">No general pitch yet. Run <code>/general-pitch</code> in Claude.</p>` : ""}
      ${can("head") ? html`
        <div class="grid-form" data-event="${event.slug}">
          <label>Status <select data-field="status">${["planning", "active", "done"].map((s) => html`<option ${s === event.status ? new Safe("selected") : ""}>${s}</option>`)}</select></label>
          <label>Date <input type="date" data-field="event_date" value="${isoDay(event.event_date)}"></label>
          <label class="inline" style="align-self:end"><input type="checkbox" data-field="archived" ${event.archived ? new Safe("checked") : ""}> Archive this event</label>
          <div style="align-self:end"><button type="button" class="btn btn-ghost" data-action="save-event">Save</button> <span data-msg></span></div>
        </div>` : ""}
    </div>
    <div class="card">
      <h2>Pipeline</h2>
      ${prospects.length ? prospects.map(prospectRow) : html`<p class="empty">No approved prospects yet. Run <code>/prospect-list</code> in Claude Code.</p>`}
    </div>
    <div class="card">
      <h2>Draft history</h2>
      <div data-history="${event.slug}"><button type="button" class="btn btn-ghost" data-action="history" data-slug="${event.slug}">Show every draft for this event</button></div>
    </div>`;
}

function prospectRow(p) {
  const mine = p.owner_email === me.email;
  const stageEditable = can("head") || mine;
  const contacts = "contact_email" in p;
  return html`
    <details class="prospect" data-prospect="${p.id}">
      <summary class="p-head">
        <span><strong>${p.company}</strong> <span class="small muted hide-sm">${p.sector}</span>${p.package_fit ? html` <span class="chip hide-sm">${p.package_fit}</span>` : ""}</span>
        <span>${p.fit_score ? `${p.fit_score}/5` : ""}</span>
        <span><span class="chip ${p.stage === "won" ? "green" : p.stage === "lost" ? "red" : ""}">${STAGE_LABEL[p.stage]}</span>${p.proposed_stage ? html` <span class="chip gold" title="Claude suggested this from a logged update">→ ${STAGE_LABEL[p.proposed_stage]}?</span>` : ""}</span>
        <span class="small muted hide-sm">${p.owner_email ? `Owner: ${p.owner_email}` : "No owner"}${p.last_contact ? ` · last contact ${day(p.last_contact)}` : ""}</span>
      </summary>
      <div class="p-body">
        <p><strong>Why they fit</strong>: ${p.why_fit || "—"}</p>
        <p><strong>Angle</strong>: ${p.angle || "—"} <a class="small" href="#company/${encodeURIComponent(p.domain)}">Fact sheet</a></p>
        ${can("member") ? html`
          <div class="grid-form">
            ${stageEditable ? html`<label>Stage <select data-field="stage">${STAGES.map((s) => html`<option value="${s}" ${s === p.stage ? new Safe("selected") : ""}>${STAGE_LABEL[s]}</option>`)}</select></label>` : ""}
            ${can("head") ? html`<label>Owner <input type="email" data-field="owner_email" value="${p.owner_email ?? ""}" placeholder="name@aucegypt.edu"></label>` : ""}
            ${contacts ? html`
              <label>Contact name <input type="text" data-field="contact_name" value="${p.contact_name}" maxlength="200"></label>
              <label>Contact email <input type="email" data-field="contact_email" value="${p.contact_email}" maxlength="200"></label>
              <label>Contact phone <input type="text" data-field="contact_phone" value="${p.contact_phone}" maxlength="60"></label>
              <label>Last contact <input type="date" data-field="last_contact" value="${isoDay(p.last_contact)}"></label>` : ""}
          </div>
          ${contacts ? html`<label class="small" style="display:grid;gap:4px;font-weight:700">Notes (only the team sees these; never sent to Claude) <textarea data-field="notes" rows="3" maxlength="5000">${p.notes}</textarea></label>` : ""}
          <div class="row-actions">
            <button type="button" class="btn btn-primary" data-action="save-prospect" data-id="${p.id}">Save</button>
            ${p.proposed_stage && stageEditable ? html`
              <button type="button" class="btn btn-ghost" data-action="accept-stage" data-id="${p.id}">Accept “${STAGE_LABEL[p.proposed_stage]}”</button>
              <button type="button" class="btn btn-ghost" data-action="dismiss-stage" data-id="${p.id}">Dismiss suggestion</button>` : ""}
            ${!p.owner_email && !can("head") ? html`<button type="button" class="btn btn-ghost" data-action="claim" data-id="${p.id}">I'll own this one</button>` : ""}
            <span data-msg></span>
          </div>` : ""}
        ${deckSection(p, stageEditable)}
        <p><strong>Updates</strong> <span class="small muted">(log one with <code>/log-update</code> in Claude)</span></p>
        ${p.updates.length ? p.updates.map((u) => html`<div class="update">${u.summary}${discussion(u.details)}${u.next_step ? html`<br><strong>Next:</strong> ${u.next_step}${u.next_step_date ? ` by ${day(u.next_step_date)}` : ""}` : ""}<br><span class="small muted">${u.author_email} · ${day(u.happened_on ?? u.created_at)}</span></div>`) : html`<p class="small muted">None yet.</p>`}
      </div>
    </details>`;
}

function deckSection(p, canMake) {
  if (!p.deck) return html`<p><strong>Deck</strong>: <span class="small muted">none yet (write one with <code>/personalized-deck</code> in Claude)</span></p>`;
  return html`
    <div class="deck-box">
      <p><strong>Deck</strong>: ${p.deck_url ? html`<a href="${safeUrl(p.deck_url)}" target="_blank" rel="noopener noreferrer">Open in Google Slides</a> <span class="small muted">made ${day(p.deck_made_at)}</span>` : html`<span class="small muted">approved, no file yet. Ask Claude to “build the deck file for ${p.company}”, or use the button for a simple version.</span>`}</p>
      <details class="small"><summary>What the deck says</summary>${deckBody(p.deck)}</details>
      ${canMake ? html`<div class="row-actions">
        ${p.deck_url
          ? html`<button type="button" class="btn btn-ghost" data-action="deck-build" data-id="${p.id}" data-again="true">Make it again</button>`
          : html`<button type="button" class="btn btn-navy" data-action="deck-build" data-id="${p.id}">Make Google Slides</button>`}
        <span data-msg></span></div>` : ""}
    </div>`;
}

async function saveProspect(id, row, extra = null) {
  const msg = row.querySelector("[data-msg]");
  const p = pipeline.prospects.find((x) => x.id === id);
  const body = { id, ...(extra ?? {}) };
  if (!extra) {
    for (const el of row.querySelectorAll(".p-body [data-field]")) {
      const k = el.dataset.field;
      const v = el.value.trim();
      const before = k === "last_contact" ? isoDay(p[k]) : (p[k] ?? "");
      if (v !== before) body[k] = (k === "last_contact" || k === "owner_email") && !v ? null : v;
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
  return html`
    <div class="card">
      <h2>Library</h2>
      <p>Every company a Head approved, shared across events. A fact sheet goes stale after 90 days; Claude researches it again next time.</p>
      <input type="search" id="lib-filter" placeholder="Filter by name, domain or sector" style="width:100%;margin-bottom:10px" aria-label="Filter companies">
      <div class="table-wrap"><table>
        <thead><tr><th>Company</th><th>Sector</th><th>Fact sheet</th></tr></thead>
        <tbody id="lib-rows">${rows.map((c) => html`<tr data-text="${`${c.name} ${c.domain} ${c.sector}`.toLowerCase()}">
          <td><a href="#company/${encodeURIComponent(c.domain)}"><strong>${c.name}</strong></a><br><span class="small muted">${c.domain}</span>${c.previously_sponsored ? html` <span class="chip gold">Sponsored us before</span>` : ""}</td>
          <td>${c.sector}</td>
          <td>${c.verified_at ? html`${day(c.verified_at)} ${c.stale ? html`<span class="chip red">stale</span>` : html`<span class="chip green">current</span>`}` : html`<span class="muted">none</span>`}</td></tr>`)}</tbody>
      </table></div>
    </div>
    ${can("head") ? html`<div class="card"><h2>Google Sheet copy</h2><p>A read-only copy of the pipeline and library (no contacts or notes) updates every night. Update it now if someone needs it fresh.</p>
      <button type="button" class="btn btn-ghost" data-action="export">Update the Sheet now</button> <span id="export-msg"></span></div>` : ""}`;
}

async function viewCompany(domain) {
  const { company, sheets, events } = await call("company", { domain });
  const s = sheets[0];
  return html`
    <div class="card">
      <p class="section-head"><a href="#library">← Library</a></p>
      <h2>${company.name}</h2>
      <p class="muted">${company.domain} · ${company.sector}${company.previously_sponsored ? " · sponsored us before" : ""}</p>
      ${s ? html`
        <p class="small muted">Verified by ${s.verified_by} on ${day(s.verified_at)} · ${new Date(s.stale_after) < new Date() ? html`<span class="chip red">stale</span>` : html`current until ${day(s.stale_after)}`}</p>
        ${claims("What they fund", s.sheet.what_they_fund)}
        ${claims("CSR focus", s.sheet.csr_focus)}
        ${claims("Past student / NGO sponsorships", s.sheet.past_student_or_ngo_sponsorships)}
        ${s.sheet.size_signal ? claims("Size", [s.sheet.size_signal]) : ""}
        ${claims("Recent news", s.sheet.recent_news)}
        ${s.sheet.unknowns?.length ? html`<p><strong>Couldn't find</strong></p><ul class="claims">${s.sheet.unknowns.map((t) => html`<li>${t}</li>`)}</ul>` : ""}
        ${sheets.length > 1 ? html`<p class="small muted">${sheets.length - 1} older version(s) kept.</p>` : ""}` : html`<p class="notice">No approved fact sheet yet.</p>`}
      ${events.length ? html`<p><strong>Events</strong></p><ul>${events.map((e) => html`<li><a href="#event/${encodeURIComponent(e.slug)}">${e.title}</a>: ${STAGE_LABEL[e.stage]}${e.angle ? html`<br><span class="small">${e.angle}</span>` : ""}</li>`)}</ul>` : ""}
      ${can("head") ? html`<div class="row-actions">
        <button type="button" class="btn btn-ghost" data-action="company-archive" data-domain="${company.domain}" data-value="${company.archived ? "false" : "true"}">${company.archived ? "Restore to library" : "Archive company"}</button>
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
      <p><strong>head</strong> approves drafts and manages the pipeline · <strong>member</strong> runs Claude and edits prospects · <strong>viewer</strong> reads only, no contact details · <strong>admin</strong> is the President.</p>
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

/* ---------- Actions (one delegated listener) ---------- */
const handlers = {
  signout: () => { saveSession(null); me = null; window.google?.accounts?.id?.disableAutoSelect?.(); render(); },
  approve: (el) => approve(el.dataset.id, el.closest("[data-draft]")),
  reject: (el) => reject(el.dataset.id, el.closest("[data-draft]")),
  "save-prospect": (el) => saveProspect(el.dataset.id, el.closest("[data-prospect]")),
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
    flash(msg, true, r.message);
    setTimeout(render, 1200);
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
app.addEventListener("input", (event) => {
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
