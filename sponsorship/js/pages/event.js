import { DECK_LABEL, DECK_STATES, INTERESTS, INTEREST_CHIP, INTEREST_LABEL, KIND_LABEL, S, STAGES, STAGE_LABEL, Safe, afterChange, app, call, can, day, esc, filters, flash, html, isoDay, ownerName, render, safeUrl, set, shortDay } from "../core.js";
import { deckBody, discussion, packagesBody, pitchBody, reach, themeLine } from "../content.js";
import { editButton } from "../edit.js";

export let pipeline = null;
// Where each event is up to, as steps. A missing step says what to ask Claude.
export function eventSteps(event, prospects) {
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

export function stepPanel(key, event) {
  if (key === "brief") return html`<p><strong>${event.brief.one_liner}</strong></p><p>${event.brief.what_happens}</p>${themeLine(event.brief.theme, "Event design")}`;
  if (key === "packages") return packagesBody(event.packages);
  if (key === "pitch") return pitchBody(event.pitch);
  return "";
}

export async function viewEvent(slug, openDomain) {
  if (pipeline?.event?.slug !== slug) { filters.pipe = "all"; filters.pipeQ = ""; }
  pipeline = await call("pipeline", { event_slug: slug });
  if (openDomain) S.openAfterRender = openDomain;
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

export const deckState = (p) => p.deck_sent_on ? "sent" : p.deck_url ? "ready" : p.deck ? "approved" : p.deck_pending ? "pending" : "none";

// The "Show" list: groups of choices, each with how many companies match. Empty choices are left out.
export const PIPE_TESTS = {
  all: () => true,
  mine: (p) => p.owner_email === S.me.email,
  noowner: (p) => !p.owner_email,
  nosheet: (p) => !p.has_fact_sheet,
  suggested: (p) => Boolean(p.proposed_stage),
};
export function pipeTest(f) {
  if (f === "removed") return (p) => Boolean(p.removed_at);
  const test = pipeTestActive(f);
  return (p) => !p.removed_at && test(p);
}
export function pipeTestActive(f) {
  if (PIPE_TESTS[f]) return PIPE_TESTS[f];
  const [k, v] = f.split(":");
  if (k === "stage") return (p) => p.stage === v;
  if (k === "interest") return (p) => (p.interest ?? "unknown") === v;
  if (k === "deck") return (p) => deckState(p) === v;
  return () => true;
}
export function pipeOptions(prospects) {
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

export function applyPipelineFilter() {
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
export function deckCell(p) {
  const s = deckState(p);
  const open = p.deck_url ? html` <a class="deck-link" href="${safeUrl(p.deck_url)}" target="_blank" rel="noopener noreferrer" aria-label="Open the deck for ${p.company}">Open ↗</a>` : "";
  if (s === "sent") return html`<span class="chip green">Sent ${shortDay(p.deck_sent_on)}</span>${open}`;
  if (s === "ready") return html`<span class="chip">Ready</span>${open}`;
  if (s === "approved") return html`<span class="chip gold">To build</span>`;
  if (s === "pending") return html`<span class="chip grey">Waiting approval</span>`;
  return html`<span class="muted">—</span>`;
}
export const interestChip = (i) => i && i !== "unknown" ? html`<span class="chip ${INTEREST_CHIP[i] ?? ""}">${INTEREST_LABEL[i]}</span>` : html`<span class="muted">—</span>`;

export function prospectRow(p) {
  const mine = p.owner_email === S.me.email;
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

export function deckSection(p, canMake) {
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

export async function saveProspect(id, row, extra = null) {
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

export const handlers = {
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
  claim: (el) => saveProspect(el.dataset.id, el.closest("[data-prospect]"), { owner_email: S.me.email }),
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
  "deck-build": async (el) => {
    const msg = el.closest(".row-actions").querySelector("[data-msg]");
    set(msg, "Making the deck… (up to a minute)");
    const r = await call("deck_build", { id: el.dataset.id, again: el.dataset.again === "true" });
    afterChange(msg, r.message, 1200);
  },
};
