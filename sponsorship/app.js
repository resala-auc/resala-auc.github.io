// The sponsorship portal's entry point. Each page lives in its own file under
// js/ (loaded as modules, so the page's Content-Security-Policy still allows
// only our own scripts):
//
//   core.js     config, safe HTML, session, call(), shared state (S)
//   shell.js    top bar, tabs, router (renderPage), sign-in, "Allow Claude?"
//   content.js  how approved content is shown (briefs, packages, decks…)
//   edit.js     admin edit forms (drawn by editor.js from the server's rules)
//   pages/*.js  one file per page, each with its own button handlers
//
// This file only wires the buttons: one delegated listener for the whole page.
import { alertBox, app, filters, flash, setRenderer } from "./js/core.js";
import { initFields } from "./js/fields.js";
import { initSearch } from "./js/search.js";
import { handlers as shellHandlers, renderPage } from "./js/shell.js";
import { editorMsg, handlers as editHandlers, isEditing, redrawFields } from "./js/edit.js";
import { applyDraftFilter, handlers as inboxHandlers, updatePicked } from "./js/pages/inbox.js";
import { applyPipelineFilter, handlers as eventHandlers } from "./js/pages/event.js";
import { applyLibFilter, handlers as libraryHandlers, setLibSector } from "./js/pages/library.js";
import { handlers as companyHandlers } from "./js/pages/company.js";
import { handlers as setupHandlers } from "./js/pages/setup.js";
import { handlers as teamHandlers } from "./js/pages/team.js";
import { handlers as workHandlers } from "./js/pages/work.js";
import { handlers as peopleHandlers } from "./js/people.js";
import { handlers as prospectHandlers, pickPersonChanged } from "./js/pages/prospect.js";

const handlers = {
  ...shellHandlers, ...editHandlers, ...inboxHandlers, ...eventHandlers,
  ...libraryHandlers, ...companyHandlers, ...setupHandlers, ...teamHandlers, ...workHandlers, ...prospectHandlers, ...peopleHandlers,
};

app.addEventListener("click", async (event) => {
  const form = event.target.closest("[data-form-add], [data-form-remove]");
  if (form && isEditing()) {
    try { redrawFields(form.dataset.formAdd ? "add" : "remove", JSON.parse(form.dataset.formAdd ?? form.dataset.formRemove)); }
    catch (error) { flash(editorMsg(), false, error.message); }
    return;
  }
  const el = event.target.closest("[data-action]");
  if (!el || !handlers[el.dataset.action] || el.tagName === "INPUT") return;
  el.disabled = true;
  try { await handlers[el.dataset.action](el); }
  catch (error) {
    const msg = el.closest(".row-actions, [data-draft], [data-prospect], [data-user], .grid-form, .card, .panel")?.querySelector("[data-msg], #export-msg, #token-msg");
    if (msg) flash(msg, false, error.message); else alertBox(error.message);
  } finally { el.disabled = false; }
});
app.addEventListener("change", async (event) => {
  const el = event.target.closest('input[data-action="company-sponsored"]');
  if (!el) return;
  try { await handlers["company-sponsored"](el); } catch (error) { alertBox(error.message); }
});
// Filter lists (Approvals and Pipeline) and the approve-together ticks.
app.addEventListener("change", (event) => {
  const t = event.target;
  if (t.matches("[data-toggle]") && isEditing()) {
    try { redrawFields(t.checked ? "toggle-on" : "toggle-off", JSON.parse(t.dataset.path)); }
    catch (error) { flash(editorMsg(), false, error.message); }
    return;
  }
  if (t.dataset.select) { filters[t.dataset.select] = t.value; applyDraftFilter(); }
  else if (t.id === "pipe-filter") { filters.pipe = t.value; applyPipelineFilter(); }
  else if (t.id === "lib-sector") setLibSector(t.value);
  else if (t.id === "pick-person") pickPersonChanged(t);
  else if (t.id === "pick-all") {
    for (const box of app.querySelectorAll("#draft-rows .drow:not([hidden]) [data-pick]")) box.checked = t.checked;
    updatePicked();
  } else if (t.matches("[data-pick]")) updatePicked();
});
app.addEventListener("input", (event) => {
  if (event.target.id === "pipe-search") return applyPipelineFilter();
  if (event.target.id === "lib-filter") return applyLibFilter();
});

initFields();
initSearch();
setRenderer(renderPage);
renderPage();
