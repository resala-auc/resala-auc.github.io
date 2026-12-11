/*
 * Team Match: each Board member (Presidential Team, Directors, Vice-Directors,
 * Heads) names the five Board members they work best with, ranked, with a
 * note on why for each. Pure rules only, so they can be tested without the
 * Sheets plumbing in index.ts.
 */

export const PICKS = 5;
export const REASON_MAX = 1500;

export class MatchError extends Error {}

/** Where someone sits on the Board, top down: the form groups people by it. */
export type Tier = "presidential" | "upper" | "high";
export const TIERS: Array<{ id: Tier; label: string; hint: string }> = [
  { id: "presidential", label: "Presidential Team", hint: "President, Vice President and Treasurer" },
  { id: "upper", label: "Upper Board", hint: "Directors and Vice-Directors" },
  { id: "high", label: "High Board", hint: "Heads and Co-Treasurers" }
];

export type RosterPerson = { email: string; name: string; committee: string; role: string; tier: Tier };
export type Pick = { email: string; name: string; committee: string; reason: string };
export type MatchSubmission = {
  key: string;
  academicYear: string;
  email: string;
  name: string;
  committee: string;
  role: string;
  picks: Pick[];
  submittedAt: string;
  updatedAt: string;
};

const clean = (value: unknown) => String(value ?? "").trim().replace(/\s+/g, " ");
const lower = (value: unknown) => clean(value).toLowerCase();
const PLACES = ["first", "second", "third", "fourth", "fifth"];

/*
 * The President and Vice President are stored with no department, and with
 * the Treasurer make the Presidential Team. Co-Treasurers, stored under
 * "Treasurer" too, sit on the High Board.
 */
export function tierOf(entry: { department?: string; positionType?: string; level?: string }): Tier {
  const department = lower(entry.department);
  if (!department) return "presidential";
  if (department === "treasurer") return lower(entry.positionType) === "treasurer" ? "presidential" : "high";
  return entry.level === "director" ? "upper" : "high";
}

/** Board rows (Presidential Team, directors, heads) with an email, one per person. */
export function boardRoster(
  entries: Array<{ department?: string; positionType?: string; name?: string; aucEmail?: string; level?: string }>
): RosterPerson[] {
  const seen = new Map<string, RosterPerson>();
  for (const entry of entries) {
    const email = lower(entry.aucEmail);
    if (!email || !clean(entry.name)) continue;
    if (entry.level !== "director" && entry.level !== "head") continue;
    if (seen.has(email)) continue;
    const tier = tierOf(entry);
    seen.set(email, {
      email,
      name: clean(entry.name),
      committee: tier === "presidential" ? "Presidential Team" : clean(entry.department).replace(/\s+Director$/i, ""),
      role: clean(entry.positionType),
      tier
    });
  }
  const order = (t: Tier) => TIERS.findIndex((x) => x.id === t);
  return [...seen.values()].sort((a, b) =>
    order(a.tier) - order(b.tier) || a.committee.localeCompare(b.committee) || a.name.localeCompare(b.name));
}

/** Exactly five different Board members, ranked, never yourself, each with a note on why. */
export function validatePicks(input: unknown, roster: RosterPerson[], selfEmail: string): Pick[] {
  if (!Array.isArray(input)) throw new MatchError(`Choose your top ${PICKS}.`);
  if (input.length > PICKS) throw new MatchError(`Choose only your top ${PICKS}.`);
  const self = lower(selfEmail);
  const byEmail = new Map(roster.map((p) => [p.email, p]));
  const picks: Pick[] = [];
  for (let i = 0; i < PICKS; i++) {
    const raw = (input[i] ?? {}) as { email?: unknown; reason?: unknown };
    const email = lower(raw.email);
    const place = PLACES[i];
    if (!email) throw new MatchError(`Choose your ${place} person. You need ${PICKS} in all.`);
    if (email === self) throw new MatchError("You can't choose yourself.");
    const person = byEmail.get(email);
    if (!person) throw new MatchError(`Your ${place} choice isn't on the Board list. Reload the page and choose again.`);
    if (picks.some((p) => p.email === email)) throw new MatchError(`Choose ${PICKS} different people.`);
    const reason = String(raw.reason ?? "").trim();
    if (!reason) throw new MatchError(`Tell us why you chose ${person.name}.`);
    if (reason.length > REASON_MAX) throw new MatchError(`Your note on ${person.name} is too long (${REASON_MAX} characters at most).`);
    picks.push({ email, name: person.name, committee: person.committee, reason });
  }
  return picks;
}

export const matchKey = (year: string, email: string) => `${clean(year)}|${lower(email)}`;

/*
 * Choices 1-3 keep the columns they had when the form asked for three, and
 * 4-5 come after the timestamps, so answers already in the sheet still line up.
 */
const choiceHeaders = (n: number) => [`Choice ${n} Email`, `Choice ${n} Name`, `Choice ${n} Committee`, `Choice ${n} Reason`];
export const TEAM_MATCH_HEADERS = [
  "Key", "Academic Year", "AUC Email", "Name", "Committee", "Role",
  ...[1, 2, 3].flatMap(choiceHeaders),
  "Submitted At", "Updated At",
  ...[4, 5].flatMap(choiceHeaders)
];
const choiceColumn = (i: number) => (i < 3 ? 6 + i * 4 : 20 + (i - 3) * 4);
export const SUBMITTED_AT_COLUMN = 18;

export function rowFromSubmission(s: MatchSubmission): string[] {
  const row = new Array<string>(TEAM_MATCH_HEADERS.length).fill("");
  [s.key, s.academicYear, s.email, s.name, s.committee, s.role].forEach((v, i) => (row[i] = v));
  for (let i = 0; i < PICKS; i++) {
    const p = s.picks[i];
    const base = choiceColumn(i);
    [p?.email ?? "", p?.name ?? "", p?.committee ?? "", p?.reason ?? ""].forEach((v, j) => (row[base + j] = v));
  }
  row[SUBMITTED_AT_COLUMN] = s.submittedAt;
  row[SUBMITTED_AT_COLUMN + 1] = s.updatedAt;
  return row;
}

export function submissionFromRow(row: string[]): MatchSubmission {
  const cell = (i: number) => String(row[i] ?? "");
  const picks: Pick[] = [];
  for (let i = 0; i < PICKS; i++) {
    const base = choiceColumn(i);
    if (cell(base)) picks.push({ email: cell(base), name: cell(base + 1), committee: cell(base + 2), reason: cell(base + 3) });
  }
  return {
    key: cell(0), academicYear: cell(1), email: cell(2), name: cell(3), committee: cell(4), role: cell(5),
    picks, submittedAt: cell(SUBMITTED_AT_COLUMN), updatedAt: cell(SUBMITTED_AT_COLUMN + 1)
  };
}

/** Two people who each put the other in their top five, with both ranks. */
export function mutualMatches(subs: MatchSubmission[]) {
  const rankOf = new Map<string, number>();
  for (const s of subs) s.picks.forEach((p, i) => rankOf.set(`${s.email}>${p.email}`, i + 1));
  const out: Array<{ a: string; b: string; rankAB: number; rankBA: number }> = [];
  for (const s of subs) {
    s.picks.forEach((p, i) => {
      const back = rankOf.get(`${p.email}>${s.email}`);
      if (back && s.email < p.email) out.push({ a: s.email, b: p.email, rankAB: i + 1, rankBA: back });
    });
  }
  return out.sort((x, y) => x.rankAB + x.rankBA - (y.rankAB + y.rankBA));
}
