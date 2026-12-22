import { Safe, app, call, day, flash, html, ownerName, render, set } from "./core.js";

/* ---------- Admin edits: forms drawn from the server's rules (editor.js) ---------- */
// Saving makes a new approved version at once (the same checks as Claude's
// drafts, on the server); every version is kept and can be restored.
export let editSchemas = null;
export let editing = null; // { target, title, version, schema, history, locked }

export const editButton = (target, title, label) =>
  html`<button type="button" class="btn-link edit-btn" data-action="edit-open" data-target="${JSON.stringify(target)}" data-title="${title}">✎ ${label}</button>`;

export async function openEditor(target, title) {
  editSchemas ??= await call("edit_schemas");
  const data = await call("edit_get", target);
  editing = { target, title, version: data.version, schema: editSchemas[target.kind], history: data.history, locked: data.locked };
  let dlg = document.getElementById("editor");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "editor"; dlg.className = "editor"; dlg.setAttribute("aria-labelledby", "editor-title");
    dlg.addEventListener("close", () => { editing = null; });
  }
  app.appendChild(dlg); // inside #app, so the page's click handlers work in it
  drawEditor(dlg, data.value, data.empty);
  dlg.showModal();
  dlg.querySelector("#edit-fields [data-path]")?.focus();
}

export function drawEditor(dlg, value, empty = value === null) {
  const e = editing;
  const versions = e.history.slice(1); // the first is what's current
  set(dlg, html`
    <div class="editor-head">
      <h2 id="editor-title">${e.title}</h2>
      <button type="button" class="btn-link editor-x" data-action="edit-close" aria-label="Close">✕</button>
    </div>
    ${e.locked ? html`<p class="notice">${e.locked}</p>` : html`
      <p class="small muted">Saves straight away as the approved version; Claude uses it from now on. The same checks as Claude's drafts apply (no private contact details). Earlier versions stay below.</p>
      <div class="f-root" id="edit-fields">${empty ? html`<p class="notice small">Nothing approved yet: fill it in here, or ask Claude for it.</p>` : ""}${new Safe(SchemaForm.render(e.schema, value))}</div>`}
    ${versions.length ? html`<details class="small versions"><summary>Earlier versions (${versions.length})</summary>
      <ul>${versions.map((v) => html`<li>${day(v.reviewed_at)} · ${v.created_via === "portal-edit" ? html`edited by ${ownerName(v.created_by)}` : html`Claude's draft, approved by ${ownerName(v.reviewed_by ?? "")}${v.edited ? " (with changes)" : ""}`}
        ${e.locked ? "" : html`<button type="button" class="btn-link" data-action="edit-restore" data-id="${v.id}">Restore this version</button>`}</li>`)}</ul></details>` : ""}
    <div class="editor-foot row-actions">
      ${e.locked ? "" : html`<button type="button" class="btn btn-primary" data-action="edit-save">Save</button>`}
      <button type="button" class="btn btn-ghost" data-action="edit-close">${e.locked ? "Close" : "Cancel"}</button>
      <span data-msg></span>
    </div>`);
}

export const editRoot = () => document.getElementById("edit-fields");

// + Add, Remove and optional parts: read the form, change the value, draw the fields again.
export function redrawFields(action, path) {
  const root = editRoot();
  const value = SchemaForm.change(SchemaForm.read(root, editing.schema), editing.schema, action, path);
  set(root, new Safe(SchemaForm.render(editing.schema, value)));
  if (action === "add") {
    const list = root.querySelector(`[data-list="${CSS.escape(JSON.stringify(path))}"]`);
    list?.querySelector(":scope > .f-item:last-of-type [data-path]")?.focus();
  }
}

export async function saveEditor() {
  const msg = document.querySelector("#editor .editor-foot [data-msg]");
  let value;
  try { value = SchemaForm.read(editRoot(), editing.schema); } catch (error) { return flash(msg, false, error.message); }
  const r = await call("edit_save", { ...editing.target, value, version: editing.version });
  flash(msg, true, r.message);
  setTimeout(() => { document.getElementById("editor")?.close(); render(); }, 800);
}

export const isEditing = () => editing !== null;
export const editorMsg = () => document.querySelector("#editor .editor-foot [data-msg]");

export const handlers = {
  "edit-open": (el) => openEditor(JSON.parse(el.dataset.target), el.dataset.title),
  "edit-close": () => document.getElementById("editor")?.close(),
  "edit-save": () => saveEditor(),
  "edit-restore": async (el) => {
    const r = await call("edit_restore", { id: el.dataset.id });
    flash(document.querySelector("#editor .editor-foot [data-msg]"), true, r.message);
    setTimeout(() => { document.getElementById("editor")?.close(); render(); }, 800);
  },
};
