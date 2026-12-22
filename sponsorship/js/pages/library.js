import { app, call, can, day, driveProblem, egp, flash, html, pageHead, set, shortDay, showDriveProblem } from "../core.js";

/* ---------- Companies: the sponsor database ---------- */
// Quick filter and sector survive a redraw (e.g. after adding a company).
const lib = { chip: "all", sector: "" };

const CHIP_TESTS = {
  all: () => true,
  sponsored: (r) => r.dataset.sponsored === "1",
  contact: (r) => r.dataset.contact === "1",
  nocontact: (r) => r.dataset.contact !== "1",
};

// Short forms for the list; the full details are on the company page.
const maskEmail = (e) => (e ? `${e.split("@")[0]}@…` : "");
const maskPhone = (p) => (p ? `${p.replace(/\s+/g, " ").slice(0, 7).trim()}…` : "");

function mainContact(c) {
  const m = c.main_contact;
  if (!m) return html`<span class="muted">No contact yet</span> · <a href="#company/${encodeURIComponent(c.domain)}">Add one</a>`;
  const name = m.name || m.email || m.phone;
  const bits = [maskEmail(m.email), maskPhone(m.phone), c.people > 1 ? `${c.people} people` : ""].filter(Boolean);
  return html`<span dir="auto">${name}</span>${m.role ? html`<span class="muted"> · ${m.role}</span>` : ""}
    ${bits.length ? html`<br><span class="small muted">${bits.join(" · ")}</span>` : ""}`;
}

function factSheetChip(c) {
  if (!c.verified_at) return html`<span class="muted">None yet</span>`;
  return c.stale ? html`<span class="chip grey" title="Verified ${day(c.verified_at)}">Old (${new Date(c.verified_at).getFullYear()})</span>`
    : html`<span class="chip green" title="Verified ${day(c.verified_at)}">Current</span>`;
}

export function applyLibFilter() {
  const q = (document.getElementById("lib-filter")?.value ?? "").trim().toLowerCase();
  const test = CHIP_TESTS[lib.chip] ?? CHIP_TESTS.all;
  let shown = 0;
  for (const row of app.querySelectorAll("#lib-rows tr")) {
    row.hidden = !(test(row) && (!lib.sector || row.dataset.sector === lib.sector) && (!q || row.dataset.text.includes(q)));
    if (!row.hidden) shown += 1;
  }
  for (const b of app.querySelectorAll('[data-action="lib-chip"]')) b.setAttribute("aria-pressed", String(b.dataset.value === lib.chip));
  const none = document.getElementById("lib-none");
  if (none) none.hidden = shown > 0;
}

export const setLibSector = (v) => { lib.sector = v; applyLibFilter(); };

