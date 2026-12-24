// The board evaluation service against a real database, with a fake calendar.
//
//   supabase db start && supabase migration up
//   EVALUATION_TEST_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
//   deno test --no-config -A supabase/functions/submit/evaluation.integration.test.ts
//
// Wipes the ev_* tables: LOCAL ONLY.
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { EVALUATION, EvalError, FEEDBACK, FEEDBACK_SUBJECTS, SELF_EVALUATION } from "./evaluation.ts";
import { fill } from "./evaluation.test.ts";
import { connect, evaluationService, handleEvaluation, type Calendar } from "./evaluation-store.ts";

const URL_ = Deno.env.get("EVALUATION_TEST_DB_URL") ?? "";
if (!/^postgres(ql)?:\/\/[^@]*@(127\.0\.0\.1|localhost)[:/]/.test(URL_)) throw new Error("Set EVALUATION_TEST_DB_URL to a LOCAL database.");
const sql = connect(URL_);

const person = (name: string, tier: "presidential" | "upper" | "high") =>
  ({ email: `${name}@aucegypt.edu`, name, committee: "HR", role: tier === "high" ? "Head" : "Director", tier });
const board = [person("pres", "presidential"), person("nour", "upper"), person("omar", "high"), person("hana", "high")];

function setup() {
  const log: string[] = [];
  const calendar: Calendar & { fail: boolean; gone: boolean } = {
    fail: false, gone: false,
    create(m) {
      if (this.fail) return Promise.reject(new Error("google down"));
      log.push(`create ${m.email}`);
      return Promise.resolve({ eventId: `ev${log.length}`, meetLink: `https://meet.google.com/${log.length}` });
    },
    move(id) { log.push(`move ${id}`); return Promise.resolve(!this.gone); },
    cancel(id) { if (this.fail) return Promise.reject(new Error("google down")); log.push(`cancel ${id}`); return Promise.resolve(); }
  };
  const service = evaluationService({ sql, roster: () => Promise.resolve(board), continuity: () => Promise.resolve({ questions: [], byEmail: {} }), calendar });
  return { service, calendar, log };
}
async function reset() {
  await sql`truncate ev_feedback, ev_meetings, ev_slots, ev_profiles`;
  // Relative to now, so these tests don't expire with the real schedule.
  const rows = await sql`insert into ev_slots (cycle, starts_at)
    select '2026-fall', now() + make_interval(hours => h) from unnest(array[1, 24, 25, 26]) h returning id`;
  return rows.map((r) => r.id as string);
}
const test = (name: string, fn: (slots: string[]) => Promise<void>) =>
  Deno.test({ name, sanitizeOps: false, sanitizeResources: false, fn: async () => fn(await reset()) });
const meetingOf = (s: { meetings: Array<{ email: string } | null> }, email: string) =>
  s.meetings.find((m) => m?.email === email) as { slotId: string; inviteStatus: string; meetLink: string; status: string } | undefined;

test("a member books once, sees the link, and the time disappears for others", async ([soon, a, b]) => {
  const { service, log } = setup();
  const before = await service.memberPage("nour@aucegypt.edu");
  assertEquals(before.slots.length, 3); // the one an hour away is too soon
  await assertRejects(() => service.book("nour@aucegypt.edu", soon), EvalError, "too soon");
  const after = await service.book("NOUR@aucegypt.edu", a);
  assertEquals(after.meeting?.inviteStatus, "sent");
  assert(after.meeting?.meetLink.startsWith("https://meet"));
  await assertRejects(() => service.book("nour@aucegypt.edu", b), EvalError, "already have a meeting");
  assertEquals((await service.memberPage("omar@aucegypt.edu")).slots.length, 2);
  await assertRejects(() => service.book("omar@aucegypt.edu", a), EvalError, "just taken");
  assertEquals(log, ["create nour@aucegypt.edu"]);
});

test("two people racing for one time: exactly one gets it", async ([, a]) => {
  const { service } = setup();
  const results = await Promise.allSettled([service.book("nour@aucegypt.edu", a), service.book("omar@aucegypt.edu", a)]);
  assertEquals(results.filter((r) => r.status === "fulfilled").length, 1);
  assertEquals((await sql`select * from ev_meetings`).length, 1);
});

