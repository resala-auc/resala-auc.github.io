import { API, RANK, S, Safe, app, call, can, filters, flash, html, part, render, saveSession, set } from "./core.js";
import { applyDraftFilter, viewInbox } from "./pages/inbox.js";
import { viewEvents } from "./pages/events.js";
import { applyPipelineFilter, viewEvent } from "./pages/event.js";
import { viewLibrary } from "./pages/library.js";
import { viewCompany } from "./pages/company.js";
import { viewSetup } from "./pages/setup.js";
import { viewTeam } from "./pages/team.js";

// The slim bar at the top: who is signed in, and Sign out. The big banner is
// only for the sign-in page.
export function setHeader() {
  document.body.classList.toggle("signed-in", Boolean(S.me));
  const who = document.getElementById("who");
  if (!who) return;
  set(who, S.me ? html`<span class="who-name">${S.me.name || S.me.email} <span class="who-role">${S.me.role}</span></span>
    <button type="button" class="btn-link" id="signout">Sign out</button>` : "");
}
document.addEventListener("click", (event) => {
  if (event.target.id !== "signout") return;
  saveSession(null); S.me = null; S.inboxCount = null; window.google?.accounts?.id?.disableAutoSelect?.(); render();
});

export function shell(active, body) {
  const tab = (hash, label, extra = "") => html`<a href="#${hash}" ${active === hash ? new Safe('aria-current="page"') : ""}>${label}${extra}</a>`;
  return html`
    <nav class="tabs" aria-label="Sections">
      ${tab("inbox", "Approvals", S.inboxCount ? html`<span class="count" aria-label="${S.inboxCount} waiting">${S.inboxCount}</span>` : "")}
      ${tab("events", "Events")}
      ${tab("library", "Companies")}
      ${tab("setup", "Connect Claude")}
      ${can("admin") ? tab("team", "Team") : ""}
    </nav>
    ${body}`;
}

export let lastHash = null;
export const homeView = () => (can("head") ? "inbox" : "events");

export async function renderPage() {
  if (!S.session || !S.me) {
    if (S.session && !S.me) {
      try { S.me = await call("me"); } catch { return; }
    } else { setHeader(); return renderSignIn(); }
  }
  setHeader();
  if (connectRequest) return renderConnect();
  const [view, ...rest] = (location.hash.slice(1) || homeView()).split("/");
  const arg = rest.map(decodeURIComponent);
  const tabOf = (v) => v === "event" ? "events" : v === "company" ? "library" : v;
  // Redrawing the same page (after a save): keep open companies and the scroll place.
  const same = location.hash === lastHash && app.querySelector("nav.tabs");
  const keepOpen = same ? [...app.querySelectorAll("details.prospect[open]")].map((d) => d.dataset.prospect) : [];
  const keepScroll = same ? window.scrollY : null;
  lastHash = location.hash;
  if (!same) set(app, shell(tabOf(view), html`<div class="card"><p class="muted">Loading…</p></div>`));
  try {
    const views = { inbox: viewInbox, events: viewEvents, event: viewEvent, library: viewLibrary, company: viewCompany, setup: viewSetup, team: viewTeam };
    if (S.inboxCount === null && view !== "inbox") {
      call("inbox").then((rows) => { S.inboxCount = rows.length; refreshTabs(); }).catch(() => {});
    }
    const body = await (views[view] ?? views[homeView()])(...arg);
    set(app, shell(tabOf(view), body));
    for (const id of keepOpen) { const d = app.querySelector(`details.prospect[data-prospect="${CSS.escape(id)}"]`); if (d) d.open = true; }
    afterRender();
    if (keepScroll !== null) window.scrollTo(0, keepScroll);
  } catch (error) {
    set(app, shell(tabOf(view), html`<div class="card"><p class="err-msg">${error.message}</p></div>`));
  }
}
window.addEventListener("hashchange", () => render());

// Updates the Approvals count without redrawing the page.
export function refreshTabs() {
  const tab = app.querySelector('nav.tabs a[href="#inbox"]');
  if (!tab) return;
  tab.querySelector(".count")?.remove();
  if (S.inboxCount) tab.insertAdjacentHTML("beforeend", part(html`<span class="count" aria-label="${S.inboxCount} waiting">${S.inboxCount}</span>`));
}

