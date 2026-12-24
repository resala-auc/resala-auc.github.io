/*
 * The Presidential Team's evaluation dashboard: today's meetings, one profile
 * per Board member, the meeting schedule, and the anonymous feedback.
 */
import { mountSignIn, currentSession, sessionToken, signOut, signedOutGuard, isSignInError } from "../admin-auth.js";
import { ENDPOINT, post, esc, time, day, shortDay, dayKey, endOf, byDay, sectionHtml, readAnswers, missing, showMissing, watchForm } from "./form.js";
import { LINKS } from "./links.js";

const $ = (id) => document.getElementById(id);
const api = (payload) => post({ ...payload, session: sessionToken() }).catch((e) => { throw signedOutGuard(e); });
let data = null;

const DECISION_CLS = { "Continue in position": "green", "Continue under probation": "amber", "Move to another position": "blue", "Not continuing": "red" };
const STATUS = { scheduled: ["", ""], done: ["Met", "green"], no_show: ["Didn’t come", "red"] };
const tag = (label, cls = "") => `<span class="tag ${cls}">${esc(label)}</span>`;
const person = (email) => data.profiles.find((p) => p.email === email);
const meetingOf = (email) => data.meetings.find((m) => m.email === email);
const inSlot = (slotId) => data.meetings.find((m) => m.slotId === slotId);
const link = (p) => `<a href="#person=${encodeURIComponent(p.email)}">${esc(p.name)}</a>`;
const about = (p) => [p.role, p.committee].filter(Boolean).join(", ");
const when = (iso) => iso ? `${shortDay(iso)}, ${time(iso)}` : "";
const range = (iso) => `${time(iso)} to ${time(endOf(iso, data.meetingMinutes))}`;
const isPast = (iso) => new Date(endOf(iso, data.meetingMinutes)) < new Date();
const evalTag = (p) => p.evaluationStatus === "submitted" ? tag(p.reviewedBy ? "Reviewed" : "Submitted", "green") : p.evaluationStatus === "draft" ? tag("Draft", "amber") : tag("Not started");
const decisionTag = (p) => tag(p.decision, DECISION_CLS[p.decision]);
const pageUrl = (path) => new URL(path ? `../${path}/` : "../", location.href.split(/[?#]/)[0]).href;

let toastTimer;
function toast(message) { const t = $("toast"); t.textContent = message; t.classList.remove("hidden"); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add("hidden"), 4000); }
async function copy(text, done) { try { await navigator.clipboard.writeText(text); toast(done); } catch { toast(text); } }

/* ---------- Today ---------- */
function meetingLine(m, { showDay = false } = {}) {
  const p = person(m.email), now = new Date() >= new Date(m.startsAt) && !isPast(m.startsAt);
  return `<div class="line ${now ? "now" : ""}"><span class="at">${esc(time(m.startsAt))}</span>
    <span class="grow">${link(p)}<br><span class="muted">${showDay ? `${esc(shortDay(m.startsAt))} · ` : ""}${esc(about(p))}</span></span>
    <span class="tags">${m.status !== "scheduled" ? tag(...STATUS[m.status]) : ""}${p.evaluationStatus !== "submitted" ? tag("Evaluation not submitted", "amber") : ""}${!p.selfAnswers ? tag("No self-evaluation", "amber") : ""}${m.inviteStatus !== "sent" ? tag("Invitation not sent", "red") : ""}</span>
    ${m.meetLink ? `<a class="btn ${now ? "btn-primary" : ""}" href="${esc(m.meetLink)}" target="_blank" rel="noopener">Join</a>` : ""}</div>`;
}

function todayView(main) {
  const people = data.profiles.filter((p) => p.onBoard), n = people.length;
  const count = (fn) => people.filter(fn).length;
  const meetings = [...data.meetings].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const today = dayKey(new Date());
  const todays = meetings.filter((m) => dayKey(m.startsAt) === today);
  const next = meetings.filter((m) => dayKey(m.startsAt) > today).slice(0, 6);
  const waiting = people.filter((p) => !meetingOf(p.email));
  const open = data.slots.filter((s) => !s.closed && !inSlot(s.id) && new Date(s.startsAt) > new Date()).length;
  const stat = (label, v) => `<div class="stat"><div class="v">${v} <small>of ${n}</small></div><div class="k">${label}</div><div class="bar-mini"><span style="width:${n ? Math.round(v / n * 100) : 0}%"></span></div></div>`;
  main.innerHTML = `<h1>${esc(day(new Date()))}</h1>
    <section class="stats" aria-label="Progress">${stat("Meetings booked", n - waiting.length)}${stat("Self-evaluations in", count((p) => p.selfAnswers))}${stat("Evaluations submitted", count((p) => p.evaluationStatus === "submitted"))}${stat("Decisions made", count((p) => p.decision !== "Undecided"))}</section>
    ${waiting.length > open ? `<p class="warn">${waiting.length} people still need a meeting and only ${open} times are open. <a href="#meetings">Add more times</a></p>` : ""}
    <div class="two"><div>
      <section class="box"><header><h2>Today’s meetings</h2></header>${todays.map((m) => meetingLine(m)).join("") || `<div class="empty"><strong>No meetings today</strong></div>`}</section>
      ${next.length ? `<section class="box"><header><h2>Coming up</h2></header>${next.map((m) => meetingLine(m, { showDay: true })).join("")}</section>` : ""}
    </div><div>
      <section class="box"><header><h2>Haven’t booked yet</h2><span class="muted">${waiting.length}</span>${waiting.length ? `<button type="button" class="btn" id="copy-waiting">Copy emails</button>` : ""}</header>
        ${waiting.map((p) => `<div class="line"><span class="grow">${link(p)}<br><span class="muted">${esc(about(p))}</span></span></div>`).join("") || `<div class="empty">Everyone has a time.</div>`}</section>
      <section class="box pad"><h2>Feedback on us</h2><p>${data.feedbackCount} anonymous ${data.feedbackCount === 1 ? "answer" : "answers"} so far.</p><a href="#feedback">Open feedback</a></section>
    </div></div>`;
  $("copy-waiting")?.addEventListener("click", () => copy(waiting.map((p) => p.email).join(", "), "Emails copied"));
}

/* ---------- Team ---------- */
const filters = { q: "", decision: "", evaluation: "" };
function teamView(main) {
  main.innerHTML = `<h1>Team</h1><div class="toolbar">
      <input type="search" id="f-q" placeholder="Search a name or committee" aria-label="Search the team" value="${esc(filters.q)}">
      <label>Evaluation <select id="f-evaluation"><option value="">All</option>${[["none", "Not started"], ["draft", "Draft"], ["submitted", "Submitted"]].map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select></label>
      <label>Decision <select id="f-decision"><option value="">All</option>${data.decisions.map((d) => `<option>${esc(d)}</option>`).join("")}</select></label>
      <span class="count" id="count"></span></div>
    <div class="box scroll"><table><thead><tr><th>Name</th><th>Meeting</th><th>Self-evaluation</th><th>Evaluation</th><th>Decision</th></tr></thead><tbody id="rows"></tbody></table></div>`;
  $("f-evaluation").value = filters.evaluation; $("f-decision").value = filters.decision;
  const draw = () => {
    filters.q = $("f-q").value; filters.evaluation = $("f-evaluation").value; filters.decision = $("f-decision").value;
    const q = filters.q.trim().toLowerCase();
    const rows = data.profiles.filter((p) => (!q || `${p.name} ${about(p)}`.toLowerCase().includes(q)) && (!filters.evaluation || p.evaluationStatus === filters.evaluation) && (!filters.decision || p.decision === filters.decision));
    $("count").textContent = `${rows.length} of ${data.profiles.length}`;
    $("rows").innerHTML = rows.map((p) => {
      const m = meetingOf(p.email);
      return `<tr><td>${link(p)}<br><span class="muted">${esc(about(p))}${p.onBoard ? "" : " · no longer on the Board"}</span></td>
        <td>${m ? `${esc(when(m.startsAt))} ${m.status !== "scheduled" ? tag(...STATUS[m.status]) : ""}` : `<span class="muted">Not booked</span>`}</td>
        <td>${p.selfAnswers ? tag("In", "green") : `<span class="muted">Not yet</span>`}</td><td>${evalTag(p)}</td><td>${decisionTag(p)}</td></tr>`;
    }).join("") || `<tr><td colspan="5"><div class="empty"><strong>Nobody matches</strong>Clear a filter to see more people.</div></td></tr>`;
  };
  main.querySelector(".toolbar").addEventListener("input", draw);
  draw();
}

/* ---------- Meetings ---------- */
function meetingsView(main) {
  main.innerHTML = `<h1>Meetings</h1>
    <section class="box pad inline-form"><div style="flex:1 1 260px"><strong>Booking page for the team</strong><br><a href="${esc(pageUrl("board-meeting"))}" target="_blank" rel="noopener">${esc(pageUrl("board-meeting"))}</a></div><button type="button" class="btn" id="copy-link">Copy link</button></section>
    <div class="days">${byDay(data.slots).map(([, slots]) => `<section class="box"><header><h2>${esc(day(slots[0].startsAt))}</h2></header>${slots.map((s) => {
      const m = inSlot(s.id), p = m && person(m.email);
      return `<div class="line"><span class="at">${esc(time(s.startsAt))}</span>${m
        ? `<span class="grow">${link(p)}${m.status !== "scheduled" ? ` ${tag(...STATUS[m.status])}` : ""}${m.inviteStatus !== "sent" ? ` ${tag("Invitation not sent", "red")}` : ""}</span><button type="button" class="btn" data-move="${esc(m.email)}">Change</button>`
        : `<span class="grow muted">${s.closed ? "Closed" : new Date(s.startsAt) < new Date() ? "Passed" : "Open"}</span>${new Date(s.startsAt) < new Date() ? "" : `<button type="button" class="btn" data-slot="${s.id}" data-close="${!s.closed}">${s.closed ? "Open" : "Close"}</button>`}`}</div>`;
    }).join("")}</section>`).join("")}</div>
    <section class="box pad" style="margin-top:16px"><h2>Add a time</h2><p class="muted">${data.meetingMinutes} minutes, Cairo time.</p>
      <form class="inline-form" id="add-slot"><div><label for="slot-date">Date</label><input type="date" id="slot-date" required value="${esc(dayKey(data.slots.at(-1)?.startsAt ?? new Date()))}"></div><div><label for="slot-time">Start</label><input type="time" id="slot-time" required></div><button class="btn btn-primary">Add time</button></form></section>`;
  $("copy-link").addEventListener("click", () => copy(pageUrl("board-meeting"), "Link copied"));
  main.onclick = (e) => {
    const move = e.target.closest("[data-move]"), slot = e.target.closest("[data-slot]");
    if (move) openMeetingDialog(move.dataset.move);
    if (slot) schedule(slot, { mode: "eval-slot-close", slotId: slot.dataset.slot, closed: slot.dataset.close === "true" });
  };
  $("add-slot").addEventListener("submit", (e) => { e.preventDefault(); schedule(e.submitter, { mode: "eval-slot-add", date: $("slot-date").value, time: $("slot-time").value }, "Time added"); });
}

/** Sends a change to the schedule, then redraws whatever shows it. */
async function schedule(button, payload, done = "") {
  button.disabled = true;
  try {
    const { slots, meetings } = await api(payload);
    Object.assign(data, { slots, meetings });
    if ($("dialog").open) $("dialog").close();
    if (current.refreshMeeting) current.refreshMeeting(); else { const y = scrollY; draw(); scrollTo(0, y); }
    const mine = payload.email && meetingOf(payload.email);
    if (mine && mine.inviteStatus !== "sent" && /set|invite/.test(payload.mode)) toast("The time is saved, but the invitation didn’t go out. Use “Send invitation”.");
    else if (done) toast(done);
  } catch (error) { const inside = $("dialog-error"); if ($("dialog").open && inside) { inside.textContent = error.message; inside.hidden = false; } else toast(error.message); }
  button.disabled = false;
}

function openMeetingDialog(email) {
  const p = person(email), m = meetingOf(email);
  const open = data.slots.filter((s) => !s.closed && !inSlot(s.id) && new Date(s.startsAt) > new Date());
  $("dialog").innerHTML = `<h2 id="dialog-title">${m ? "Change the meeting" : "Book a meeting"}: ${esc(p.name)}</h2>
    ${m ? `<p class="muted">Now: ${esc(day(m.startsAt))}, ${esc(range(m.startsAt))}</p>` : ""}
    <form id="move-form"><div class="field"><label for="move-to">${m ? "Move to" : "Time"}</label><select id="move-to" required><option value="">Choose an open time</option>${byDay(open).map(([, slots]) => `<optgroup label="${esc(day(slots[0].startsAt))}">${slots.map((s) => `<option value="${s.id}">${esc(when(s.startsAt))}</option>`).join("")}</optgroup>`).join("")}</select></div>
      <p class="muted">${m ? "Google updates their invitation and keeps the same link." : "Google sends them the invitation with the link."} For another time, add it on the Meetings page first.</p>
      <p class="bad" id="dialog-error" role="alert" hidden></p>
      <div class="foot">${m ? `<button type="button" class="btn" id="cancel-meeting" style="margin-right:auto">Cancel meeting</button>` : ""}<button type="button" class="btn" id="close-dialog">Back</button><button type="submit" class="btn btn-primary">${m ? "Move meeting" : "Book"}</button></div></form>`;
  $("close-dialog").addEventListener("click", () => $("dialog").close());
  $("move-form").addEventListener("submit", (e) => { e.preventDefault(); schedule(e.submitter, { mode: "eval-meeting-set", email, slotId: $("move-to").value }, m ? "Meeting moved, invitation updated" : "Meeting booked, invitation sent"); });
  $("cancel-meeting")?.addEventListener("click", (e) => {
    // Second click confirms: this one emails them.
    if (e.target.dataset.sure) return schedule(e.target, { mode: "eval-meeting-cancel", email }, "Meeting cancelled");
    e.target.dataset.sure = "1"; e.target.textContent = "Yes, cancel and tell them"; e.target.classList.add("bad");
  });
  $("dialog").showModal();
}

/* ---------- One person ---------- */

/** Saves text shortly after typing stops, one request at a time. */
function autosave(send, show) {
  let timer, running = null, dirty = false, failed = false;
  const run = async () => {
    dirty = false; failed = false; show("Saving…");
    try { await send(); if (!dirty) show("Saved"); }
    catch (error) { dirty = failed = true; show(`Not saved. ${error.message}`, true); }
  };
  const flush = async () => {
    clearTimeout(timer);
    while (running) await running;
    if (dirty) { running = run(); await running; running = null; }
    return !failed;
  };
  return {
    touch() { dirty = true; show("Not saved yet"); clearTimeout(timer); timer = setTimeout(flush, 1500); },
    flush,
    /** Waits out a save in progress and forgets pending changes: a full submit carries them. */
    async settle() { clearTimeout(timer); while (running) await running; dirty = failed = false; },
    get dirty() { return dirty || Boolean(running); }
  };
}

/* Each save returns the whole profile, but only its own part is taken, so two
   saves crossing on the way back can't undo each other. */
const PARTS = {
  evaluation: ["evaluation", "evaluationStatus", "evaluationVersion", "evaluationBy", "evaluationAt", "reviewedBy", "reviewedAt"],
  notes: ["notes", "notesVersion", "notesBy", "notesAt"],
  decision: ["decision", "newPosition", "decisionNote", "decisionVersion", "decisionBy", "decisionAt"]
};
const absorb = (p, part, body) => { for (const key of PARTS[part]) p[key] = body.profile[key]; };

function personView(main, email) {
  const p = person(email);
  if (!p) { main.innerHTML = `<div class="box empty"><strong>This person isn’t on the Board list</strong><a href="#team">Back to the team</a></div>`; return {}; }
  main.innerHTML = `<a href="#team">Team</a>
    <div class="person-head"><div><h1>${esc(p.name)}</h1><span class="muted">${esc(about(p))} · ${esc(p.email)}</span></div><span id="head-tags" class="tags"></span></div>
    <div class="profile"><section class="box" style="margin:0">
        <div class="tabs" role="tablist">${[["evaluation", "Evaluation"], ["self", "Self-evaluation"], ["continuity", "Board continuity"]].map(([id, l]) => `<button type="button" role="tab" id="tab-${id}" aria-controls="panel-${id}" aria-selected="false">${l}</button>`).join("")}</div>
        <div id="panel-evaluation" role="tabpanel" aria-labelledby="tab-evaluation"></div>
        <div id="panel-self" class="pad" role="tabpanel" aria-labelledby="tab-self"></div>
        <div id="panel-continuity" class="pad" role="tabpanel" aria-labelledby="tab-continuity"></div>
      </section>
      <aside class="rail"><section class="box pad" id="meeting-card"></section>
        <section class="box pad"><h2>Meeting notes</h2><div class="field" style="margin:10px 0 6px"><textarea id="notes" maxlength="20000" aria-label="Meeting notes" placeholder="What you talked about and agreed. Saves as you type.">${esc(p.notes)}</textarea></div><span class="muted" id="notes-state" role="status">${p.notesAt ? `Last saved ${esc(when(p.notesAt))}` : ""}</span></section>
        <section class="box pad" style="margin:0" id="decision-card"></section></aside></div>`;

  const tabs = ["evaluation", "self", "continuity"];
  const select = (id) => tabs.forEach((t) => { $(`tab-${t}`).setAttribute("aria-selected", String(t === id)); $(`panel-${t}`).hidden = t !== id; });
  main.querySelector(".tabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) select(b.id.slice(4)); });
  select("evaluation");

  const headTags = () => { $("head-tags").innerHTML = evalTag(p) + decisionTag(p); };
  headTags();

  /* Meeting */
  const refreshMeeting = () => {
    const m = meetingOf(email);
    $("meeting-card").innerHTML = m
      ? `<h2>${esc(day(m.startsAt))}</h2><p style="margin:2px 0 12px">${esc(range(m.startsAt))} ${m.inviteStatus !== "sent" ? tag(m.inviteStatus === "sending" ? "Invitation being sent" : "Invitation not sent", "red") : ""}</p>
        <div class="tags">${m.meetLink ? `<a class="btn btn-primary" href="${esc(m.meetLink)}" target="_blank" rel="noopener">Join</a>` : ""}${m.inviteStatus !== "sent" ? `<button type="button" class="btn" id="invite">Send invitation</button>` : ""}<button type="button" class="btn" id="change">Change</button></div>
        <div class="field" style="margin:12px 0 0"><label for="m-status">Did it happen?</label><select id="m-status">${[["scheduled", "Not yet"], ["done", "Yes, we met"], ["no_show", "They didn’t come"]].map(([v, l]) => `<option value="${v}" ${m.status === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>`
      : `<h2>No meeting yet</h2><p class="muted">They can choose a time on the booking page, or you can book for them.</p><button type="button" class="btn" id="change">Book a time</button>`;
    $("change").addEventListener("click", () => openMeetingDialog(email));
    $("invite")?.addEventListener("click", (e) => schedule(e.target, { mode: "eval-meeting-invite", email }, "Invitation sent"));
    $("m-status")?.addEventListener("change", (e) => schedule(e.target, { mode: "eval-meeting-status", email, status: e.target.value }, "Saved"));
  };
  refreshMeeting();

  /* Notes */
  const stateLine = (el) => (text, bad = false) => { el.textContent = text; el.classList.toggle("bad", bad); };
  const notes = $("notes");
  const noteSaver = autosave(async () => absorb(p, "notes", await api({ mode: "eval-notes", email, notes: notes.value, version: p.notesVersion })), stateLine($("notes-state")));
  notes.addEventListener("input", noteSaver.touch);

  /* Decision */
  let decisionDirty = false;
  const drawDecision = () => {
    const answers = data.continuity.byEmail[email];
    const facts = [["Evaluator recommends", p.evaluation.C9], ["Continuity answer", answers?.boardConsideration], ["Official warnings", p.evaluation.C8]].filter(([, v]) => v);
    $("decision-card").innerHTML = `<h2 style="margin-bottom:10px">Decision</h2>${facts.length ? `<dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>` : ""}
      <form id="decision-form"><div class="field"><label for="d-decision">Decision</label><select id="d-decision">${data.decisions.map((d) => `<option ${d === p.decision ? "selected" : ""}>${esc(d)}</option>`).join("")}</select></div>
        <div class="field" id="d-position-field"><label for="d-position">New position</label><input id="d-position" maxlength="200" value="${esc(p.newPosition)}"></div>
        <div class="field"><label for="d-note" id="d-note-label"></label><textarea id="d-note" maxlength="5000">${esc(p.decisionNote)}</textarea></div>
        <button class="btn btn-primary">Save decision</button> <span class="muted" id="d-state" role="status">${p.decisionAt ? `Saved ${esc(when(p.decisionAt))}` : ""}</span></form>`;
    const sync = () => {
      $("d-position-field").hidden = $("d-decision").value !== "Move to another position";
      $("d-note-label").textContent = $("d-decision").value === "Continue under probation" ? "Action plan and conditions" : "Reason";
    };
    sync();
    $("decision-form").addEventListener("input", () => { decisionDirty = true; stateLine($("d-state"))("Not saved yet"); sync(); });
    $("decision-form").addEventListener("submit", async (e) => {
      e.preventDefault(); e.submitter.disabled = true;
      try {
        absorb(p, "decision", await api({ mode: "eval-decide", email, decision: $("d-decision").value, newPosition: $("d-position").value, note: $("d-note").value, version: p.decisionVersion }));
        decisionDirty = false; drawDecision(); headTags(); toast("Decision saved");
      } catch (error) { stateLine($("d-state"))(error.message, true); e.submitter.disabled = false; }
    });
  };
  drawDecision();

  /* Evaluation */
  let evalSaver = null;
  const drawEvaluation = (editing = p.evaluationStatus !== "submitted") => {
    evalSaver = null;
    const panel = $("panel-evaluation"), sections = data.forms.evaluation;
    const reviewer = data.evaluators.find((e) => e !== p.evaluation.A4);
    panel.innerHTML = `<form id="eval-form" novalidate><fieldset class="ef-set pad" ${editing ? "" : "disabled"}>${sections.map((s) => `<section class="part" ${s.leadersOnly ? "data-leaders" : ""}><h2>${esc(s.title)}</h2>${sectionHtml(s, p.evaluation)}</section>`).join("")}</fieldset>
      <div class="save-bar"><span class="muted state" id="eval-state" role="status">${p.evaluationStatus === "submitted" ? `Submitted by the ${esc(p.evaluation.A4)}, ${esc(when(p.evaluationAt))}${p.reviewedBy ? `. Reviewed by the ${esc(p.reviewedBy)}` : ""}` : p.evaluationAt ? `Draft saved ${esc(when(p.evaluationAt))}` : "Saves as you type"}</span>
        ${editing ? `<button type="submit" class="btn btn-primary">Submit evaluation</button>` : `<button type="button" class="btn" id="eval-edit">Edit</button>${p.reviewedBy ? "" : `<button type="button" class="btn btn-primary" id="eval-review">Mark reviewed by the ${esc(reviewer)}</button>`}`}</div></form>`;
    const form = $("eval-form"), show = stateLine($("eval-state"));
    const syncLeaders = () => { form.querySelector("[data-leaders]").hidden = form.querySelector('[data-q="A7"] input:checked')?.value === "No"; };
    syncLeaders();
    if (!editing) {
      $("eval-edit").addEventListener("click", () => { drawEvaluation(true); stateLine($("eval-state"))("A change turns this back into a draft until you submit again."); });
      $("eval-review")?.addEventListener("click", async (e) => {
        e.target.disabled = true;
        try { absorb(p, "evaluation", await api({ mode: "eval-review", email, version: p.evaluationVersion })); drawEvaluation(); headTags(); }
        catch (error) { show(error.message, true); e.target.disabled = false; }
      });
      return;
    }
    const save = async (submit) => absorb(p, "evaluation", await api({ mode: "eval-save", email, answers: readAnswers(form), submit, version: p.evaluationVersion }));
    const saver = evalSaver = autosave(async () => { await save(false); headTags(); }, show);
    watchForm(form);
    form.addEventListener("input", () => { syncLeaders(); saver.touch(); });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const left = missing(sections, readAnswers(form));
      if (left.length) { showMissing(form, left); toast(`${left.length} ${left.length === 1 ? "question still needs" : "questions still need"} an answer`); return; }
      const button = e.submitter ?? form.querySelector("[type=submit]");
      button.disabled = true;
      await saver.settle();
      show("Submitting…");
      try { await save(true); drawEvaluation(); headTags(); if (!decisionDirty) drawDecision(); toast("Evaluation submitted"); }
      catch (error) { saver.touch(); show(error.message, true); button.disabled = false; }
    });
  };
  drawEvaluation();

  /* Self-evaluation, beside the evaluator's scores */
  const self = p.selfAnswers;
  $("panel-self").innerHTML = self ? `<p class="muted">Submitted ${esc(when(p.selfAt))}</p>
      <table><thead><tr><th>Aspect</th><th>Their score</th><th>Our score</th></tr></thead><tbody>${data.forms.aspects.map((a) => { const mine = self[`S2.${a.id}`], ours = p.evaluation[a.scoreId]; const apart = /^\d$/.test(mine) && /^\d$/.test(ours) && Math.abs(mine - ours) >= 2; return `<tr><td>${esc(a.title)}</td><td>${esc(mine ?? "")}</td><td>${esc(ours ?? "Not scored yet")} ${apart ? tag("Far apart", "amber") : ""}</td></tr>`; }).join("")}</tbody></table>`
    : `<div class="empty"><strong>No self-evaluation yet</strong>They fill it in on the booking page before the meeting.</div>`;

  /* Board continuity form */
  const c = data.continuity.byEmail[email];
  $("panel-continuity").innerHTML = c ? `<p class="muted">Submitted ${esc(when(c.submittedAt))}</p>${data.continuity.questions.filter((q) => !["fullName", "aucEmail"].includes(q.key)).map((q) => `<div class="qa"><div class="q">${esc(q.header)}</div><div class="a ${c[q.key] ? "" : "none"}">${esc(c[q.key] || "No answer")}</div></div>`).join("")}`
    : `<div class="empty"><strong>No continuity answer</strong>Nothing was submitted from ${esc(email)}.</div>`;

  return {
    refreshMeeting,
    get dirty() { return noteSaver.dirty || Boolean(evalSaver?.dirty) || decisionDirty; },
    /** Saves what can be saved; the reason to stay, or "". */
    async leave() {
      const ok = await Promise.all([noteSaver.flush(), evalSaver?.flush() ?? true]);
      return ok.includes(false) ? "Something here isn’t saved yet." : decisionDirty ? "The decision isn’t saved yet." : "";
    }
  };
}

/* ---------- Feedback on us ---------- */
let feedbackEarly = false;
function feedbackView(main) {
  main.innerHTML = `<h1>Feedback on us</h1>
    <section class="box pad inline-form"><div style="flex:1 1 260px"><strong>Anonymous form, one link for everyone</strong><br><a href="${esc(pageUrl("presidential-feedback"))}" target="_blank" rel="noopener">${esc(pageUrl("presidential-feedback"))}</a></div><button type="button" class="btn" id="copy-link">Copy link</button></section>
    <div id="answers"><div class="box empty">Loading…</div></div>`;
  $("copy-link").addEventListener("click", () => copy(pageUrl("presidential-feedback"), "Link copied"));
  const box = $("answers");
  const open = async () => {
    try {
      const body = await api({ mode: "eval-feedback-open", early: feedbackEarly });
      if (!box.isConnected) return;
      if (body.locked) {
        box.innerHTML = `<div class="box empty"><strong>${body.count} ${body.count === 1 ? "answer" : "answers"} waiting</strong>They open once every evaluation is submitted, so nothing said here can affect one. ${body.pending} still to go.<br><button type="button" class="btn" id="early" style="margin-top:14px">Open them now anyway</button></div>`;
        $("early").addEventListener("click", () => { feedbackEarly = true; open(); });
        return;
      }
      if (!body.count) { box.innerHTML = `<div class="box empty"><strong>No answers yet</strong>Share the link above with the whole team.</div>`; return; }
      const generic = (label) => label.replaceAll("{name}", "this person");
      const response = (i) => {
        const r = body.responses[i];
        return `<div class="fb-nav"><button type="button" class="btn" data-go="${i - 1}" ${i ? "" : "disabled"}>Previous</button>
            <div><h2>Response ${i + 1} of ${body.count}</h2><span class="muted">Code ${esc(r.code)}. The number can change when new answers arrive, the code doesn’t.</span></div>
            <button type="button" class="btn" data-go="${i + 1}" ${i < body.count - 1 ? "" : "disabled"}>Next</button></div>
          ${body.sections.map((s) => `<section class="part"><h2>${esc(s.title)}</h2>${s.questions.map((q) => `<div class="fb-q"><h3>${esc(generic(q.label))}</h3><dl class="fb-three">${body.people.map((p) => {
            const answer = r.answers[p.id]?.[q.id];
            return `<div><dt>${esc(p.name)}</dt><dd class="${answer ? "" : "muted"}">${esc(answer || "No answer")}</dd></div>`;
          }).join("")}</dl></div>`).join("")}</section>`).join("")}`;
      };
      const totals = () => body.people.map((p) => `<section class="part"><h2>${esc(p.fullName)}</h2>${p.sections.flatMap((s) => s.questions).map((q) => `<div class="fb-q"><h3>${esc(q.label)}</h3>${q.counts.map((c) =>
        `<div class="fb-row ${/^I haven/.test(c.option) ? "unsure" : ""}"><span>${esc(c.option)}</span><span class="fb-bar"><span style="width:${c.count / body.count * 100}%"></span></span><b>${c.count}</b></div>`).join("")}</div>`).join("")}</section>`).join("");
      box.innerHTML = `<section class="box"><div class="tabs" role="tablist"><button type="button" role="tab" data-view="each">One person at a time</button><button type="button" role="tab" data-view="totals">Rating totals</button></div><div class="pad" id="about"></div></section>`;
      const show = (view, i = 0) => {
        box.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.view === view)));
        $("about").innerHTML = view === "each" ? response(i) : totals();
      };
      box.querySelector(".tabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) show(b.dataset.view); });
      $("about").addEventListener("click", (e) => { const b = e.target.closest("[data-go]"); if (b) { show("each", Number(b.dataset.go)); box.scrollIntoView(); } });
      show("each");
    } catch (error) { if (box.isConnected) box.innerHTML = `<div class="box empty"><strong>Couldn’t load the feedback</strong>${esc(error.message)}</div>`; }
  };
  open();
}

/* ---------- Links to every page ---------- */
function linksView(main) {
  main.innerHTML = `<h1>Links</h1><div class="links">${LINKS.map((g) => `<section class="box"><header><h2>${esc(g.title)}</h2><span class="muted">${esc(g.note)}</span></header>${g.pages.map(([name, path, about]) => `<div class="line"><span class="grow"><a href="${esc(pageUrl(path))}" target="_blank" rel="noopener">${esc(name)}</a>${about ? `<br><span class="muted">${esc(about)}</span>` : ""}</span><button type="button" class="btn" data-copy="${esc(pageUrl(path))}" aria-label="Copy the link to ${esc(name)}">Copy link</button></div>`).join("")}</section>`).join("")}</div>`;
  main.onclick = (e) => { const b = e.target.closest("[data-copy]"); if (b) copy(b.dataset.copy, "Link copied"); };
}

/* ---------- Moving between pages ---------- */
const VIEWS = { today: todayView, team: teamView, meetings: meetingsView, feedback: feedbackView, links: linksView };
let current = {}, shownHash = "", warned = false;

function draw() {
  const [name, arg] = (location.hash.slice(1) || "today").split("=");
  shownHash = location.hash;
  const main = $("main");
  main.onclick = null;
  current = (name === "person" ? personView(main, decodeURIComponent(arg ?? "")) : (VIEWS[name] ?? todayView)(main)) ?? {};
  for (const a of $("nav").children) {
    if (a.hash === `#${name === "person" ? "team" : VIEWS[name] ? name : "today"}`) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
}

window.addEventListener("hashchange", async () => {
  if (!data || location.hash === shownHash) return;
  const target = location.hash;
  const reason = (await current.leave?.()) || "";
  if (location.hash !== target) return;
  if (reason && !warned) {
    warned = true;
    history.replaceState(null, "", shownHash || "#today");
    toast(`${reason} Leave again to discard it.`);
    return;
  }
  warned = false;
  draw(); scrollTo(0, 0); $("main").focus({ preventScroll: true });
});
window.addEventListener("beforeunload", (e) => { if (current.dirty) e.preventDefault(); });

$("refresh").addEventListener("click", async (e) => {
  e.target.disabled = true;
  try {
    const reason = await current.leave?.();
    if (reason) throw new Error(`${reason} Save it before refreshing.`);
    data = await api({ mode: "eval-load" }); draw(); toast("Up to date");
  } catch (error) { toast(error.message); }
  e.target.disabled = false;
});
$("signout").addEventListener("click", async () => {
  const reason = await current.leave?.();
  if (reason && !warned) { warned = true; toast(`${reason} Sign out again to discard it.`); return; }
  current = {}; signOut(); location.reload();
});

async function load() {
  data = await api({ mode: "eval-load" });
  $("login").classList.add("hidden"); $("app").classList.remove("hidden");
  $("bar-sub").textContent = data.viewer.email;
  draw();
}
const showSignInError = (error) => { $("login-error").textContent = error.message; $("login-error").classList.remove("hidden"); };
mountSignIn({ endpoint: ENDPOINT, container: $("google-signin"), onSignedIn: () => { $("login-error").classList.add("hidden"); return load(); }, onError: showSignInError });
if (currentSession()) load().catch((error) => { if (!isSignInError(error)) showSignInError(error); });
