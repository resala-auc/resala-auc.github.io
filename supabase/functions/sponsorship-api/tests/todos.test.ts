// To-do rules for "My work" (lib/todos.ts): pure functions, no database.
import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  addDays, daysBetween, draftTask, type DraftFacts, eventStepTask, type EventFacts, groupTasks, hiddenByMark, isMine,
  type Mark, missingParts, noOwnerTask, prospectTasks, type ProspectFacts, type Task,
} from "../lib/todos.ts";

const TODAY = "2027-01-20";

function prospect(over: Partial<ProspectFacts> = {}): ProspectFacts {
  return {
    id: "p1", event_slug: "ramadan-packs-2027", event_title: "Ramadan Packs 2027", event_has_pitch: true,
    company: "Juhayna", domain: "juhayna.com", stage: "approved", owner_email: "nour@aucegypt.edu", added_by: null,
    last_contact: null, deck_sent_on: null, deck_url: null, deck_made_on: null, has_deck: true, deck_pending: false,
    has_fact_sheet: true, angle: "Dairy for iftar", why_fit: "Food brand, Ramadan ads", has_contact: true, updated_on: "2027-01-19",
    latest_update: null, ...over,
  };
}
const rules = (p: ProspectFacts, today = TODAY) => prospectTasks(p, today).map((t) => t.rule);
const find = (p: ProspectFacts, rule: string, today = TODAY) => prospectTasks(p, today).find((t) => t.rule === rule);

Deno.test("dates", () => {
  assertEquals(addDays("2027-02-27", 2), "2027-03-01");
  assertEquals(addDays("2027-01-01", -1), "2026-12-31");
  assertEquals(daysBetween("2027-01-13", TODAY), 7);
  assertEquals(daysBetween(TODAY, TODAY), 0);
});

Deno.test("a fully researched approved company has nothing to do", () => {
  assertEquals(rules(prospect()), []);
});

Deno.test("missingParts: each item, and the deck only after the general pitch", () => {
  const all = missingParts(prospect({ has_fact_sheet: false, angle: " ", why_fit: "", has_contact: false, has_deck: false }));
  assertEquals(all.map((m) => m.key), ["fact_sheet", "angle", "why_fit", "contact", "deck"]);
  assertEquals(all[0].command, "/fact-sheet juhayna.com for ramadan-packs-2027");
  assertEquals(all[4].command, "/personalized-deck juhayna.com for ramadan-packs-2027");
  assertEquals(all[2].command, undefined); // typed in the portal, no skill
  assertEquals(all[3].command, undefined); // people never go through Claude
  // No pitch yet: a deck can't be made, so it isn't "missing".
  assertEquals(missingParts(prospect({ has_deck: false, event_has_pitch: false })), []);
  // A deck waiting for approval, or a file without a text deck, counts as there.
  assertEquals(missingParts(prospect({ has_deck: false, deck_pending: true })), []);
  assertEquals(missingParts(prospect({ has_deck: false, deck_url: "https://docs.google.com/x" })), []);
});

Deno.test("Finish research: assigned to the adder, else the owner, else the Heads", () => {
  const p = prospect({ has_fact_sheet: false, added_by: "hana@aucegypt.edu" });
  const t = find(p, "research")!;
  assertEquals(t.who, { emails: ["hana@aucegypt.edu"], heads: false });
  assertEquals(t.cause, "fact_sheet");
  assertEquals(t.command, "/fact-sheet juhayna.com for ramadan-packs-2027");
  assertEquals(t.href, "#event/ramadan-packs-2027/juhayna.com");
  assertEquals(find(prospect({ has_fact_sheet: false }), "research")!.who.emails, ["nour@aucegypt.edu"]);
  assertEquals(find(prospect({ has_fact_sheet: false, owner_email: null }), "research")!.who, { emails: [], heads: true });
});

