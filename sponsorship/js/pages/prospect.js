// One company on one event (#event/<slug>/<domain>), as in the approved mockup
// (designs/portal-erp-restructure-20261222/r2/variant-3-company.png + edit/E1):
// header with the key facts, ONE to-do bar, the stage bar, then three columns:
// Why them · Timeline (with "What happened?") · Deck and the other events.
// Values you can change are click-to-change (js/fields.js).
import { INTERESTS, INTEREST_LABEL, S, STAGES, STAGE_LABEL, Safe, call, can, day, egp, flash, html, ownerName, pageHead, render, safeUrl } from "../core.js";
import { personForm } from "../people.js";
import { deckBody, discussion, reach } from "../content.js";
import { editButton } from "../edit.js";
import { cf, cfSelect } from "../fields.js";
import { saveProspect, setPipeline } from "./event.js";
import { fixButton } from "./work.js";

function addedLine(p) {
  if (!p.added_via) return "Added earlier";
  const me = p.added_by === S.me.email;
  const who = me ? "you" : p.added_by ? ownerName(p.added_by) : "someone";
  return p.added_via === "manual" ? `Added by hand by ${who} · ${day(p.created_at)}`
    : `From ${me ? "your" : `${who}'s`} prospect list · ${day(p.created_at)}`;
}

export const initials = (name) => {
  const words = String(name).split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0].length <= 3 ? words[0].toUpperCase() : words[0].slice(0, 2).toUpperCase();
  return words.slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
};
const daysAgo = (d) => d ? Math.max(0, Math.round((Date.now() - new Date(d)) / 86400000)) : null;
export const lockIcon = html`<svg class="ico-lock" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 7V5a3.5 3.5 0 0 1 7 0v2h.5a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1zm1.5 0h4V5a2 2 0 0 0-4 0z" fill="currentColor"/></svg>`;

/** What's still missing, each with the exact Claude command and a Copy button. */
export function missingList(p) {
  if (!p.missing?.length) return html`<p class="small ok-line">Nothing missing for this event.</p>`;
  return html`
    <ul class="missing">${p.missing.map((m) => html`
      <li><span class="miss-dot" aria-hidden="true"></span><span class="miss-label">${m.label}</span>
        ${m.command
          ? html`<button type="button" class="btn btn-secondary btn-sm" data-action="copy-text" data-text="${m.command}" title="${m.command}">Copy ask</button>`
          : html`<span class="small muted">${m.key === "why_fit" ? (can("head") ? "Click Why they fit to write it." : "A Head writes it.") : m.key === "contact" ? (can("member") ? "Pick one under Contact." : "The team adds one.") : ""}</span>`}
      </li>`)}</ul>`;
}

/** The stage as arrows: past light, current navy, later grey. Click one to move there. */
function stageBar(p, editable) {
  const at = STAGES.indexOf(p.stage);
  return html`
    <ol class="chevrons" aria-label="Stage">
      ${STAGES.map((s, i) => {
        const cls = s === p.stage ? "now" : s !== "lost" && i < at && p.stage !== "lost" ? "past" : "";
        return html`<li class="${cls}">${editable && s !== p.stage
          ? html`<button type="button" data-action="set-stage" data-id="${p.id}" data-stage="${s}" title="Move to ${STAGE_LABEL[s]}">${STAGE_LABEL[s]}</button>`
          : html`<span ${s === p.stage ? new Safe('aria-current="step"') : ""}>${STAGE_LABEL[s]}</span>`}</li>`;
      })}
    </ol>`;
}

