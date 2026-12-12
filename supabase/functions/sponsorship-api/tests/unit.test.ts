import { assert, assertEquals, assertThrows } from "jsr:@std/assert@1";
import { findContacts, normalizeDomain, slugify, stripContacts } from "../lib/text.ts";
import { checkDraft } from "../lib/schemas.ts";

Deno.test("normalizeDomain", () => {
  assertEquals(normalizeDomain("https://www.SCBank.com.eg/en/"), "scbank.com.eg");
  assertEquals(normalizeDomain("nestle.com-egypt"), "nestle.com-egypt");
  assertEquals(normalizeDomain("http://Nestle.com/x-egypt"), "nestle.com");
  assertEquals(normalizeDomain("bm.eg:443"), "bm.eg");
  assertThrows(() => normalizeDomain("not a domain"));
  assertThrows(() => normalizeDomain(""));
  assertThrows(() => normalizeDomain("javascript:alert(1)"));
});

Deno.test("slugify", () => {
  assertEquals(slugify("Ramadan Packs 2027!"), "ramadan-packs-2027");
  assertThrows(() => slugify("رمضان"));
});

Deno.test("contacts found and stripped", () => {
  const t = "Call Ahmed on 0101 234 5678 or +20 122 345 6789, mail a.b@x.com.eg, office 02 2345 6789";
  assertEquals(findContacts(t).length, 4);
  const s = stripContacts(t);
  assert(!/\d{4}/.test(s.replace(/\[phone removed\]/g, "")), s);
  assert(!s.includes("@"), s);
  assertEquals(findContacts("Budget EGP 3,360,000 for 8000 packs in 2027").length, 0);
});

const sheet = {
  company: "Banque Misr", domain: "banquemisr.com", sector: "Banking",
  what_they_fund: [{ text: "Funds education", source_url: "https://banquemisr.com/csr" }],
  csr_focus: [], past_student_or_ngo_sponsorships: [], size_signal: null, recent_news: [],
  unknowns: ["budget"], angle_for_this_event: "Ramadan giving", angle_source_urls: [],
};

Deno.test("fact sheet accepted", () => assert(checkDraft("fact_sheet", sheet).ok));
Deno.test("non-http url rejected", () => {
  const r = checkDraft("fact_sheet", { ...sheet, what_they_fund: [{ text: "x", source_url: "javascript:alert(1)" }] });
  assert(!r.ok);
});
Deno.test("contacts in payload rejected", () => {
  const r = checkDraft("fact_sheet", { ...sheet, unknowns: ["CSR lead: sara@bm.com.eg"] });
  assert(!r.ok && r.error.includes("contact"));
});
Deno.test("url with digits not mistaken for phone", () => {
  const r = checkDraft("fact_sheet", { ...sheet, what_they_fund: [{ text: "x", source_url: "https://x.com/news/01012345678" }] });
  assert(r.ok);
});
Deno.test("phones written with brackets, dots or no leading 0 are caught", () => {
  for (const t of ["call (010) 1234 5678", "010.1234.5678", "1012345678", "+20 (10) 1234-5678"]) {
    assertEquals(findContacts(t).length, 1, t);
    assert(!/\d{4}/.test(stripContacts(t)), t);
  }
  for (const t of ["Revenue 12,000,000,000 in 2025", "Founded 1952, 1,200 branches", "v0.2.0 on 01.02.2027"]) {
    assertEquals(findContacts(t), [], t);
  }
});
Deno.test("emails and WhatsApp links inside source urls rejected", () => {
  for (const url of ["https://wa.me/201012345678", "https://x.com/?to=mona@co.com", "https://x.com/?to=mona%40co.com"]) {
    const r = checkDraft("fact_sheet", { ...sheet, what_they_fund: [{ text: "x", source_url: url }] });
    assert(!r.ok, url);
  }
  assert(checkDraft("fact_sheet", { ...sheet, what_they_fund: [{ text: "x", source_url: "https://medium.com/@bm/csr-2025" }] }).ok);
});
Deno.test("oversize rejected", () => {
  const r = checkDraft("fact_sheet", { ...sheet, unknowns: Array(20).fill("y".repeat(300)), csr_focus: Array(20).fill({ text: "z".repeat(1000), source_url: "https://a.com" }) });
  assert(!r.ok && r.error.includes("too long"));
});