Deno.test("Finish research: cause is the sorted missing keys, so a new gap brings it back", () => {
  const a = find(prospect({ why_fit: "", has_fact_sheet: false }), "research")!;
  assertEquals(a.cause, "fact_sheet,why_fit");
  const b = find(prospect({ why_fit: "", has_fact_sheet: false, has_deck: false }), "research")!;
  assertEquals(b.cause, "deck,fact_sheet,why_fit");
  assert(a.key === b.key && a.cause !== b.cause);
  // Won or lost: research no longer matters.
  assertEquals(rules(prospect({ has_fact_sheet: false, stage: "won" })), []);
});

Deno.test("follow up: fires after 7 days in contacted / deck sent, with a weekly window", () => {
  const six = prospect({ stage: "contacted", last_contact: "2027-01-14" });
  assertEquals(rules(six), []);
  const seven = find(prospect({ stage: "contacted", last_contact: "2027-01-13" }), "follow_up")!;
  assertEquals(seven.cause, "2027-01-13:1");
  assertEquals(seven.due, TODAY);
  assertEquals(seven.sub, "Last contact 7 days ago · Ramadan Packs 2027");
  assertEquals(seven.command, "/log-update juhayna.com for ramadan-packs-2027");
  // Next week: a new window, so a Done from last week no longer hides it.
  const later = find(prospect({ stage: "contacted", last_contact: "2027-01-13" }), "follow_up", "2027-01-27")!;
  assertEquals(later.cause, "2027-01-13:2");
  assertEquals(later.due, "2027-01-27");
  // Deck sent and nothing since: counts from the deck day.
  const deck = find(prospect({ stage: "deck_sent", deck_sent_on: "2027-01-10", last_contact: "2027-01-05" }), "follow_up")!;
  assertEquals(deck.sub, "Deck sent 10 days ago, no reply · Ramadan Packs 2027");
  // No owner: nobody to follow up (the no-owner task covers it).
  assertEquals(rules(prospect({ stage: "contacted", last_contact: "2027-01-01", owner_email: null })), []);
  // Other stages don't need chasing.
  assertEquals(rules(prospect({ stage: "in_discussion", last_contact: "2027-01-01" })), []);
});

Deno.test("next step: from the latest update, due within a week, cause = update id", () => {
  const upd = { id: "u9", next_step: "Call the marketing manager", next_step_date: "2027-01-22" };
  const t = find(prospect({ latest_update: upd }), "next_step")!;
  assertEquals(t.cause, "u9");
  assertEquals(t.title, "Call the marketing manager: Juhayna");
  assertEquals(t.due, "2027-01-22");
  assertEquals(rules(prospect({ latest_update: { ...upd, next_step_date: "2027-02-10" } })), []);
  assertEquals(rules(prospect({ latest_update: { ...upd, next_step_date: null } })), []);
  assertEquals(rules(prospect({ latest_update: upd, stage: "lost" })), []);
});

Deno.test("send deck: a ready file not yet sent", () => {
  const p = prospect({ deck_url: "https://docs.google.com/d1", deck_made_on: "2027-01-19" });
  const t = find(p, "send_deck")!;
  assertEquals(t.cause, "https://docs.google.com/d1");
  assertEquals(t.due, "2027-01-21");
  assertEquals(rules({ ...p, deck_sent_on: "2027-01-20" }), []);
  assertEquals(rules({ ...p, stage: "deck_sent" }).includes("send_deck"), false);
});

Deno.test("approve: Heads only, overdue after 3 days", () => {
  const d: DraftFacts = { id: "d1", kind: "fact_sheet", event_slug: "x", event_title: "X", company: "Juhayna", created_by: "nour@aucegypt.edu", created_on: TODAY };
  const fresh = draftTask(d, TODAY);
  assertEquals(fresh.title, "Approve fact sheet: Juhayna");
  assertEquals(fresh.due, TODAY);
  assertEquals(fresh.who, { emails: [], heads: true });
  assertEquals(draftTask({ ...d, created_on: "2027-01-15" }, TODAY).due, "2027-01-18");
});

