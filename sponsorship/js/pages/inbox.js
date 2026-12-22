import { KIND_LABEL, S, Safe, afterChange, app, call, can, day, driveProblem, filters, flash, html, render, set, showDriveProblem } from "../core.js";
import { draftBody } from "../content.js";
import { refreshTabs } from "../shell.js";

/* ---------- Approvals inbox ---------- */
export let inbox = [];
export async function viewInbox() {
  inbox = await call("inbox");
  S.inboxCount = inbox.length;
  if (!inbox.length) return html`<div class="card"><h2>Approvals</h2><p class="empty">Nothing waiting. Everything Claude saved has been reviewed.<br><a href="#events">Go to the events</a></p></div>`;
  const kinds = [...new Set(inbox.map((d) => d.kind))];
  const events = [...new Set(inbox.map((d) => d.event_title))];
  if (filters.draftEvent !== "all" && !events.includes(filters.draftEvent)) filters.draftEvent = "all";
  if (filters.draftKind !== "all" && !kinds.includes(filters.draftKind)) filters.draftKind = "all";
  const n = (k, v) => inbox.filter((d) => d[k] === v).length;
  const opt = (value, label, current) => html`<option value="${value}" ${value === current ? new Safe("selected") : ""}>${label}</option>`;
  return html`
    <div class="card">
      <h2>Approvals <span class="h-count">${inbox.length} waiting</span></h2>
      <p class="small muted">Check the facts and open the sources before approving: nothing reaches the companies list or the pipeline until a Head approves it.</p>
      ${can("head") ? "" : html`<p class="notice">You can read drafts. Only a Head or the President can approve them.</p>`}
      <div class="toolbar-row">
        <label class="select-label">Event
          <select data-select="draftEvent">${opt("all", `All events (${inbox.length})`, filters.draftEvent)}${events.map((e) => opt(e, `${e} (${n("event_title", e)})`, filters.draftEvent))}</select></label>
        <label class="select-label">Type
          <select data-select="draftKind">${opt("all", "All types", filters.draftKind)}${kinds.map((k) => opt(k, `${KIND_LABEL[k] ?? k} (${n("kind", k)})`, filters.draftKind))}</select></label>
      </div>
      ${can("head") ? html`
        <div class="bulk-bar">
          <label class="inline"><input type="checkbox" id="pick-all"> Select all shown</label>
          <button type="button" class="btn btn-primary" data-action="approve-picked" disabled>Approve selected</button>
          <span id="bulk-msg" role="status"></span>
        </div>` : ""}
      <div id="draft-list">${inbox.map(draftCard)}</div>
      <p class="empty" id="draft-none" hidden>No drafts match.</p>
    </div>`;
}
export function applyDraftFilter() {
  let shown = 0;
  for (const card of app.querySelectorAll("#draft-list [data-draft]")) {
    card.hidden = (filters.draftEvent !== "all" && card.dataset.event !== filters.draftEvent)
      || (filters.draftKind !== "all" && card.dataset.kind !== filters.draftKind);
    if (card.hidden) { const box = card.querySelector("[data-pick]"); if (box) box.checked = false; } else shown++;
  }
  const none = document.getElementById("draft-none");
  if (none) none.hidden = shown > 0;
  updatePicked();
}

// The visible drafts that are ticked for approving together.
export const pickedCards = () => [...app.querySelectorAll("#draft-list [data-draft]:not([hidden])")].filter((c) => c.querySelector("[data-pick]")?.checked);
export function updatePicked() {
  const btn = app.querySelector('[data-action="approve-picked"]');
  if (!btn) return;
  const n = pickedCards().length;
  btn.disabled = n === 0;
  btn.textContent = n ? `Approve ${n} selected` : "Approve selected";
  const shown = [...app.querySelectorAll("#draft-list [data-draft]:not([hidden]) [data-pick]")];
  const all = document.getElementById("pick-all");
  if (all) { all.checked = shown.length > 0 && shown.every((b) => b.checked); all.indeterminate = n > 0 && !all.checked; }
}
export function draftCard(d) {
  const title = d.kind === "event_brief" ? d.payload.title : d.company ? `${d.company} (${d.domain})` : d.event_title;
  return html`
    <article class="draft" data-draft="${d.id}" data-kind="${d.kind}" data-event="${d.event_title}">
      ${can("head") ? html`<label class="pick"><input type="checkbox" data-pick aria-label="Select ${title}"> Select</label>` : ""}
      <span class="chip">${KIND_LABEL[d.kind]}</span> <span class="small muted">${d.event_title} · saved by ${d.created_by} on ${day(d.created_at)}</span>
      <h3>${title}</h3>
      ${draftBody(d)}
      ${can("head") ? html`
        ${d.kind === "personalized_deck" && d.file_url ? "" : html`<details class="small advanced"><summary>Advanced: edit the raw data before approving</summary>
          <p class="small muted">Change any text inside the quotes. The server checks the format again when you approve.</p>
          <textarea class="json" data-edit aria-label="Draft data">${JSON.stringify(d.payload, null, 2)}</textarea>
        </details>`}
        <div class="action-bar">
          <div class="row-actions">
            <button type="button" class="btn btn-primary" data-action="approve" data-id="${d.id}">Approve</button>
            <button type="button" class="btn btn-ghost" data-action="reject-open" aria-expanded="false">Reject…</button>
            ${d.domain && ["fact_sheet", "prospect_angle", "personalized_deck"].includes(d.kind) ? html`<button type="button" class="btn btn-ghost danger" data-action="remove-from-event" data-id="${d.id}" data-company="${d.company}" title="No comment needed. Put it back any time from the pipeline.">Remove from this event</button>` : ""}
            <span data-msg></span>
          </div>
          <div class="row-actions" data-reject-box hidden>
            <input type="text" data-reason placeholder="What should change? Claude reads this to fix it" maxlength="1000" aria-label="Why reject" style="flex:1;min-width:220px">
            <button type="button" class="btn btn-ghost danger" data-action="reject" data-id="${d.id}">Send back to Claude</button>
          </div>
        </div>` : ""}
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
  S.inboxCount = app.querySelectorAll("#draft-list [data-draft]").length;
  refreshTabs();
  const head = app.querySelector(".card h2 .h-count");
  if (head) head.textContent = `${S.inboxCount} waiting`;
  if (!failed.length) {
    flash(msg, true, `Approved ${ok}.`);
    if (problems.length) render().then(() => showDriveProblem(problems.join(" ")));
    else setTimeout(render, 900);
    return;
  }
  if (problems.length) showDriveProblem(problems.join(" "));
  flash(msg, false, `Approved ${ok}. ${failed.length} couldn't be approved: see the message on ${failed.length === 1 ? "it" : "each"} below.`);
  failed[0].scrollIntoView({ behavior: "smooth", block: "start" });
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
  reject: (el) => reject(el.dataset.id, el.closest("[data-draft]")),
  "approve-picked": (el) => approvePicked(el),
  "remove-from-event": async (el) => {
    // Two clicks, so a slip doesn't drop a company (it can be put back from the pipeline).
    if (el.dataset.sure !== "yes") {
      el.dataset.sure = "yes";
      el.textContent = `Click again to remove ${el.dataset.company}`;
      setTimeout(() => { if (el.isConnected) { el.dataset.sure = ""; el.textContent = "Remove from this event"; } }, 4000);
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