test("the Presidential Team and strangers can't book", async ([, a]) => {
  const { service } = setup();
  for (const who of ["pres@aucegypt.edu", "stranger@aucegypt.edu"]) await assertRejects(() => service.book(who, a), EvalError);
  await assertRejects(() => service.saveSelfEvaluation("pres@aucegypt.edu", fill(SELF_EVALUATION)), EvalError);
  assertEquals((await service.memberPage("pres@aucegypt.edu")).viewOnly, true);
  assertEquals((await service.memberPage("nour@aucegypt.edu")).viewOnly, false);
  await assertRejects(() => service.memberPage("stranger@aucegypt.edu"), EvalError);
});

test("moving updates the same event and frees the old time; a deleted event is remade", async ([, a, b, c]) => {
  const { service, calendar, log } = setup();
  await service.book("nour@aucegypt.edu", a);
  let s = await service.setMeeting("nour@aucegypt.edu", b, "pres@aucegypt.edu");
  assertEquals(meetingOf(s, "nour@aucegypt.edu")?.slotId, b);
  await service.book("omar@aucegypt.edu", a);
  await assertRejects(() => service.setMeeting("nour@aucegypt.edu", a, "pres@aucegypt.edu"), EvalError, "just taken");
  calendar.gone = true;
  s = await service.setMeeting("nour@aucegypt.edu", c, "pres@aucegypt.edu");
  assertEquals(meetingOf(s, "nour@aucegypt.edu")?.inviteStatus, "sent");
  assertEquals(log, ["create nour@aucegypt.edu", "move ev1", "create omar@aucegypt.edu", "move ev1", "create nour@aucegypt.edu"]);
});

test("a Google failure keeps the booking, and it can be sent again", async ([, a]) => {
  const { service, calendar } = setup();
  calendar.fail = true;
  assertEquals((await service.book("nour@aucegypt.edu", a)).meeting?.inviteStatus, "failed");
  calendar.fail = false;
  assertEquals(meetingOf(await service.resendInvitation("nour@aucegypt.edu"), "nour@aucegypt.edu")?.inviteStatus, "sent");
  calendar.fail = true;
  await assertRejects(() => service.cancelMeeting("nour@aucegypt.edu"));
  assertEquals((await sql`select * from ev_meetings`).length, 1);
  calendar.fail = false;
  assertEquals((await service.cancelMeeting("nour@aucegypt.edu")).meetings.length, 0);
});

test("two sends at once make one event", async ([, a]) => {
  const { service, calendar, log } = setup();
  calendar.fail = true;
  await service.book("nour@aucegypt.edu", a);
  calendar.fail = false;
  await Promise.all([service.resendInvitation("nour@aucegypt.edu"), service.resendInvitation("nour@aucegypt.edu")]);
  assertEquals(log.filter((l) => l.startsWith("create")).length, 1);
});

test("times: closed ones can't be booked, booked ones can't be closed, overlaps are refused", async ([, a, b]) => {
  const { service } = setup();
  await service.setSlotClosed(a, true);
  await assertRejects(() => service.book("nour@aucegypt.edu", a), EvalError, "isn't available");
  await service.book("nour@aucegypt.edu", b);
  await assertRejects(() => service.setSlotClosed(b, true), EvalError, "just booked");
  await service.addSlot("2099-01-05", "12:00");
  await assertRejects(() => service.addSlot("2099-01-05", "12:44"), EvalError, "overlaps");
  const { slots } = await service.addSlot("2099-01-05", "12:45");
  assertEquals(slots.at(-1)?.startsAt, "2099-01-05T10:45:00.000Z"); // Cairo is UTC+2 in winter
  await assertRejects(() => service.addSlot("2020-01-05", "12:00"), EvalError, "passed");
});

