// To-dos for "My work", worked out from the data on each load. Only a person's
// Done or Snooze is stored (sp_task_marks), against the to-do's "cause", so a
// to-do comes back when what it was about changes.
//
// Pure functions only (no database): lib/work.ts loads the facts, these rules
// turn them into tasks. The same missingParts() feeds the event page's
// "Missing" checklist, so the page and the to-do list never disagree.
//
//   facts (lib/work.ts) ──► rules below ──► Task[] ──► minus marks ──► groups
//                                                    (hidden iff same cause and
//                                                     done, or snoozed until > now)
//
// Dates are plain "YYYY-MM-DD" strings in Cairo time; "today" is passed in.

export type Rule = "approve" | "follow_up" | "next_step" | "send_deck" | "no_owner" | "research" | "event_step";

/** Who a task is for: named people, and/or every Head and admin. */
export type Assignees = { emails: string[]; heads: boolean };

export type Task = {
  key: string;        // "<rule>:<id>", stable across loads
  cause: string;      // what it is about right now; a mark only hides the same cause
  rule: Rule;
  title: string;
  sub: string;
  due: string;        // YYYY-MM-DD; before today = overdue
  href: string;       // portal route that fixes it
  command?: string;   // a Claude command to copy, when a skill does the work
  event_slug: string | null;
  who: Assignees;
};

export type Missing = { key: "fact_sheet" | "angle" | "why_fit" | "contact" | "deck"; label: string; command?: string };

export type ProspectFacts = {
  id: string;
  event_slug: string;
  event_title: string;
  event_has_pitch: boolean;
  company: string;
  domain: string;
  stage: string;
  owner_email: string | null;
  added_by: string | null;       // who put it on the event by hand (null for prospect lists)
  last_contact: string | null;   // YYYY-MM-DD
  deck_sent_on: string | null;
  deck_url: string | null;
  deck_made_on: string | null;
  has_deck: boolean;             // an approved deck (text) exists
  deck_pending: boolean;         // a deck draft is waiting for approval
  has_fact_sheet: boolean;
  angle: string;
  why_fit: string;
  has_contact: boolean;          // a person at the company is picked for this event (typed by the team, never sent to Claude)
  updated_on: string;
  latest_update: { id: string; next_step: string; next_step_date: string | null } | null;
};

export type DraftFacts = {
  id: string;
  kind: string;
  event_slug: string;
  event_title: string;
  company: string | null;
  created_by: string;
  created_on: string;
};

export type EventFacts = {
  id: string;
  slug: string;
  title: string;
  has_brief: boolean;
  brief_pending: boolean;
  has_packages: boolean;
  has_pitch: boolean;
  prospects: number;
};

export type Mark = { task_key: string; cause: string; state: "done" | "snoozed"; until: string | null };

export const FOLLOW_UP_DAYS = 7;
export const SNOOZE_DAYS = 3;
const APPROVE_WITHIN_DAYS = 3;
const SEND_DECK_WITHIN_DAYS = 2;
const EVENT_STEP_WITHIN_DAYS = 3;
const LOOK_AHEAD_DAYS = 7;

const KIND_NAME: Record<string, string> = {
  event_brief: "event brief", prospect_list: "prospect list", fact_sheet: "fact sheet", prospect_angle: "angle",
  general_pitch: "general pitch", personalized_deck: "deck", sponsorship_packages: "packages",
};

/* ---------- dates ---------- */
const toUtc = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
export const addDays = (d: string, n: number) => new Date(toUtc(d) + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((toUtc(to) - toUtc(from)) / 86_400_000);
const later = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);
const ago = (n: number) => (n === 1 ? "yesterday" : `${n} days ago`);

const route = (slug: string, domain?: string) =>
  `#event/${encodeURIComponent(slug)}${domain ? `/${encodeURIComponent(domain)}` : ""}`;

