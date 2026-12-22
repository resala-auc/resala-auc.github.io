import { KIND_LABEL, S, Safe, afterChange, app, call, can, day, driveProblem, filters, flash, html, pageHead, render, set, showDriveProblem } from "../core.js";
import { draftBody } from "../content.js";
import { refreshTabs } from "../shell.js";

/* ---------- Approvals inbox ---------- */
export let inbox = [];
export async function viewInbox() {
  inbox = await call("inbox");
  S.inboxCount = inbox.length;
  if (!inbox.length) return html`${pageHead("Approvals")}<div class="card empty-state"><p>Nothing waiting. Everything Claude saved has been reviewed.</p><a class="btn btn-secondary" href="#events">Go to the events</a></div>`;
  const kinds = [...new Set(inbox.map((d) => d.kind))];
  const events = [...new Set(inbox.map((d) => d.event_title))];
  if (filters.draftEvent !== "all" && !events.includes(filters.draftEvent)) filters.draftEvent = "all";
  if (filters.draftKind !== "all" && !kinds.includes(filters.draftKind)) filters.draftKind = "all";
  if (!inbox.some((d) => d.id === filters.draftSel)) filters.draftSel = inbox[0].id;
  const n = (k, v) => inbox.filter((d) => d[k] === v).length;
  const opt = (value, label, current) => html`<option value="${value}" ${value === current ? new Safe("selected") : ""}>${label}</option>`;
  const chip = (value, label, count) => html`<button type="button" class="fchip" data-action="draft-kind" data-value="${value}" aria-pressed="${filters.draftKind === value}">${label} <span class="n">${count}</span></button>`;
  return html`
    ${pageHead("Approvals", { badge: `${inbox.length} waiting`, sub: "Check the facts and open the sources before approving. Nothing reaches the companies list or the pipeline until a Head approves it." })}
    ${can("head") ? "" : html`<p class="notice">You can read drafts. Only a Head or the President can approve them.</p>`}
    <div class="list-detail approvals">
      <section class="panel">
        <div class="list-tools">
          <div class="fchips" role="group" aria-label="Type">${chip("all", "All", inbox.length)}${kinds.map((k) => chip(k, KIND_LABEL[k] ?? k, n("kind", k)))}</div>
          ${events.length > 1 ? html`<label class="select-label">Event <select data-select="draftEvent">${opt("all", `All events (${inbox.length})`, filters.draftEvent)}${events.map((e) => opt(e, `${e} (${n("event_title", e)})`, filters.draftEvent))}</select></label>` : ""}
        </div>
        ${can("head") ? html`
          <div class="bulk-bar">
            <label class="inline"><input type="checkbox" id="pick-all"> All shown</label>
            <button type="button" class="btn btn-primary btn-sm" data-action="approve-picked" disabled>Approve selected</button>
            <span id="bulk-msg" role="status"></span>
          </div>` : ""}
        <ul class="drows" id="draft-rows">${inbox.map(draftRow)}</ul>
        <p class="empty" id="draft-none" hidden>No drafts match. <button type="button" class="btn-link" data-action="draft-kind" data-value="all">Show all</button></p>
      </section>
      <div class="draft-open" id="draft-list" aria-live="polite">${inbox.map(draftCard)}</div>
    </div>`;
}

const draftTitle = (d) => d.kind === "event_brief" ? d.payload.title : d.company ? d.company : d.event_title;
function draftRow(d) {
  return html`
    <li class="drow ${d.id === filters.draftSel ? "is-selected" : ""}" data-row="${d.id}" data-kind="${d.kind}" data-event="${d.event_title}">
      ${can("head") ? html`<input type="checkbox" data-pick aria-label="Select ${draftTitle(d)}">` : ""}
      <button type="button" class="row-btn" data-action="draft-open" data-id="${d.id}"><span dir="auto">${draftTitle(d)}</span>
        <span class="small muted">${KIND_LABEL[d.kind] ?? d.kind} · ${d.event_title}</span></button>
    </li>`;
}

const visibleRows = () => [...app.querySelectorAll("#draft-rows .drow:not([hidden])")];
const cardFor = (id) => app.querySelector(`#draft-list [data-draft="${CSS.escape(id)}"]`);

