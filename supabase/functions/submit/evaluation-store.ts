/*
 * Board evaluation: profiles, individual meetings and anonymous feedback in
 * Postgres. The roster, the continuity answers and Google Calendar are passed
 * in by index.ts, so the tests run this against a local database with fakes.
 *
 * Every save of shared text carries the version the page last saw. The
 * President and Vice President can have the same profile open, and the second
 * save must not silently erase the first.
 */
import postgres from "npm:postgres@3.4.7";
import {
  ASPECTS, BOOKING_LEAD_MINUTES, cleanAnswers, cleanFeedback, CYCLE, DECISIONS, EvalError, EVALUATION, EVALUATORS,
  FEEDBACK, FEEDBACK_NOT_WORKED, FEEDBACK_SUBJECTS, MEETING_MINUTES, SELF_EVALUATION, summarizeFeedback, type Answers
} from "./evaluation.ts";
import type { RosterPerson } from "./team-match.ts";

export type Sql = ReturnType<typeof postgres>;
// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
// deno-lint-ignore no-explicit-any
type Tx = any; // postgres.js TransactionSql; its generic types are not worth fighting here.

export type Meeting = { email: string; name: string; role: string; startsAt: Date; endsAt: Date };
export type Calendar = {
  create(meeting: Meeting): Promise<{ eventId: string; meetLink: string }>;
  /** False when the event no longer exists. */
  move(eventId: string, meeting: Meeting): Promise<boolean>;
  cancel(eventId: string): Promise<void>;
};
export type Deps = {
  sql: Sql;
  /** Everyone on the Board, Presidential Team included. */
  roster(): Promise<RosterPerson[]>;
  /** Latest continuity answers by email, with question headers. */
  continuity(): Promise<{ questions: Array<{ key: string; header: string }>; byEmail: Record<string, Record<string, string>> }>;
  calendar: Calendar;
};

export function connect(url: string): Sql {
  if (!url) throw new Error("SUPABASE_DB_URL is not set.");
  // prepare:false keeps it compatible with Supabase's transaction pooler.
  return postgres(url, { prepare: false, max: 3, idle_timeout: 20, connect_timeout: 10 });
}

const MAX_FEEDBACK = 1000;
const TAKEN = "That time was just taken. Choose another one.";
const STALE = "Someone else saved this after you opened it. Copy anything you want to keep, then reload the page to see their version.";
const isUniqueViolation = (error: unknown) => (error as { code?: string })?.code === "23505";
const lower = (value: unknown) => String(value ?? "").trim().toLowerCase();
const isUuid = (value: unknown) => /^[0-9a-f-]{36}$/i.test(String(value ?? ""));