/* ---------- what a company on an event still needs ---------- */
export function missingParts(p: Pick<ProspectFacts, "has_fact_sheet" | "angle" | "why_fit" | "has_contact" | "has_deck" | "deck_url" | "deck_pending" | "event_has_pitch" | "domain" | "event_slug">): Missing[] {
  const out: Missing[] = [];
  const target = `${p.domain} for ${p.event_slug}`;
  if (!p.has_fact_sheet) out.push({ key: "fact_sheet", label: "Fact sheet", command: `/fact-sheet ${target}` });
  if (!p.angle.trim()) out.push({ key: "angle", label: "Angle for this event", command: `/fact-sheet ${target}` });
  if (!p.why_fit.trim()) out.push({ key: "why_fit", label: "Why they fit" });
  // Typed by the team (Claude never sees people), so there is no command for it.
  if (!p.has_contact) out.push({ key: "contact", label: "Contact person" });
  // A deck needs the general pitch first, so it only counts as missing after that.
  if (p.event_has_pitch && !p.has_deck && !p.deck_url && !p.deck_pending) {
    out.push({ key: "deck", label: "Deck", command: `/personalized-deck ${target}` });
  }
  return out;
}

/* ---------- the rules ---------- */
const owner = (p: ProspectFacts): Assignees => (p.owner_email ? { emails: [p.owner_email], heads: false } : { emails: [], heads: true });
const HEADS: Assignees = { emails: [], heads: true };

export function prospectTasks(p: ProspectFacts, today: string): Task[] {
  const tasks: Task[] = [];
  const base = { event_slug: p.event_slug, href: route(p.event_slug, p.domain) };
  const logUpdate = `/log-update ${p.domain} for ${p.event_slug}`;

  // Follow up: contacted or deck sent, and nothing for a week. Comes back each new week.
  if ((p.stage === "contacted" || p.stage === "deck_sent") && p.owner_email) {
    const since = later(p.last_contact, p.stage === "deck_sent" ? p.deck_sent_on : null) ?? p.updated_on;
    const days = daysBetween(since, today);
    if (days >= FOLLOW_UP_DAYS) {
      const window = Math.floor(days / FOLLOW_UP_DAYS);
      tasks.push({
        ...base, key: `follow_up:${p.id}`, cause: `${since}:${window}`, rule: "follow_up",
        title: `Follow up with ${p.company}`,
        sub: `${p.stage === "deck_sent" && since === p.deck_sent_on ? `Deck sent ${ago(days)}, no reply` : `Last contact ${ago(days)}`} · ${p.event_title}`,
        due: addDays(since, window * FOLLOW_UP_DAYS), who: owner(p), command: logUpdate,
      });
    }
  }

  // Next step from the latest logged update, due within the week.
  const u = p.latest_update;
  if (u?.next_step_date && u.next_step_date <= addDays(today, LOOK_AHEAD_DAYS) && !["won", "lost"].includes(p.stage)) {
    tasks.push({
      ...base, key: `next_step:${p.id}`, cause: u.id, rule: "next_step",
      title: `${u.next_step || "Next step"}: ${p.company}`, sub: `From the last update · ${p.event_title}`,
      due: u.next_step_date, who: owner(p), command: logUpdate,
    });
  }

  // A deck file is ready: send it.
  if (p.deck_url && !p.deck_sent_on && !["deck_sent", "won", "lost"].includes(p.stage)) {
    tasks.push({
      ...base, key: `send_deck:${p.id}`, cause: p.deck_url, rule: "send_deck",
      title: `Send the deck to ${p.company}`, sub: `Deck ready · ${p.event_title}`,
      due: addDays(p.deck_made_on ?? p.updated_on, SEND_DECK_WITHIN_DAYS), who: owner(p),
    });
  }

  // Finish research: whoever added it, else the owner, else the Heads.
  const missing = missingParts(p);
  if (missing.length && !["won", "lost"].includes(p.stage)) {
    const who: Assignees = p.added_by ? { emails: [p.added_by], heads: false } : owner(p);
    const first = missing.find((m) => m.command);
    tasks.push({
      ...base, key: `research:${p.id}`, cause: missing.map((m) => m.key).sort().join(","), rule: "research",
      title: `Finish research: ${p.company}`,
      sub: `Missing: ${missing.map((m) => m.label.toLowerCase()).join(", ")} · ${p.event_title}`,
      due: addDays(today, LOOK_AHEAD_DAYS - 1), who, command: first?.command,
    });
  }
  return tasks;
}

