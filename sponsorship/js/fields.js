// Click to change (DESIGN.md "Editing", decision 4 style A).
// Every value you can change has a dotted underline. Click it (or Tab to it and
// press Enter) and it becomes a box in place: Enter or clicking away saves, Esc
// cancels. "✓ Saved · Undo" shows beside it for 5 seconds. Dropdowns save as
// soon as you pick. Values you can't change show plain, with no underline.
//
//   cf(value, { save: "prospect:<id>", field: "why_fit", kind: "textarea" })
//   cfSelect(value, { save: "prospect:<id>", field: "interest", options: [[value, label]…] })
//
// "save" names who stores it: prospect (prospect_update) or person (person_save,
// which needs the whole person, so the row carries it in data-person-rec).
import { app, call, esc, html, isoDay, part, Safe } from "./core.js";

const SAVERS = {
  prospect: (id, field, value) => {
    let v = value;
    if (field === "amount_egp") {
      const n = String(value).replace(/[,\s]/g, "");
      if (n && !/^\d+$/.test(n)) throw new Error("Whole Egyptian pounds, numbers only.");
      v = n ? Number(n) : null;
    } else if (["last_contact", "deck_sent_on", "owner_email"].includes(field)) v = value || null;
    return call("prospect_update", { id, [field]: v });
  },
  person: (id, field, value, el) => {
    const rec = JSON.parse(el.closest("[data-person-rec]").dataset.personRec);
    const body = { id, name: rec.name ?? "", role: rec.role ?? "", email: rec.email ?? "", phone: rec.phone ?? "", notes: rec.notes ?? "", [field]: value };
    return call("person_save", body).then((r) => {
      rec[field] = value;
      el.closest("[data-person-rec]").dataset.personRec = JSON.stringify(rec);
      return r;
    });
  },
};

/** Called after any successful save: pages can refresh numbers that depend on it. */
let afterSave = () => {};
export const onFieldSaved = (fn) => { afterSave = fn; };

const shown = (value, kind, display) => {
  if (display !== undefined) return display;
  if (kind === "date") return value ? new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
  return value ?? "";
};

/** A value you click to change. Not editable: plain text. */
export function cf(value, { save, field, kind = "text", placeholder = "Add…", label = field, editable = true, display, dir = "auto" } = {}) {
  const text = shown(value, kind, display);
  if (!editable) return text === "" || text == null ? html`<span class="muted">—</span>` : html`<span dir="${dir}">${text}</span>`;
  const raw = kind === "date" ? isoDay(value) : value ?? "";
  return html`<span class="cf ${text === "" ? "cf-empty" : ""}" role="button" tabindex="0" data-cf data-save="${save}" data-field="${field}" data-kind="${kind}"
    data-value="${raw}" data-placeholder="${placeholder}" aria-label="Change ${label}" dir="${dir}">${text === "" ? placeholder : text}</span><span class="cf-msg" aria-live="polite"></span>`;
}

/** A dropdown that saves when you pick. Not editable: the chosen label as text. */
export function cfSelect(value, { save, field, options, label = field, editable = true }) {
  const current = options.find(([v]) => v === value);
  if (!editable) return html`<span>${current ? current[1] : "—"}</span>`;
  return html`<select class="cf-select" data-cf-select data-save="${save}" data-field="${field}" data-value="${value ?? ""}" aria-label="${label}">
    ${options.map(([v, l]) => html`<option value="${v}" ${v === value ? new Safe("selected") : ""}>${l}</option>`)}</select><span class="cf-msg" aria-live="polite"></span>`;
}

function msgFor(el) {
  let n = el.nextElementSibling;
  while (n && !n.classList.contains("cf-msg")) n = n.nextElementSibling;
  return n;
}

let undoTimer = 0;
function showSaved(el, before, after, restore) {
  const msg = msgFor(el);
  if (!msg) return;
  clearTimeout(undoTimer);
  msg.innerHTML = part(html`<span class="ok-msg">✓ Saved</span> · <button type="button" class="btn-link cf-undo">Undo</button>`);
  msg.querySelector(".cf-undo").addEventListener("click", async () => {
    msg.textContent = "";
    try { await run(el, before); restore(before); } catch (e) { msg.innerHTML = `<span class="err-msg">${esc(e.message)}</span>`; }
  }, { once: true });
  undoTimer = setTimeout(() => { if (msg.isConnected) msg.textContent = ""; }, 5000);
  void after;
}

function run(el, value) {
  const [who, id] = el.dataset.save.split(":");
  return Promise.resolve(SAVERS[who](id, el.dataset.field, value, el)).then((r) => { afterSave(el.dataset.save, el.dataset.field, value, r); return r; });
}

function setText(span, value) {
  span.dataset.value = value;
  const text = span.dataset.kind === "date" ? shown(value, "date") : value;
  span.textContent = text === "" ? span.dataset.placeholder : text;
  span.classList.toggle("cf-empty", text === "");
}

function open(span) {
  if (span.hidden) return;
  const kind = span.dataset.kind;
  const box = document.createElement(kind === "textarea" ? "textarea" : "input");
  if (kind !== "textarea") box.type = kind === "date" ? "date" : kind === "email" ? "email" : kind === "number" ? "text" : "text";
  if (kind === "number") box.inputMode = "numeric";
  if (kind === "textarea") box.rows = Math.min(8, Math.max(2, Math.ceil((span.dataset.value.length || 1) / 40)));
  box.className = "cf-box";
  box.value = span.dataset.value;
  box.setAttribute("aria-label", span.getAttribute("aria-label"));
  box.dir = "auto";
  span.hidden = true;
  span.after(box);
  box.focus();
  // Email and date boxes don't support a caret position (it throws), so only text boxes get one.
  if (box.type === "text" || kind === "textarea") box.setSelectionRange(box.value.length, box.value.length);
  let done = false;
  const close = async (keep) => {
    if (done) return;
    done = true;
    const before = span.dataset.value;
    const after = box.value.trim();
    box.remove();
    span.hidden = false;
    if (!keep || after === before) { span.focus(); return; }
    setText(span, after);
    try {
      await run(span, after);
      showSaved(span, before, after, (v) => setText(span, v));
    } catch (e) {
      setText(span, before);
      const msg = msgFor(span);
      if (msg) msg.innerHTML = `<span class="err-msg">${esc(e.message)}</span>`;
    }
  };
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); close(false); }
    else if (e.key === "Enter" && (kind !== "textarea" || e.ctrlKey || e.metaKey)) { e.preventDefault(); close(true); }
  });
  box.addEventListener("blur", () => close(true));
}

/** One set of listeners for the whole page (called once from app.js). */
export function initFields() {
  app.addEventListener("click", (e) => {
    const span = e.target.closest("[data-cf]");
    if (span) open(span);
  });
  app.addEventListener("keydown", (e) => {
    const span = e.target.closest?.("[data-cf]");
    if (span && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); open(span); }
  });
  app.addEventListener("change", async (e) => {
    const sel = e.target.closest("[data-cf-select]");
    if (!sel) return;
    const before = sel.dataset.value;
    const after = sel.value;
    try {
      await run(sel, after);
      sel.dataset.value = after;
      showSaved(sel, before, after, (v) => { sel.value = v; sel.dataset.value = v; });
    } catch (err) {
      sel.value = before;
      const msg = msgFor(sel);
      if (msg) msg.innerHTML = `<span class="err-msg">${esc(err.message)}</span>`;
    }
  });
}
