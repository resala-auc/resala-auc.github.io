import { API, RANK, S, Safe, app, call, can, filters, flash, html, part, render, saveSession, set } from "./core.js";
import { applyDraftFilter, viewInbox } from "./pages/inbox.js";
import { viewEvents } from "./pages/events.js";
import { applyPipelineFilter, pipeline, viewEvent } from "./pages/event.js";
import { viewProspect } from "./pages/prospect.js";
import { viewWork } from "./pages/work.js";
import { applyLibFilter, viewLibrary } from "./pages/library.js";
import { viewCompany } from "./pages/company.js";
import { viewSetup } from "./pages/setup.js";
import { viewTeam } from "./pages/team.js";

/* ---------- App shell: sidebar (desktop), icon rail (tablet), bottom bar (phone) ---------- */
// Line icons, 1.8px stroke (DESIGN.md: no emoji in the interface).
const ICON = {
  home: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.5"/>',
  check: '<path d="M4 12.5l5 5L20 6.5"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  building: '<path d="M5 20.5V5a1.5 1.5 0 0 1 1.5-1.5h7A1.5 1.5 0 0 1 15 5v15.5M15 9.5h3.5A1.5 1.5 0 0 1 20 11v9.5M3 20.5h18M8.5 7.5h3M8.5 11h3M8.5 14.5h3"/>',
  plug: '<path d="M9 3v5M15 3v5M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0V8zM12 17v4"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.8c2 .7 3.2 2.4 3.5 5.2"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  out: '<path d="M14 4h4.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H14M10 16.5L14.5 12 10 7.5M14.5 12H4"/>',
};
const icon = (name) => new Safe(`<svg class="ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`);

const MAIN_NAV = [
  { hash: "work", label: "My work", icon: "home" },
  { hash: "inbox", label: "Approvals", icon: "check" },
  { hash: "events", label: "Events", icon: "calendar" },
  { hash: "library", label: "Companies", icon: "building" },
];
const SETTINGS_NAV = [
  { hash: "setup", label: "Connect Claude", icon: "plug" },
  { hash: "team", label: "Team", icon: "users", role: "admin" },
];
const allowed = (item) => !item.role || can(item.role);
// Gold means "this needs you": only Heads get the Approvals count, because only they can approve.
// My work: what's due today or overdue for you.
const badgeFor = (hash) => (hash === "inbox" && can("head") && S.inboxCount ? S.inboxCount
  : hash === "work" && can("member") && S.workCount ? S.workCount : 0);
let activeTab = null;

function navLink(item, cls) {
  const n = badgeFor(item.hash);
  return html`<a class="${cls}" href="#${item.hash}" data-nav="${item.hash}" title="${item.label}" ${activeTab === item.hash ? new Safe('aria-current="page"') : ""}>
    ${icon(item.icon)}<span class="nav-label">${item.label}</span>${n ? html`<span class="badge" aria-label="${n} waiting">${n}</span>` : ""}</a>`;
}

function drawNav() {
  const side = document.getElementById("side");
  const bottom = document.getElementById("bottombar");
  if (!side || !bottom) return;
  if (!S.me) { set(side, ""); set(bottom, ""); return; }
  set(side, html`
    <a class="side-brand" href="#" title="Resala Sponsorship"><img src="assets/logo-bird-white.png" alt="" width="36" height="28"><span class="nav-label">Resala <b>Sponsorship</b></span></a>
    ${MAIN_NAV.filter(allowed).map((i) => navLink(i, "side-link"))}
    <p class="side-group nav-label">Settings</p>
    ${SETTINGS_NAV.filter(allowed).map((i) => navLink(i, "side-link"))}
    <div class="side-me">
      <span class="nav-label"><b dir="auto">${S.me.name || S.me.email}</b><span class="role">${S.me.role}</span></span>
      <button type="button" class="side-link side-signout" data-signout title="Sign out">${icon("out")}<span class="nav-label">Sign out</span></button>
    </div>`);
  const moreOn = SETTINGS_NAV.some((i) => i.hash === activeTab);
  set(bottom, html`
    ${MAIN_NAV.filter(allowed).map((i) => navLink(i, "bottom-link"))}
    <button type="button" class="bottom-link" data-action="more-menu" aria-haspopup="true" aria-expanded="false" aria-controls="more-menu" ${moreOn ? new Safe('aria-current="page"') : ""}>${icon("more")}<span class="nav-label">More</span></button>
    <div class="more-menu" id="more-menu" hidden>
      ${SETTINGS_NAV.filter(allowed).map((i) => navLink(i, "more-link"))}
      <p class="more-me"><b dir="auto">${S.me.name || S.me.email}</b> <span class="role">${S.me.role}</span></p>
      <button type="button" class="more-link" data-signout>${icon("out")}<span class="nav-label">Sign out</span></button>
    </div>`);
}