Deno.test("no owner: one task per event, cause = the unowned ids", () => {
  const e = { id: "e1", slug: "x", title: "X" };
  assertEquals(noOwnerTask(e, [], TODAY), null);
  const t = noOwnerTask(e, [{ id: "b" }, { id: "a" }], TODAY)!;
  assertEquals(t.title, "Pick owners for 2 companies");
  assertEquals(t.cause, "a,b");
});

Deno.test("event step: the next missing big step, with the Claude command", () => {
  const e: EventFacts = { id: "e1", slug: "x", title: "X", has_brief: false, brief_pending: false, has_packages: false, has_pitch: false, prospects: 0 };
  assertEquals(eventStepTask(e, TODAY)!.command, "/event-brief x");
  assertEquals(eventStepTask({ ...e, brief_pending: true }, TODAY), null); // waiting in Approvals
  assertEquals(eventStepTask({ ...e, has_brief: true }, TODAY)!.cause, "packages");
  assertEquals(eventStepTask({ ...e, has_brief: true, has_packages: true }, TODAY)!.cause, "prospects");
  assertEquals(eventStepTask({ ...e, has_brief: true, has_packages: true, prospects: 3 }, TODAY)!.cause, "pitch");
  assertEquals(eventStepTask({ ...e, has_brief: true, has_packages: true, prospects: 3, has_pitch: true }, TODAY), null);
});

Deno.test("marks hide only the same cause; snooze ends", () => {
  const now = new Date("2027-01-20T10:00:00Z");
  const t = { key: "follow_up:p1", cause: "2027-01-13:1" };
  const m = (over: Partial<Mark>): Map<string, Mark> =>
    new Map([[t.key, { task_key: t.key, cause: t.cause, state: "done", until: null, ...over }]]);
  assertEquals(hiddenByMark(t, new Map(), now), false);
  assertEquals(hiddenByMark(t, m({}), now), true);
  assertEquals(hiddenByMark(t, m({ cause: "2027-01-06:1" }), now), false); // older cause
  assertEquals(hiddenByMark(t, m({ state: "snoozed", until: "2027-01-23T10:00:00Z" }), now), true);
  assertEquals(hiddenByMark(t, m({ state: "snoozed", until: "2027-01-20T09:00:00Z" }), now), false);
  // Finish research: filling a gap keeps it hidden; a new gap brings it back.
  const r = (cause: string) => ({ key: "research:p1", cause });
  const done = new Map([["research:p1", { task_key: "research:p1", cause: "angle,fact_sheet", state: "done" as const, until: null }]]);
  assertEquals(hiddenByMark(r("fact_sheet"), done, now), true);
  assertEquals(hiddenByMark(r("deck,fact_sheet"), done, now), false);
});

Deno.test("mine: named people, or every Head for Heads' tasks", () => {
  assert(isMine({ who: { emails: ["a@x"], heads: false } }, "a@x", false));
  assert(!isMine({ who: { emails: ["a@x"], heads: false } }, "b@x", true));
  assert(isMine({ who: { emails: [], heads: true } }, "b@x", true));
  assert(!isMine({ who: { emails: [], heads: true } }, "b@x", false));
});

Deno.test("groups: overdue / today / this week, sorted by due then rule", () => {
  const t = (key: string, due: string, rule: Task["rule"] = "follow_up"): Task =>
    ({ key, cause: "", rule, title: key, sub: "", due, href: "", event_slug: null, who: { emails: [], heads: true } });
  const g = groupTasks([
    t("week", "2027-01-25"), t("far", "2027-02-10"), t("old", "2027-01-10"),
    t("todayB", TODAY, "research"), t("todayA", TODAY, "approve"),
  ], TODAY);
  assertEquals(g.overdue.map((x) => x.key), ["old"]);
  assertEquals(g.today.map((x) => x.key), ["todayA", "todayB"]);
  assertEquals(g.week.map((x) => x.key), ["week"]);
});
