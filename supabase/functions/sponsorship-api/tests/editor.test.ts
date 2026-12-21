// The portal's edit forms (sponsorship/editor.js) against the live rules:
// every kind's value goes value → form fields → value unchanged, and the
// rebuilt value still passes the server's own check.
//   deno test --no-config -A supabase/functions/sponsorship-api/tests/editor.test.ts
import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { checkDraft, type DraftKind, EDITABLE_KINDS, formSchemas } from "../lib/schemas.ts";

// editor.js is a plain browser script that also exports for tests.
const source = await Deno.readTextFile(new URL("../../../../sponsorship/editor.js", import.meta.url));
const mod: { exports: Record<string, never> } = { exports: {} };
new Function("module", source)(mod);
// deno-lint-ignore no-explicit-any
const F: any = mod.exports;
const schemas = formSchemas() as Record<string, unknown>;

const SRC = "https://example.com/csr";
const samples: Record<string, unknown> = {
  event_brief: {
    title: "Ramadan Packs 2027", one_liner: "8,000 food packs.", what_happens: "Packing days and distribution.", date: "Ramadan 2027",
    audience: { size: "8,000 families", who: "Families in need" }, reach_channels: ["Instagram 40k", "Campus booths"],
    ask: { money_egp: 3360000, in_kind: ["rice", "oil"] }, tiers: [{ name: "Gold", amount_egp: 250000, benefits: ["Logo"] }],
    ideal_sponsor_profile: { sectors: ["FMCG"], why: "Ramadan giving" }, assumptions: [],
    theme: { name: "Lanterns", primary: "#112233", source: "Flyer" },
  },
  sponsorship_packages: {
    mode: "draft",
    basis: { total_ask_egp: 100000, unit_costs: [{ item: "pack", cost_egp: 420, source: "organizer" }] },
    packages: [
      { name: "Gold", kind: "money", amount_egp: 42000, slots: 2, for_sponsor_types: ["banks"], benefits: [{ text: "Logo", needs_confirmation: true }], why_this_price: "100 x 420" },
      { name: "Rice", kind: "in_kind", in_kind: [{ item: "rice", quantity: "2 tons" }], slots: 1, for_sponsor_types: ["food"], benefits: [{ text: "Thanks post" }], why_this_price: "covers rice" },
    ],
    covers_ask: "2 x 42,000", rules: ["One bank only"], assumptions: [],
  },
  general_pitch: {
    headline: "8,000 Ramadan packs", summary: "We pack and deliver food.", the_need: "Families in need.",
    what_sponsors_get: ["Logo on every pack"], call_to_action: "A 20-minute call",
    proof_points: [{ text: "6,500 packs last year", source: "organizer" }],
    outreach_email: { subject: "Ramadan with [Company]", body: "Dear [contact's name], ..." },
  },
  fact_sheet: {
    company: "Banque Misr", domain: "banquemisr.com", sector: "Banking",
    what_they_fund: [{ text: "Funds education", source_url: SRC }], csr_focus: [],
    past_student_or_ngo_sponsorships: [{ text: "Sponsored Enactus", source_url: SRC, date: "2024" }],
    size_signal: { text: "Largest bank", source_url: SRC }, recent_news: [], unknowns: ["Budget"],
    angle_for_this_event: "Your Ramadan giving", angle_source_urls: [SRC], package_fit: "Gold",
    public_contacts: [{ channel: "email", value: "csr@banquemisr.com", label: "CSR", source_url: SRC }],
  },
  prospect_angle: { angle: "Banks love Ramadan", source_urls: [SRC] },
  personalized_deck: {
    company: "Banque Misr", title: "Feeding families", why_you: "You fund Ramadan giving.",
    their_priorities: [{ priority: "Visible impact", how_we_meet_it: "Branded packs" }], concerns_answered: [],
    package: { name: "Gold", amount_egp: 250000, in_kind: [], benefits: ["Logo on packs"] },
    proof_points: [{ text: "6,500 packs last year", source: "event brief" }], next_step: "Meet on 10 Jan", source_urls: [SRC],
  },
};