/** Shows one draft beside the list, with its place in the list ("Fact sheet · 2 of 7"). */
export function openDraft(id) {
  const rows = visibleRows();
  if (!rows.some((r) => r.dataset.row === id)) id = rows[0]?.dataset.row ?? "";
  filters.draftSel = id;
  for (const r of app.querySelectorAll("#draft-rows .drow")) r.classList.toggle("is-selected", r.dataset.row === id);
  for (const c of app.querySelectorAll("#draft-list [data-draft]")) c.classList.toggle("is-open", c.dataset.draft === id);
  const card = cardFor(id);
  const pos = card?.querySelector("[data-pos]");
  if (pos) pos.textContent = `${KIND_LABEL[card.dataset.kind] ?? card.dataset.kind} · ${rows.findIndex((r) => r.dataset.row === id) + 1} of ${rows.length}`;
}

export function applyDraftFilter() {
  let shown = 0;
  for (const row of app.querySelectorAll("#draft-rows .drow")) {
    row.hidden = (filters.draftEvent !== "all" && row.dataset.event !== filters.draftEvent)
      || (filters.draftKind !== "all" && row.dataset.kind !== filters.draftKind);
    if (row.hidden) { const box = row.querySelector("[data-pick]"); if (box) box.checked = false; } else shown++;
  }
  for (const b of app.querySelectorAll('[data-action="draft-kind"].fchip')) b.setAttribute("aria-pressed", String(b.dataset.value === filters.draftKind));
  const none = document.getElementById("draft-none");
  if (none) none.hidden = shown > 0;
  openDraft(filters.draftSel);
  updatePicked();
}

// The visible drafts that are ticked for approving together.
export const pickedCards = () => visibleRows().filter((r) => r.querySelector("[data-pick]")?.checked).map((r) => cardFor(r.dataset.row)).filter(Boolean);
export function updatePicked() {
  const btn = app.querySelector('[data-action="approve-picked"]');
  if (!btn) return;
  const n = pickedCards().length;
  btn.disabled = n === 0;
  btn.textContent = n ? `Approve ${n}` : "Approve selected";
  const shown = visibleRows().map((r) => r.querySelector("[data-pick]")).filter(Boolean);
  const all = document.getElementById("pick-all");
  if (all) { all.checked = shown.length > 0 && shown.every((b) => b.checked); all.indeterminate = n > 0 && !all.checked; }
}

