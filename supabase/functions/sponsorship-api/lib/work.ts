// "My work": loads the facts the to-do rules need (one round of queries),
// runs the rules (lib/todos.ts), hides what someone marked Done or Snoozed,
// and adds each active event's progress. Also Done / Snooze / Undo.
//
//   work {scope}
//     ├─ active events (not archived, not done) ──► event steps, no-owner, progress
//     ├─ their prospects (not removed) + latest update ──► follow-up, next step,
//     │                                                    send deck, finish research
//     ├─ drafts awaiting approval (Heads) ──► approve
//     └─ sp_task_marks ──► hide same-cause Done / unexpired Snooze
//
// Returns no contact details and no notes: only what the to-do list shows.
import { atLeast, type Caller, requireRole } from "./auth.ts";
import type { Row, Sql } from "./db.ts";
import { STAGES } from "./schemas.ts";
import { InputError } from "./text.ts";
import {
  draftTask, type DraftFacts, eventStepTask, type EventFacts, groupTasks, hiddenByMark, isMine, type Mark,
  noOwnerTask, prospectTasks, type ProspectFacts, SNOOZE_DAYS, type Task,
} from "./todos.ts";

export const GROUP_LIMIT = 8;

const day = (v: unknown): string | null => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

async function cairoToday(sql: Sql): Promise<string> {
  const [{ today }] = await sql`select ((now() at time zone 'Africa/Cairo')::date)::text as today`;
  return today;
}

/** Shape a pipeline / work row for the rules. */
export function prospectFacts(r: Row, event: Row): ProspectFacts {
  return {
    id: r.id, event_slug: event.slug, event_title: event.title, event_has_pitch: Boolean(event.pitch),
    company: r.company, domain: r.domain, stage: r.stage, owner_email: r.owner_email ?? null,
    // Only a hand-added company sends "Finish research" to the person who added it.
    added_by: r.added_via === "manual" ? r.added_by ?? null : null,
    last_contact: day(r.last_contact), deck_sent_on: day(r.deck_sent_on), deck_url: r.deck_url ?? null,
    deck_made_on: day(r.deck_made_at), has_deck: Boolean(r.deck), deck_pending: Boolean(r.deck_pending),
    has_fact_sheet: Boolean(r.has_fact_sheet), angle: r.angle ?? "", why_fit: r.why_fit ?? "",
    has_contact: Boolean(r.has_contact),
    updated_on: day(r.updated_at) ?? "", latest_update: r.latest_update ?? null,
  };
}

