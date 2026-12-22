import { DECK_LABEL, DECK_STATES, INTERESTS, INTEREST_CHIP, INTEREST_LABEL, KIND_LABEL, S, STAGES, STAGE_LABEL, Safe, afterChange, app, call, can, day, esc, filters, flash, html, isoDay, ownerName, pageHead, render, safeUrl, set, shortDay } from "../core.js";
import { deckBody, discussion, packagesBody, pitchBody, reach, themeLine } from "../content.js";
import { editButton } from "../edit.js";
import { moneyLine, stageBar, taskRow } from "./work.js";
import { cfSelect } from "../fields.js";

export let pipeline = null;
export const setPipeline = (p) => { pipeline = p; };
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

export async function viewEvent(slug) {
  if (pipeline?.event?.slug !== slug) { filters.pipe = "all"; filters.pipeQ = ""; filters.pipeSel = ""; }
  const [data, work, library] = await Promise.all([
    call("pipeline", { event_slug: slug }),
    can("member") ? call("work", { scope: "team" }).catch(() => null) : null,
    can("head") ? call("library", { include_archived: false }) : [],
  ]);
  pipeline = data;
  const { event, prospects } = pipeline;
  const active = prospects.filter((p) => !p.removed_at);
  const removed = prospects.length - active.length;
  const steps = eventSteps(event, active);
  const onEvent = new Set(active.map((p) => p.domain));
  const stages = Object.fromEntries(STAGES.map((st) => [st, active.filter((p) => p.stage === st).length]));
  const money = { target_egp: event.brief?.ask?.money_egp ?? null, raised_egp: active.filter((p) => p.stage === "won").reduce((n, p) => n + (p.amount_egp ?? 0), 0) };
  eventTasks = work ? Object.values(work.groups).flat().filter((t) => t.event_slug === slug) : [];
  followIds = new Set(eventTasks.filter((t) => t.rule === "follow_up").map((t) => t.key.split(":")[1]));
  const panels = steps.filter((s) => s.panel);
  if (!active.some((p) => p.domain === filters.pipeSel)) filters.pipeSel = active[0]?.domain ?? "";
  const sel = active.find((p) => p.domain === filters.pipeSel);
  const chip = (value, label, n) => html`<button type="button" class="fchip" data-action="pipe-chip" data-value="${value}" aria-pressed="${filters.pipe === value}">${label} <span class="n">${n}</span></button>`;
  return html`
    ${pageHead(event.title, {
      sub: html`<span class="chip">${event.status}</span>${event.archived ? html` <span class="chip grey">archived</span>` : ""} ${event.event_date ? day(event.event_date) : "No date yet"}`,
      actions: html`${panels.map((s) => html`<button type="button" class="btn btn-secondary" data-action="step-panel" data-key="${s.key}" aria-expanded="false">${s.key === "brief" ? "Brief" : s.key === "packages" ? "Packages" : "Pitch"}</button>`)}
        ${can("head") ? html`<button type="button" class="btn btn-ghost" data-action="settings-open" aria-expanded="false" aria-label="Event settings" title="Event settings">⋯</button>` : ""}`,
    })}
    ${panels.map((s) => html`<div class="panel step-panel" data-panel="${s.key}" hidden><div class="panel-body">
      <h2>${s.key === "brief" ? "Approved brief" : s.key === "packages" ? "Approved packages" : "Approved general pitch"}</h2>${stepPanel(s.key, event)}
      ${can("admin") ? html`<p class="edit-bar small">${editButton({ kind: s.key === "brief" ? "event_brief" : s.key === "packages" ? "sponsorship_packages" : "general_pitch", event_slug: event.slug }, `${s.label}: ${event.title}`, `Change the ${s.label.toLowerCase()}`)}</p>` : ""}</div></div>`)}
    ${can("head") ? html`
      <div class="panel settings-box" hidden><div class="panel-body">
        <h2>Event settings</h2>
        <div class="grid-form" data-event="${event.slug}">
          <label>Status <select data-field="status">${["planning", "active", "done"].map((s) => html`<option ${s === event.status ? new Safe("selected") : ""}>${s}</option>`)}</select></label>
          <label>Date <input type="date" data-field="event_date" value="${isoDay(event.event_date)}"></label>
          <label class="inline" style="align-self:end"><input type="checkbox" data-field="archived" ${event.archived ? new Safe("checked") : ""}> Archive this event</label>
          <div style="align-self:end"><button type="button" class="btn btn-secondary" data-action="save-event">Save</button> <span data-msg></span></div>
        </div>
        <p class="small"><button type="button" class="btn-link" data-action="history" data-slug="${event.slug}">Show every draft for this event</button></p>
        <div data-history="${event.slug}"></div>
      </div></div>` : ""}
    <div class="toast" data-toast role="status" aria-live="polite"></div>
    <div class="two-col ev-top">
      <section class="panel">
        <div class="panel-body">
          ${event.brief ? moneyLine(money) : html`<p class="muted">The money bar shows once the brief is approved.</p>`}
          ${stageBar(stages, active.length)}
          <ul class="step-chips" aria-label="Where this event is up to">
            ${steps.filter((s) => !["keen", "won", "sent"].includes(s.key)).map((s) => html`<li>${s.filter
              ? html`<button type="button" class="step-chip ${s.done ? "done" : s.next ? "todo" : ""}" data-action="step-filter" data-value="${s.filter}" title="${s.done ? "" : s.next ?? ""}">${stepText(s)}</button>`
              : html`<span class="step-chip ${s.done ? "done" : s.next ? "todo" : ""}" title="${s.done ? "" : s.next ?? ""}">${stepText(s)}</span>`}</li>`)}
          </ul>
        </div>
      </section>
      ${can("member") ? html`
      <section class="panel">
        <div class="panel-head"><h2>To do for this event</h2><span class="small muted">${eventTasks.length}</span></div>
        ${eventTasks.length ? html`<ul class="tasks tasks-tight">${eventTasks.slice(0, 3).map((t) => taskRow(t, { inEvent: event.title, compact: true }))}</ul>
          ${eventTasks.length > 3 ? html`<p class="small muted task-more">And ${eventTasks.length - 3} more on <a href="#work">My work</a> (Whole team).</p>` : ""}` : html`<div class="panel-body"><p class="muted">Nothing to do for this event right now.</p></div>`}
      </section>` : ""}
    </div>
    <div class="list-detail">
      <section class="panel">
        <div class="panel-head"><h2 id="pipeline">Companies <span class="h-count">${active.length}</span></h2>
          ${can("head") ? html`<button type="button" class="btn btn-secondary" data-action="add-open" aria-expanded="false">+ Add company</button>` : ""}</div>
        ${can("head") ? html`
          <div class="add-box panel-body" hidden>
            <div class="grid-form" data-add-company="${event.slug}">
              <label>Company <input type="text" list="library-list" data-field="domain" placeholder="Type a name or domain" autocomplete="off"></label>
              <datalist id="library-list">${library.filter((c) => !onEvent.has(c.domain)).map((c) => html`<option value="${c.domain}">${c.name}</option>`)}</datalist>
              <label><span>Why they fit <span class="muted">(optional, Claude reads it)</span></span><input type="text" data-field="why_fit" maxlength="800"></label>
              <div style="align-self:end"><button type="button" class="btn btn-primary" data-action="add-company">Add to this event</button> <span data-msg></span></div>
            </div>
            <p class="small muted">After adding, its page lists what's still missing with the Claude command for each. Not in the list? ${can("admin") ? html`Add it on the <a href="#library">Companies</a> page` : "An admin can add it on the Companies page"}, or ask Claude for a prospect list (<code>/prospect-list</code>).</p>
          </div>` : ""}
        ${prospects.length ? html`
          <div class="list-tools">
            <input type="search" id="pipe-search" placeholder="Search company or sector" aria-label="Search companies">
            <div class="fchips" role="group" aria-label="Quick filters">
              ${chip("all", "All", active.length)}
              ${chip("deck_needed", "Needs a deck", active.filter(PIPE_TESTS.deck_needed).length)}
              ${followIds.size ? chip("follow", "Follow up", active.filter(PIPE_TESTS.follow).length) : ""}
              ${stages.won ? chip("stage:won", "Won", stages.won) : ""}
              ${can("member") ? chip("mine", "Mine", active.filter(PIPE_TESTS.mine).length) : ""}
              ${active.some(PIPE_TESTS.missing) ? chip("missing", "Missing something", active.filter(PIPE_TESTS.missing).length) : ""}
              ${removed ? chip("removed", "Removed", removed) : ""}
            </div>
          </div>
          <div class="ptable" role="table" aria-label="Companies on ${event.title}">
            <div class="prow prow-head" role="row"><span role="columnheader">Company</span><span role="columnheader">Stage</span><span role="columnheader">Progress</span><span role="columnheader">Owner</span><span role="columnheader">Last contact</span></div>
            <div id="pipe-rows">${prospects.map(prospectRow)}</div>
          </div>
          <p class="empty" id="pipe-none" hidden>No companies match. <button type="button" class="btn-link" data-action="pipe-reset">Show all</button></p>`
        : html`<div class="panel-body empty-state"><p>No companies yet. Ask Claude for a prospect list${can("head") ? ", or add one by hand" : ""}.</p>
            <button type="button" class="btn btn-secondary" data-action="copy-text" data-text="/prospect-list for ${event.slug}">Copy /prospect-list</button></div>`}
      </section>
      <aside class="panel pipe-detail" id="pipe-detail" aria-live="polite">${sel ? detailPanel(sel) : html`<div class="panel-body"><p class="muted">Pick a company to see it here.</p></div>`}</aside>
    </div>`;
}