/** Quick checks shown above a draft: sources linked, contacts sourced, who saved it. */
function checks(d) {
  const text = JSON.stringify(d.payload ?? {});
  const sources = new Set(text.match(/https?:\/\/[^"\s]+/g) ?? []).size;
  const contacts = Array.isArray(d.payload?.public_contacts) ? d.payload.public_contacts : null;
  const items = [
    sources ? ["ok", `${sources} source link${sources === 1 ? "" : "s"}`] : ["warn", "No source links"],
    contacts ? (contacts.every((c) => c.source_url) ? ["ok", "Every contact has where it's published"] : ["warn", "A contact has no source"]) : null,
    ["", `Saved by ${d.created_by} · ${day(d.created_at)}`],
  ].filter(Boolean);
  return html`<ul class="checks">${items.map(([k, t]) => html`<li class="${k}">${k === "ok" ? "✓ " : k === "warn" ? "! " : ""}${t}</li>`)}</ul>`;
}

export function draftCard(d) {
  const title = d.kind === "event_brief" ? d.payload.title : d.company ? `${d.company} (${d.domain})` : d.event_title;
  return html`
    <article class="panel draft ${d.id === filters.draftSel ? "is-open" : ""}" data-draft="${d.id}" data-kind="${d.kind}" data-event="${d.event_title}">
      <div class="panel-head draft-head">
        <div><p class="eyebrow" data-pos>${KIND_LABEL[d.kind] ?? d.kind}</p><h2 dir="auto">${title}</h2><p class="small muted">${d.event_title}</p></div>
        ${can("head") ? html`<div class="row-actions">
          <button type="button" class="btn btn-ghost" data-action="reject-open" aria-expanded="false">Send back…</button>
          <button type="button" class="btn btn-primary" data-action="approve-next" data-id="${d.id}">Approve &amp; next →</button>
        </div>` : ""}
      </div>
      <div class="panel-body">
        ${checks(d)}
        ${can("head") ? html`
          <div class="row-actions reject-box" data-reject-box hidden>
            <input type="text" data-reason placeholder="What should change? Claude reads this to fix it" maxlength="1000" aria-label="What should change">
            <button type="button" class="btn btn-danger" data-action="reject" data-id="${d.id}">Send back to Claude</button>
          </div>` : ""}
        <p class="small" data-msg-line><span data-msg></span></p>
        ${draftBody(d)}
        ${can("head") ? html`
          <div class="draft-foot small">
            ${d.domain && ["fact_sheet", "prospect_angle", "personalized_deck"].includes(d.kind) ? html`<button type="button" class="btn-link danger" data-action="remove-from-event" data-id="${d.id}" data-company="${d.company}" title="No comment needed. Put it back any time from the event page.">Remove ${d.company} from this event</button>` : ""}
            ${d.kind === "personalized_deck" && d.file_url ? "" : html`<details class="advanced"><summary>Advanced: edit the raw data before approving</summary>
              <p class="small muted">Change any text inside the quotes. The server checks the format again when you approve.</p>
              <textarea class="json" data-edit aria-label="Draft data">${JSON.stringify(d.payload, null, 2)}</textarea>
            </details>`}
          </div>` : ""}
      </div>
    </article>`;
}

// What to send to approve one draft: the edits and unticked companies on its card.
export function approveBody(id, card) {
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
export async function approve(id, card) {
  const msg = card.querySelector("[data-msg]");
  let body;
  try { body = approveBody(id, card); } catch (error) { return flash(msg, false, error.message); }
  const r = await call("approve", body);
  afterChange(msg, r.message);
}

// Approves the ticked drafts one after another. A draft that fails stays on
// the page with its reason; the approved ones disappear.
export async function approvePicked(btn) {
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
  openDraft(failed[0]?.dataset.draft ?? filters.draftSel);
  S.inboxCount = app.querySelectorAll("#draft-list [data-draft]").length;
  refreshTabs();
  for (const r of visibleRows()) if (!cardFor(r.dataset.row)) r.remove();
  const head = app.querySelector(".page-head h1 .badge");
  if (head) head.textContent = `${S.inboxCount} waiting`;
  if (!failed.length) {
    flash(msg, true, `Approved ${ok}.`);
    if (problems.length) render().then(() => showDriveProblem(problems.join(" ")));
    else setTimeout(render, 900);
    return;
  }
  if (problems.length) showDriveProblem(problems.join(" "));
  flash(msg, false, `Approved ${ok}. ${failed.length} couldn't be approved: open ${failed.length === 1 ? "it" : "each"} to see why.`);
  btn.disabled = false;
  updatePicked();
}

export async function reject(id, card) {
  const reason = card.querySelector("[data-reason]").value.trim();
  const msg = card.querySelector("[data-msg]");
  if (!reason) return flash(msg, false, "Write why, so it can be fixed.");
  const r = await call("reject", { id, reason });
  afterChange(msg, r.message ?? "Rejected.", 700);
}

export const handlers = {
  approve: (el) => approve(el.dataset.id, el.closest("[data-draft]")),
  "approve-next": (el) => {
    const rows = visibleRows();
    const i = rows.findIndex((r) => r.dataset.row === el.dataset.id);
    const next = rows[i + 1] ?? rows[i - 1];
    filters.draftSel = next?.dataset.row ?? "";
    return approve(el.dataset.id, el.closest("[data-draft]"));
  },
  "draft-open": (el) => { openDraft(el.dataset.id); if (matchMedia("(max-width: 899px)").matches) cardFor(el.dataset.id)?.scrollIntoView({ block: "start" }); },
  "draft-kind": (el) => { filters.draftKind = el.dataset.value; applyDraftFilter(); },
  reject: (el) => reject(el.dataset.id, el.closest("[data-draft]")),
  "approve-picked": (el) => approvePicked(el),
  "remove-from-event": async (el) => {
    // Two clicks, so a slip doesn't drop a company (it can be put back from the pipeline).
    if (el.dataset.sure !== "yes") {
      el.dataset.sure = "yes";
      el.textContent = `Click again to remove ${el.dataset.company}`;
      setTimeout(() => { if (el.isConnected) { el.dataset.sure = ""; el.textContent = `Remove ${el.dataset.company} from this event`; } }, 4000);
      return;
    }
    const r = await call("remove_from_event", { id: el.dataset.id });
    afterChange(el.closest("[data-draft]").querySelector("[data-msg]"), r.message, 1200);
  },
  "reject-open": (el) => {
    const box = el.closest("[data-draft]").querySelector("[data-reject-box]");
    box.hidden = !box.hidden;
    el.setAttribute("aria-expanded", String(!box.hidden));
    if (!box.hidden) box.querySelector("[data-reason]").focus();
  },
};