export async function work(sql: Sql, caller: Caller, scope: "mine" | "team") {
  const today = await cairoToday(sql);
  const isHead = atLeast(caller, "head");
  const canWork = atLeast(caller, "member");

  const events = await sql`
    select e.id, e.slug, e.title, e.event_date, e.status, e.pitch, e.brief is not null as has_brief,
           e.packages is not null as has_packages, e.pitch is not null as has_pitch,
           (e.brief->'ask'->>'money_egp')::numeric as target_egp,
           exists(select 1 from sp_drafts d where d.event_id = e.id and d.kind = 'event_brief'
                    and d.status = 'awaiting_approval') as brief_pending
    from sp_events e where not e.archived and e.status <> 'done'
    order by e.event_date nulls last, e.created_at desc`;
  const eventIds = events.map((e: Row) => e.id);

  const prospects = eventIds.length ? await sql`
    select p.id, p.event_id, c.name as company, c.domain, p.stage, p.owner_email, p.added_by, p.added_via, p.last_contact,
           p.deck_sent_on, p.deck_url, p.deck_made_at, p.deck is not null as deck, p.angle, p.why_fit, p.updated_at,
           p.amount_egp, p.interest,
           exists(select 1 from sp_fact_sheets s where s.company_id = c.id) as has_fact_sheet,
           exists(select 1 from sp_people pp where pp.id = p.person_id and pp.removed_at is null) as has_contact,
           exists(select 1 from sp_drafts d where d.event_id = p.event_id and d.company_id = c.id
                    and d.kind = 'personalized_deck' and d.status = 'awaiting_approval') as deck_pending,
           (select json_build_object('id', u.id, 'next_step', u.next_step, 'next_step_date', u.next_step_date::text)
              from sp_updates u where u.prospect_id = p.id and not u.private
              order by u.happened_on desc, u.created_at desc limit 1) as latest_update
    from sp_prospects p join sp_companies c on c.id = p.company_id
    where p.event_id = any(${eventIds}) and p.removed_at is null` : [];

  const drafts = isHead ? await sql`
    select d.id, d.kind, d.created_by, (d.created_at at time zone 'Africa/Cairo')::date::text as created_on,
           e.slug as event_slug, e.title as event_title, c.name as company
    from sp_drafts d join sp_events e on e.id = d.event_id left join sp_companies c on c.id = d.company_id
    where d.status = 'awaiting_approval' order by d.created_at` : [];

  // Progress for every active event (viewers too).
  const byEvent = new Map<string, Row[]>(eventIds.map((id: string) => [id, []]));
  for (const p of prospects) byEvent.get(p.event_id)!.push(p);
  const progress = events.map((e: Row) => {
    const list = byEvent.get(e.id)!;
    const won = list.filter((p) => p.stage === "won");
    return {
      slug: e.slug, title: e.title, event_date: day(e.event_date), status: e.status,
      companies: list.length, won: won.length,
      stages: Object.fromEntries(STAGES.map((st) => [st, list.filter((p) => p.stage === st).length])),
      raised_egp: won.reduce((sum, p) => sum + (num(p.amount_egp) ?? 0), 0),
      target_egp: num(e.target_egp),
    };
  });

  if (!canWork) return { today, scope, groups: { overdue: [], today: [], week: [] }, more: {}, counts: { mine: 0, approvals: 0 }, events: progress };

  const tasks: Task[] = [];
  for (const e of events) {
    const list = byEvent.get(e.id)!;
    for (const p of list) tasks.push(...prospectTasks(prospectFacts(p, e), today));
    const unowned = noOwnerTask(e as EventFacts, list.filter((p) => !p.owner_email && !["won", "lost"].includes(p.stage)).map((p) => ({ id: String(p.id) })), today);
    if (unowned) tasks.push(unowned);
    const step = eventStepTask({ ...(e as EventFacts), prospects: list.length }, today);
    if (step) tasks.push(step);
  }
  for (const d of drafts) tasks.push(draftTask(d as DraftFacts, today));

  const marks = new Map<string, Mark>();
  if (tasks.length) {
    for (const m of await sql`
      select task_key, cause, state, until from sp_task_marks where task_key = any(${tasks.map((t) => t.key)})`) {
      marks.set(m.task_key, { ...m, until: m.until ? new Date(m.until).toISOString() : null } as Mark);
    }
  }
  const now = new Date();
  const open = tasks.filter((t) => !hiddenByMark(t, marks, now));
  const mine = open.filter((t) => isMine(t, caller.email, isHead));
  const shown = scope === "team" ? open : mine;
  const all = groupTasks(shown, today);
  const mineGroups = groupTasks(mine, today);

  const more: Record<string, number> = {};
  const groups = Object.fromEntries(Object.entries(all).map(([k, list]) => {
    if (list.length > GROUP_LIMIT) more[k] = list.length - GROUP_LIMIT;
    return [k, list.slice(0, GROUP_LIMIT).map(({ who, ...t }) => ({ ...t, mine: isMine({ who }, caller.email, isHead) }))];
  }));
  return {
    today, scope, groups, more,
    counts: { mine: mineGroups.overdue.length + mineGroups.today.length, approvals: drafts.length },
    events: progress,
  };
}

/** Done / Snooze / Undo on one to-do. The cause is what the person saw. */
export async function markTask(sql: Sql, caller: Caller, input: { key: string; cause: string; state: "done" | "snooze" | "clear" }) {
  requireRole(caller, "member", "mark to-dos");
  if (!/^(approve|follow_up|next_step|send_deck|no_owner|research|event_step):[0-9a-f-]{36}$/.test(input.key)) {
    throw new InputError("That isn't a to-do.");
  }
  if (input.state === "clear") {
    await sql`delete from sp_task_marks where task_key = ${input.key}`;
    return { saved: true };
  }
  const snooze = input.state === "snooze";
  await sql`
    insert into sp_task_marks (task_key, cause, state, until, by_email, at)
    values (${input.key}, ${input.cause}, ${snooze ? "snoozed" : "done"},
            ${snooze ? sql`now() + ${`${SNOOZE_DAYS} days`}::interval` : null}, ${caller.email}, now())
    on conflict (task_key) do update set
      cause = excluded.cause, state = excluded.state, until = excluded.until, by_email = excluded.by_email, at = now()`;
  return { saved: true };
}
