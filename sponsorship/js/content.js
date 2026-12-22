import { day, egp, html, link, safeUrl } from "./core.js";

export function claims(title, list) {
  if (!list?.length) return "";
  return html`<p><strong>${title}</strong></p><ul class="claims">${list.map((c) => html`<li>${c.text}${c.date ? html` <span class="muted">(${c.date})</span>` : ""}<br>${link(c.source_url)}</li>`)}</ul>`;
}

// How to reach a company: published channels only, each with the page it came from.
export const CHANNEL_LABEL = { email: "Email", phone: "Phone", linkedin: "LinkedIn", website: "Website", form: "Form", other: "Other" };
export function reachValue(c) {
  if (c.channel === "email") return /^[^\s@"<>]+@[^\s@"<>]+\.[A-Za-z]{2,}$/.test(c.value) ? html`<a href="mailto:${c.value}">${c.value}</a>` : c.value;
  if (c.channel === "phone") return html`<a href="tel:${c.value.replace(/[^\d+]/g, "")}">${c.value}</a>`;
  return safeUrl(c.value) ? link(c.value, c.value.replace(/^https?:\/\/(www\.)?/, "").slice(0, 60)) : c.value;
}
export function reach(list, title = "How to reach them") {
  if (!list?.length) return "";
  return html`<p><strong>${title}</strong> <span class="small muted">(published, so check before using)</span></p><ul class="claims">${list.map((c) => html`<li><span class="chip">${CHANNEL_LABEL[c.channel] ?? c.channel}</span> ${reachValue(c)}${c.label ? html` · ${c.label}` : ""}<br>${link(c.source_url, "where it's published")}</li>`)}</ul>`;
}

// A proof point's source: a link, or "event brief" / "organizer" as text.
export const proof = (list) => list?.length ? html`<ul class="claims">${list.map((x) => html`<li>${x.text}<br>${safeUrl(x.source) ? link(x.source) : html`<span class="small muted">from the ${x.source}</span>`}</li>`)}</ul>` : "";

// An event design's colors, read from its flyer. Hex is checked before it goes into a style.
export const swatch = (hex) => /^#[0-9a-f]{6}$/i.test(hex ?? "") ? html`<span class="swatch" style="background:${hex}" title="${hex}"></span>` : "";
export function themeLine(t, label = "Design") {
  if (!t) return "";
  return html`<p class="small"><strong>${label}</strong>: ${swatch(t.primary)}${swatch(t.secondary)}${swatch(t.accent)} ${t.name ?? ""}${t.source ? html` <span class="muted">(from ${t.source})</span>` : ""}<br><span class="muted">Decks blend these colors with Resala's brand.</span></p>`;
}
export const KIND_NAME = { money: "Money", in_kind: "In kind", mixed: "Money + in kind" };

export function packagesBody(p) {
  return html`
    ${p.mode === "review" && p.changes?.length ? html`<p class="notice"><strong>Review of the approved packages.</strong> Changes:</p>
      <ul>${p.changes.map((c) => html`<li><strong>${c.change}</strong>: ${c.reason} ${c.source_urls.map((u, n) => html`${link(u, `source ${n + 1}`)} `)}</li>`)}</ul>` : ""}
    <div class="small grid-form">
      <div><strong>Ask</strong><br>${egp(p.basis.total_ask_egp) || "—"}</div>
      <div><strong>Costs used</strong><br>${p.basis.unit_costs.length ? p.basis.unit_costs.map((u) => html`${u.item}: ${egp(u.cost_egp)} <span class="muted">(${u.source})</span><br>`) : "—"}</div>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Package</th><th>Gives</th><th>Slots</th><th>For</th><th>They get</th></tr></thead>
      <tbody>${p.packages.map((k) => html`<tr>
        <td><strong>${k.name}</strong><br><span class="chip">${KIND_NAME[k.kind] ?? k.kind}</span></td>
        <td>${k.amount_egp !== undefined ? html`${egp(k.amount_egp)}<br>` : ""}${k.in_kind.map((i) => html`${i.quantity} ${i.item}${i.value_egp ? ` (${egp(i.value_egp)})` : ""}<br>`)}${k.floor_egp !== undefined ? html`<span class="small muted">lowest: ${egp(k.floor_egp)}</span>` : ""}</td>
        <td>${k.slots}</td>
        <td class="small">${k.for_sponsor_types.join(", ")}</td>
        <td class="small"><ul>${k.benefits.map((b) => html`<li>${b.text}${b.needs_confirmation ? html` <span class="chip gold">confirm</span>` : ""}</li>`)}</ul><span class="muted">${k.why_this_price}</span></td></tr>`)}</tbody>
    </table></div>
    <p><strong>Covers the ask</strong>: ${p.covers_ask}</p>
    ${p.rules.length ? html`<p><strong>Rules</strong></p><ul>${p.rules.map((t) => html`<li>${t}</li>`)}</ul>` : ""}
    ${p.assumptions.length ? html`<p><strong>Claude assumed</strong></p><ul>${p.assumptions.map((t) => html`<li>${t}</li>`)}</ul>` : ""}`;
}

