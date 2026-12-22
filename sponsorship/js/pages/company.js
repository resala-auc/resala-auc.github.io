import { STAGE_LABEL, Safe, call, can, day, flash, html, render } from "../core.js";
import { claims, reach } from "../content.js";
import { editButton } from "../edit.js";

export async function viewCompany(domain) {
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

export const handlers = {
  "company-rename": async (el) => {
    const box = el.closest("[data-company-edit]");
    const f = (k) => box.querySelector(`[data-field="${k}"]`).value.trim();
    await call("company_update", { domain: box.dataset.companyEdit, name: f("name"), sector: f("sector") });
    flash(box.querySelector("[data-msg]"), true, "Saved.");
    setTimeout(render, 700);
  },
  "company-archive": async (el) => {
    await call("company_update", { domain: el.dataset.domain, archived: el.dataset.value === "true" });
    render();
  },
  "company-sponsored": async (el) => {
    await call("company_update", { domain: el.dataset.domain, previously_sponsored: el.checked });
    flash(el.closest(".row-actions").querySelector("[data-msg]"), true, "Saved.");
  },
};