let eventTasks = [];
let followIds = new Set();
const stepText = (s) => s.key === "prospects" ? html`${s.done ? "✓ " : ""}${s.value === "None yet" ? "No companies" : `${s.value} companies`}`
  : ["sheets", "decks"].includes(s.key) ? html`${s.done ? "✓ " : ""}${s.label} ${s.value.replace(" of ", "/")}`
  : html`${s.done ? "✓ " : "• "}${s.label}`;

/** How far along a company is, as a share of the way to Won. */
const progress = (p) => p.stage === "won" ? 1 : p.stage === "lost" ? 0 : (STAGES.indexOf(p.stage) + 1) / 5;
const daysSince = (d) => d ? Math.max(0, Math.round((Date.now() - new Date(d)) / 86400000)) : null;

/** The selected company, beside the list: what's next, angle, deck, last update, stage and interest. */
export function detailPanel(p) {
  const task = eventTasks.find((t) => t.key.endsWith(`:${p.id}`));
  const editable = can("head") || p.owner_email === S.me.email;
  const save = `prospect:${p.id}`;
  const full = `#event/${encodeURIComponent(pipeline.event.slug)}/${encodeURIComponent(p.domain)}`;
  const u = p.updates?.[0];
  const sub = [p.deck_sent_on ? `Deck sent ${shortDay(p.deck_sent_on)}` : STAGE_LABEL[p.stage], p.owner_email ? `owner ${ownerName(p.owner_email)}` : "no owner"].join(" · ");
  return html`
    <div class="panel-head"><div><h2 dir="auto">${p.company}</h2><p class="small muted">${sub}</p></div><a class="small" href="${full}">Full page →</a></div>
    <div class="panel-body detail-body">
      ${p.removed_at ? html`<p class="banner banner-grey">Removed ${day(p.removed_at)}${p.removed_reason ? `: ${p.removed_reason}` : ""}.</p>`
        : task ? html`<p class="next-step"><strong>Next:</strong> ${task.title}. ${task.sub.split(" · ")[0]}</p>`
        : p.missing?.length ? html`<p class="next-step"><strong>Next:</strong> missing ${p.missing.map((m) => m.label.toLowerCase()).join(", ")}.</p>` : ""}
      <dl class="detail-dl">
        <dt>Angle</dt><dd dir="auto">${p.angle || html`<span class="muted">Not written yet.</span>`}</dd>
        <dt>Deck</dt><dd>${deckCell(p)}</dd>
        <dt>Last update</dt><dd dir="auto">${u ? html`${shortDay(u.happened_on ?? u.created_at)}: ${u.summary.length > 140 ? `${u.summary.slice(0, 140)}…` : u.summary}` : html`<span class="muted">Nothing logged yet.</span>`}</dd>
      </dl>
      ${p.removed_at ? "" : html`
      <div class="detail-edit">
        <label><span class="field-h">Stage</span>${cfSelect(p.stage, { save, field: "stage", label: "Stage", options: STAGES.map((s) => [s, STAGE_LABEL[s]]), editable })}</label>
        <label><span class="field-h">Interested?</span>${cfSelect(p.interest ?? "unknown", { save, field: "interest", label: "Are they interested?", options: INTERESTS.map((i) => [i, INTEREST_LABEL[i]]), editable })}</label>
      </div>
      ${can("member") ? html`<p class="row-actions"><a class="btn btn-secondary" href="${full}">Log update</a></p>` : ""}`}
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
  missing: (p) => (p.missing?.length ?? 0) > 0,
  deck_needed: (p) => !p.deck_url && p.stage !== "won" && p.stage !== "lost",
  follow: (p) => followIds.has(p.id),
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
    <optgroup label="Research">${opt("missing", "Missing something")}${opt("nosheet", "No fact sheet")}</optgroup>
    ${opt("removed", "Removed from this event")}`;
}

