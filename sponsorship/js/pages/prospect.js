// One company on one event (#event/<slug>/<domain>): what to do next, the
// stage bar, why them (with what's still missing and the Claude command for
// each), tracking fields, the timeline of updates, and the deck.
import { INTERESTS, INTEREST_LABEL, S, STAGES, STAGE_LABEL, Safe, call, can, day, egp, flash, html, isoDay, ownerName, pageHead, render, safeUrl } from "../core.js";
import { personForm } from "../people.js";
import { discussion, reach } from "../content.js";
import { editButton } from "../edit.js";
import { deckSection, interestChip, saveProspect, setPipeline } from "./event.js";
import { taskRow } from "./work.js";

function addedLine(p) {
  if (!p.added_via) return "Added earlier";
  const me = p.added_by === S.me.email;
  const who = me ? "you" : p.added_by ? ownerName(p.added_by) : "someone";
  return p.added_via === "manual" ? `Added by hand by ${who} · ${day(p.created_at)}`
    : `From ${me ? "your" : `${who}'s`} prospect list · ${day(p.created_at)}`;
}

/** What's still missing, each with the exact Claude command and a Copy button. */
export function missingList(p) {
  if (!p.missing?.length) return html`<p class="small ok-line">Nothing missing for this event.</p>`;
  return html`
    <ul class="missing">${p.missing.map((m) => html`
      <li><span class="miss-dot" aria-hidden="true"></span><span class="miss-label">${m.label}</span>
        ${m.command
          ? html`<code>${m.command}</code><button type="button" class="btn btn-secondary btn-sm" data-action="copy-text" data-text="${m.command}">Copy</button>`
          : html`<span class="small muted">${m.key === "why_fit" ? (can("head") ? "Write it under Track." : "A Head writes it.") : m.key === "contact" ? (can("member") ? "Pick or add one under Track." : "The team adds one.") : ""}</span>`}
      </li>`)}</ul>`;
}

function stageBar(p, editable) {
  const at = STAGES.indexOf(p.stage);
  return html`
    <ol class="stagebar" aria-label="Stage">
      ${STAGES.map((s, i) => {
        const cls = s === p.stage ? "now" : s !== "lost" && i < at && p.stage !== "lost" ? "past" : "";
        return html`<li class="${cls} st-${s}">${editable && s !== p.stage
          ? html`<button type="button" data-action="set-stage" data-id="${p.id}" data-stage="${s}">${STAGE_LABEL[s]}</button>`
          : html`<span ${s === p.stage ? new Safe('aria-current="step"') : ""}>${STAGE_LABEL[s]}</span>`}</li>`;
      })}
    </ol>`;
}

// Who the team talks to there for this event: one of the company's people (kept on the company page).
function contactPicker(p) {
  const picked = p.people.find((x) => x.id === p.person_id);
  return html`
    <label>Contact person
      <select id="pick-person" data-id="${p.id}" data-current="${picked ? picked.id : ""}">
        <option value="">${p.people.length ? "Nobody picked yet" : "No one saved at this company yet"}</option>
        ${p.people.map((x) => html`<option value="${x.id}" ${x.id === p.person_id ? new Safe("selected") : ""}>${x.name || x.email || x.phone}${x.role ? ` · ${x.role}` : ""}${x.is_main ? " (main contact)" : ""}</option>`)}
        <option value="__new">+ Add a new person…</option>
      </select></label>
    ${picked ? html`<div class="picked small">
        ${picked.email ? html`<a href="mailto:${picked.email}">${picked.email}</a>` : ""}${picked.email && picked.phone ? " · " : ""}${picked.phone ? html`<a href="tel:${picked.phone.replace(/[^\d+]/g, "")}">${picked.phone}</a>` : ""}
        ${picked.email ? html` <button type="button" class="btn btn-secondary btn-sm" data-action="copy-text" data-text="${picked.email}">Copy email</button>` : ""}
      </div>` : ""}
    <div class="person-new" hidden>${personForm({}, { domain: p.domain, prospectId: p.id })}</div>
    <p class="small muted"><a href="#company/${encodeURIComponent(p.domain)}">Everyone at ${p.company}</a></p>`;
}

/** The contact picker changed: save the pick, or open the new-person form. */
export async function pickPersonChanged(select) {
  const box = select.closest("[data-prospect]").querySelector(".person-new");
  if (select.value === "__new") {
    box.hidden = false;
    box.querySelector('[data-pf="name"]').focus();
    return;
  }
  box.hidden = true;
  const msg = select.closest("[data-prospect]").querySelector("[data-save-msg]");
  try {
    await call("prospect_update", { id: select.dataset.id, person_id: select.value || null });
    flash(msg, true, "Saved.");
    setTimeout(render, 500);
  } catch (error) {
    select.value = select.dataset.current ?? "";
    flash(msg, false, error.message);
  }
}

