// My work: the home page. What needs you (overdue, today, this week), then
// each active event's progress. To-dos are worked out by the server from the
// data (lib/todos.ts); Done and Snooze are the only things saved.
import { S, app, call, can, egp, html, pageHead, render, set } from "../core.js";

export let work = null;
let scope = "mine";

const RULE_ICON = { approve: "✓", follow_up: "!", next_step: "→", send_deck: "↗", no_owner: "+", research: "?", event_step: "✎" };
const GROUP_LABEL = { overdue: "Overdue", today: "Today", week: "This week" };

/** The button that fixes a to-do: Review in Approvals, Copy a Claude command, or Open the company. */
export function fixButton(t) {
  if (t.rule === "approve") return html`<a class="btn btn-primary btn-sm" href="#inbox">Review</a>`;
  if (t.rule === "send_deck") return html`<button type="button" class="btn btn-secondary btn-sm" data-action="task-mark-sent" data-id="${t.key.split(":")[1]}">Mark sent</button>`;
  const label = t.rule === "follow_up" || t.rule === "next_step" ? "Log update" : "Copy ask";
  if (t.command) return html`<button type="button" class="btn btn-secondary btn-sm" data-action="copy-text" data-text="${t.command}" title="Copies the Claude command: ${t.command}">${label}</button>`;
  return html`<a class="btn btn-secondary btn-sm" href="${t.href}">Open</a>`;
}

export function taskRow(t, { inEvent = "" } = {}) {
  const sub = inEvent && t.sub.endsWith(` · ${inEvent}`) ? t.sub.slice(0, -(inEvent.length + 3)) : t.sub;
  return html`
    <li class="task task-${t.rule}" data-task="${t.key}" data-cause="${t.cause}">
      <span class="task-ico" aria-hidden="true">${RULE_ICON[t.rule] ?? "•"}</span>
      <span class="task-text">
        <a class="task-title" href="${t.href}" dir="auto">${t.title}</a>
        <span class="task-sub" dir="auto">${sub}</span>
      </span>
      <span class="task-actions">
        ${fixButton(t)}
        <button type="button" class="btn btn-ghost btn-sm" data-action="task-done" title="Done: hide it until something changes">Done</button>
        <button type="button" class="btn btn-ghost btn-sm" data-action="task-snooze" title="Hide it for 3 days">Snooze</button>
      </span>
    </li>`;
}

export function taskGroups(groups, more = {}) {
  return html`${Object.entries(GROUP_LABEL).map(([k, label]) => groups[k]?.length ? html`
    <h3 class="task-group ${k === "overdue" ? "overdue" : ""}">${label}</h3>
    <ul class="tasks">${groups[k].map(taskRow)}</ul>
    ${more[k] ? html`<p class="small muted task-more">And ${more[k]} more. They show here as you clear these.</p>` : ""}` : "")}`;
}

/** Stage bar + legend. Won green, deck sent navy, talking sky, the rest track (DESIGN.md "Money bars"). */
export function stageBar(stages, total) {
  if (!total) return html`<p class="small muted">No companies yet.</p>`;
  const talking = (stages.contacted ?? 0) + (stages.in_discussion ?? 0);
  const parts = [["won", stages.won ?? 0, "won"], ["sent", stages.deck_sent ?? 0, "deck sent"], ["talk", talking, "talking"]];
  const notYet = stages.approved ?? 0;
  return html`
    <div class="sbar" role="img" aria-label="${parts.map(([, n, l]) => `${n} ${l}`).join(", ")}, ${notYet} not contacted">
      ${parts.map(([cls, n]) => n ? html`<span class="sbar-${cls}" style="width:${(n / total * 100).toFixed(1)}%"></span>` : "")}
    </div>
    <p class="bar-legend">${parts.map(([cls, n, l]) => html`<span><i class="dot-${cls}"></i><b>${n}</b> ${l}</span>`)}<span><i class="dot-none"></i><b>${notYet}</b> not contacted</span></p>`;
}

export function moneyLine(e) {
  if (!e.target_egp) return e.raised_egp ? html`<p class="money"><b>${egp(e.raised_egp)}</b> won</p>` : "";
  const pct = Math.round(e.raised_egp / e.target_egp * 100);
  return html`<p class="money"><b>${egp(e.raised_egp)}</b> <span class="muted">won of ${egp(e.target_egp)} asked · ${pct}%</span></p>`;
}

function greeting() {
  const h = new Date().getHours();
  const part = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  const first = (S.me.name || S.me.email.split("@")[0]).split(" ")[0];
  return `${part}, ${first}`;
}

