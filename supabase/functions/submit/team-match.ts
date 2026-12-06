/*
 * Team Match: each Board member (Director, Vice-Director, Head) names the three
 * Board members they work best with, ranked, with a reason for each. Pure
 * rules only, so they can be tested without the Sheets plumbing in index.ts.
 */

export const PICKS = 3;
export const REASON_MAX = 1500;

export class MatchError extends Error {}

export type RosterPerson = { email: string; name: string; committee: string; role: string };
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

/** Board rows (level director or head) with an email, one per person. */
export function boardRoster(
  entries: Array<{ department?: string; positionType?: string; name?: string; aucEmail?: string; level?: string }>
): RosterPerson[] {
  const seen = new Map<string, RosterPerson>();
  for (const entry of entries) {
    const email = lower(entry.aucEmail);
    if (!email || !clean(entry.name)) continue;
    if (entry.level !== "director" && entry.level !== "head") continue;
    if (seen.has(email)) continue;
    seen.set(email, {
      email,
      name: clean(entry.name),
      committee: clean(entry.department).replace(/\s+Director$/i, ""),
      role: clean(entry.positionType)
    });
  }
  return [...seen.values()].sort((a, b) => a.committee.localeCompare(b.committee) || a.name.localeCompare(b.name));
}

/** Exactly three different Board members, never yourself, each with a reason. */
export function validatePicks(input: unknown, roster: RosterPerson[], selfEmail: string): Pick[] {
  if (!Array.isArray(input)) throw new MatchError(`Choose your top ${PICKS} matches.`);
  const self = lower(selfEmail);
  const byEmail = new Map(roster.map((p) => [p.email, p]));
  const picks: Pick[] = [];
  for (let i = 0; i < PICKS; i++) {
    const raw = (input[i] ?? {}) as { email?: unknown; reason?: unknown };
    const email = lower(raw.email);
    const place = ["first", "second", "third"][i];
    if (!email) throw new MatchError(`Choose your ${place} match.`);
    if (email === self) throw new MatchError("You can't choose yourself.");
    const person = byEmail.get(email);
    if (!person) throw new MatchError(`Your ${place} choice isn't on the Board list. Reload the page and choose again.`);
    if (picks.some((p) => p.email === email)) throw new MatchError("Choose three different people.");
    const reason = String(raw.reason ?? "").trim();
    if (!reason) throw new MatchError(`Tell us why you chose ${person.name}.`);
    if (reason.length > REASON_MAX) throw new MatchError(`Your reason for ${person.name} is too long (${REASON_MAX} characters at most).`);
    picks.push({ email, name: person.name, committee: person.committee, reason });
  }
  if (input.length > PICKS) throw new MatchError(`Choose only your top ${PICKS}.`);
  return picks;
}

export const matchKey = (year: string, email: string) => `${clean(year)}|${lower(email)}`;

export const TEAM_MATCH_HEADERS = [
  "Key", "Academic Year", "AUC Email", "Name", "Committee", "Role",
  ...[1, 2, 3].flatMap((n) => [`Choice ${n} Email`, `Choice ${n} Name`, `Choice ${n} Committee`, `Choice ${n} Reason`]),
  "Submitted At", "Updated At"
];

export function rowFromSubmission(s: MatchSubmission): string[] {
  return [
    s.key, s.academicYear, s.email, s.name, s.committee, s.role,
    ...[0, 1, 2].flatMap((i) => {
      const p = s.picks[i];
      return [p?.email ?? "", p?.name ?? "", p?.committee ?? "", p?.reason ?? ""];
    }),
    s.submittedAt, s.updatedAt
  ];
}

export function submissionFromRow(row: string[]): MatchSubmission {
  const cell = (i: number) => String(row[i] ?? "");
  const picks: Pick[] = [];
  for (let i = 0; i < PICKS; i++) {
    const base = 6 + i * 4;
    if (cell(base)) picks.push({ email: cell(base), name: cell(base + 1), committee: cell(base + 2), reason: cell(base + 3) });
  }
  return {
    key: cell(0), academicYear: cell(1), email: cell(2), name: cell(3), committee: cell(4), role: cell(5),
    picks, submittedAt: cell(18), updatedAt: cell(19)
  };
}

/** Two people who each put the other in their top three, with both ranks. */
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
