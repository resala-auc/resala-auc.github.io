import { Safe, call, flash, html, pageHead, render } from "../core.js";

/* ---------- Team (President) ---------- */
export async function viewTeam() {
  const users = await call("users");
  const roleOpts = (cur) => ["admin", "head", "member", "viewer"].map((r) => html`<option ${r === cur ? new Safe("selected") : ""}>${r}</option>`);
  return html`
    ${pageHead("Team")}
    <div class="card">
      <p><strong>head</strong> approves drafts and manages the pipeline · <strong>member</strong> runs Claude and edits prospects · <strong>viewer</strong> reads only, no contact details · <strong>admin</strong> has full access: edits any approved data, adds companies, manages the team. Give admin to anyone who needs it.</p>
      <div class="table-wrap"><table>
        <thead><tr><th>Person</th><th>Role</th><th>Active</th><th>Claude connections</th><th></th></tr></thead>
        <tbody>${users.map((u) => html`<tr data-user="${u.email}">
          <td><strong>${u.name || "—"}</strong><br><span class="small muted">${u.email}</span></td>
          <td><select data-field="role">${roleOpts(u.role)}</select></td>
          <td><input type="checkbox" data-field="active" ${u.active ? new Safe("checked") : ""} aria-label="Active"></td>
          <td>${u.active_tokens}</td>
          <td><button type="button" class="btn btn-ghost" data-action="save-user">Save</button> <span data-msg></span></td></tr>`)}</tbody>
      </table></div>
      <p class="small muted">Turning someone off revokes their Claude connections immediately.</p>
    </div>
    <div class="card">
      <h2>Add someone</h2>
      <div class="grid-form" id="add-user">
        <label>Google email <input type="email" data-field="email" placeholder="name@aucegypt.edu"></label>
        <label>Name <input type="text" data-field="name" maxlength="120"></label>
        <label>Role <select data-field="role">${roleOpts("member")}</select></label>
        <div style="align-self:end"><button type="button" class="btn btn-navy" data-action="add-user">Add</button> <span data-msg></span></div>
      </div>
    </div>`;
}

export const handlers = {
  "save-user": async (el) => {
    const row = el.closest("[data-user]");
    await call("user_save", { email: row.dataset.user, role: row.querySelector('[data-field="role"]').value, active: row.querySelector('[data-field="active"]').checked });
    flash(row.querySelector("[data-msg]"), true, "Saved.");
  },
  "add-user": async (_el) => {
    const box = document.getElementById("add-user");
    const f = (k) => box.querySelector(`[data-field="${k}"]`).value.trim();
    await call("user_save", { email: f("email"), name: f("name"), role: f("role"), active: true });
    render();
  },
};
