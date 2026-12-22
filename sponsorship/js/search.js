// Search in the top bar: companies (and the main person there) and events.
// Loads the lists once on first focus, keeps them a minute, filters as you type.
// Arrow keys move, Enter opens, Esc closes.
import { S, call, html, set } from "./core.js";

let cache = null;
let loadedAt = 0;

async function load() {
  if (cache && Date.now() - loadedAt < 60_000) return cache;
  const [companies, events] = await Promise.all([call("library", { include_archived: false }), call("events")]);
  cache = [
    ...events.filter((e) => !e.archived).map((e) => ({ href: `#event/${encodeURIComponent(e.slug)}`, title: e.title, sub: "Event", text: `${e.title} ${e.slug}`.toLowerCase() })),
    ...companies.map((c) => {
      const m = c.main_contact;
      const person = m ? (m.name || m.email || "") : "";
      return { href: `#company/${encodeURIComponent(c.domain)}`, title: c.name, sub: [c.sector, person].filter(Boolean).join(" · ") || c.domain, text: `${c.name} ${c.domain} ${c.sector ?? ""} ${person}`.toLowerCase() };
    }),
  ];
  loadedAt = Date.now();
  return cache;
}

export function initSearch() {
  const input = document.getElementById("top-search");
  const list = document.getElementById("top-search-results");
  if (!input || !list) return;
  let active = -1;
  const items = () => [...list.querySelectorAll("a")];
  const close = () => { list.hidden = true; active = -1; input.setAttribute("aria-expanded", "false"); };
  const mark = () => items().forEach((a, i) => a.setAttribute("aria-selected", String(i === active)));

  input.addEventListener("focus", () => { if (S.me) load().catch(() => {}); });
  input.addEventListener("input", async () => {
    const q = input.value.trim().toLowerCase();
    if (!q) return close();
    let rows;
    try { rows = await load(); } catch { return close(); }
    const hits = rows.filter((r) => q.split(/\s+/).every((w) => r.text.includes(w))).slice(0, 8);
    set(list, hits.length
      ? html`${hits.map((r) => html`<li><a href="${r.href}" role="option" aria-selected="false"><b dir="auto">${r.title}</b><span>${r.sub}</span></a></li>`)}`
      : html`<li class="none">Nothing matches “${input.value.trim()}”.</li>`);
    list.hidden = false;
    active = hits.length ? 0 : -1;
    mark();
    input.setAttribute("aria-expanded", "true");
  });
  input.addEventListener("keydown", (e) => {
    const a = items();
    if (e.key === "ArrowDown" && a.length) { e.preventDefault(); active = (active + 1) % a.length; mark(); }
    else if (e.key === "ArrowUp" && a.length) { e.preventDefault(); active = (active - 1 + a.length) % a.length; mark(); }
    else if (e.key === "Enter" && a[active]) { e.preventDefault(); location.hash = a[active].getAttribute("href"); input.value = ""; close(); input.blur(); }
    else if (e.key === "Escape") { close(); input.blur(); }
  });
  list.addEventListener("click", (e) => { if (e.target.closest("a")) { input.value = ""; close(); } });
  document.addEventListener("click", (e) => { if (!e.target.closest(".top-search")) close(); });
  // "/" jumps to the search box from anywhere that isn't a text field.
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !e.target.closest("input, textarea, select, [contenteditable]") && S.me) { e.preventDefault(); input.focus(); }
  });
}