function emptyTodo() {
  if (!work.events.length) {
    return html`<div class="empty-state"><p>No events yet. Start with an event brief: tell Claude about the event.</p>
      <button type="button" class="btn btn-secondary" data-action="copy-text" data-text="/event-brief">Copy /event-brief</button></div>`;
  }
  return html`<div class="empty-state ok"><p><b>All caught up.</b> Nothing needs you ${scope === "mine" ? "" : "or the team "}this week.</p>
    <a class="btn btn-secondary" href="#events">Go to events</a></div>`;
}

export async function viewWork() {
  work = await call("work", { scope });
  S.workCount = work.counts.mine;
  if (can("head")) S.inboxCount = work.counts.approvals;
  const n = work.counts.mine;
  const total = work.events.reduce((a, e) => ({ raised: a.raised + e.raised_egp, target: a.target + (e.target_egp ?? 0) }), { raised: 0, target: 0 });
  const tasks = Object.values(work.groups).flat().length;
  return html`
    <header class="page-head greeting-head">
      <div class="page-head-text"><h1 class="greeting" dir="auto">${greeting()}</h1>
        <p class="page-sub">${can("member") ? (n ? html`<span class="badge">${n}</span> ${n === 1 ? "thing needs" : "things need"} you today` : "Nothing due today") : "Viewers read only: events and how they're going."}</p></div>
    </header>
    <div class="toast" data-toast role="status" aria-live="polite"></div>
    <div class="stats">
      <div class="stat"><b>${egp(total.raised) || "EGP 0"}</b><span>${total.target ? `won of ${egp(total.target)} asked` : "won so far"}</span></div>
      <div class="stat"><b>${work.events.length}</b><span>active ${work.events.length === 1 ? "event" : "events"}</span></div>
      ${can("member") ? html`<div class="stat"><b>${tasks}</b><span>${scope === "mine" ? "to-dos for you this week" : "to-dos for the team this week"}</span></div>` : ""}
      ${can("head") ? html`<div class="stat"><b>${work.counts.approvals}</b><span>waiting for approval</span></div>` : ""}
    </div>
    <div class="two-col">
      ${can("member") ? html`
      <section class="panel">
        <div class="panel-head"><h2>To do</h2>
          <div class="seg" role="group" aria-label="Whose to-dos">
            <button type="button" class="seg-btn" data-action="work-scope" data-scope="mine" aria-pressed="${scope === "mine"}">Mine</button>
            <button type="button" class="seg-btn" data-action="work-scope" data-scope="team" aria-pressed="${scope === "team"}">Whole team</button>
          </div></div>
        <div class="panel-body">${tasks ? taskGroups(work.groups, work.more) : emptyTodo()}</div>
      </section>` : ""}
      <section class="panel">
        <div class="panel-head"><h2>Events</h2><a class="small" href="#events">All events</a></div>
        <div class="panel-body">${work.events.length ? work.events.map((e) => html`
          <div class="ev-progress">
            <p><a href="#event/${encodeURIComponent(e.slug)}"><b dir="auto">${e.title}</b></a> <span class="chip">${e.status}</span></p>
            ${moneyLine(e)}
            ${stageBar(e.stages, e.companies)}
          </div>`) : html`<p class="muted">No active events.</p>`}</div>
      </section>
    </div>`;
}

/** Done / Snooze: hide the row now, offer Undo for 5 seconds, then redraw. */
async function mark(el, state) {
  const row = el.closest("[data-task]");
  const key = row.dataset.task;
  const cause = row.dataset.cause;
  await call("task_mark", { key, cause, state });
  row.hidden = true;
  const toast = app.querySelector("[data-toast]");
  if (toast) {
    set(toast, html`<span>${state === "done" ? "Done" : "Snoozed for 3 days"}.</span> <button type="button" class="btn-link" data-action="task-undo" data-key="${key}" data-cause="${cause}">Undo</button>`);
    toast.classList.add("show");
    clearTimeout(mark.timer);
    mark.timer = setTimeout(() => { toast.classList.remove("show"); }, 5000);
  }
}

export const handlers = {
  "work-scope": (el) => { scope = el.dataset.scope; render(); },
  "task-done": (el) => mark(el, "done"),
  "task-snooze": (el) => mark(el, "snooze"),
  "task-mark-sent": async (el) => {
    await call("prospect_update", { id: el.dataset.id, stage: "deck_sent" });
    render();
  },
  "task-undo": async (el) => {
    await call("task_mark", { key: el.dataset.key, cause: el.dataset.cause, state: "clear" });
    const row = app.querySelector(`[data-task="${CSS.escape(el.dataset.key)}"]`);
    if (row) row.hidden = false;
    { const t = el.closest("[data-toast]"); if (t) { t.classList.remove("show"); t.textContent = ""; } }
  },
  "copy-text": async (el) => {
    await navigator.clipboard.writeText(el.dataset.text);
    const before = el.textContent;
    el.textContent = "Copied";
    setTimeout(() => { el.textContent = before; }, 1500);
  },
};