export function applyPipelineFilter() {
  filters.pipeQ = document.getElementById("pipe-search")?.value ?? "";
  const q = filters.pipeQ.trim().toLowerCase();
  const test = pipeTest(filters.pipe);
  const byId = new Map((pipeline?.prospects ?? []).map((p) => [p.id, p]));
  let shown = 0;
  for (const row of app.querySelectorAll("#pipe-rows .prow")) {
    const p = byId.get(row.dataset.prospect);
    row.hidden = !(p && test(p) && (!q || row.dataset.text.includes(q)));
    if (!row.hidden) shown++;
  }
  const none = document.getElementById("pipe-none");
  if (none) none.hidden = shown > 0;
  for (const b of app.querySelectorAll('[data-action="pipe-chip"]')) b.setAttribute("aria-pressed", String(b.dataset.value === filters.pipe));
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

// One company in the list. Clicking it shows it beside the list (on phones: opens its page).
export function prospectRow(p) {
  const n = p.missing?.length ?? 0;
  const late = followIds.has(p.id) ? daysSince(p.last_contact) : null;
  const pct = Math.round(progress(p) * 100);
  return html`
    <div class="prow ${p.removed_at ? "is-removed" : ""} ${p.domain === filters.pipeSel ? "is-selected" : ""}" role="row" data-prospect="${p.id}" data-domain="${p.domain}" data-text="${`${p.company} ${p.sector} ${p.domain}`.toLowerCase()}">
      <span class="p-company" role="cell"><button type="button" class="row-btn" data-action="pipe-select" data-domain="${p.domain}" dir="auto">${p.company}</button>
        <span class="small muted">${[p.sector, p.package_fit].filter(Boolean).join(" · ")}</span></span>
      <span role="cell">${p.removed_at ? html`<span class="chip grey">Removed</span>` : html`<span class="chip stage-${p.stage}">${STAGE_LABEL[p.stage]}</span>`}${late !== null && !p.removed_at ? html` <span class="chip red" title="No reply for ${late} days">${late} d</span>` : ""}${p.proposed_stage && !p.removed_at ? html` <span class="chip gold" title="Claude suggests this from a logged update">→ ${STAGE_LABEL[p.proposed_stage]}?</span>` : ""}${n && !p.removed_at ? html` <span class="chip gold" title="${p.missing.map((m) => m.label).join(", ")}">${n} missing</span>` : ""}</span>
      <span role="cell"><span class="pbar ${p.stage === "won" ? "won" : ""}" role="img" aria-label="${pct}% of the way to won"><i style="width:${pct}%"></i></span></span>
      <span role="cell" class="small ${p.owner_email ? "" : "muted"}">${p.owner_email ? ownerName(p.owner_email) : "No owner"}</span>
      <span role="cell" class="small">${p.last_contact ? shortDay(p.last_contact) : html`<span class="muted">—</span>`}</span>
    </div>`;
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
      if (k === "amount_egp") {
        const n = v.replace(/[,\s]/g, "");
        if (n && !/^\d+$/.test(n)) return flash(msg, false, "Amount: whole Egyptian pounds, numbers only.");
        if (n !== String(p.amount_egp ?? "")) body.amount_egp = n ? Number(n) : null;
        continue;
      }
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
  "pipe-chip": (el) => { filters.pipe = el.dataset.value; applyPipelineFilter(); },
  "pipe-select": (el) => {
    const p = pipeline.prospects.find((x) => x.domain === el.dataset.domain);
    if (!p) return;
    if (matchMedia("(max-width: 899px)").matches) { location.hash = `#event/${encodeURIComponent(pipeline.event.slug)}/${encodeURIComponent(p.domain)}`; return; }
    filters.pipeSel = p.domain;
    for (const r of app.querySelectorAll("#pipe-rows .prow")) r.classList.toggle("is-selected", r.dataset.domain === p.domain);
    set(document.getElementById("pipe-detail"), detailPanel(p));
  },
  "settings-open": (el) => {
    const box = app.querySelector(".settings-box");
    box.hidden = !box.hidden;
    el.setAttribute("aria-expanded", String(!box.hidden));
  },
  "add-open": (el) => {
    const box = app.querySelector(".add-box");
    box.hidden = !box.hidden;
    el.setAttribute("aria-expanded", String(!box.hidden));
    if (!box.hidden) box.querySelector('[data-field="domain"]').focus();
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
    render();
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
    flash(msg, true, `${r.message} Opening its page…`);
    setTimeout(() => { location.hash = `#event/${encodeURIComponent(box.dataset.addCompany)}/${encodeURIComponent(domain.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0])}`; }, 900);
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