function trackForm(p, editable) {
  const contacts = "people" in p;
  if (!can("member")) return html`<p class="small muted">Owner: ${p.owner_email ? ownerName(p.owner_email) : "none"}</p>`;
  return html`
    <div class="grid-form one-col">
      ${editable ? html`
        <label>Are they interested? <select data-field="interest">${INTERESTS.map((i) => html`<option value="${i}" ${i === (p.interest ?? "unknown") ? new Safe("selected") : ""}>${INTEREST_LABEL[i]}</option>`)}</select></label>
        <label>Money agreed (EGP) <span class="small muted">(fills the event's progress once won)</span>
          <input type="text" inputmode="numeric" data-field="amount_egp" value="${p.amount_egp ?? ""}" placeholder="e.g. 250000"></label>
        <label>In kind <span class="small muted">(goods or services instead of money)</span>
          <input type="text" data-field="in_kind_note" value="${p.in_kind_note ?? ""}" maxlength="500" placeholder="e.g. 500 bags of rice"></label>
        <label>Deck sent on <span class="small muted">(fills in when the stage becomes Deck sent)</span><input type="date" data-field="deck_sent_on" value="${isoDay(p.deck_sent_on)}"></label>`
        : html`<p class="small muted">The owner or a Head changes the stage, interest and money.</p>`}
      ${can("head") ? html`
        <label>Owner <input type="email" data-field="owner_email" value="${p.owner_email ?? ""}" placeholder="name@aucegypt.edu"></label>
        <label>Why they fit <span class="small muted">(Claude reads this)</span><textarea data-field="why_fit" rows="2" maxlength="800">${p.why_fit ?? ""}</textarea></label>` : ""}
      ${contacts ? html`
        <p class="small muted lock">The contact person and notes stay in the portal. Claude never sees them.</p>
        ${contactPicker(p)}
        <label>Last contact <input type="date" data-field="last_contact" value="${isoDay(p.last_contact)}"></label>
        <label>Notes <textarea data-field="notes" rows="3" maxlength="5000">${p.notes}</textarea></label>` : ""}
    </div>
    <div class="row-actions">
      <button type="button" class="btn btn-primary" data-action="save-prospect" data-id="${p.id}">Save changes</button>
      ${!p.owner_email && !can("head") ? html`<button type="button" class="btn btn-secondary" data-action="claim" data-id="${p.id}">I'll own this one</button>` : ""}
      <span data-msg data-save-msg></span>
    </div>
    ${can("head") && !p.removed_at ? html`
      <div class="row-actions"><button type="button" class="btn btn-ghost danger" data-action="remove-ask" aria-expanded="false">Remove from this event…</button></div>
      <div class="remove-box" hidden>
        <label>Why remove ${p.company}? <span class="muted">(optional, the team sees it)</span>
          <input type="text" data-remove-reason maxlength="500" placeholder="e.g. Not a fit this year, they asked us not to contact them"></label>
        <p class="small muted">It leaves the event and Claude stops seeing it. Its updates and deck are kept; you can put it back any time.</p>
        <div class="row-actions">
          <button type="button" class="btn btn-danger" data-action="remove-prospect" data-id="${p.id}">Remove ${p.company}</button>
          <button type="button" class="btn btn-ghost" data-action="remove-ask">Cancel</button>
          <span data-msg></span>
        </div>
      </div>` : ""}`;
}

export async function viewProspect(slug, domain) {
  const [data, work] = await Promise.all([
    call("pipeline", { event_slug: slug }),
    can("member") ? call("work", { scope: "team" }).catch(() => null) : null,
  ]);
  setPipeline(data);
  const { event } = data;
  const p = data.prospects.find((x) => x.domain === domain);
  if (!p) throw new Error(`${domain} isn't on ${event.title}. It may have been taken off: see the event's company list (Removed).`);
  const editable = can("head") || p.owner_email === S.me.email;
  const tasks = work ? Object.values(work.groups).flat().filter((t) => t.key.endsWith(`:${p.id}`)) : [];
  const evLink = html`<a href="#event/${encodeURIComponent(event.slug)}">${event.title}</a>`;
  const money = p.amount_egp || p.in_kind_note ? html`${p.amount_egp ? egp(p.amount_egp) : ""}${p.amount_egp && p.in_kind_note ? " + " : ""}${p.in_kind_note ? html`<span dir="auto">${p.in_kind_note}</span>` : ""}` : "—";
  return html`
    <div class="p-body prospect-page" data-prospect="${p.id}" data-domain="${p.domain}">
    ${pageHead(p.company, {
      sub: html`${p.domain}${p.sector ? ` · ${p.sector}` : ""} · in ${evLink}`,
      actions: html`
        ${p.deck_url ? html`<a class="btn btn-secondary" href="${safeUrl(p.deck_url)}" target="_blank" rel="noopener noreferrer">Open deck ↗</a>` : ""}
        ${editable && !p.removed_at && p.stage !== "won" ? html`<button type="button" class="btn btn-primary" data-action="set-stage" data-id="${p.id}" data-stage="won">Mark won</button>` : ""}`,
    })}
    <dl class="meta-row">
      <div><dt>Owner</dt><dd>${p.owner_email ? ownerName(p.owner_email) : html`<span class="muted">No owner</span>`}</dd></div>
      <div><dt>Interest</dt><dd>${interestChip(p.interest)}</dd></div>
      <div><dt>Money</dt><dd class="num">${money}</dd></div>
      <div><dt>Last contact</dt><dd>${p.last_contact ? day(p.last_contact) : "—"}</dd></div>
      ${p.fit_score ? html`<div><dt>Fit</dt><dd>${p.fit_score} / 5</dd></div>` : ""}
      <div><dt>Added</dt><dd class="small">${addedLine(p)}</dd></div>
    </dl>
    ${p.removed_at ? html`
      <div class="banner banner-grey row-actions">
        <span>Removed from this event by ${ownerName(p.removed_by ?? "")} on ${day(p.removed_at)}${p.removed_reason ? html`: ${p.removed_reason}` : ""}. Claude doesn't see it, and new prospect lists keep it off.</span>
        ${can("head") ? html`<button type="button" class="btn btn-primary" data-action="restore-prospect" data-id="${p.id}">Put it back</button>` : ""}
        <span data-msg></span>
      </div>` : tasks.length ? html`<ul class="tasks todo-bar" aria-label="To do for ${p.company}">${tasks.map((t) => taskRow(t, { inEvent: event.title }))}</ul>` : ""}
    <div class="toast" data-toast role="status" aria-live="polite"></div>
    ${p.proposed_stage && editable && !p.removed_at ? html`
      <div class="suggest row-actions">
        <span>Claude suggests moving this to <strong>${STAGE_LABEL[p.proposed_stage]}</strong>, from a logged update.</span>
        <button type="button" class="btn btn-primary" data-action="accept-stage" data-id="${p.id}">Move to ${STAGE_LABEL[p.proposed_stage]}</button>
        <button type="button" class="btn btn-ghost" data-action="dismiss-stage" data-id="${p.id}">Keep ${STAGE_LABEL[p.stage]}</button>
        <span data-msg></span>
      </div>` : ""}
    ${p.removed_at ? "" : stageBar(p, editable)}
    <div class="three-col">
      <section class="panel">
        <div class="panel-head"><h2>Why them</h2></div>
        <div class="panel-body">
          <h3 class="field-h">Angle</h3><p dir="auto">${p.angle || html`<span class="muted">Not written yet.</span>`}</p>
          <h3 class="field-h">Why they fit</h3><p dir="auto">${p.why_fit || html`<span class="muted">Not written yet.</span>`}</p>
          <h3 class="field-h">Fact sheet</h3>
          <p>${p.has_fact_sheet ? html`<a href="#company/${encodeURIComponent(p.domain)}">Read the fact sheet</a>` : html`<span class="muted">None yet.</span>`}</p>
          ${reach(p.public_contacts)}
          <h3 class="field-h">Still missing</h3>
          ${missingList(p)}
          ${can("admin") && !p.removed_at ? html`<p class="edit-bar small">${editButton({ kind: "prospect_angle", event_slug: event.slug, domain: p.domain }, `Angle: ${p.company}`, "Edit angle")}${editButton({ kind: "fact_sheet", event_slug: event.slug, domain: p.domain }, `Fact sheet: ${p.company}`, p.has_fact_sheet ? "Edit fact sheet" : "Write a fact sheet")}</p>` : ""}
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Timeline</h2>
          <button type="button" class="btn btn-secondary btn-sm" data-action="copy-text" data-text="/log-update ${p.domain} for ${event.slug}">Copy /log-update</button></div>
        <div class="panel-body">
          ${p.updates.length ? html`<ol class="timeline">${p.updates.map((u) => html`<li>
            <span class="small muted">${day(u.happened_on ?? u.created_at)} · ${ownerName(u.author_email)}</span>
            <p dir="auto">${u.summary}</p>${discussion(u.details)}
            ${u.next_step ? html`<p class="small"><strong>Next:</strong> ${u.next_step}${u.next_step_date ? ` by ${day(u.next_step_date)}` : ""}</p>` : ""}</li>`)}</ol>`
            : html`<p class="muted">Nothing logged yet. Tell Claude what happened (<code>/log-update</code>).</p>`}
        </div>
      </section>
      <div class="col-stack">
        <section class="panel"><div class="panel-head"><h2>Track</h2></div><div class="panel-body">${trackForm(p, editable)}</div></section>
        <section class="panel"><div class="panel-head"><h2>Deck</h2></div><div class="panel-body">${deckSection(p, editable)}</div></section>
      </div>
    </div>
    </div>`;
}

export const handlers = {
  "set-stage": (el) => saveProspect(el.dataset.id, el.closest("[data-prospect]"), { stage: el.dataset.stage }),
};