export function draftTask(d: DraftFacts, today: string): Task {
  const what = KIND_NAME[d.kind] ?? d.kind;
  return {
    key: `approve:${d.id}`, cause: d.id, rule: "approve",
    title: `Approve ${what}${d.company ? `: ${d.company}` : ""}`,
    sub: `Saved by ${d.created_by.split("@")[0]} ${d.created_on === today ? "today" : ago(daysBetween(d.created_on, today))} · ${d.event_title}`,
    // Today, until it has waited longer than a few days: then it is overdue.
    due: [today, addDays(d.created_on, APPROVE_WITHIN_DAYS)].sort()[0],
    href: "#inbox", event_slug: d.event_slug, who: HEADS,
  };
}

/** One "assign owners" task per event, so a long list doesn't flood My work. */
export function noOwnerTask(event: Pick<EventFacts, "id" | "slug" | "title">, unowned: Pick<ProspectFacts, "id">[], today: string): Task | null {
  if (!unowned.length) return null;
  const n = unowned.length;
  return {
    key: `no_owner:${event.id}`, cause: unowned.map((p) => p.id).sort().join(","), rule: "no_owner",
    title: `Pick owners for ${n} ${n === 1 ? "company" : "companies"}`, sub: `No one is on ${n === 1 ? "it" : "them"} yet · ${event.title}`,
    due: addDays(today, EVENT_STEP_WITHIN_DAYS), href: route(event.slug), event_slug: event.slug, who: HEADS,
  };
}

/** The event's next big step (brief, packages, prospect list, pitch). Fact sheets and decks are per company (research). */
export function eventStepTask(e: EventFacts, today: string): Task | null {
  const step =
    !e.has_brief ? (e.brief_pending ? null : { key: "brief", title: "Write the event brief", command: `/event-brief ${e.slug}` }) :
    !e.has_packages ? { key: "packages", title: "Build the sponsorship packages", command: `/sponsorship-packages for ${e.slug}` } :
    e.prospects === 0 ? { key: "prospects", title: "Find companies to approach", command: `/prospect-list for ${e.slug}` } :
    !e.has_pitch ? { key: "pitch", title: "Write the general pitch", command: `/general-pitch for ${e.slug}` } :
    null;
  if (!step) return null;
  return {
    key: `event_step:${e.id}`, cause: step.key, rule: "event_step",
    title: `${step.title}: ${e.title}`, sub: "Next step for the event · ask Claude",
    due: addDays(today, EVENT_STEP_WITHIN_DAYS), href: route(e.slug), command: step.command, event_slug: e.slug, who: HEADS,
  };
}

/* ---------- marks, "mine", groups ---------- */
/** Same cause = same to-do. Finish research is the same while nothing new is missing (filling a gap keeps it hidden). */
function sameCause(task: Pick<Task, "key" | "cause">, marked: string): boolean {
  if (marked === task.cause) return true;
  if (!task.key.startsWith("research:")) return false;
  const seen = new Set(marked.split(","));
  return task.cause.split(",").every((k) => seen.has(k));
}

export function hiddenByMark(task: Pick<Task, "key" | "cause">, marks: Map<string, Mark>, now: Date): boolean {
  const m = marks.get(task.key);
  if (!m || !sameCause(task, m.cause)) return false;
  return m.state === "done" || (m.until !== null && new Date(m.until) > now);
}

export function isMine(task: Pick<Task, "who">, email: string, isHead: boolean): boolean {
  return task.who.emails.includes(email) || (task.who.heads && isHead);
}

const ORDER: Rule[] = ["approve", "follow_up", "next_step", "send_deck", "research", "no_owner", "event_step"];

export type Groups = { overdue: Task[]; today: Task[]; week: Task[] };

export function groupTasks(tasks: Task[], today: string): Groups {
  const groups: Groups = { overdue: [], today: [], week: [] };
  const sorted = [...tasks].sort((a, b) =>
    a.due.localeCompare(b.due) || ORDER.indexOf(a.rule) - ORDER.indexOf(b.rule) || a.title.localeCompare(b.title));
  const weekEnd = addDays(today, LOOK_AHEAD_DAYS);
  for (const t of sorted) {
    if (t.due < today) groups.overdue.push(t);
    else if (t.due === today) groups.today.push(t);
    else if (t.due <= weekEnd) groups.week.push(t);
  }
  return groups;
}