// Who the team talks to there for this event: one of the company's people (kept on the company page).
function contactPicker(p) {
  const picked = p.people.find((x) => x.id === p.person_id);
  return html`
    <select id="pick-person" class="cf-select" data-id="${p.id}" data-current="${picked ? picked.id : ""}" aria-label="Contact person">
      <option value="">${p.people.length ? "Nobody picked yet" : "No one saved at this company yet"}</option>
      ${p.people.map((x) => html`<option value="${x.id}" ${x.id === p.person_id ? new Safe("selected") : ""}>${x.name || x.email || x.phone}${x.role ? ` · ${x.role}` : ""}${x.is_main ? " (main)" : ""}</option>`)}
      <option value="__new">+ Add a new person…</option>
    </select>
    ${picked ? html`<div class="picked small">
        ${picked.email ? html`<a href="mailto:${picked.email}">${picked.email}</a>` : ""}${picked.email && picked.phone ? " · " : ""}${picked.phone ? html`<a href="tel:${picked.phone.replace(/[^\d+]/g, "")}">${picked.phone}</a>` : ""}
        ${picked.email ? html` <button type="button" class="btn-link" data-action="copy-text" data-text="${picked.email}">Copy email</button>` : ""}
      </div>` : ""}
    <div class="person-new" hidden>${personForm({}, { domain: p.domain, prospectId: p.id })}</div>`;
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

function whyThem(p, event) {
  const save = `prospect:${p.id}`;
  const contacts = "people" in p;
  return html`
    <section class="panel">
      <div class="panel-head"><h2>Why them</h2>${can("member") && !p.removed_at ? html`<span class="small muted">click any text to change it</span>` : ""}</div>
      <div class="panel-body field-list">
        <h3 class="field-h">Angle</h3>
        <p dir="auto">${p.angle || html`<span class="muted">Not written yet.</span>`}</p>
        ${can("admin") && !p.removed_at ? html`<p class="edit-bar small">${editButton({ kind: "prospect_angle", event_slug: event.slug, domain: p.domain }, `Angle: ${p.company}`, "Change the angle")}</p>` : ""}
        <h3 class="field-h">Why they fit</h3>
        <p>${cf(p.why_fit, { save, field: "why_fit", kind: "textarea", label: "why they fit", placeholder: "Add why they fit…", editable: can("head") && !p.removed_at })}</p>
        <h3 class="field-h">Fact sheet ${p.has_fact_sheet ? html`<span class="chip green">Current</span>` : ""}</h3>
        <p>${p.has_fact_sheet ? html`<a href="#company/${encodeURIComponent(p.domain)}">Read the fact sheet</a>` : html`<span class="muted">None yet.</span>`}</p>
        ${contacts ? html`
          <p class="lock-line small">${lockIcon} Contacts and notes stay in the portal. Claude never sees them.</p>
          <h3 class="field-h">Contact ${lockIcon}</h3>
          ${p.removed_at ? html`<p>${p.people.find((x) => x.id === p.person_id)?.name ?? "—"}</p>` : contactPicker(p)}
          <span data-save-msg></span>
          <h3 class="field-h">Notes ${lockIcon}</h3>
          <p>${cf(p.notes, { save, field: "notes", kind: "textarea", label: "notes", placeholder: "Add a note…", editable: can("member") && !p.removed_at })}</p>` : ""}
        ${reach(p.public_contacts)}
        <h3 class="field-h">Still missing</h3>
        ${missingList(p)}
        ${can("admin") && !p.removed_at ? html`<p class="edit-bar small">${editButton({ kind: "fact_sheet", event_slug: event.slug, domain: p.domain }, `Fact sheet: ${p.company}`, p.has_fact_sheet ? "Change the fact sheet" : "Write a fact sheet")}</p>` : ""}
        <p class="small muted">${addedLine(p)}${contacts ? html` · <a href="#company/${encodeURIComponent(p.domain)}">Everyone at ${p.company}</a>` : ""}</p>
      </div>
    </section>`;
}

function timeline(p, event, tasks) {
  const follow = tasks.find((t) => t.rule === "follow_up" || t.rule === "next_step");
  const canNote = can("member") && !p.removed_at;
  return html`
    <section class="panel timeline-panel">
      <div class="panel-head"><h2>Timeline</h2>
        ${p.updates.length ? html`<div class="fchips" role="group" aria-label="Show">
          <button type="button" class="fchip" data-action="tl-filter" data-value="all" aria-pressed="true">All</button>
          <button type="button" class="fchip" data-action="tl-filter" data-value="team" aria-pressed="false">Team notes</button>
          <button type="button" class="fchip" data-action="tl-filter" data-value="claude" aria-pressed="false">From Claude</button>
        </div>` : ""}</div>
      <div class="panel-body">
        ${canNote ? html`
          <div class="note-box" data-note="${p.id}">
            <textarea id="note-text" rows="2" maxlength="5000" placeholder="What happened? Paste a chat or write a note…" aria-label="What happened?"></textarea>
            <button type="button" class="btn btn-secondary" data-action="note-add" data-id="${p.id}">Add</button>
          </div>
          <p class="small muted note-hint">${lockIcon} Stays in the portal. To let Claude suggest the next stage, tell it instead:
            <button type="button" class="btn-link" data-action="copy-text" data-text="/log-update ${p.domain} for ${event.slug}">Copy /log-update</button> <span data-msg></span></p>` : ""}
        <ol class="tl">
          ${follow ? html`<li class="tl-reminder"><span class="tl-meta">Today · reminder</span><p><strong>${follow.title}.</strong> ${follow.sub.split(" · ")[0]}</p></li>` : ""}
          ${p.updates.map((u) => html`<li data-tl="${u.private ? "team" : "claude"}">
            <span class="tl-meta">${day(u.happened_on ?? u.created_at)} · ${ownerName(u.author_email)}${u.private ? " · note" : " · via Claude"}</span>
            <p dir="auto">${u.summary}</p>${discussion(u.details)}
            ${u.next_step ? html`<p class="small"><strong>Next:</strong> ${u.next_step}${u.next_step_date ? ` by ${day(u.next_step_date)}` : ""}</p>` : ""}</li>`)}
          ${p.updates.length || follow ? "" : html`<li class="tl-empty"><p class="muted">Nothing logged yet.${canNote ? " Write what happened above, or tell Claude (/log-update)." : ""}</p></li>`}
        </ol>
      </div>
    </section>`;
}

function deckCard(p, event, editable) {
  const status = p.deck_sent_on ? html`<span class="chip green">Sent</span>` : p.deck ? html`<span class="chip green">Approved</span>` : p.deck_pending ? html`<span class="chip gold">Waiting approval</span>` : "";
  const slides = p.deck?.slides?.length;
  const ask = `/personalized-deck ${p.domain} for ${event.slug}`;
  return html`
    <section class="panel">
      <div class="panel-head"><h2>Deck</h2>${status}</div>
      <div class="panel-body">
        ${p.deck ? html`
          <div class="deck-thumb"><span>${p.company} × ${event.title}${slides ? ` · ${slides} slides` : ""}</span></div>
          <div class="row-actions">
            ${p.deck_url ? html`<a class="btn btn-secondary" href="${safeUrl(p.deck_url)}" target="_blank" rel="noopener noreferrer">Open ↗</a>` : html`<span class="small muted">Approved; no file yet.</span>`}
            ${can("admin") && !p.removed_at ? editButton({ kind: "personalized_deck", event_slug: event.slug, domain: p.domain }, `Deck: ${p.company}`, "Change it") : ""}
          </div>
          ${p.deck_pending ? html`<p class="small">A newer version is waiting. <a href="#inbox">Open Approvals</a></p>` : ""}
          <p class="small"><span class="muted">Sent on</span> ${cf(p.deck_sent_on, { save: `prospect:${p.id}`, field: "deck_sent_on", kind: "date", label: "the day the deck was sent", placeholder: "Not sent yet", editable: editable && !p.removed_at })}</p>
          <details class="small"><summary>What the deck says</summary>${deckBody(p.deck)}</details>
          ${editable && !p.removed_at ? html`<p class="small row-actions"><button type="button" class="btn-link" data-action="deck-build" data-id="${p.id}" ${p.deck_url ? new Safe('data-again="true"') : ""}>${p.deck_url ? "Replace with a plain Google Slides version" : "Make a quick plain Google Slides version"}</button> <span data-msg></span></p>` : ""}`
        : html`
          <p class="muted">${p.deck_pending ? html`A draft is waiting for a Head. <a href="#inbox">Open Approvals</a>` : "No deck yet."}</p>
          ${p.deck_pending ? "" : html`<button type="button" class="btn btn-secondary btn-sm" data-action="copy-text" data-text="${ask}" title="${ask}">Copy /personalized-deck</button>`}`}
      </div>
    </section>`;
}

function alsoIn(p) {
  if (!p.also_in?.length) return "";
  return html`
    <section class="panel">
      <div class="panel-head"><h2>Also in</h2></div>
      <ul class="also-in">${p.also_in.map((e) => html`<li><a href="#event/${encodeURIComponent(e.slug)}/${encodeURIComponent(p.domain)}">${e.title}</a><span class="chip stage-${e.stage}">${STAGE_LABEL[e.stage]}</span></li>`)}</ul>
    </section>`;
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
  const live = !p.removed_at;
  const save = `prospect:${p.id}`;
  const tasks = work ? Object.values(work.groups).flat().filter((t) => t.key.endsWith(`:${p.id}`)) : [];
  const top = tasks[0];
  const evLink = html`<a href="#event/${encodeURIComponent(event.slug)}">${event.title}</a>`;
  const ago = daysAgo(p.last_contact);
  return html`
    <div class="prospect-page" data-prospect="${p.id}" data-domain="${p.domain}">
    <div class="rec-head">
      <span class="logo-badge" aria-hidden="true">${initials(p.company)}</span>
      ${pageHead(p.company, {
        sub: html`${p.domain}${p.sector ? ` · ${p.sector}` : ""} · in ${evLink}`,
        actions: html`
          ${can("member") && live ? html`<button type="button" class="btn btn-secondary" data-action="focus-note">Log update</button>` : ""}
          ${p.deck_url ? html`<a class="btn btn-secondary" href="${safeUrl(p.deck_url)}" target="_blank" rel="noopener noreferrer">Open deck ↗</a>` : ""}
          ${editable && live && p.stage !== "won" ? html`<button type="button" class="btn btn-primary" data-action="set-stage" data-id="${p.id}" data-stage="won">Mark won</button>` : ""}
          ${can("head") && live ? html`<button type="button" class="btn btn-ghost" data-action="remove-ask" aria-expanded="false" aria-label="More: remove from this event" title="Remove from this event">⋯</button>` : ""}`,
      })}
    </div>
    <dl class="meta-row">
      <div><dt>Owner</dt><dd>${cf(p.owner_email ?? "", { save, field: "owner_email", kind: "email", label: "owner (their email)", placeholder: "No owner", display: p.owner_email ? ownerName(p.owner_email) : "", editable: can("head") && live })}
        ${!p.owner_email && !can("head") && can("member") && live ? html` <button type="button" class="btn-link" data-action="claim" data-id="${p.id}">I'll own it</button>` : ""}</dd></div>
      <div><dt>Interest</dt><dd>${cfSelect(p.interest ?? "unknown", { save, field: "interest", label: "Are they interested?", options: INTERESTS.map((i) => [i, INTEREST_LABEL[i]]), editable: editable && live })}</dd></div>
      <div><dt>Package</dt><dd>${p.package_fit ? html`${p.package_fit} · ` : ""}${cf(p.amount_egp ?? "", { save, field: "amount_egp", kind: "number", label: "money agreed in EGP", placeholder: "Add EGP", display: p.amount_egp ? egp(p.amount_egp) : "", editable: editable && live })}</dd></div>
      <div><dt>In kind</dt><dd>${cf(p.in_kind_note, { save, field: "in_kind_note", label: "in-kind support", placeholder: "Add", editable: editable && live })}</dd></div>
      <div><dt>Last contact</dt><dd>${cf(p.last_contact, { save, field: "last_contact", kind: "date", label: "last contact", placeholder: "Not yet", editable: can("member") && "people" in p && live })}${ago !== null ? html` <span class="muted">(${ago === 0 ? "today" : `${ago} days ago`})</span>` : ""}</dd></div>
      ${p.fit_score ? html`<div><dt>Fit</dt><dd>${p.fit_score} / 5</dd></div>` : ""}
    </dl>
    <div class="remove-box panel" hidden><div class="panel-body">
      <label>Why remove ${p.company} from ${event.title}? <span class="muted">(optional, the team sees it)</span>
        <input type="text" data-remove-reason maxlength="500" placeholder="e.g. Not a fit this year, they asked us not to contact them"></label>
      <p class="small muted">It leaves the event and Claude stops seeing it. Its updates and deck are kept; you can put it back any time.</p>
      <div class="row-actions">
        <button type="button" class="btn btn-danger" data-action="remove-prospect" data-id="${p.id}">Remove ${p.company}</button>
        <button type="button" class="btn btn-ghost" data-action="remove-ask">Cancel</button>
        <span data-msg></span>
      </div></div></div>
    ${p.removed_at ? html`
      <div class="banner banner-grey row-actions">
        <span>Removed from this event by ${ownerName(p.removed_by ?? "")} on ${day(p.removed_at)}${p.removed_reason ? html`: ${p.removed_reason}` : ""}. Claude doesn't see it, and new prospect lists keep it off.</span>
        ${can("head") ? html`<button type="button" class="btn btn-primary" data-action="restore-prospect" data-id="${p.id}">Put it back</button>` : ""}
        <span data-msg></span>
      </div>` : top ? html`
      <div class="todo-line ${top.rule === "follow_up" ? "urgent" : ""}" data-task="${top.key}" data-cause="${top.cause}">
        <p><strong>! To do:</strong> ${top.title}. <span>${top.sub.split(" · ")[0]}</span>${tasks.length > 1 ? html` <span class="small muted">(+${tasks.length - 1} more on <a href="#work">My work</a>)</span>` : ""}</p>
        <span class="task-actions">${fixButton(top)}
          <button type="button" class="btn btn-ghost btn-sm" data-action="task-done" title="Done: hide it until something changes">Done</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="task-snooze" title="Hide it for 3 days">Snooze</button></span>
      </div>` : ""}
    <div class="toast" data-toast role="status" aria-live="polite"></div>
    ${p.proposed_stage && editable && live ? html`
      <div class="suggest row-actions">
        <span>Claude suggests moving this to <strong>${STAGE_LABEL[p.proposed_stage]}</strong>, from a logged update.</span>
        <button type="button" class="btn btn-primary" data-action="accept-stage" data-id="${p.id}">Move to ${STAGE_LABEL[p.proposed_stage]}</button>
        <button type="button" class="btn btn-ghost" data-action="dismiss-stage" data-id="${p.id}">Keep ${STAGE_LABEL[p.stage]}</button>
        <span data-msg></span>
      </div>` : ""}
    ${live ? stageBar(p, editable) : ""}
    <div class="three-col rec-cols">
      ${whyThem(p, event)}
      ${timeline(p, event, tasks)}
      <div class="col-stack">${deckCard(p, event, editable)}${alsoIn(p)}</div>
    </div>
    </div>`;
}

export const handlers = {
  "set-stage": (el) => saveProspect(el.dataset.id, el.closest("[data-prospect]"), { stage: el.dataset.stage }),
  "focus-note": () => { const t = document.getElementById("note-text"); t?.scrollIntoView({ block: "center" }); t?.focus(); },
  "note-add": async (el) => {
    const box = el.closest("[data-note]");
    const text = box.querySelector("textarea").value.trim();
    const msg = el.closest(".panel-body").querySelector(".note-hint [data-msg]");
    if (!text) { flash(msg, false, "Write what happened first."); box.querySelector("textarea").focus(); return; }
    await call("note_add", { id: el.dataset.id, text });
    render();
  },
  "tl-filter": (el) => {
    for (const b of el.parentElement.querySelectorAll(".fchip")) b.setAttribute("aria-pressed", String(b === el));
    for (const li of el.closest(".panel").querySelectorAll("[data-tl]")) li.hidden = el.dataset.value !== "all" && li.dataset.tl !== el.dataset.value;
  },
};
