// People at a company: typed by the team, kept in the portal, never sent to Claude.
// Shared by the company page and the company-on-an-event page.
import { app, call, can, day, flash, html, ownerName, render, set } from "./core.js";

const initials = (p) => (p.name || p.email || p.phone || "?").split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");

export const LOCK_NOTE = html`<p class="lock-note small">Typed by the team. Stays in the portal; Claude never sees it.</p>`;

/** A form for a new person (person = {}) or to change one. Fields use data-pf, not data-field, so the prospect Save never picks them up. */
export function personForm(person, { domain = "", prospectId = "", cancel = true } = {}) {
  const v = (k) => person[k] ?? "";
  return html`
    <div class="person-form grid-form" data-person-form data-id="${person.id ?? ""}" data-domain="${domain}" data-prospect="${prospectId}">
      <label>Name <input type="text" data-pf="name" value="${v("name")}" maxlength="200" autocomplete="off"></label>
      <label>Role <input type="text" data-pf="role" value="${v("role")}" maxlength="120" placeholder="e.g. CSR manager" autocomplete="off"></label>
      <label>Email <input type="email" data-pf="email" value="${v("email")}" maxlength="200" autocomplete="off"></label>
      <label>Phone <input type="tel" data-pf="phone" value="${v("phone")}" maxlength="60" autocomplete="off"></label>
      <label class="span-2">Notes <span class="small muted">(about this person, for the team)</span><textarea data-pf="notes" rows="2" maxlength="2000">${v("notes")}</textarea></label>
      <div class="row-actions span-2">
        <button type="button" class="btn btn-primary" data-action="person-save">${person.id ? "Save" : prospectId ? "Add and pick" : "Add person"}</button>
        ${cancel ? html`<button type="button" class="btn btn-ghost" data-action="person-cancel">Cancel</button>` : ""}
        <span data-msg></span>
      </div>
    </div>`;
}

/** One person, with Copy email, Change, Make main contact and (Heads) Remove. */
export function personCard(p, domain) {
  const contact = [p.email, p.phone].filter(Boolean);
  return html`
    <li class="person" data-person="${p.id}">
      <span class="avatar" aria-hidden="true">${initials(p)}</span>
      <div class="person-text">
        <div><strong dir="auto">${p.name || p.email || p.phone}</strong>${p.is_main ? html` <span class="chip gold">Main contact</span>` : ""}</div>
        ${p.role ? html`<div class="small muted">${p.role}</div>` : ""}
        ${contact.length ? html`<div class="person-contact">${p.email ? html`<a href="mailto:${p.email}">${p.email}</a>` : ""}${p.email && p.phone ? " · " : ""}${p.phone ? html`<a href="tel:${p.phone.replace(/[^\d+]/g, "")}">${p.phone}</a>` : ""}</div>` : ""}
        ${p.notes ? html`<p class="small person-notes" dir="auto">${p.notes}</p>` : ""}
        <div class="small muted">Added${p.added_by ? ` by ${ownerName(p.added_by)}` : ""}${p.created_at ? ` · ${day(p.created_at)}` : ""}</div>
        <div class="person-edit" hidden>${personForm(p, { domain })}</div>
      </div>
      <div class="person-actions">
        ${p.email ? html`<button type="button" class="btn btn-secondary btn-sm" data-action="copy-text" data-text="${p.email}">Copy email</button>` : ""}
        <button type="button" class="btn btn-ghost btn-sm" data-action="person-edit">Change</button>
        ${!p.is_main ? html`<button type="button" class="btn btn-ghost btn-sm" data-action="person-main" data-id="${p.id}">Make main contact</button>` : ""}
        ${can("head") ? html`<button type="button" class="btn btn-ghost btn-sm danger" data-action="person-remove" data-id="${p.id}" data-name="${p.name || p.email || p.phone}">Remove</button>` : ""}
      </div>
    </li>`;
}

function readForm(box) {
  const out = {};
  for (const el of box.querySelectorAll("[data-pf]")) out[el.dataset.pf] = el.value.trim();
  return out;
}

let toastTimer;
function toast(content) {
  const el = app.querySelector("[data-toast]");
  if (!el) return;
  set(el, content);
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.remove("show"); el.textContent = ""; }, 5000);
}

export const handlers = {
  "person-open": () => {
    const box = app.querySelector(".person-new");
    box.hidden = !box.hidden;
    if (!box.hidden) box.querySelector('[data-pf="name"]').focus();
  },
  "person-cancel": (el) => {
    const edit = el.closest(".person-edit, .person-new");
    if (edit) edit.hidden = true;
    const pick = document.getElementById("pick-person");
    if (pick?.value === "__new") pick.value = pick.dataset.current ?? "";
  },
  "person-edit": (el) => {
    const box = el.closest("[data-person]").querySelector(".person-edit");
    box.hidden = !box.hidden;
    if (!box.hidden) box.querySelector('[data-pf="name"]').focus();
  },
  "person-save": async (el) => {
    const box = el.closest("[data-person-form]");
    const f = readForm(box);
    const msg = box.querySelector("[data-msg]");
    if (!f.name && !f.email && !f.phone) return flash(msg, false, "Give a name, an email or a phone number.");
    const { id, domain, prospect } = box.dataset;
    await call("person_save", { ...f, ...(id ? { id } : { domain }), ...(prospect ? { prospect_id: prospect } : {}) });
    flash(msg, true, "Saved.");
    setTimeout(render, 500);
  },
  "person-main": async (el) => {
    const card = el.closest("[data-person]");
    const p = readForm(card.querySelector("[data-person-form]"));
    await call("person_save", { id: el.dataset.id, ...p, is_main: true });
    render();
  },
  "person-remove": async (el) => {
    await call("person_remove", { id: el.dataset.id });
    el.closest("[data-person]").hidden = true;
    toast(html`<span>${el.dataset.name} removed.</span> <button type="button" class="btn-link" data-action="person-undo" data-id="${el.dataset.id}">Undo</button>`);
  },
  "person-undo": async (el) => {
    await call("person_restore", { id: el.dataset.id });
    const t = el.closest("[data-toast]");
    if (t) { t.classList.remove("show"); t.textContent = ""; }
    render();
  },
};