const canonical = (kind: string, value: unknown) => {
  const checked = checkDraft(kind as DraftKind, value);
  assert(checked.ok, JSON.stringify(checked));
  return (checked as { value: unknown }).value;
};
const roundTrip = (kind: string, value: unknown) => F.assemble(schemas[kind], F.rawMap(F.fields(schemas[kind], value)));

Deno.test("editor: every editable kind has a sample", () => {
  assertEquals(Object.keys(samples).sort(), [...EDITABLE_KINDS].sort());
});

for (const kind of EDITABLE_KINDS) {
  Deno.test(`editor: ${kind} survives value → form → value`, () => {
    const value = canonical(kind, samples[kind]);
    const back = roundTrip(kind, value);
    assertEquals(back, value);
    canonical(kind, back);
    // The HTML has an input for every leaf, escaped.
    const leaves = F.fields(schemas[kind], value).filter((f: { kind: string }) => f.kind === "leaf").length;
    assertEquals((F.render(schemas[kind], value).match(/data-path=/g) ?? []).length >= leaves, true);
  });
}

Deno.test("editor: empty fields, lists and the can-be-empty size signal", () => {
  const value = canonical("fact_sheet", { ...(samples.fact_sheet as object), size_signal: null, package_fit: undefined });
  const back = roundTrip("fact_sheet", value);
  assertEquals(back.size_signal, null);
  assert(!("package_fit" in back));
  // Turning the size signal off in the form gives null; an empty list entry is dropped.
  const map = F.rawMap(F.fields(schemas.fact_sheet, samples.fact_sheet));
  map.set(JSON.stringify(["size_signal"]), false);
  map.set(JSON.stringify(["unknowns"]), 2);
  map.set(JSON.stringify(["unknowns", 1]), "   ");
  const edited = F.assemble(schemas.fact_sheet, map);
  assertEquals([edited.size_signal, edited.unknowns], [null, ["Budget"]]);
  // A required field left empty is sent, so the server names it.
  map.set(JSON.stringify(["company"]), "");
  assertStringIncludes(JSON.stringify(checkDraft("fact_sheet", F.assemble(schemas.fact_sheet, map))), "company");
});

Deno.test("editor: add, remove and turning optional parts on", () => {
  const s = schemas.sponsorship_packages;
  const v = canonical("sponsorship_packages", samples.sponsorship_packages) as { packages: unknown[]; rules: string[] };
  const added = F.change(v, s, "add", ["packages"]);
  assertEquals(added.packages.length, 3);
  assertEquals(added.packages[2].benefits, []);
  const removed = F.change(v, s, "remove", ["packages", 0]);
  assertEquals(removed.packages.map((p: { name: string }) => p.name), ["Rice"]);
  assertEquals(F.change(v, s, "add", ["rules"]).rules, ["One bank only", ""]);
  const deck = canonical("personalized_deck", samples.personalized_deck);
  const themed = F.change(deck, schemas.personalized_deck, "toggle-on", ["theme"]);
  assertEquals(Object.keys(themed.theme).sort(), ["primary", "source"]);
});

Deno.test("editor: numbers, choices and HTML escaping", () => {
  const value = canonical("event_brief", { ...(samples.event_brief as object), one_liner: `<img src=x onerror=alert(1)> "quoted"` });
  const html = F.render(schemas.event_brief, value);
  assert(!html.includes("<img"), "text must be escaped");
  const map = F.rawMap(F.fields(schemas.event_brief, value));
  map.set(JSON.stringify(["ask", "money_egp"]), "3,500,000");
  assertEquals(F.assemble(schemas.event_brief, map).ask.money_egp, 3500000);
  map.set(JSON.stringify(["ask", "money_egp"]), "");
  assert(!("money_egp" in F.assemble(schemas.event_brief, map).ask));
  const pkgHtml = F.render(schemas.sponsorship_packages, samples.sponsorship_packages);
  assertStringIncludes(pkgHtml, "<select");
  assertStringIncludes(pkgHtml, "<option selected>in_kind</option>");
});
