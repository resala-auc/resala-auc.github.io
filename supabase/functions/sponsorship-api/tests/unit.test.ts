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
