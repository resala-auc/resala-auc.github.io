import { call, day, html, pageHead } from "../core.js";

/* ---------- Events and pipeline ---------- */
export async function viewEvents() {
  const events = await call("events");
  return html`
    ${pageHead("Events")}
    <div class="card">
      ${events.length ? html`<div class="table-wrap"><table class="events">
        <thead><tr><th>Event</th><th class="num">Companies</th><th class="num">Decks</th><th class="num">Won</th><th class="num">To approve</th></tr></thead>
        <tbody>${events.map((e) => html`<tr>
          <td><a class="row-link" href="#event/${encodeURIComponent(e.slug)}"><strong>${e.title}</strong></a>
            <br><span class="small muted">${e.event_date ? day(e.event_date) : "No date yet"}</span>
            <span class="chip">${e.status}</span>${e.has_brief ? "" : html` <span class="chip gold">brief not approved</span>`}${e.archived ? html` <span class="chip">archived</span>` : ""}</td>
          <td class="num">${e.prospects}</td><td class="num">${e.decks ?? ""}</td><td class="num">${e.won ?? ""}</td>
          <td class="num">${e.awaiting_approval ? html`<a href="#inbox">${e.awaiting_approval}</a>` : ""}</td></tr>`)}</tbody>
      </table></div>` : html`<p class="empty">No events yet.</p>`}
      <p class="small muted" style="margin-top:12px">New event? Ask Claude to write the event brief (<code>/event-brief</code>). It shows here once saved.</p>
    </div>`;
}