import { createSessionToken, hashToken, looksLikeConnectorToken, newConnectorToken, verifySessionToken } from "../lib/auth.ts";
const SECRET = "s".repeat(40);

Deno.test("session round trip, tamper, expiry, wrong secret", async () => {
  const { token } = await createSessionToken("a@aucegypt.edu", SECRET, 1000);
  assertEquals(await verifySessionToken(token, SECRET, 2000), "a@aucegypt.edu");
  assertEquals(await verifySessionToken(token, SECRET, 1000 + 13 * 3600_000), null);
  assertEquals(await verifySessionToken(token, "t".repeat(40), 2000), null);
  const [v, body, sig] = token.split(".");
  assertEquals(await verifySessionToken(`${v}.${body}x.${sig}`, SECRET, 2000), null);
  assertEquals(await verifySessionToken(`v1.${body}.${sig}`, SECRET, 2000), null);
  assertEquals(await verifySessionToken(undefined, SECRET), null);
});

Deno.test("connector tokens", async () => {
  const t = newConnectorToken();
  assert(looksLikeConnectorToken(t));
  assert(!looksLikeConnectorToken("rsp_short"));
  assertEquals((await hashToken(t)).length, 64);
  assert(newConnectorToken() !== t);
});

/* ---------- Phase 3: pitch, deck, discussion ---------- */
import { contrast, deckSlides, palette, RESALA, slideRequests, themeFor } from "../lib/slides.ts";
import { stripContactsDeep } from "../lib/text.ts";

const pitch = {
  headline: "8,000 Ramadan packs", summary: "We pack and deliver food.", the_need: "Families in need.",
  what_sponsors_get: ["Logo on every pack"], call_to_action: "A 20-minute call",
  proof_points: [{ text: "6,500 packs last year", source: "organizer" }, { text: "Covered in the news", source: "https://example.com/news" }],
  outreach_email: { subject: "Ramadan with [Company]", body: "Dear [contact's name], ..." },
};
const deck = {
  company: "Banque Misr", title: "Feeding 8,000 families with Banque Misr", why_you: "You fund Ramadan giving.",
  their_priorities: [{ priority: "Visible community impact", how_we_meet_it: "Branded packs" }],
  concerns_answered: [{ concern: "Will we get a report?", answer: "Yes, within two weeks" }],
  package: { name: "Gold", amount_egp: 250000, in_kind: [], benefits: ["Logo on packs"] },
  proof_points: [{ text: "6,500 packs last year", source: "event brief" }], next_step: "Meet on 10 Jan",
  source_urls: ["https://banquemisr.com/csr"],
};

Deno.test("general pitch: proof sources are the brief, the organizer or a link", () => {
  assert(checkDraft("general_pitch", pitch).ok);
  const bad = checkDraft("general_pitch", { ...pitch, proof_points: [{ text: "x", source: "my memory" }] });
  assert(!bad.ok && bad.error.includes("proof_points"), JSON.stringify(bad));
  assert(!checkDraft("general_pitch", { ...pitch, proof_points: [{ text: "x", source: "javascript:alert(1)" }] }).ok);
});

Deno.test("deck: contacts rejected anywhere, including the email body and proof", () => {
  assert(checkDraft("personalized_deck", deck).ok);
  assert(!checkDraft("personalized_deck", { ...deck, next_step: "Call their CSR lead on 0101 234 5678" }).ok);
  assert(!checkDraft("general_pitch", { ...pitch, outreach_email: { subject: "x", body: "Reply to a.b@resala.org" } }).ok);
  assert(!checkDraft("general_pitch", { ...pitch, proof_points: [{ text: "x", source: "https://wa.me/201012345678" }] }).ok);
});

Deno.test("stripContactsDeep cleans nested discussion notes", () => {
  const out = stripContactsDeep({ asks: ["Send to x@y.com"], objections: [{ concern: "Call 01012345678", resolved: true }], n: 3 });
  assertEquals(out.asks[0], "Send to [email removed]");
  assertEquals(out.objections[0].concern, "Call [phone removed]");
  assertEquals(out.objections[0].resolved, true);
  assertEquals(out.n, 3);
});