export function evaluationService({ sql, roster, continuity, calendar }: Deps) {
  /** Who gets evaluated: the Board without the Presidential Team. */
  const boardMembers = async () => (await roster()).filter((p) => p.tier !== "presidential");

  async function member(email: string): Promise<RosterPerson> {
    const person = (await boardMembers()).find((p) => p.email === lower(email));
    if (!person) throw new EvalError("This page is for Directors, Vice-Directors and Heads. Your account isn't on the Board list. Sign in with your AUC account, or ask HR to add you.");
    return person;
  }

  /** Makes sure the person has a profile row and returns it. */
  async function profileFor(email: string): Promise<Row> {
    const key = lower(email);
    const person = (await boardMembers()).find((p) => p.email === key);
    if (person) await ensureProfile(person);
    const [row] = await sql`select * from ev_profiles where cycle = ${CYCLE} and email = ${key}`;
    if (!row) throw new EvalError("That person isn't on the Board list.");
    return row;
  }

  async function ensureProfile(p: RosterPerson) {
    await sql`
      insert into ev_profiles (cycle, email, name, committee, role) values (${CYCLE}, ${p.email}, ${p.name}, ${p.committee}, ${p.role})
      on conflict (cycle, email) do update set name = excluded.name, committee = excluded.committee, role = excluded.role`;
  }

  /* ---------- Reading ---------- */

  const meetingRows = (email = "") => sql`
    select m.*, s.starts_at from ev_meetings m join ev_slots s on s.id = m.slot_id
    where m.cycle = ${CYCLE} ${email ? sql`and m.email = ${email}` : sql``}`;

  const viewMeeting = (m: Row | undefined) => m ? {
    email: m.email, slotId: m.slot_id, startsAt: new Date(m.starts_at).toISOString(), status: m.status,
    meetLink: m.meet_link, inviteStatus: m.invite_status
  } : null;

  const viewProfile = (p: Row) => ({
    email: p.email, name: p.name, committee: p.committee, role: p.role,
    evaluation: p.evaluation, evaluationStatus: p.evaluation_status, evaluationVersion: p.evaluation_version,
    evaluationBy: p.evaluation_by, evaluationAt: p.evaluation_at, reviewedBy: p.reviewed_by, reviewedAt: p.reviewed_at,
    notes: p.notes, notesVersion: p.notes_version, notesBy: p.notes_by, notesAt: p.notes_at,
    decision: p.decision, newPosition: p.new_position, decisionNote: p.decision_note, decisionVersion: p.decision_version,
    decisionBy: p.decision_by, decisionAt: p.decision_at,
    selfAnswers: p.self_answers, selfAt: p.self_at
  });

  const blankProfile = (p: RosterPerson) => viewProfile({
    ...p, evaluation: {}, evaluation_status: "none", evaluation_version: 0, evaluation_by: "", evaluation_at: null,
    reviewed_by: "", reviewed_at: null, notes: "", notes_version: 0, notes_by: "", notes_at: null,
    decision: "Undecided", new_position: "", decision_note: "", decision_version: 0, decision_by: "", decision_at: null,
    self_answers: null, self_at: null
  });

  async function loadSchedule() {
    const [slots, meetings] = await Promise.all([
      sql`select id, starts_at, closed from ev_slots where cycle = ${CYCLE} order by starts_at`,
      meetingRows()
    ]);
    return {
      slots: slots.map((s) => ({ id: s.id, startsAt: new Date(s.starts_at).toISOString(), closed: s.closed })),
      meetings: meetings.map(viewMeeting)
    };
  }

  async function dashboard() {
    const [people, profiles, schedule, answers, [feedback]] = await Promise.all([
      boardMembers(),
      sql`select * from ev_profiles where cycle = ${CYCLE}`,
      loadSchedule(),
      continuity(),
      sql`select count(*)::int as count from ev_feedback where cycle = ${CYCLE}`
    ]);
    const saved = new Map(profiles.map((p) => [p.email, p]));
    const onBoard = new Set(people.map((p) => p.email));
    return {
      profiles: [
        ...people.map((p) => {
          const row = saved.get(p.email);
          return { ...(row ? viewProfile({ ...row, name: p.name, committee: p.committee, role: p.role }) : blankProfile(p)), onBoard: true };
        }),
        // Someone who left the Board since keeps what was written about them.
        ...profiles.filter((p) => !onBoard.has(p.email)).map((p) => ({ ...viewProfile(p), onBoard: false }))
      ],
      ...schedule,
      continuity: answers,
      feedbackCount: feedback.count,
      forms: { evaluation: EVALUATION, self: SELF_EVALUATION, aspects: ASPECTS },
      decisions: DECISIONS, evaluators: EVALUATORS, meetingMinutes: MEETING_MINUTES
    };
  }

  /** What a Board member sees: their own meeting, open times, their self-evaluation. */
  async function memberPage(email: string) {
    // The Presidential Team may look at the page, but booking and saving still
    // go through member(), which refuses them.
    const host = (await roster()).find((p) => p.tier === "presidential" && p.email === lower(email));
    const me = host ?? await member(email);
    const [[mine], [profile], slots] = await Promise.all([
      meetingRows(me.email),
      sql`select self_answers, self_at from ev_profiles where cycle = ${CYCLE} and email = ${me.email}`,
      sql`
        select s.id, s.starts_at from ev_slots s
        where s.cycle = ${CYCLE} and not s.closed and s.starts_at > now() + make_interval(mins => ${BOOKING_LEAD_MINUTES})
          and not exists (select 1 from ev_meetings m where m.slot_id = s.id)
        order by s.starts_at`
    ]);
    return {
      me: { name: me.name, email: me.email, role: me.role, committee: me.committee }, viewOnly: Boolean(host),
      meeting: viewMeeting(mine),
      slots: slots.map((s) => ({ id: s.id, startsAt: new Date(s.starts_at).toISOString() })),
      selfAnswers: profile?.self_answers ?? null, selfAt: profile?.self_at ?? null,
      selfForm: SELF_EVALUATION, meetingMinutes: MEETING_MINUTES
    };
  }

  /* ---------- Meetings ---------- */

  /** Puts a person in a slot, new booking or move, and frees the old slot. */
  async function placeInSlot(email: string, slotId: unknown, by: string, options: { move: boolean; leadMinutes: number }) {
    if (!isUuid(slotId)) throw new EvalError("Choose a time.");
    try {
      await sql.begin(async (tx: Tx) => {
        // Locked, so a slot can't be closed in the middle of being booked.
        const [slot] = await tx`
          select id, closed, starts_at > now() + make_interval(mins => ${options.leadMinutes}) as in_time
          from ev_slots where id = ${String(slotId)} and cycle = ${CYCLE} for update`;
        if (!slot || slot.closed) throw new EvalError("That time isn't available any more. Choose another one.");
        if (!slot.in_time) throw new EvalError("That time is too soon to book. Choose a later one.");
        const [existing] = await tx`select slot_id from ev_meetings where cycle = ${CYCLE} and email = ${email} for update`;
        if (existing && !options.move) throw new EvalError("You already have a meeting. To change it, message the Presidential Team.");
        if (existing?.slot_id === slot.id) throw new EvalError("That's already their time.");
        if (existing) {
          await tx`
            update ev_meetings set slot_id = ${slot.id}, status = 'scheduled',
              invite_status = case when invite_status = 'sending' then 'sending' else 'pending' end
            where cycle = ${CYCLE} and email = ${email}`;
        } else {
          await tx`insert into ev_meetings (cycle, email, slot_id, booked_by) values (${CYCLE}, ${email}, ${slot.id}, ${by})`;
        }
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new EvalError(TAKEN);
      throw error;
    }
  }

  /**
   * Brings Google Calendar in line with the booking. The booking stands even
   * when Google fails: it is marked, and the dashboard offers to send again.
   */
  async function sendInvitation(email: string) {
    // Claimed first, so two clicks can't make two events.
    const [claimed] = await sql`
      update ev_meetings set invite_status = 'sending', invite_at = now()
      where cycle = ${CYCLE} and email = ${email}
        and (invite_status <> 'sending' or invite_at < now() - interval '2 minutes')
      returning email`;
    if (!claimed) return;
    const [row] = await sql`
      select m.*, s.starts_at, p.name, p.role from ev_meetings m
      join ev_slots s on s.id = m.slot_id join ev_profiles p on p.cycle = m.cycle and p.email = m.email
      where m.cycle = ${CYCLE} and m.email = ${email}`;
    if (!row) return;
    const startsAt = new Date(row.starts_at);
    const meeting: Meeting = { email, name: row.name, role: row.role, startsAt, endsAt: new Date(startsAt.getTime() + MEETING_MINUTES * 60_000) };
    try {
      let { event_id: eventId, meet_link: meetLink } = row;
      if (!eventId || !(await calendar.move(eventId, meeting))) ({ eventId, meetLink } = await calendar.create(meeting));
      // If the meeting moved again meanwhile, this invitation is already wrong.
      const [kept] = await sql`
        update ev_meetings set event_id = ${eventId}, meet_link = ${meetLink},
          invite_status = case when slot_id = ${row.slot_id} then 'sent' else 'failed' end
        where cycle = ${CYCLE} and email = ${email} returning email`;
      if (!kept) await calendar.cancel(eventId);
    } catch (error) {
      console.error(`Board meeting invitation failed: ${error instanceof Error ? error.message : error}`);
      await sql`update ev_meetings set invite_status = 'failed' where cycle = ${CYCLE} and email = ${email}`;
    }
  }

  async function book(email: string, slotId: unknown) {
    const me = await member(email);
    await ensureProfile(me);
    await placeInSlot(me.email, slotId, me.email, { move: false, leadMinutes: BOOKING_LEAD_MINUTES });
    await sendInvitation(me.email);
    return await memberPage(me.email);
  }

  /** The Presidential Team books for someone, or moves their meeting. */
  async function setMeeting(email: unknown, slotId: unknown, by: string) {
    const person = await profileFor(String(email));
    await placeInSlot(person.email, slotId, by, { move: true, leadMinutes: 0 });
    await sendInvitation(person.email);
    return await loadSchedule();
  }

  async function resendInvitation(email: unknown) {
    await sendInvitation(lower(email));
    return await loadSchedule();
  }

  async function cancelMeeting(email: unknown) {
    const [row] = await meetingRows(lower(email));
    if (!row) throw new EvalError("They don't have a meeting.");
    if (row.invite_status === "sending") throw new EvalError("The invitation is still being sent. Try again in a minute.");
    // Calendar first: if Google refuses, the meeting stays and can be retried.
    if (row.event_id) {
      try {
        await calendar.cancel(row.event_id);
      } catch (error) {
        console.error(`Board meeting cancellation failed: ${error instanceof Error ? error.message : error}`);
        throw new EvalError("Google Calendar didn't withdraw the invitation, so the meeting is still booked. Try again.");
      }
    }
    await sql`delete from ev_meetings where cycle = ${CYCLE} and email = ${row.email}`;
    return await loadSchedule();
  }

  async function setMeetingStatus(email: unknown, status: unknown) {
    if (!["scheduled", "done", "no_show"].includes(String(status))) throw new EvalError("Choose a valid meeting status.");
    const rows = await sql`update ev_meetings set status = ${String(status)} where cycle = ${CYCLE} and email = ${lower(email)} returning email`;
    if (!rows.length) throw new EvalError("They don't have a meeting.");
    return await loadSchedule();
  }

  async function addSlot(date: unknown, time: unknown) {
    const d = String(date ?? ""), t = String(time ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw new EvalError("Choose a date and a time.");
    const [when] = await sql`select (${d}::date + ${t}::time) at time zone 'Africa/Cairo' as at`;
    if (when.at < new Date()) throw new EvalError("That time has already passed.");
    const rows = await sql`
      insert into ev_slots (cycle, starts_at) select ${CYCLE}, ${when.at}
      where not exists (select 1 from ev_slots where cycle = ${CYCLE}
        and starts_at > ${when.at}::timestamptz - make_interval(mins => ${MEETING_MINUTES})
        and starts_at < ${when.at}::timestamptz + make_interval(mins => ${MEETING_MINUTES}))
      returning id`;
    if (!rows.length) throw new EvalError(`That overlaps another ${MEETING_MINUTES}-minute time.`);
    return await loadSchedule();
  }

  async function setSlotClosed(slotId: unknown, closed: boolean) {
    if (!isUuid(slotId)) throw new EvalError("Choose a time.");
    await sql.begin(async (tx: Tx) => {
      const [slot] = await tx`select id from ev_slots where id = ${String(slotId)} and cycle = ${CYCLE} for update`;
      if (!slot) throw new EvalError("That time doesn't exist.");
      const [booked] = await tx`select 1 from ev_meetings where slot_id = ${slot.id}`;
      if (booked && closed) throw new EvalError("Someone just booked this time. Move their meeting first.");
      await tx`update ev_slots set closed = ${closed} where id = ${slot.id}`;
    });
    return await loadSchedule();
  }

  /* ---------- Profiles ---------- */

  const saved = (rows: Row[]) => {
    if (!rows.length) throw new EvalError(STALE);
    return { profile: viewProfile(rows[0]) };
  };

  async function saveEvaluation(input: { email?: unknown; answers?: unknown; submit?: unknown; version?: unknown }, by: string) {
    const person = await profileFor(String(input.email));
    const submit = input.submit === true;
    const answers: Answers = cleanAnswers(EVALUATION, input.answers, submit);
    // A changed evaluation needs its review again.
    return saved(await sql`
      update ev_profiles set evaluation = ${sql.json(answers)}, evaluation_status = ${submit ? "submitted" : "draft"},
        evaluation_version = evaluation_version + 1, evaluation_by = ${by}, evaluation_at = now(), reviewed_by = '', reviewed_at = null
      where cycle = ${CYCLE} and email = ${person.email} and evaluation_version = ${Number(input.version) || 0} returning *`);
  }

  async function reviewEvaluation(input: { email?: unknown; version?: unknown }) {
    const person = await profileFor(String(input.email));
    if (person.evaluation_status !== "submitted") throw new EvalError("Submit the evaluation before it's reviewed.");
    const reviewer = EVALUATORS.find((e) => e !== person.evaluation.A4)!;
    return saved(await sql`
      update ev_profiles set reviewed_by = ${reviewer}, reviewed_at = now()
      where cycle = ${CYCLE} and email = ${person.email} and evaluation_version = ${Number(input.version) || 0} returning *`);
  }

  async function saveNotes(input: { email?: unknown; notes?: unknown; version?: unknown }, by: string) {
    const person = await profileFor(String(input.email));
    const notes = String(input.notes ?? "");
    if (notes.length > 20000) throw new EvalError("These notes are too long (20,000 characters at most).");
    return saved(await sql`
      update ev_profiles set notes = ${notes}, notes_version = notes_version + 1, notes_by = ${by}, notes_at = now()
      where cycle = ${CYCLE} and email = ${person.email} and notes_version = ${Number(input.version) || 0} returning *`);
  }

  async function saveDecision(input: { email?: unknown; decision?: unknown; newPosition?: unknown; note?: unknown; version?: unknown }, by: string) {
    const person = await profileFor(String(input.email));
    const decision = String(input.decision ?? "");
    if (!DECISIONS.includes(decision)) throw new EvalError("Choose a decision.");
    const moving = decision === "Move to another position";
    const newPosition = moving ? String(input.newPosition ?? "").trim() : "";
    const note = String(input.note ?? "").trim();
    if (moving && !newPosition) throw new EvalError("Write the position they will move to.");
    if (newPosition.length > 200) throw new EvalError("The position is too long (200 characters at most).");
    if (note.length > 5000) throw new EvalError("The note is too long (5,000 characters at most).");
    return saved(await sql`
      update ev_profiles set decision = ${decision}, new_position = ${newPosition}, decision_note = ${note},
        decision_version = decision_version + 1, decision_by = ${by}, decision_at = now()
      where cycle = ${CYCLE} and email = ${person.email} and decision_version = ${Number(input.version) || 0} returning *`);
  }

  async function saveSelfEvaluation(email: string, input: unknown) {
    const me = await member(email);
    const answers = cleanAnswers(SELF_EVALUATION, input, true);
    await ensureProfile(me);
    await sql`update ev_profiles set self_answers = ${sql.json(answers)}, self_at = now() where cycle = ${CYCLE} and email = ${me.email}`;
    return await memberPage(me.email);
  }

  /* ---------- Anonymous feedback ---------- */

  async function submitFeedback(input: unknown) {
    const answers = cleanFeedback(input);
    const [{ count }] = await sql`select count(*)::int as count from ev_feedback where cycle = ${CYCLE}`;
    if (count >= MAX_FEEDBACK) throw new EvalError("This form is closed.");
    await sql`insert into ev_feedback (cycle, answers) values (${CYCLE}, ${sql.json(answers)})`;
    return { saved: true };
  }

  /**
   * The feedback form promises the answers can't affect anyone's evaluation,
   * so they stay shut until every evaluation is submitted, unless the viewer
   * deliberately opens them early.
   */
  async function openFeedback(early: boolean) {
    const people = await boardMembers();
    const done = await sql`select email from ev_profiles where cycle = ${CYCLE} and evaluation_status = 'submitted'`;
    const submitted = new Set(done.map((r) => r.email));
    const pending = people.filter((p) => !submitted.has(p.email)).length;
    const rows = await sql`select id, answers from ev_feedback where cycle = ${CYCLE} order by id`;
    if (pending && !early) return { locked: true, pending, count: rows.length };
    // Each submission stays whole. Ids are random, so neither the order nor the
    // code says when an answer came in; the code survives new ones arriving.
    return {
      locked: false, pending, count: rows.length, sections: FEEDBACK,
      responses: rows.map((r) => ({ code: String(r.id).slice(0, 4).toUpperCase(), answers: r.answers })),
      people: summarizeFeedback(rows.map((r) => r.answers))
    };
  }

  return {
    dashboard, memberPage, book, setMeeting, resendInvitation, cancelMeeting, setMeetingStatus, addSlot, setSlotClosed,
    saveEvaluation, reviewEvaluation, saveNotes, saveDecision, saveSelfEvaluation, submitFeedback, openFeedback
  };
}
export type EvaluationService = ReturnType<typeof evaluationService>;

/** One request. `viewer` throws unless the caller is on the Presidential Team's list. */
export async function handleEvaluation(
  service: EvaluationService, payload: Row, who: { member(): string; viewer(): string }
): Promise<Row> {
  switch (payload.mode) {
    // The anonymous form: no identity is read, even if the browser holds one.
    case "eval-feedback-form": return { sections: FEEDBACK, people: FEEDBACK_SUBJECTS, notWorked: FEEDBACK_NOT_WORKED };
    case "eval-feedback-submit": return await service.submitFeedback(payload.answers);

    case "eval-member-load": return await service.memberPage(who.member());
    case "eval-member-book": return await service.book(who.member(), payload.slotId);
    case "eval-member-self": return await service.saveSelfEvaluation(who.member(), payload.answers);
  }
  const by = who.viewer();
  switch (payload.mode) {
    case "eval-load": return { viewer: { email: by }, ...(await service.dashboard()) };
    case "eval-save": return await service.saveEvaluation(payload, by);
    case "eval-review": return await service.reviewEvaluation(payload);
    case "eval-notes": return await service.saveNotes(payload, by);
    case "eval-decide": return await service.saveDecision(payload, by);
    case "eval-meeting-set": return await service.setMeeting(payload.email, payload.slotId, by);
    case "eval-meeting-invite": return await service.resendInvitation(payload.email);
    case "eval-meeting-cancel": return await service.cancelMeeting(payload.email);
    case "eval-meeting-status": return await service.setMeetingStatus(payload.email, payload.status);
    case "eval-slot-add": return await service.addSlot(payload.date, payload.time);
    case "eval-slot-close": return await service.setSlotClosed(payload.slotId, payload.closed === true);
    case "eval-feedback-open": return await service.openFeedback(payload.early === true);
  }
  throw new EvalError("Unknown evaluation action.");
}
