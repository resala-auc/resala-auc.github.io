import { call, can, day, driveProblem, flash, html, set, showDriveProblem } from "../core.js";

/* ---------- Library ---------- */
export async function viewLibrary() {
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

export const handlers = {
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