// Runs once a page is on screen: restores filters, opens a linked company.
export function afterRender() {
  const search = document.getElementById("pipe-search");
  if (search) search.value = filters.pipeQ ?? "";
  if (document.getElementById("pipe-rows")) applyPipelineFilter();
  if (document.getElementById("draft-list")) applyDraftFilter();
  if (S.openAfterRender) {
    const row = app.querySelector(`[data-domain="${CSS.escape(S.openAfterRender)}"]`);
    S.openAfterRender = null;
    if (row) { row.open = true; row.scrollIntoView({ block: "start" }); }
  }
}
/* ---------- "Allow Claude?" (the Claude app connecting; see oauth.ts on the server) ---------- */
// The server signs the request (10 minutes, can't be altered); the portal just
// passes it back with the person's answer.
export const connectRequest = new URLSearchParams(location.search).get("connect");
export const leaveConnect = () => { location.replace(location.pathname + "#setup"); };

export async function renderConnect() {
  const fail = (message) => set(app, html`
    <div class="card"><h2>Connect Claude</h2><p class="err-msg">${message}</p>
      <div class="row-actions"><button type="button" class="btn btn-ghost" data-action="connect-leave">Go to the portal</button></div></div>`);
  let info;
  try { info = await call("connect_info", { connect: connectRequest }); }
  catch (error) { return fail(error.message); }
  set(app, html`
    <div class="card">
      <h2>Connect ${info.app}?</h2>
      <p>${info.app} wants to use the sponsorship system as <strong>${info.email}</strong> (${info.role}).</p>
      <ul>
        <li>It can read events, the company library and approved fact sheets.</li>
        ${RANK[info.role] >= RANK.member ? html`<li>It can save drafts (a Head approves them) and log updates as you.</li>` : html`<li>As a viewer, it can only read.</li>`}
        <li>It never sees contact details or notes.</li>
      </ul>
      <p class="notice">Only click Allow if <strong>you</strong> just clicked Connect in ${info.app}. If someone sent you this link, click Cancel.</p>
      <div class="row-actions">
        <button type="button" class="btn btn-primary" data-action="connect-allow">Allow</button>
        <button type="button" class="btn btn-ghost" data-action="connect-deny">Cancel</button>
        <span data-msg id="connect-msg"></span>
      </div>
      <p class="small muted">You can disconnect it any time under Connect Claude.</p>
    </div>`);
}

export async function decideConnect(approve) {
  try {
    const { redirect } = await call("connect_decide", { connect: connectRequest, approve });
    location.assign(redirect);
  } catch (error) { flash(document.getElementById("connect-msg"), false, error.message); }
}

/* ---------- Sign in ---------- */
export async function renderSignIn() {
  set(app, html`
    <div class="card">
      <h2>Sign in</h2>
      <p>For the sponsorship team. Sign in with the Google account the President added to the team.${connectRequest ? " Then you'll be asked to allow Claude to connect." : ""}</p>
      <div class="signin-box" id="gsi"></div>
      <p id="signin-msg"></p>
    </div>`);
  const msg = document.getElementById("signin-msg");
  try {
    const { googleClientId } = await fetch(`${API}/config`).then((r) => r.json());
    if (!googleClientId) throw new Error("Google sign-in is not set up on the server yet.");
    await new Promise((resolve, reject) => {
      if (window.google?.accounts?.id) return resolve();
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client"; s.async = true; s.onload = resolve;
      s.onerror = () => reject(new Error("Could not load Google sign-in. Check your connection or ad blocker."));
      document.head.appendChild(s);
    });
    google.accounts.id.initialize({
      client_id: googleClientId, auto_select: false,
      callback: async ({ credential }) => {
        try {
          const r = await call("signin", { credential });
          saveSession({ token: r.token, expiresAt: r.expiresAt });
          S.me = r.me;
          render();
        } catch (error) { flash(msg, false, error.message); }
      },
    });
    google.accounts.id.renderButton(document.getElementById("gsi"), { theme: "outline", size: "large", shape: "pill", width: 260 });
  } catch (error) { flash(msg, false, error.message); }
}

export const handlers = {
  "dismiss-drive-problem": () => document.getElementById("drive-problem")?.remove(),
  "connect-allow": () => decideConnect(true),
  "connect-deny": () => decideConnect(false),
  "connect-leave": leaveConnect,
};
