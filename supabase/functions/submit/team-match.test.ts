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
  { department: "", positionType: "President", name: "Pres", aucEmail: "pres@aucegypt.edu", level: "head" },
  { department: "Treasurer", positionType: "Treasurer", name: "Tre", aucEmail: "tre@aucegypt.edu", level: "head" },
  { department: "Treasurer", positionType: "Co-Treasurer", name: "Co", aucEmail: "co@aucegypt.edu", level: "head" },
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
  { email: "cy@aucegypt.edu", reason: "Steady" },
  { email: "eve@aucegypt.edu", reason: "Organized" },
  { email: "pres@aucegypt.edu", reason: "Clear" },
  { email: "tre@aucegypt.edu", reason: "Calm" }
];

Deno.test("roster: board only, grouped Presidential > Upper > High, deduped, committee cleaned", () => {
  assertEquals(roster.map((p) => `${p.tier}:${p.name}`), [
    "presidential:Pres", "presidential:Tre", "upper:Ali", "upper:Bea", "high:Eve", "high:Co", "high:Cy"
  ]);
  assertEquals(roster.find((p) => p.email === "bea@aucegypt.edu")?.committee, "Tech");
  assertEquals(roster.find((p) => p.email === "tre@aucegypt.edu")?.committee, "Presidential Team");
  assertEquals(roster.find((p) => p.email === "co@aucegypt.edu")?.committee, "Treasurer");
});

Deno.test("valid picks keep order and fill names", () => {
  const out = validatePicks(picks(), roster, "ali@aucegypt.edu");
  assertEquals(out.map((p) => p.name), ["Bea", "Cy", "Eve", "Pres", "Tre"]);
  assertEquals(out.map((p) => p.reason), ["Fast", "Steady", "Organized", "Clear", "Calm"]);
});

Deno.test("exactly five, all different, not yourself, on the board", () => {
  assertThrows(() => validatePicks(picks().slice(0, 4), roster, "ali@aucegypt.edu"), "fifth person");
  assertThrows(() => validatePicks([...picks(), { email: "ali@aucegypt.edu", reason: "x" }], roster, "dee@aucegypt.edu"), "only your top 5");
  const dup = picks(); dup[4].email = "bea@aucegypt.edu";
  assertThrows(() => validatePicks(dup, roster, "ali@aucegypt.edu"), "5 different");
  assertThrows(() => validatePicks(picks(), roster, "BEA@aucegypt.edu"), "yourself");
  const member = picks(); member[1].email = "dee@aucegypt.edu";
  assertThrows(() => validatePicks(member, roster, "ali@aucegypt.edu"), "isn't on the Board list");
  assertThrows(() => validatePicks("nope", roster, "ali@aucegypt.edu"), "Choose your top 5");
});

Deno.test("each pick needs a note, within the limit", () => {
  const p = picks(); p[1].reason = "   ";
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

Deno.test("an answer saved when the form asked for three still reads", () => {
  const old = ["k", "2026-2027", "ali@aucegypt.edu", "Ali", "HR", "Director",
    "bea@aucegypt.edu", "Bea", "Tech", "r1", "cy@aucegypt.edu", "Cy", "Visits", "r2", "eve@aucegypt.edu", "Eve", "Operations", "r3",
    "t1", "t2"];
  const s = submissionFromRow(old);
  assertEquals(s.picks.map((p) => p.name), ["Bea", "Cy", "Eve"]);
  assertEquals([s.submittedAt, s.updatedAt], ["t1", "t2"]);
  assertEquals(TEAM_MATCH_HEADERS.slice(18, 21), ["Submitted At", "Updated At", "Choice 4 Email"]);
});

Deno.test("mutual matches are found once, best-ranked first", () => {
  const sub = (email: string, ...to: string[]) => ({ email, picks: to.map((e) => ({ email: e })) }) as unknown as MatchSubmission;
  const out = mutualMatches([sub("a", "c", "b", "d"), sub("b", "a", "x", "y"), sub("c", "z", "y", "a"), sub("d", "q", "r", "s", "t", "a")]);
  assertEquals(out, [{ a: "a", b: "b", rankAB: 2, rankBA: 1 }, { a: "a", b: "c", rankAB: 1, rankBA: 3 }, { a: "a", b: "d", rankAB: 3, rankBA: 5 }]);
});
