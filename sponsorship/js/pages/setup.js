import { API, SKILLS, call, day, flash, html, pageHead, render } from "../core.js";

/* ---------- Connect Claude ---------- */
export let newToken = null;
export async function viewSetup() {
  const tokens = await call("tokens");
  const fresh = newToken; newToken = null;
  return html`
    ${pageHead("Connect Claude")}
    <div class="card">
      <h2>New here? Let Claude set it up</h2>
      <p>Download the <a href="CLAUDE-SETUP.md" download>setup guide</a>, attach it in a Claude chat and say “help me set this up”. Claude walks you through everything below, one step at a time.</p>
      <p class="small muted">To open the team's decks, your Google account must be in the team's Shared Drive: ask the President to add you.</p>
    </div>
    <div class="card">
      <h2>Connect the Claude app</h2>
      <p>For claude.ai, the Claude desktop app and the phone app. No key to copy: you sign in with Google.</p>
      <ol>
        <li>In Claude, open <strong>Settings → Connectors → Add custom connector</strong>.</li>
        <li>Name it <strong>Resala sponsorship</strong>, and paste this address:
          <div class="token-box">${API}/mcp</div></li>
        <li>Click <strong>Connect</strong>. Claude opens this portal: sign in and click <strong>Allow</strong>.</li>
        <li>In <strong>Settings → Capabilities</strong>, turn on <strong>Code execution and file creation</strong>. Under its network access, allow package managers and these two domains, so Claude can put decks in the team's Drive:
          <div class="token-box">${new URL(API).host}<br>resala-auc.github.io</div>
          <span class="small muted">On a Team plan only an owner can change this: ask the President. If you can't add domains, decks come as a file to drag into Drive.</span></li>
        <li>Add the sponsorship skills so Claude knows the team's way of working: download
          ${SKILLS.map((s, i) => html`${i ? ", " : ""}<a href="skills/${s}.zip" download>${s}</a>`)},
          then upload each in <strong>Settings → Capabilities → Skills</strong>. When a skill is updated, delete the old one and upload it again.</li>
        <li>Open a <strong>new chat</strong> (old chats keep the old tools) and ask “who am I in Resala sponsorship?”.</li>
      </ol>
      <p class="small muted">Using Claude with your organisation's plan? An owner may need to add the connector first.</p>
    </div>
    <div class="card">
      <h2>Connect Claude Code</h2>
      <p>Claude Code on your laptop saves its research here through a personal connection. Make one, then give it to Claude once.</p>
      <ol>
        <li>Install the plugin (once per laptop). In a terminal:
          <pre class="cmd">curl -fsSL https://raw.githubusercontent.com/resala-auc/resala-auc.github.io/main/plugins/sponsorship/setup.sh | bash</pre>
          <span class="small muted">Windows (PowerShell): <code>irm https://raw.githubusercontent.com/resala-auc/resala-auc.github.io/main/plugins/sponsorship/setup.ps1 | iex</code></span></li>
        <li>Make a connection below and copy it.</li>
        <li>In Claude Code, type <code>/plugin configure sponsorship@resala-auc</code> and paste it into <strong>Sponsorship connection</strong> (the setup script above can also ask you for it). Never paste it into the chat itself.</li>
        <li>Restart Claude Code, then type <code>/sponsorship-setup</code> to check it works.</li>
        <li>Building deck files? Install the PowerPoint library once: <code>python3 -m pip install --user python-pptx</code>. LibreOffice and the fonts Bebas Neue and Montserrat (fonts.google.com) let Claude check each slide by eye.</li>
      </ol>
      ${fresh ? html`
        <p class="notice"><strong>Copy this now.</strong> It is shown once. Anyone who has it can save drafts as you, so don't share it or paste it in a chat.</p>
        <div class="token-box" id="token-value">${fresh.token}</div>
        <div class="row-actions"><button type="button" class="btn btn-primary" data-action="copy-token">Copy</button><span data-msg id="copy-msg"></span></div>` : ""}
      <div class="row-actions">
        <input type="text" id="token-label" placeholder="Which laptop? e.g. My MacBook" maxlength="60">
        <button type="button" class="btn btn-navy" data-action="new-token">Make a connection</button>
        <span data-msg id="token-msg"></span>
      </div>
    </div>
    <div class="card">
      <h2>Your connections</h2>
      ${tokens.length ? html`<div class="table-wrap"><table>
        <thead><tr><th>Connection</th><th>Made</th><th>Last used</th><th>Expires</th><th></th></tr></thead>
        <tbody>${tokens.map((t) => html`<tr>
          <td>${t.label}</td><td>${day(t.created_at)}</td><td>${day(t.last_used_at) || "never"}</td>
          <td>${t.revoked_at ? html`<span class="chip red">revoked</span>` : t.active ? day(t.expires_at) : html`<span class="chip red">expired</span>`}</td>
          <td>${t.active ? html`<button type="button" class="btn btn-ghost" data-action="revoke" data-id="${t.id}">Revoke</button>` : ""}</td></tr>`)}</tbody>
      </table></div>` : html`<p class="empty">None yet.</p>`}
      <p class="small muted">Lost a laptop, or done with a Claude app connection? Revoke it here; it stops working at once.</p>
    </div>`;
}

export const handlers = {
  "new-token": async () => {
    newToken = await call("token_create", { label: document.getElementById("token-label").value.trim() });
    render();
  },
  "copy-token": async () => {
    await navigator.clipboard.writeText(document.getElementById("token-value").textContent.trim());
    flash(document.getElementById("copy-msg"), true, "Copied. Paste it into /plugin configure sponsorship@resala-auc.");
  },
  revoke: async (el) => { await call("token_revoke", { id: el.dataset.id }); render(); },
};