export function pitchBody(p) {
  return html`
    <p><strong>${p.headline}</strong></p>
    <p>${p.summary}</p>
    <p><strong>The need</strong><br>${p.the_need}</p>
    <p><strong>What sponsors get</strong></p><ul>${p.what_sponsors_get.map((t) => html`<li>${t}</li>`)}</ul>
    ${p.proof_points?.length ? html`<p><strong>Proof</strong></p>${proof(p.proof_points)}` : ""}
    <p><strong>We ask</strong>: ${p.call_to_action}</p>
    <details><summary class="small">First-contact email</summary>
      <p><strong>Subject:</strong> ${p.outreach_email.subject}</p>
      <div class="update" style="white-space:pre-wrap">${p.outreach_email.body}</div>
    </details>`;
}

export function deckBody(p) {
  const pkg = p.package;
  return html`
    <p><strong>${p.title}</strong></p>
    <p><strong>Why ${p.company}</strong><br>${p.why_you}</p>
    <p><strong>What matters to them</strong></p><ul>${p.their_priorities.map((x) => html`<li><strong>${x.priority}</strong>: ${x.how_we_meet_it}</li>`)}</ul>
    <p><strong>Offer: ${pkg.name}</strong>${pkg.based_on ? html` <span class="small muted">(adapted from “${pkg.based_on}”)</span>` : html` <span class="chip gold">custom package</span>`}${pkg.amount_egp ? ` (EGP ${Number(pkg.amount_egp).toLocaleString("en")})` : ""}${pkg.in_kind?.length ? html`<br><span class="small">In kind: ${pkg.in_kind.join(", ")}</span>` : ""}</p>
    <ul>${pkg.benefits.map((t) => html`<li>${t}</li>`)}</ul>
    ${p.proof_points?.length ? html`<p><strong>Proof</strong></p>${proof(p.proof_points)}` : ""}
    ${p.concerns_answered?.length ? html`<p><strong>Their concerns, answered</strong></p><ul>${p.concerns_answered.map((x) => html`<li><strong>${x.concern}</strong>: ${x.answer}</li>`)}</ul>` : ""}
    <p><strong>Next step</strong>: ${p.next_step}</p>
    ${p.theme ? themeLine(p.theme, "Design for this deck") : ""}
    ${(p.source_urls ?? []).length ? html`<p class="small">${p.source_urls.map((u, n) => html`${link(u, `source ${n + 1}`)} `)}</p>` : ""}`;
}

// What a sponsor said in a discussion (logged with /log-update).
export function discussion(dt) {
  if (!dt || !Object.keys(dt).length) return "";
  const list = (title, items) => items?.length ? html`<br><strong>${title}:</strong> ${items.join("; ")}` : "";
  return html`<span class="small">
    ${list("They care about", dt.sponsor_priorities)}
    ${dt.objections?.length ? html`<br><strong>Concerns:</strong> ${dt.objections.map((o) => `${o.concern}${o.our_answer ? ` (we said: ${o.our_answer})` : ""}${o.resolved ? " ✓" : ""}`).join("; ")}` : ""}
    ${list("They asked for", dt.asks)}
    ${dt.budget_signal ? html`<br><strong>Budget:</strong> ${dt.budget_signal}` : ""}
    ${dt.decision_process ? html`<br><strong>How they decide:</strong> ${dt.decision_process}` : ""}</span>`;
}

export function draftBody(d) {
  return html`${d.kind !== "prospect_list" && d.archived_domains?.length
    ? html`<p class="notice">${d.archived_domains[0]} is archived. Restore it under Companies first, or reject this.</p>` : ""}${draftDetails(d)}`;
}