Deno.test("deck slides: order and optional slides", () => {
  const event = { title: "Ramadan Packs 2027", brief: { one_liner: "8,000 packs", audience: { size: "8,000 families", who: "Families" }, reach_channels: ["Instagram 40k"], date: "2027-02" } };
  const slides = deckSlides(deck, event);
  assertEquals(slides.map((s) => s.title), [
    deck.title, "Why Banque Misr", "What matters to you", "Ramadan Packs 2027", "The partnership: Gold",
    "What we've done", "Your questions, answered", "Next step",
  ]);
  assertEquals(slides[0].layout, "cover");
  assertEquals(slides.at(-1)?.layout, "closing");
  const offer = slides.find((s) => s.title.startsWith("The partnership"));
  assert(offer?.layout === "bullets" && offer.bullets[0] === "Contribution: EGP 250,000");
  const lean = deckSlides({ ...deck, concerns_answered: [], proof_points: [] }, { title: "E", brief: null });
  assertEquals(lean.map((s) => s.title), [deck.title, "Why Banque Misr", "What matters to you", "The partnership: Gold", "Next step"]);
});

Deno.test("deck palette: Resala by default; an event design blends in and stays readable", () => {
  const plain = palette(null);
  assertEquals(plain.cover, RESALA.deepBlue);
  assertEquals(plain.onCover, RESALA.white);
  assertEquals(plain.title, RESALA.deepBlue);
  assertEquals(plain.accent, RESALA.orange);

  // A dark event design: its color leads the cover and bars; titles stay Resala blue.
  const night = palette({ primary: "#0E1A3B", accent: "#F2B134", source: "flyer" });
  assertEquals(night.cover, "#0e1a3b");
  assertEquals(night.onCover, RESALA.white);
  assertEquals(night.coverAccent, "#F2B134");
  assertEquals(night.bar, "#0E1A3B");
  assertEquals(night.title, RESALA.deepBlue);
  assertEquals(night.band, RESALA.deepBlue);

  // A pale event design: text turns dark, and a too-pale bar on white falls back.
  const pale = palette({ primary: "#FFF6D5", secondary: "#FCEFC0", source: "flyer" });
  assertEquals(pale.onCover, RESALA.deepBlue);
  assertEquals(pale.bar, RESALA.deepBlue);
  // Every text color is readable on its background.
  for (const p of [plain, night, pale, palette({ primary: "#ff9933", source: "x" })]) {
    assert(contrast(p.onCover, p.cover) >= 3, JSON.stringify(p));
    assert(contrast(p.title, RESALA.white) >= 4.5);
    assert(contrast(p.body, RESALA.white) >= 4.5);
  }
  // A bad color is ignored, not sent to Google.
  assertEquals(palette({ primary: "red", source: "x" }).cover, RESALA.deepBlue);
  // The deck's own design wins over the brief's.
  assertEquals(themeFor({ theme: { primary: "#111111" } }, { brief: { theme: { primary: "#222222" } } })?.primary, "#111111");
  assertEquals(themeFor({}, { brief: { theme: { primary: "#222222" } } })?.primary, "#222222");
  assertEquals(themeFor({}, { brief: null }), null);
});

Deno.test("deck drawing: Resala fonts and logo, unique ids, no empty text", () => {
  const slides = deckSlides(deck, { title: "Ramadan Packs 2027", brief: { one_liner: "8,000 packs" } });
  const colors = palette({ primary: "#0E1A3B", accent: "#F2B134", source: "flyer" });
  const requests = slideRequests(slides, 0, "rsabc", colors, "Resala AUC × Banque Misr");
  assertEquals(requests.filter((r) => r.createSlide).length, slides.length);
  assert(requests.filter((r) => r.createSlide).every((r) => r.createSlide.slideLayoutReference.predefinedLayout === "BLANK"));
  assertEquals(requests.filter((r) => r.createImage).length, slides.length); // the logo on every slide
  const fonts = new Set(requests.filter((r) => r.updateTextStyle).map((r) => r.updateTextStyle.style.fontFamily));
  assertEquals([...fonts].sort(), ["Fredoka One", "Noto Sans", "Roboto Slab"]);
  const ids = requests.flatMap((r) => [r.createSlide?.objectId, r.createShape?.objectId, r.createImage?.objectId]).filter(Boolean);
  assertEquals(new Set(ids).size, ids.length);
  assert(ids.every((id) => /^[A-Za-z0-9_][A-Za-z0-9_:-]{4,49}$/.test(id)), ids.join());
  assert(requests.every((r) => !r.insertText || r.insertText.text.length > 0));
  // The cover is drawn on the event's color.
  const cover = requests.find((r) => r.updatePageProperties)!.updatePageProperties.pageProperties.pageBackgroundFill.solidFill.color.rgbColor;
  assertEquals(Math.round(cover.red * 255), 0x0e);
});

