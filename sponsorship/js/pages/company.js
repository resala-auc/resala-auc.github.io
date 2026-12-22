import { initials } from "./prospect.js";
import { STAGE_LABEL, Safe, app, call, can, day, egp, flash, html, ownerName, pageHead, render, shortDay } from "../core.js";
import { claims, reach } from "../content.js";
import { editButton } from "../edit.js";
import { LOCK_NOTE, personCard, personForm } from "../people.js";

/* ---------- One company: its people, its events, what we know about it ---------- */
export async function viewCompany(domain) {
  const [{ company, sheets, events, people }, allEvents] = await Promise.all([
    call("company", { domain }),
    can("head") ? call("events") : [],
  ]);
  const s = sheets[0];
  const onEvents = events.filter((e) => !e.removed_at);
  const won = onEvents.filter((e) => e.stage === "won");
  const given = won.reduce((n, e) => n + (e.amount_egp ?? 0), 0);
  const inKind = won.map((e) => e.in_kind_note).filter(Boolean);
  const lastTalked = events.map((e) => [e.last_contact, e.last_update]).flat().filter(Boolean).sort().pop();
  const addable = allEvents.filter((e) => !e.archived && e.status !== "done" && !onEvents.some((x) => x.slug === e.slug));
  const factEvent = onEvents.find((e) => !e.event_archived);

  return html`
    <div class="rec-head"><span class="logo-badge" aria-hidden="true">${initials(company.name)}</span>
    ${pageHead(company.name, {
      sub: html`${company.domain}${company.sector ? ` · ${company.sector}` : ""}${company.previously_sponsored ? html` · <span class="chip gold">Sponsored us before</span>` : ""}${company.archived ? html` · <span class="chip grey">Archived</span>` : ""}`,
      actions: html`
        ${can("head") ? html`<button type="button" class="btn btn-secondary" data-action="co-add-open" aria-expanded="false">Add to an event</button>` : ""}
        ${can("member") ? html`<button type="button" class="btn btn-primary" data-action="person-open">+ Add person</button>` : ""}`,
    })}</div>
    <div class="toast" data-toast role="status" aria-live="polite"></div>
    <div class="stats inline-stats">
      <div class="stat"><b>${onEvents.length}</b><span>${onEvents.length === 1 ? "event" : "events"}</span></div>
      <div class="stat"><b>${won.length}</b><span>won</span></div>
      <div class="stat"><b>${given ? egp(given) : "—"}</b><span>given so far${inKind.length ? ` · plus in kind` : ""}</span></div>
      <div class="stat"><b>${lastTalked ? shortDay(lastTalked) : "—"}</b><span>last talked</span></div>
    </div>
    ${can("head") ? html`
      <section class="panel co-add" hidden><div class="panel-body">
        ${addable.length ? html`
          <div class="grid-form" data-co-add="${company.domain}">
            <label>Event <select data-field="event_slug">${addable.map((e) => html`<option value="${e.slug}">${e.title}</option>`)}</select></label>
            <label><span>Why they fit <span class="muted">(optional, Claude reads it)</span></span><input type="text" data-field="why_fit" maxlength="800"></label>
            <div class="row-actions" style="align-self:end"><button type="button" class="btn btn-primary" data-action="co-add">Add to the event</button><span data-msg></span></div>
          </div>` : html`<p class="muted">It's already on every active event.</p>`}
      </div></section>` : ""}

    <div class="two-col">
      <section class="panel">
        <div class="panel-head"><h2>People</h2><span class="small muted">${people ? `${people.length} ${people.length === 1 ? "person" : "people"}` : ""}</span></div>
        <div class="panel-body">
          ${people ? html`
            ${LOCK_NOTE}
            <div class="person-new" hidden>${personForm({}, { domain: company.domain })}</div>
            ${people.length ? html`<ul class="people">${people.map((p) => personCard(p, company.domain))}</ul>`
              : html`<div class="empty-state"><p>No one yet. Add the person you talk to there, so the whole team can find them next time.</p>
                  <button type="button" class="btn btn-secondary" data-action="person-open">+ Add person</button></div>`}`
            : html`<p class="muted">Viewers don't see the people the team talks to.</p>`}
          ${s?.sheet.public_contacts?.length ? html`<div class="published">${reach(s.sheet.public_contacts)}<p class="small muted">Found by Claude for the fact sheet, from the company's own pages.</p></div>` : ""}
        </div>
      </section>

      <div class="col-stack">
        <section class="panel">
          <div class="panel-head"><h2>Events</h2></div>
          <div class="panel-body">
            ${events.length ? html`<ul class="co-events">${events.map((e) => html`
              <li class="${e.removed_at ? "is-removed" : ""}">
                <div class="co-ev-main">
                  <a href="#event/${encodeURIComponent(e.slug)}/${encodeURIComponent(company.domain)}"><strong>${e.title}</strong></a>
                  <div class="small muted">${[e.owner_email ? `Owner ${ownerName(e.owner_email)}` : "No owner", e.person_name ? `contact ${e.person_name}` : ""].filter(Boolean).join(" · ")}</div>
                  ${e.angle ? html`<div class="small co-angle" dir="auto">${e.angle}</div>` : ""}
                </div>
                <span>${e.removed_at ? html`<span class="chip grey">Removed</span>` : html`<span class="chip stage-${e.stage}">${STAGE_LABEL[e.stage]}</span>`}</span>
                <span class="num small">${e.amount_egp ? egp(e.amount_egp) : e.in_kind_note ? e.in_kind_note : html`<span class="muted">—</span>`}</span>
              </li>`)}</ul>` : html`<p class="muted">Not on any event yet.${can("head") ? " Use Add to an event above." : ""}</p>`}
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>About them</h2>
            ${s ? (new Date(s.stale_after) < new Date() ? html`<span class="chip grey">Fact sheet old</span>` : html`<span class="chip green">Fact sheet current</span>`) : html`<span class="chip gold">No fact sheet</span>`}</div>
          <div class="panel-body">
            ${s ? html`
              <p class="small muted">Verified by ${ownerName(s.verified_by)} on ${day(s.verified_at)} · ${new Date(s.stale_after) < new Date() ? "Claude researches it again next time it's used" : `current until ${day(s.stale_after)}`}</p>
              ${claims("What they fund", s.sheet.what_they_fund)}
              ${claims("CSR focus", s.sheet.csr_focus)}
              ${claims("Past student / NGO sponsorships", s.sheet.past_student_or_ngo_sponsorships)}
              ${s.sheet.size_signal ? claims("Size", [s.sheet.size_signal]) : ""}
              ${claims("Recent news", s.sheet.recent_news)}
              ${s.sheet.unknowns?.length ? html`<p><strong>Couldn't find</strong></p><ul class="claims">${s.sheet.unknowns.map((t) => html`<li>${t}</li>`)}</ul>` : ""}
              ${sheets.length > 1 ? html`<p class="small muted">${sheets.length - 1} older version(s) kept.</p>` : ""}`
              : html`<p class="muted">No approved fact sheet yet.</p>${factEvent ? html`<button type="button" class="btn btn-secondary" data-action="copy-text" data-text="/fact-sheet ${company.domain} for ${factEvent.slug}">Copy /fact-sheet</button>` : ""}`}
            ${can("admin") ? (factEvent
              ? html`<p class="edit-bar small">${editButton({ kind: "fact_sheet", event_slug: factEvent.slug, domain: company.domain }, `Fact sheet: ${company.name}`, s ? "Edit fact sheet" : "Write a fact sheet")} <span class="muted">(with its angle for ${factEvent.title})</span></p>`
              : html`<p class="small muted">Put it on an event to ${s ? "edit" : "write"} its fact sheet.</p>`) : ""}
          </div>
        </section>

        ${can("head") ? html`
          <details class="panel settings-panel"><summary class="panel-head"><h2>Company settings</h2></summary>
            <div class="panel-body">
              ${can("admin") ? html`
                <div class="grid-form" data-company-edit="${company.domain}">
                  <label>Name <input type="text" data-field="name" value="${company.name}" maxlength="120"></label>
                  <label>Sector <input type="text" data-field="sector" value="${company.sector}" maxlength="80"></label>
                  <div class="row-actions" style="align-self:end"><button type="button" class="btn btn-secondary" data-action="company-rename">Save</button><span data-msg></span></div>
                </div>` : ""}
              <div class="row-actions">
                <label class="inline"><input type="checkbox" data-action="company-sponsored" data-domain="${company.domain}" ${company.previously_sponsored ? new Safe("checked") : ""}> Sponsored us before</label>
                <button type="button" class="btn btn-ghost" data-action="company-archive" data-domain="${company.domain}" data-value="${company.archived ? "false" : "true"}">${company.archived ? "Restore to the companies list" : "Archive company"}</button>
                <span data-msg></span>
              </div>
            </div>
          </details>` : ""}
      </div>
    </div>`;
}

export const handlers = {
  "co-add-open": (el) => {
    const box = app.querySelector(".co-add");
    box.hidden = !box.hidden;
    el.setAttribute("aria-expanded", String(!box.hidden));
  },
  "co-add": async (el) => {
    const box = el.closest("[data-co-add]");
    const slug = box.querySelector('[data-field="event_slug"]').value;
    const r = await call("prospect_add", { event_slug: slug, domain: box.dataset.coAdd, why_fit: box.querySelector('[data-field="why_fit"]').value.trim() });
    flash(box.querySelector("[data-msg]"), true, `${r.message} Opening it…`);
    setTimeout(() => { location.hash = `#event/${encodeURIComponent(slug)}/${encodeURIComponent(box.dataset.coAdd)}`; }, 900);
  },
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
