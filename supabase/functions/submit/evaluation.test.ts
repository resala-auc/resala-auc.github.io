// deno test --no-config supabase/functions/submit/evaluation.test.ts
import { assert, assertEquals, assertThrows } from "jsr:@std/assert@1";
import {
  ASPECTS, cleanAnswers, cleanFeedback, EvalError, EVALUATION, FEEDBACK, FEEDBACK_NOT_WORKED, FEEDBACK_SUBJECTS, NOT_SEEN,
  SELF_EVALUATION, summarizeFeedback, type Section, withHosts
} from "./evaluation.ts";

/** A legal answer to every question. */
export function fill(sections: Section[], over: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const s of sections) for (const q of s.questions) {
    out[q.id] = q.type === "multi" ? [q.options![0]] : q.options ? q.options[0] : q.type === "number" ? "4" : "An answer";
  }
  return { ...out, ...over };
}
const feedback = (over: Record<string, Record<string, unknown>> = {}) =>
  Object.fromEntries(FEEDBACK_SUBJECTS.map((s) => [s.id, fill(FEEDBACK, over[s.id])]));

Deno.test("question ids are unique in every form", () => {
  for (const form of [EVALUATION, SELF_EVALUATION, FEEDBACK]) {
    const ids = form.flatMap((s) => s.questions.map((q) => q.id));
    assertEquals(new Set(ids).size, ids.length);
  }
  assertEquals(ASPECTS.map((a) => a.scoreId), ["1.5", "2.6", "3.5", "4.5", "5.7", "6.6", "7.3"]);
});

Deno.test("a complete evaluation passes; a missing answer names itself; a draft may be partial", () => {
  const full = fill(EVALUATION);
  assertEquals(Object.keys(cleanAnswers(EVALUATION, full, true)).length, Object.keys(full).length);
  assertThrows(() => cleanAnswers(EVALUATION, { ...full, "4.2": "" }, true), EvalError, "They stayed calm when plans changed");
  assertEquals(cleanAnswers(EVALUATION, { "4.2": "Often", junk: "x" }, false), { "4.2": "Often" });
});

Deno.test("an example is needed only behind a real score", () => {
  assertThrows(() => cleanAnswers(EVALUATION, fill(EVALUATION, { "1.6": "" }), true), EvalError, "example");
  cleanAnswers(EVALUATION, fill(EVALUATION, { "1.5": NOT_SEEN, "1.6": "" }), true);
});

Deno.test("leadership is skipped, and dropped, when they led nobody", () => {
  const answers = cleanAnswers(EVALUATION, fill(EVALUATION, { A7: "No" }), true);
  assert(!Object.keys(answers).some((id) => id.startsWith("6.")));
  assertThrows(() => cleanAnswers(EVALUATION, fill(EVALUATION, { "6.1": "" }), true), EvalError);
});

Deno.test("illegal values are refused even in a draft", () => {
  for (const bad of [{ "1.1": "Always" }, { "2.1": "many" }, { "7.2": ["Nothing", "Budget"] }, { "7.2": ["Weather"] }, { C2: "x".repeat(301) }]) {
    assertThrows(() => cleanAnswers(EVALUATION, bad, false), EvalError);
  }
});

Deno.test("feedback needs all three people, and no writing about someone you haven't worked with", () => {
  cleanFeedback(feedback());
  assertThrows(() => cleanFeedback({ ...feedback(), ammar: undefined }), EvalError, "Ammar");
  assertThrows(() => cleanFeedback(feedback({ rawan: { "7": "" } })), EvalError, "What should Rawan change");
  cleanFeedback(feedback({ rawan: { "5": FEEDBACK_NOT_WORKED, "5b": "", "6": "", "7": "" } }));
});

Deno.test("named hosts replace the roster's President and Vice President, and are never evaluated", () => {
  const p = (email: string, role: string, tier: string) => ({ email, name: email, committee: "", role, tier });
  const roster = [p("old@x", "President", "presidential"), p("t@x", "Treasurer", "presidential"), p("r@x", "Head", "high"), p("n@x", "Head", "high")];
  assertEquals(withHosts(roster, "President:Y:Y@x, Vice President:R:r@x").map((x) => `${x.email} ${x.tier}`),
    ["y@x presidential", "r@x presidential", "t@x presidential", "n@x high"]);
  assertEquals(withHosts(roster, ""), roster);
});

Deno.test("the feedback summary counts ratings and keeps every written answer", () => {
  const people = summarizeFeedback([cleanFeedback(feedback({ youssef: { "6": "one" } })), cleanFeedback(feedback({ youssef: { "6": "two" } }))]);
  assertEquals(people[0].sections[0].questions[0].counts![0], { option: "Rarely", count: 2 });
  assertEquals([...people[0].sections[4].questions[2].written!].sort(), ["one", "two"]);
  assert(people[0].sections[4].questions[0].label.includes("Youssef"));
});
