import {
  boardRoster, matchKey, MatchError, mutualMatches, rowFromSubmission, submissionFromRow, TEAM_MATCH_HEADERS, validatePicks,
  type MatchSubmission
} from "./team-match.ts";

function assertEquals(actual: unknown, expected: unknown, msg = "") {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg} expected ${e}, got ${a}`);
}
function assertThrows(fn: () => unknown, includes: string) {
  try { fn(); } catch (err) {
    if (!(err instanceof MatchError)) throw new Error(`threw non-MatchError: ${err}`);
    if (!String((err as Error).message).includes(includes)) throw new Error(`message "${(err as Error).message}" lacks "${includes}"`);
    return;
  }
  throw new Error(`did not throw (${includes})`);
}

const entries = [
  { department: "HR", positionType: "Director", name: "Ali", aucEmail: "Ali@aucegypt.edu", level: "director" },
  { department: "Tech Director", positionType: "Vice-Director", name: "Bea", aucEmail: "bea@aucegypt.edu", level: "director" },
  { department: "Visits", positionType: "The Builder", name: "Cy", aucEmail: "cy@aucegypt.edu", level: "head" },
  { department: "Visits", positionType: "Member", name: "Dee", aucEmail: "dee@aucegypt.edu", level: "member" },
  { department: "Operations", positionType: "Head", name: "Eve", aucEmail: "eve@aucegypt.edu", level: "head" },
  { department: "Operations", positionType: "Head", name: "No Email", aucEmail: "", level: "head" },
  { department: "HR", positionType: "Director", name: "Ali again", aucEmail: "ali@aucegypt.edu", level: "director" }
];
const roster = boardRoster(entries);
const picks = () => [
  { email: "bea@aucegypt.edu", reason: "Fast" },
  { email: "cy@aucegypt.edu", reason: "Calm" },
  { email: "eve@aucegypt.edu", reason: "Organized" }
];

Deno.test("roster: board only, emails lowercased, deduped, committee cleaned", () => {
  assertEquals(roster.map((p) => p.email), ["ali@aucegypt.edu", "eve@aucegypt.edu", "bea@aucegypt.edu", "cy@aucegypt.edu"]);
  assertEquals(roster.find((p) => p.email === "bea@aucegypt.edu")?.committee, "Tech");
});

Deno.test("valid picks keep order and fill names", () => {
  const out = validatePicks(picks(), roster, "ali@aucegypt.edu");
  assertEquals(out.map((p) => p.name), ["Bea", "Cy", "Eve"]);
  assertEquals(out[0].committee, "Tech");
});

Deno.test("exactly three, all different, not yourself, on the board", () => {
  assertThrows(() => validatePicks(picks().slice(0, 2), roster, "ali@aucegypt.edu"), "third match");
  assertThrows(() => validatePicks([...picks(), { email: "ali@aucegypt.edu", reason: "x" }], roster, "dee@aucegypt.edu"), "only your top 3");
  const dup = picks(); dup[2].email = "bea@aucegypt.edu";
  assertThrows(() => validatePicks(dup, roster, "ali@aucegypt.edu"), "three different");
  assertThrows(() => validatePicks(picks(), roster, "BEA@aucegypt.edu"), "yourself");
  const member = picks(); member[1].email = "dee@aucegypt.edu";
  assertThrows(() => validatePicks(member, roster, "ali@aucegypt.edu"), "isn't on the Board list");
  assertThrows(() => validatePicks("nope", roster, "ali@aucegypt.edu"), "Choose your top 3");
});

Deno.test("each pick needs a reason, within the limit", () => {
  const p = picks(); p[1].reason = "  ";
  assertThrows(() => validatePicks(p, roster, "ali@aucegypt.edu"), "why you chose Cy");
  p[1].reason = "x".repeat(1501);
  assertThrows(() => validatePicks(p, roster, "ali@aucegypt.edu"), "too long");
});

Deno.test("row round-trip", () => {
  const s: MatchSubmission = {
    key: matchKey("2026-2027", "Ali@aucegypt.edu"), academicYear: "2026-2027", email: "ali@aucegypt.edu", name: "Ali",
    committee: "HR", role: "Director", picks: validatePicks(picks(), roster, "ali@aucegypt.edu"), submittedAt: "t1", updatedAt: "t2"
  };
  const row = rowFromSubmission(s);
  assertEquals(row.length, TEAM_MATCH_HEADERS.length);
  assertEquals(submissionFromRow(row), s);
  assertEquals(s.key, "2026-2027|ali@aucegypt.edu");
});

Deno.test("mutual matches are found once, best-ranked first", () => {
  const sub = (email: string, ...to: string[]) => ({ email, picks: to.map((e) => ({ email: e })) }) as unknown as MatchSubmission;
  const out = mutualMatches([sub("a", "c", "b", "d"), sub("b", "a", "x", "y"), sub("c", "z", "y", "a"), sub("d", "q", "r", "s")]);
  assertEquals(out, [{ a: "a", b: "b", rankAB: 2, rankBA: 1 }, { a: "a", b: "c", rankAB: 1, rankBA: 3 }]);
});