// Who is signed in decides the layout: sign-in page (no shell) or the app shell.
export function setHeader() {
  document.body.classList.toggle("signed-in", Boolean(S.me));
  drawNav();
}
document.addEventListener("click", (event) => {
  if (!event.target.closest?.("[data-signout]")) return;
  saveSession(null); S.me = null; S.inboxCount = null; window.google?.accounts?.id?.disableAutoSelect?.(); render();
});
const closeMore = () => {
  const menu = document.getElementById("more-menu");
  if (menu) menu.hidden = true;
  document.querySelector('[data-action="more-menu"]')?.setAttribute("aria-expanded", "false");
};
document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeMore(); });
// The bottom bar sits outside #app, so its "More" button has its own listener.
document.addEventListener("click", (event) => {
  const menu = document.getElementById("more-menu");
  const toggle = event.target.closest?.('[data-action="more-menu"]');
  if (toggle && menu) {
    menu.hidden = !menu.hidden;
    toggle.setAttribute("aria-expanded", String(!menu.hidden));
    if (!menu.hidden) menu.querySelector("a, button")?.focus();
    return;
  }
  if (!menu || menu.hidden) return;
  if (event.target.closest?.(".more-link") || !event.target.closest?.("#bottombar")) closeMore();
});

// Breadcrumbs in the top bar: section, then the page's own title (the h1).
const SECTION = { work: "My work", inbox: "Approvals", events: "Events", event: "Events", library: "Companies", company: "Companies", setup: "Connect Claude", team: "Team" };
function drawCrumbs(view) {
  const crumbs = document.getElementById("crumbs");
  if (!crumbs) return;
  const tab = tabOf(view);
  const title = app.querySelector(".page-head h1")?.firstChild?.textContent?.trim();
  const deep = view === "event" || view === "company";
  const sep = html`<span class="crumb-sep" aria-hidden="true">/</span>`;
  // A company on an event: Events / <event> / <company>.
  const evCrumb = view === "event" && location.hash.split("/").length > 2 && pipeline?.event
    ? html`<a href="#event/${encodeURIComponent(pipeline.event.slug)}" dir="auto">${pipeline.event.title}</a>${sep}` : "";
  set(crumbs, deep
    ? html`<a href="#${tab}">${SECTION[view]}</a>${sep}${evCrumb}<b aria-current="page" dir="auto">${title || "…"}</b>`
    : html`<b aria-current="page">${SECTION[view] ?? ""}</b>`);
  document.title = `${deep && title ? title : SECTION[view] ?? "Sponsorship"} | Resala Sponsorship`;
}

export function shell(active, body) {
  if (active !== activeTab) { activeTab = active; drawNav(); }
  return body;
}

export let lastHash = null;
export const homeView = () => "work";
const tabOf = (v) => v === "event" ? "events" : v === "company" ? "library" : v;

export async function renderPage() {
  if (!S.session || !S.me) {
    if (S.session && !S.me) {
      try { S.me = await call("me"); } catch { return; }
    } else { setHeader(); delete app.dataset.rendered; return renderSignIn(); }
  }
  setHeader();
  if (connectRequest) return renderConnect();
  closeMore();
  const [rawView, ...rest] = (location.hash.slice(1) || homeView()).split("/");
  const views = { work: viewWork, inbox: viewInbox, events: viewEvents, event: (slug, domain) => (domain ? viewProspect(slug, domain) : viewEvent(slug)), library: viewLibrary, company: viewCompany, setup: viewSetup, team: viewTeam };
  const view = views[rawView] ? rawView : homeView();
  const arg = rest.map(decodeURIComponent);
  // Redrawing the same page (after a save): keep open companies and the scroll place.
  const same = location.hash === lastHash && app.dataset.rendered === "1";
  const keepOpen = same ? [...app.querySelectorAll("details[data-keep][open]")].map((d) => d.dataset.keep) : [];
  const keepScroll = same ? window.scrollY : null;
  lastHash = location.hash;
  if (!same) { set(app, shell(tabOf(view), html`<div class="card loading" aria-busy="true"><p class="muted">Loading…</p></div>`)); drawCrumbs(view); }
  try {
    if (S.inboxCount === null && view !== "inbox" && view !== "work") {
      call("inbox").then((rows) => { S.inboxCount = rows.length; refreshTabs(); }).catch(() => {});
    }
    if (S.workCount === undefined && view !== "work" && can("member")) {
      S.workCount = 0;
      call("work", { scope: "mine" }).then((w) => { S.workCount = w.counts.mine; refreshTabs(); }).catch(() => {});
    }
    const body = await views[view](...arg);
    set(app, shell(tabOf(view), body));
    app.dataset.rendered = "1";
    drawCrumbs(view);
    refreshTabs();
    for (const id of keepOpen) { const d = app.querySelector(`details[data-keep="${CSS.escape(id)}"]`); if (d) d.open = true; }
    afterRender();
    if (keepScroll !== null) window.scrollTo(0, keepScroll);
    else if (!same) window.scrollTo(0, 0);
  } catch (error) {
    set(app, shell(tabOf(view), html`<div class="card" role="alert"><p class="err-msg">${error.message}</p></div>`));
    delete app.dataset.rendered;
  }
}
window.addEventListener("hashchange", () => render());

// Updates the Approvals count without redrawing the page.
export function refreshTabs() { drawNav(); }

// Runs once a page is on screen: restores filters, opens a linked company.
export function afterRender() {
  const search = document.getElementById("pipe-search");
  if (search) search.value = filters.pipeQ ?? "";
  if (document.getElementById("pipe-rows")) applyPipelineFilter();
  if (document.getElementById("lib-rows")) applyLibFilter();
  if (document.getElementById("draft-list")) applyDraftFilter();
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
      <p>For the sponsorship team. Use the Google account the President added to the team.${connectRequest ? " Then you'll be asked to allow Claude to connect." : ""}</p>
      <div class="signin-box" id="gsi"></div>
      <p class="signin-help">Trouble signing in? Ask the President to add you to the team.</p>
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