export async function viewLibrary() {
  const rows = await call("library", { include_archived: false });
  const events = can("admin") ? (await call("events")).filter((e) => !e.archived) : [];
  const sponsored = (c) => c.previously_sponsored || c.won > 0;
  const total = { contact: rows.filter((c) => c.has_contact).length, sponsored: rows.filter(sponsored).length, given: rows.reduce((n, c) => n + (c.given_egp || 0), 0) };
  const sectors = [...new Set(rows.map((c) => c.sector).filter(Boolean))].sort();
  if (lib.sector && !sectors.includes(lib.sector)) lib.sector = "";
  const showPeople = can("member");
  const chip = (value, label, n) => html`<button type="button" class="fchip" data-action="lib-chip" data-value="${value}" aria-pressed="${lib.chip === value}">${label} <span class="muted">${n}</span></button>`;
  return html`
    ${pageHead("Companies", {
      sub: "Every company we know, with the people we talk to there. Shared across events.",
      actions: can("admin") ? html`<button type="button" class="btn btn-primary" data-action="lib-add-open" aria-expanded="false">+ Add company</button>` : "",
    })}
    <div class="stats inline-stats">
      <div class="stat"><b>${rows.length}</b><span>companies</span></div>
      <div class="stat"><b>${total.contact}</b><span>with a contact</span></div>
      <div class="stat"><b>${total.sponsored}</b><span>ever sponsored</span></div>
      <div class="stat"><b>${egp(total.given)}</b><span>given in total (won)</span></div>
    </div>
    ${can("admin") ? html`
      <section class="panel lib-add" hidden>
        <div class="panel-head"><h2>Add a company</h2><span class="small muted">found without Claude</span></div>
        <div class="panel-body">
          <div class="grid-form" id="new-company">
            <label>Name <input type="text" data-field="name" maxlength="120" placeholder="e.g. Edita Food Industries"></label>
            <label>Website <input type="text" data-field="domain" maxlength="120" placeholder="e.g. edita.com.eg"></label>
            <label><span>Sector <span class="muted">(optional)</span></span><input type="text" data-field="sector" maxlength="80" placeholder="e.g. Food" list="sector-list"></label>
            <datalist id="sector-list">${sectors.map((s) => html`<option value="${s}">`)}</datalist>
            <label><span>Also add to event <span class="muted">(optional)</span></span><select data-field="event_slug"><option value="">No, just the companies list</option>${events.map((e) => html`<option value="${e.slug}">${e.title}</option>`)}</select></label>
            <label class="span-2"><span>Why they fit <span class="muted">(optional, Claude reads it)</span></span><input type="text" data-field="why_fit" maxlength="800"></label>
            <div class="row-actions span-2"><button type="button" class="btn btn-primary" data-action="new-company">Add company</button><span data-msg></span></div>
          </div>
          <p class="small muted">It's added as approved. Then ask Claude for its fact sheet (<code>/fact-sheet</code>), and add the people you talk to on its page.</p>
        </div>
      </section>` : ""}
    <section class="panel">
      <div class="panel-body">
        <div class="toolbar-row">
          <input type="search" id="lib-filter" placeholder="${showPeople ? "Search companies, people, sectors" : "Search companies or sectors"}" aria-label="Search companies">
          <div class="fchips" role="group" aria-label="Quick filters">
            ${chip("all", "All", rows.length)}
            ${chip("sponsored", "Sponsored before", total.sponsored)}
            ${chip("contact", "Has contact", total.contact)}
            ${chip("nocontact", "No contact yet", rows.length - total.contact)}
          </div>
          ${sectors.length ? html`<label class="select-label">Sector <select id="lib-sector" aria-label="Sector"><option value="">All sectors</option>${sectors.map((s) => html`<option ${s === lib.sector ? "selected" : ""}>${s}</option>`)}</select></label>` : ""}
        </div>
        ${rows.length ? html`
        <div class="table-wrap"><table class="lib-table">
          <thead><tr><th>Company</th>${showPeople ? html`<th>Main contact</th>` : ""}<th>Last talked</th><th>Events</th><th>Given so far</th><th>Fact sheet</th></tr></thead>
          <tbody id="lib-rows">${rows.map((c) => html`<tr data-text="${`${c.name} ${c.domain} ${c.sector} ${c.people_text ?? ""}`.toLowerCase()}" data-sponsored="${sponsored(c) ? 1 : 0}" data-contact="${c.has_contact ? 1 : 0}" data-sector="${c.sector}">
            <td data-label="Company"><a class="row-title" href="#company/${encodeURIComponent(c.domain)}"><strong dir="auto">${c.name}</strong></a><br><span class="small muted">${c.sector || c.domain}</span>${c.previously_sponsored ? html` <span class="chip gold" title="Ticked on the company page">Sponsored us before</span>` : ""}</td>
            ${showPeople ? html`<td data-label="Main contact">${mainContact(c)}</td>` : ""}
            <td data-label="Last talked">${c.last_talked ? shortDay(c.last_talked) : html`<span class="muted">—</span>`}</td>
            <td data-label="Events">${c.events || html`<span class="muted">0</span>`}${c.won ? html` <span class="chip green">Won ${c.won}</span>` : ""}${c.lost ? html` <span class="chip grey">Lost ${c.lost}</span>` : ""}</td>
            <td data-label="Given so far" class="num">${c.given_egp ? egp(c.given_egp) : html`<span class="muted">—</span>`}</td>
            <td data-label="Fact sheet">${factSheetChip(c)}</td></tr>`)}</tbody>
        </table></div>
        <p class="empty" id="lib-none" hidden>No companies match. <button type="button" class="btn-link" data-action="lib-reset">Show all</button></p>`
        : html`<div class="empty-state"><p>No companies yet. Ask Claude for a prospect list (<code>/prospect-list</code>)${can("admin") ? ", or add one by hand" : ""}.</p></div>`}
      </div>
    </section>
    ${can("head") ? html`
    <div class="two-col">
      <section class="panel"><div class="panel-head"><h2>Google Sheet copy</h2></div><div class="panel-body">
        <p>A read-only copy of the pipelines and companies (no people, contacts or notes) updates every night. Update it now if someone needs it fresh.</p>
        <button type="button" class="btn btn-secondary" data-action="export">Update the Sheet now</button> <span id="export-msg"></span></div></section>
      <section class="panel"><div class="panel-head"><h2>Decks in Drive</h2></div><div class="panel-body">
        <p>Each event has its own folder in the team's Shared Drive, with one deck file per company. A new version is written into that same file, so its link never changes.</p>
        <div class="row-actions"><button type="button" class="btn btn-secondary" data-action="tidy-decks">Tidy the decks folder</button><span data-msg></span></div>
        <p class="small muted">Tidy puts every company's current deck in its event's folder and moves stray copies to the trash.</p></div></section>
    </div>` : ""}`;
}

export const handlers = {
  "lib-chip": (el) => { lib.chip = el.dataset.value; applyLibFilter(); },
  "lib-reset": () => {
    lib.chip = "all"; lib.sector = "";
    const q = document.getElementById("lib-filter"); if (q) q.value = "";
    const s = document.getElementById("lib-sector"); if (s) s.value = "";
    applyLibFilter();
  },
  "lib-add-open": (el) => {
    const box = app.querySelector(".lib-add");
    box.hidden = !box.hidden;
    el.setAttribute("aria-expanded", String(!box.hidden));
    if (!box.hidden) box.querySelector('[data-field="name"]').focus();
  },
  "new-company": async (el) => {
    const box = el.closest("#new-company");
    const f = (k) => box.querySelector(`[data-field="${k}"]`).value.trim();
    if (!f("name") || !f("domain")) return flash(box.querySelector("[data-msg]"), false, "Name and website are needed.");
    const r = await call("company_create", { name: f("name"), domain: f("domain"), sector: f("sector"), why_fit: f("why_fit"), ...(f("event_slug") ? { event_slug: f("event_slug") } : {}) });
    flash(box.querySelector("[data-msg]"), true, r.message);
    setTimeout(() => { location.hash = `#company/${encodeURIComponent(r.domain)}`; }, 1000);
  },
  "tidy-decks": async (el) => {
    const msg = el.closest(".row-actions").querySelector("[data-msg]");
    set(msg, "Tidying… (can take a minute)");
    const r = await call("tidy_decks");
    flash(msg, true, r.message);
    if (driveProblem(r.message)) showDriveProblem(r.message);
  },
  export: async () => {
    const msg = document.getElementById("export-msg");
    set(msg, "Updating…");
    const r = await call("export_now");
    flash(msg, true, `Done: ${r.rows} rows.`);
  },
};
