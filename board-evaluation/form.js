/*
 * Draws the evaluation, self-evaluation and feedback forms from the question
 * definitions the server sends (supabase/functions/submit/evaluation.ts), so
 * the wording lives in one place. Shared by the three evaluation pages.
 */
export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);
/* ?api= points a page served from this computer at evaluation-dev.ts. */
export const ENDPOINT = (LOCAL && new URLSearchParams(location.search).get("api")) || "https://upnmxdgqdkvgzfwqaicb.supabase.co/functions/v1/submit";

export async function post(payload) {
  const res = await fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(payload) });
  let body;
  try { body = await res.json(); } catch { throw new Error(`The server answered ${res.status} with no detail.`); }
  if (!res.ok || body.ok === false) throw new Error(body.error || `The server answered ${res.status} with no detail.`);
  return body;
}

/* ---------- Times, always in Cairo whatever the device says ---------- */
const cairo = (options) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", ...options });
const timeFmt = cairo({ hour: "numeric", minute: "2-digit", hour12: true });
const dayFmt = cairo({ weekday: "long", day: "numeric", month: "long" });
const shortFmt = cairo({ weekday: "short", day: "numeric", month: "short" });
const keyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" });
export const time = (iso) => timeFmt.format(new Date(iso)).replace(/\s?(am|pm)$/i, (m) => ` ${m.trim().toUpperCase()}`);
export const day = (iso) => dayFmt.format(new Date(iso));
export const shortDay = (iso) => shortFmt.format(new Date(iso));
export const dayKey = (iso) => keyFmt.format(new Date(iso));
export const endOf = (iso, minutes) => new Date(new Date(iso).getTime() + minutes * 60_000).toISOString();
export function byDay(items) {
  const days = new Map();
  for (const item of items) {
    const key = dayKey(item.startsAt);
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(item);
  }
  return [...days.entries()];
}

/* ---------- Drawing ---------- */
const mark = (q) => q.optional ? `<span class="ef-opt">Optional</span>` : "";

function radios(q, value, name, cls, labelOf = esc) {
  return `<div class="${cls}" role="radiogroup" aria-labelledby="${name}-l">${q.options.map((o) =>
    `<label class="ef-pick"><input type="radio" name="${name}" value="${esc(o)}" ${value === o ? "checked" : ""}><span>${labelOf(o)}</span></label>`).join("")}</div>`;
}

function questionHtml(q, value, name, section) {
  const label = `<div class="ef-label" id="${name}-l">${esc(q.label)}${mark(q)}</div>${q.hint ? `<p class="ef-hint">${esc(q.hint)}</p>` : ""}`;
  let input;
  if (q.type === "score") {
    // Each score sits next to what it means.
    input = radios(q, value, name, "ef-score", (o) => {
      const level = /^[1-4]$/.test(o) ? section.levels?.[4 - Number(o)] : "";
      return level ? `<b>${o}</b><i>${esc(level)}</i>` : `<i>${esc(o)}</i>`;
    });
  } else if (q.type === "multi") {
    input = `<div class="ef-pills" role="group" aria-labelledby="${name}-l">${q.options.map((o) =>
      `<label class="ef-pick"><input type="checkbox" name="${name}" value="${esc(o)}" ${Array.isArray(value) && value.includes(o) ? "checked" : ""}><span>${esc(o)}</span></label>`).join("")}</div>`;
  } else if (q.options) {
    input = radios(q, value, name, "ef-pills");
  } else if (q.type === "long") {
    input = `<textarea name="${name}" aria-labelledby="${name}-l" maxlength="5000" rows="3">${esc(value)}</textarea>`;
  } else {
    input = `<input type="text" name="${name}" aria-labelledby="${name}-l" ${q.type === "number" ? 'inputmode="decimal" maxlength="6" class="ef-number"' : 'maxlength="300"'} value="${esc(value)}">`;
  }
  return `<div class="ef-q" data-q="${esc(q.id)}" data-type="${q.type}">${label}${input}<p class="ef-err">Please answer this.</p></div>`;
}

function gridHtml(rows, answers, prefix) {
  const options = rows[0].options;
  return `<div class="ef-grid" style="--n:${options.length}">
    <div class="ef-grid-head" aria-hidden="true"><span></span>${options.map((o) => `<span>${esc(o)}</span>`).join("")}</div>
    ${rows.map((q) => {
      const name = `${prefix}${q.id}`;
      return `<div class="ef-row" data-q="${esc(q.id)}" data-type="scale"><div class="ef-row-label" id="${name}-l">${esc(q.label)}</div>
        <div class="ef-row-options" role="radiogroup" aria-labelledby="${name}-l">${options.map((o) =>
          `<label><input type="radio" name="${name}" value="${esc(o)}" ${answers[q.id] === o ? "checked" : ""}><span>${esc(o)}</span></label>`).join("")}</div></div>`;
    }).join("")}
  </div>`;
}

export function sectionHtml(section, answers, prefix = "q") {
  let html = "", grid = [];
  const flush = () => { if (grid.length) html += gridHtml(grid, answers, prefix); grid = []; };
  for (const q of section.questions) {
    if (q.type === "scale" && (!grid.length || grid[0].options.join() === q.options.join())) { grid.push(q); continue; }
    flush();
    if (q.type === "scale") grid.push(q); else html += questionHtml(q, answers[q.id] ?? "", `${prefix}${q.id}`, section);
  }
  flush();
  return `${section.intro ? `<p class="ef-intro">${esc(section.intro)}</p>` : ""}${html}`;
}

export function readAnswers(root) {
  const out = {};
  for (const el of root.querySelectorAll("[data-q]")) {
    const checked = [...el.querySelectorAll("input:checked")].map((i) => i.value);
    const value = el.dataset.type === "multi" ? checked : checked[0] ?? el.querySelector("textarea, input[type=text]")?.value.trim() ?? "";
    if (value.length) out[el.dataset.q] = value;
  }
  return out;
}

/** Ids still to answer. The server checks the same rules; this points at them. */
export function missing(sections, answers, { skipWriting = false } = {}) {
  const ids = [];
  for (const s of sections) {
    if (s.leadersOnly && answers.A7 === "No") continue;
    for (const q of s.questions) {
      if (answers[q.id] !== undefined || q.optional) continue;
      if (skipWriting && ["short", "long"].includes(q.type)) continue;
      if (q.neededByScore && !/^[1-4]$/.test(answers[q.neededByScore] ?? "")) continue;
      ids.push(q.id);
    }
  }
  return ids;
}

export function showMissing(root, ids) {
  for (const el of root.querySelectorAll("[data-q]")) el.classList.toggle("ef-missing", ids.includes(el.dataset.q));
  const first = root.querySelector(".ef-missing");
  first?.scrollIntoView({ block: "center", behavior: "smooth" });
  first?.querySelector("input, textarea")?.focus({ preventScroll: true });
}

/** Clears an answer's red mark, and keeps "Nothing" apart from other choices. */
export function watchForm(root) {
  root.addEventListener("input", (e) => {
    e.target.closest("[data-q]")?.classList.remove("ef-missing");
    if (e.target.type === "checkbox" && e.target.checked) {
      for (const other of e.target.closest("[data-q]").querySelectorAll("input")) {
        if (other !== e.target && (e.target.value === "Nothing" || other.value === "Nothing")) other.checked = false;
      }
    }
  });
}