test("evaluation: draft, submit, review, and a stale save is refused", async () => {
  const { service } = setup();
  const email = "nour@aucegypt.edu", by = "pres@aucegypt.edu";
  const one = await service.saveEvaluation({ email, answers: { "1.1": "Often" }, version: 0 }, by);
  assertEquals([one.profile.evaluationStatus, one.profile.evaluationVersion], ["draft", 1]);
  await assertRejects(() => service.saveEvaluation({ email, answers: {}, version: 0 }, by), EvalError, "Someone else saved");
  await assertRejects(() => service.reviewEvaluation({ email, version: 1 }), EvalError);
  await service.saveEvaluation({ email, answers: fill(EVALUATION), submit: true, version: 1 }, by);
  const reviewed = await service.reviewEvaluation({ email, version: 2 });
  assertEquals(reviewed.profile.reviewedBy, "Vice President");
  const edited = await service.saveEvaluation({ email, answers: fill(EVALUATION), submit: true, version: 2 }, by);
  assertEquals(edited.profile.reviewedBy, "");
});

test("notes, decision and self-evaluation land on one profile", async () => {
  const { service } = setup();
  const email = "omar@aucegypt.edu", by = "pres@aucegypt.edu";
  await service.saveNotes({ email, notes: "Talked about workload.", version: 0 }, by);
  await assertRejects(() => service.saveDecision({ email, decision: "Move to another position", version: 0 }, by), EvalError, "position");
  await service.saveDecision({ email, decision: "Move to another position", newPosition: "Head of HR", version: 0 }, by);
  await service.saveSelfEvaluation(email, fill(SELF_EVALUATION));
  const omar = (await service.dashboard()).profiles.find((p) => p.email === email)!;
  assertEquals([omar.notes, omar.newPosition, omar.selfAnswers?.["S2.1"]], ["Talked about workload.", "Head of HR", "4"]);
  assertEquals((await service.dashboard()).profiles.length, 3); // no Presidential Team
});

test("feedback stays shut until evaluations are in, unless opened early", async () => {
  const { service } = setup();
  await service.submitFeedback(Object.fromEntries(FEEDBACK_SUBJECTS.map((s) => [s.id, fill(FEEDBACK)])));
  const shut = await service.openFeedback(false);
  assertEquals([shut.locked, shut.pending, shut.count, shut.people], [true, 3, 1, undefined]);
  const second = Object.fromEntries(FEEDBACK_SUBJECTS.map((s) => [s.id, { ...fill(FEEDBACK), "6": `second on ${s.id}`, "7": "second again" }]));
  await service.submitFeedback(second);
  const early = await service.openFeedback(true);
  assertEquals([early.people?.length, early.responses?.length], [3, 2]);
  // One person's answers stay together, about all three.
  assertEquals(early.responses!.filter((r) => r.answers.youssef["6"] === "second on youssef").map((r) => r.answers), [second]);
  assertEquals(early.responses!.map((r) => r.code), (await service.openFeedback(true)).responses!.map((r) => r.code));
  for (const p of board.slice(1)) await service.saveEvaluation({ email: p.email, answers: fill(EVALUATION), submit: true, version: 0 }, "x");
  assertEquals((await service.openFeedback(false)).locked, false);
  assertEquals(Object.keys((await sql`select * from ev_feedback`)[0]).sort(), ["answers", "cycle", "id"]);
});

test("every dashboard action checks the viewer; members only reach their own page", async () => {
  const { service } = setup();
  const denied = { member: () => "nour@aucegypt.edu", viewer: (): string => { throw new Error("denied"); } };
  for (const mode of ["load", "save", "review", "notes", "decide", "meeting-set", "meeting-invite", "meeting-cancel", "meeting-status", "slot-add", "slot-close", "feedback-open", "nonsense"]) {
    await assertRejects(() => handleEvaluation(service, { mode: `eval-${mode}`, email: "omar@aucegypt.edu" }, denied), Error, "denied");
  }
  const page = await handleEvaluation(service, { mode: "eval-member-load", email: "omar@aucegypt.edu" }, denied);
  assertEquals(page.me.email, "nour@aucegypt.edu");
});

test("the public API roles can't read any of it", async () => {
  for (const table of ["ev_profiles", "ev_slots", "ev_meetings", "ev_feedback"]) {
    for (const role of ["anon", "authenticated"]) {
      const [row] = await sql`select has_table_privilege(${role}, ${table}, 'select') as can`;
      assertEquals(row.can, false);
    }
  }
});