export function draftDetails(d) {
  const p = d.payload;
  if (d.kind === "prospect_list") {
    return html`
      <p class="small muted">Untick any company you don't want in the pipeline.</p>
      <div class="table-wrap"><table>
        <thead><tr><th>Keep</th><th>Company</th><th>Fit</th><th>Type</th><th>Why they fit</th><th>Sources</th></tr></thead>
        <tbody>${p.prospects.map((x, i) => html`
          <tr>
            <td><input type="checkbox" checked data-keep="${i}" aria-label="Keep ${x.name}"></td>
            <td><strong>${x.name}</strong><br><span class="small muted">${x.domain} · ${x.sector}</span>${x.previously_sponsored ? html`<br><span class="chip gold">Sponsored us before</span>` : ""}${x.package_fit ? html`<br><span class="chip">Fits: ${x.package_fit}</span>` : ""}${d.archived_domains?.includes(x.domain) ? html`<br><span class="chip red">Archived: will be skipped</span>` : ""}${d.removed_domains?.includes(x.domain) ? html`<br><span class="chip red">Removed from this event: stays off</span>` : ""}</td>
            <td>${x.fit_score}/5</td>
            <td>${x.sponsor_type}</td>
            <td>${x.why_fit}</td>
            <td>${x.source_urls.map((u, n) => html`${link(u, `source ${n + 1}`)}<br>`)}</td>
          </tr>`)}</tbody>
      </table></div>
      ${p.not_included?.length ? html`<details><summary class="small">Considered but left out (${p.not_included.length})</summary><ul>${p.not_included.map((t) => html`<li>${t}</li>`)}</ul></details>` : ""}`;
  }
  if (d.kind === "fact_sheet") {
    return html`
      ${d.library_verified_at ? html`<p class="notice">The library already has an older sheet for this company (verified ${day(d.library_verified_at)}). Approving replaces it.</p>` : ""}
      ${claims("What they fund", p.what_they_fund)}
      ${claims("CSR focus", p.csr_focus)}
      ${claims("Past student / NGO sponsorships", p.past_student_or_ngo_sponsorships)}
      ${p.size_signal ? claims("Size", [p.size_signal]) : ""}
      ${claims("Recent news", p.recent_news)}
      ${reach(p.public_contacts)}
      ${p.unknowns?.length ? html`<p><strong>Couldn't find</strong></p><ul class="claims">${p.unknowns.map((t) => html`<li>${t}</li>`)}</ul>` : ""}
      <p><strong>Angle for ${d.event_title}</strong><br>${p.angle_for_this_event}</p>
      ${p.package_fit ? html`<p class="small"><strong>Fits package</strong>: ${p.package_fit}</p>` : ""}
      ${(p.angle_source_urls ?? []).map((u) => html`${link(u)}<br>`)}`;
  }
  if (d.kind === "general_pitch") return pitchBody(p);
  if (d.kind === "sponsorship_packages") {
    return html`<p class="small muted">Check the prices against the real costs, and that the team can deliver every benefit marked “confirm”.</p>${packagesBody(p)}`;
  }
  if (d.kind === "personalized_deck") {
    if (!d.file_url) {
      return html`<p class="notice">No slides attached: Claude couldn't upload the file. Approving keeps the text; then ask Claude to build the deck file. Or reject and ask for the slides.</p>${deckBody(p)}`;
    }
    return html`
      ${slidesPreview(d.file_url, `Slides for ${d.company}`)}
      <p class="row-actions" style="margin-top:8px"><a class="btn btn-navy" href="${safeUrl(d.file_url)}" target="_blank" rel="noopener noreferrer">Open the slides ↗</a>
        <span class="small muted">Approve and the deck is ready to send. Something to change? Reject with a comment: Claude updates the slides (<code>/update-deck</code>).</span></p>
      <details class="small"><summary>The deck's text and sources</summary>${deckBody(p)}</details>`;
  }
  if (d.kind === "prospect_angle") {
    return html`<p><strong>Angle for ${d.event_title}</strong><br>${p.angle}</p>${p.package_fit ? html`<p class="small"><strong>Fits package</strong>: ${p.package_fit}</p>` : ""}${(p.source_urls ?? []).map((u) => html`${link(u)}<br>`)}
      <p class="small muted">Uses the company's current library fact sheet. <a href="#company/${encodeURIComponent(d.domain)}">Open it</a>.</p>`;
  }
  // event_brief
  return html`
    <p><strong>${p.one_liner}</strong></p>
    <p>${p.what_happens}</p>
    <div class="grid-form small">
      <div><strong>When</strong><br>${p.date || "—"}</div>
      <div><strong>Audience</strong><br>${p.audience.size} · ${p.audience.who}</div>
      <div><strong>Money ask</strong><br>${p.ask.money_egp ? `EGP ${Number(p.ask.money_egp).toLocaleString("en")}` : "—"}</div>
      <div><strong>In-kind</strong><br>${p.ask.in_kind.join(", ") || "—"}</div>
    </div>
    ${p.reach_channels.length ? html`<p><strong>Reach</strong>: ${p.reach_channels.join(" · ")}</p>` : ""}
    ${p.tiers.length ? html`<p><strong>Tiers</strong></p><ul>${p.tiers.map((t) => html`<li><strong>${t.name}</strong>${t.amount_egp ? ` (EGP ${Number(t.amount_egp).toLocaleString("en")})` : ""}: ${t.benefits.join("; ")}</li>`)}</ul>` : ""}
    <p><strong>Ideal sponsors</strong>: ${p.ideal_sponsor_profile.sectors.join(", ")}. ${p.ideal_sponsor_profile.why}</p>
    ${p.assumptions.length ? html`<p><strong>Claude assumed</strong></p><ul>${p.assumptions.map((t) => html`<li>${t}</li>`)}</ul>` : ""}
    ${themeLine(p.theme, "Event design")}`;
}

// A look at the slides inside the page (Google shows it to people in the team's Shared Drive).
export function slidesPreview(url, title) {
  const id = /\/d\/([A-Za-z0-9_-]{10,})/.exec(url)?.[1];
  if (!id) return "";
  const src = url.includes("/presentation/")
    ? `https://docs.google.com/presentation/d/${id}/embed?start=false&loop=false`
    : `https://drive.google.com/file/d/${id}/preview`;
  return html`<div class="slides-frame"><iframe src="${src}" title="${title}" loading="lazy" allowfullscreen></iframe></div>
    <p class="small muted">Can't see the slides? Sign in to Google with the account in the team's Shared Drive, or use Open the slides.</p>`;
}