Deno.test("event theme: hex colors only", () => {
  const theme = { primary: "#0E1A3B", accent: "#F2B134", source: "Ramadan flyer" };
  assert(checkDraft("personalized_deck", { ...deck, theme }).ok);
  assert(!checkDraft("personalized_deck", { ...deck, theme: { ...theme, primary: "navy" } }).ok);
  assert(!checkDraft("personalized_deck", { ...deck, theme: { ...theme, primary: "#0E1A3B;background:url(x)" } }).ok);
});

Deno.test("packages: numbers come from the brief or the organizer; benefits required", () => {
  const packages = {
    mode: "draft",
    basis: { total_ask_egp: 100000, unit_costs: [{ item: "pack", cost_egp: 420, source: "organizer" }] },
    packages: [{ name: "Gold", kind: "money", amount_egp: 42000, slots: 2, for_sponsor_types: ["banks"], benefits: [{ text: "Logo" }], why_this_price: "100 x 420" }],
    covers_ask: "2 x 42,000", rules: [], assumptions: [],
  };
  assert(checkDraft("sponsorship_packages", packages).ok);
  assert(!checkDraft("sponsorship_packages", { ...packages, basis: { unit_costs: [{ item: "pack", cost_egp: 420, source: "my estimate" }] } }).ok);
  assert(!checkDraft("sponsorship_packages", { ...packages, packages: [{ ...packages.packages[0], benefits: [] }] }).ok);
  assert(!checkDraft("sponsorship_packages", { ...packages, rules: ["Call the CSR head on 0101 234 5678"] }).ok);
});

Deno.test("prospect lists hold up to 60 companies", () => {
  const one = { name: "C", domain: "c.com.eg", sector: "Banking", fit_score: 4, previously_sponsored: false, sponsor_type: "money",
    why_fit: "Runs Ramadan campaigns across Egypt every year, with food boxes and employee volunteering days", source_urls: ["https://example.com/a-long-article-path/2026/ramadan"] };
  const list = (n: number) => ({ prospects: Array.from({ length: n }, (_, i) => ({ ...one, domain: `c${i}.com.eg` })) });
  assert(checkDraft("prospect_list", list(60)).ok, JSON.stringify(checkDraft("prospect_list", list(60))));
  assert(!checkDraft("prospect_list", list(61)).ok);
});

Deno.test("deck uploads: only real PowerPoint files", async () => {
  const { looksLikePptx } = await import("../lib/deckupload.ts");
  const make = (head: number[], inside: string) => {
    const b = new Uint8Array(300);
    b.set(head, 0);
    b.set(new TextEncoder().encode(inside), 40);
    return b;
  };
  assert(looksLikePptx(make([0x50, 0x4b, 0x03, 0x04], "ppt/presentation.xml")));
  assert(!looksLikePptx(make([0x50, 0x4b, 0x03, 0x04], "word/document.xml")), "a Word file");
  assert(!looksLikePptx(make([0x25, 0x50, 0x44, 0x46], "ppt/presentation.xml")), "not a zip");
  assert(!looksLikePptx(new Uint8Array(10)));
});

Deno.test("deck files: one name per company and event, file ids from links", async () => {
  const { deckFileName, driveFileId } = await import("../lib/slides.ts");
  assertEquals(deckFileName("Savola", "Ramadan Packs 2027"), "Savola × Resala AUC: Ramadan Packs 2027");
  assertEquals(deckFileName("Savola", "Ramadan Packs 2027"), deckFileName("Savola", "Ramadan Packs 2027"));
  assertEquals(driveFileId("https://docs.google.com/presentation/d/1AbC_def-GHIjkl/edit"), "1AbC_def-GHIjkl");
  assertEquals(driveFileId("https://drive.google.com/file/d/1AbC_def-GHIjkl/view?usp=drivesdk"), "1AbC_def-GHIjkl");
  assertEquals(driveFileId("https://example.com/x"), "");
  assertEquals(driveFileId(null), "");
});
