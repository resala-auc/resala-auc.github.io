// Never run inside someone else's frame: an invisible portal under a fake page
// could trick a click on "Allow" or "Approve" (clickjacking).
if (window.top !== window.self) {
  document.documentElement.innerHTML = "";
  throw new Error("The sponsorship portal can't be shown inside another page.");
}

// The sponsorship portal. Loaded as a file (not inline) so the page's
// Content-Security-Policy can refuse every script that isn't ours or Google's.
/* ---------- Config ---------- */
export const PROD_API = "https://upnmxdgqdkvgzfwqaicb.supabase.co/functions/v1/sponsorship-api";
// A different API only on a developer's own machine: elsewhere a crafted
// link could send your Google sign-in to someone else's server.
export const LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);
export const API = (LOCAL && new URLSearchParams(location.search).get("api")) || PROD_API;
// Sign-in lives only in this tab (sessionStorage): closing the tab signs out,
// so a sign-in never sits in the browser for hours.
export const SESSION_KEY = "resala-sponsorship-session";
try { localStorage.removeItem(SESSION_KEY); } catch {} // left over from the first version
export const STAGES = ["approved", "contacted", "in_discussion", "deck_sent", "won", "lost"];
export const STAGE_LABEL = { approved: "Approved", contacted: "Contacted", in_discussion: "In discussion", deck_sent: "Deck sent", won: "Won", lost: "Lost" };
export const INTERESTS = ["unknown", "interested", "maybe", "not_interested", "no_reply"];
export const INTEREST_LABEL = { unknown: "Not known yet", interested: "Interested", maybe: "Maybe", not_interested: "Not interested", no_reply: "No reply" };
export const INTEREST_CHIP = { interested: "green", maybe: "gold", not_interested: "red", no_reply: "grey" };
export const DECK_STATES = ["none", "pending", "approved", "ready", "sent"];
export const DECK_LABEL = { none: "No deck yet", pending: "Deck waiting approval", approved: "Deck to build", ready: "Deck ready, not sent", sent: "Deck sent" };
export const KIND_LABEL = { event_brief: "Event brief", prospect_list: "Prospect list", fact_sheet: "Fact sheet", prospect_angle: "Angle", general_pitch: "General pitch", personalized_deck: "Deck", sponsorship_packages: "Packages" };
export const RANK = { viewer: 0, member: 1, head: 2, admin: 3 };
// Skills offered as downloads for the Claude app (built into skills/*.zip).
export const SKILLS = ["event-brief", "sponsorship-packages", "prospect-list", "fact-sheet", "general-pitch", "log-update", "personalized-deck", "update-deck"];

/* ---------- Safe HTML: everything interpolated is escaped unless it is already Safe ---------- */
export class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
export const esc = (v) => String(v ?? "").replace(/[&<>"'`]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" }[c]));
export const part = (v) => v instanceof Safe ? v.s : Array.isArray(v) ? v.map(part).join("") : v == null || v === false ? "" : esc(v);
export const html = (strings, ...values) => new Safe(strings.reduce((out, s, i) => out + part(values[i - 1]) + s));
// Page title row: one h1 per page (serif), an optional gold "needs you" badge,
// a muted line under it and buttons on the right.
export const pageHead = (title, { badge = "", sub = "", actions = "" } = {}) => html`
  <header class="page-head">
    <div class="page-head-text"><h1 dir="auto">${title}${badge ? html` <span class="badge">${badge}</span>` : ""}</h1>${sub ? html`<p class="page-sub">${sub}</p>` : ""}</div>
    ${actions ? html`<div class="page-actions">${actions}</div>` : ""}
  </header>`;
export const safeUrl = (u) => { try { const x = new URL(String(u)); return x.protocol === "https:" || x.protocol === "http:" ? x.href : ""; } catch { return ""; } };
export const link = (u, text) => { const href = safeUrl(u); return href ? html`<a class="src" href="${href}" target="_blank" rel="noopener noreferrer">${text ?? href}</a>` : html`<span class="src">${u}</span>`; };
export const day = (v) => { if (!v) return ""; const d = new Date(v); return isNaN(d) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }); };
export const isoDay = (v) => v ? new Date(v).toISOString().slice(0, 10) : "";

/* ---------- Shared state (changed from several pages) ---------- */
export const S = { session: null, me: null, inboxCount: null, workCount: undefined, openAfterRender: null };
/* ---------- Session ---------- */
try { S.session = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "null"); } catch {}
if (!S.session || S.session.expiresAt < Date.now() + 60_000) S.session = null;
export const saveSession = (s) => { S.session = s; try { s ? sessionStorage.setItem(SESSION_KEY, JSON.stringify(s)) : sessionStorage.removeItem(SESSION_KEY); } catch {} };
export const can = (role) => S.me && RANK[S.me.role] >= RANK[role];

export async function call(action, body = {}) {
  const res = await fetch(`${API}/portal`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(S.session ? { Authorization: `Bearer ${S.session.token}` } : {}) },
    body: JSON.stringify({ action, ...body }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && action !== "signin") { saveSession(null); S.me = null; render(); throw new Error("Sign in again."); }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}

/* ---------- Rendering ---------- */
export const app = document.getElementById("app");
export const set = (el, content) => { el.innerHTML = part(content); };
export const flash = (el, ok, text) => set(el, html`<span class="${ok ? "ok-msg" : "err-msg"}" role="status">${text}</span>`);

// Filters are kept while you stay in the portal.
export const filters = { draftEvent: "all", draftKind: "all", pipe: "all", pipeQ: "", pipeSel: "", draftSel: "" };

export const egp = (n) => n || n === 0 ? `EGP ${Number(n).toLocaleString("en")}` : "";
export const ownerName = (email) => email === S.me.email ? "You" : String(email).split("@")[0];
export const shortDay = (v) => { if (!v) return ""; const d = new Date(v); return isNaN(d) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }); };

// A Drive problem in a reply (e.g. the server's account lacks a role in the
// Shared Drive) stays on screen until it's dismissed, instead of flashing by.
export const driveProblem = (message) => /Drive problem/.test(message ?? "");
export function showDriveProblem(message) {
  const box = document.getElementById("drive-problem") ?? document.createElement("div");
  box.id = "drive-problem"; box.className = "notice error"; box.setAttribute("role", "alert");
  set(box, html`<strong>Google Drive:</strong> ${message.replace(/^.*?Drive problem:\s*/, "")}
    <button type="button" class="btn-link" data-action="dismiss-drive-problem">OK</button>`);
  app.prepend(box);
}
export function afterChange(msg, message, delay = 900) {
  flash(msg, true, message);
  if (driveProblem(message)) { render().then(() => showDriveProblem(message)); return; }
  setTimeout(render, delay);
}

export function alertBox(text) {
  const box = document.createElement("p");
  box.className = "form-alert"; box.setAttribute("role", "alert"); box.textContent = text;
  app.prepend(box); setTimeout(() => box.remove(), 6000);
}

// The page draws itself through shell.js; set once at start (avoids an import loop).
let renderFn = () => {};
export const setRenderer = (fn) => { renderFn = fn; };
export const render = (...args) => renderFn(...args);
