// JSON API for the sponsorship portal (sponsorship/index.html on the site).
// Every call is POST {action, ...}. All but "signin" need a portal session.
import { approveDraft, rejectDraft, removeFromEvent } from "./approvals.ts";
import {
  atLeast, AuthError, type Caller, createSessionToken, hashToken, newConnectorToken, normalizeEmail,
  requireRole, ROLES, TOKEN_LIFETIME_DAYS, verifyGoogleIdToken,
} from "./auth.ts";
import { callerByEmail, type Row, type Sql, staleDays, type Tx } from "./db.ts";
import { z } from "./deps.ts";
import { EDITABLE_KINDS, formSchemas, INTERESTS, STAGES } from "./schemas.ts";
import { addToEvent, createCompany, getEdit, restoreVersion, saveAdminEdit } from "./edits.ts";
import { decide, describeConnect } from "./oauth.ts";
import { exportMirror } from "./sheet.ts";
import { finishApprovedDeck, trashReviewCopy } from "./deckupload.ts";
import { buildDeck, driveFileId, type Placed, tidyDeckFolder, warningText } from "./slides.ts";
import { eventBySlug, listEvents } from "./store.ts";
import { InputError, normalizeDomain } from "./text.ts";
import { missingParts } from "./todos.ts";
import { markTask, prospectFacts, work } from "./work.ts";
import { peopleAt, PersonInput, pickPerson, removePerson, restorePerson, savePerson } from "./people.ts";

export type PortalEnv = { googleClientId: string; sessionSecret: string };

const Id = z.string().uuid();
const Slug = z.string().trim().min(1).max(60);
const EditTarget = z.object({ kind: z.enum(EDITABLE_KINDS), event_slug: Slug, domain: z.string().trim().max(120).optional() });
const OptionalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional();

const MAX_ACTIVE_TOKENS = 5;

function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new InputError(`Bad request: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  return parsed.data;
}

export async function signin(sql: Sql, env: PortalEnv, body: Row) {
  const google = await verifyGoogleIdToken(String(body.credential ?? ""), env.googleClientId);
  const caller = await callerByEmail(sql, google.email, "portal");
  if (!caller) throw new AuthError(`${google.email} is not on the sponsorship team. Ask the Admin circle to add you.`);
  if (!caller.name && google.name) {
    await sql`update sp_users set name = ${google.name} where email = ${caller.email}`;
    caller.name = google.name;
  }
  const session = await createSessionToken(caller.email, env.sessionSecret);
  return { ...session, me: caller };
}

/** Every portal action except signin. `caller` was checked from the session. */
/** `ctx`: this server's public URL and the session secret, for the Claude app connection steps. */
export async function handle(
  sql: Sql, caller: Caller, action: string, body: Row, ctx = { base: "", sessionSecret: "" },
): Promise<unknown> {
  switch (action) {
    case "me":
      return caller;

    /* ----- My work ----- */
    case "work": {
      const input = parse(z.object({ scope: z.enum(["mine", "team"]).default("mine") }), body);
      return await work(sql, caller, input.scope);
    }
    case "task_mark": {
      const input = parse(z.object({
        key: z.string().max(200), cause: z.string().max(500), state: z.enum(["done", "snooze", "clear"]),
      }), body);
      return await markTask(sql, caller, input);
    }

    /* ----- Approvals ----- */
    case "inbox":
      return await sql`
        select d.id, d.kind, d.payload, d.file_url, d.file_at, d.created_by, d.created_at, e.slug as event_slug, e.title as event_title,
               c.domain, c.name as company,
               (select verified_at from sp_fact_sheets f where f.company_id = d.company_id
                order by verified_at desc limit 1) as library_verified_at,
               (select coalesce(json_agg(a.domain), '[]'::json) from sp_companies a
                where a.archived and (a.id = d.company_id or (d.kind = 'prospect_list' and a.domain in (
                  select x->>'domain' from jsonb_array_elements(d.payload->'prospects') x)))) as archived_domains,
               (select coalesce(json_agg(r.domain), '[]'::json) from sp_prospects rp join sp_companies r on r.id = rp.company_id
                where d.kind = 'prospect_list' and rp.event_id = d.event_id and rp.removed_at is not null and r.domain in (
                  select x->>'domain' from jsonb_array_elements(d.payload->'prospects') x)) as removed_domains
        from sp_drafts d join sp_events e on e.id = d.event_id
        left join sp_companies c on c.id = d.company_id
        where d.status = 'awaiting_approval'
        order by d.created_at limit 100`;
    case "approve": {
      const input = parse(z.object({ id: Id, payload: z.unknown().optional(), remove: z.array(z.number().int().min(0)).max(100).optional() }), body);
      const result = await approveDraft(sql, caller, input.id, { payload: input.payload, remove: input.remove }, staleDays());
      if (result.deck_file) {
        // The reviewed slides go into the company's deck file (same link). A Drive
        // problem doesn't undo the approval: it is reported in the message.
        result.message += await finishApprovedDeck(sql, result.deck_file);
        delete result.deck_file;
      }
      return result;
    }
    case "reject": {
      const input = parse(z.object({ id: Id, reason: z.string().max(1000) }), body);
      const rejected = await rejectDraft(sql, caller, input.id, input.reason);
      // Sent-back slides won't become the deck: their review copy goes to Drive's trash.
      const problem = await trashReviewCopy(sql, input.id);
      return problem ? { ...rejected, message: `Sent back.${problem}` } : rejected;
    }
    case "remove_from_event": {
      const input = parse(z.object({ id: Id }), body);
      const removed = await removeFromEvent(sql, caller, input.id);
      return { ...removed, message: removed.message + await trashReviewCopy(sql, input.id) };
    }

    /* ----- Admin edits of approved data (lib/edits.ts) ----- */
    case "edit_schemas":
      requireRole(caller, "admin", "edit approved data");
      return formSchemas();
    case "edit_get": {
      const input = parse(EditTarget, body);
      return await getEdit(sql, caller, input);
    }
    case "edit_save": {
      const input = parse(EditTarget.extend({ value: z.unknown(), version: z.string().max(100) }), body);
      return await saveAdminEdit(sql, caller, input, staleDays());
    }
    case "edit_restore": {
      const input = parse(z.object({ id: Id }), body);
      return await restoreVersion(sql, caller, input.id, staleDays());
    }
    case "company_create": {
      const input = parse(z.object({
        name: z.string().trim().min(1).max(120),
        domain: z.string().trim().min(1).max(120),
        sector: z.string().trim().max(80).default(""),
        event_slug: Slug.optional(),
        why_fit: z.string().trim().max(800).default(""),
      }), body);
      return await createCompany(sql, caller, input);
    }
    case "history": {
      const input = parse(z.object({ event_slug: Slug }), body);
      const event = await eventBySlug(sql, input.event_slug, true);
      return await sql`
        select d.id, d.kind, d.status, d.reject_reason, d.created_by, d.created_at, d.reviewed_by, d.reviewed_at,
               d.edited, d.removed_count, c.domain
        from sp_drafts d left join sp_companies c on c.id = d.company_id
        where d.event_id = ${event.id} order by d.created_at desc limit 200`;
    }

    /* ----- Events and pipeline ----- */
    case "events":
      return await listEvents(sql, atLeast(caller, "head"));
    case "event_update": {
      requireRole(caller, "head", "change events");
      const input = parse(z.object({
        event_slug: Slug,
        status: z.enum(["planning", "active", "done"]).optional(),
        event_date: OptionalDate,
        archived: z.boolean().optional(),
      }), body);
      const event = await eventBySlug(sql, input.event_slug, true);
      await sql`
        update sp_events set
          status = ${input.status ?? event.status},
          event_date = ${input.event_date === undefined ? event.event_date : input.event_date},
          archived = ${input.archived ?? event.archived}
        where id = ${event.id}`;
      return { saved: true };
    }
    case "pipeline": {
      const input = parse(z.object({ event_slug: Slug }), body);
      const event = await eventBySlug(sql, input.event_slug, true);
      const showContacts = atLeast(caller, "member");
      const prospects = await sql`
        select p.id, c.name as company, c.domain, c.sector, p.fit_score, p.why_fit, p.sponsor_type, p.package_fit, p.angle,
               p.stage, p.proposed_stage, p.owner_email, p.last_contact, p.updated_at,
               p.deck, p.deck_url, p.deck_made_at, p.interest, p.deck_sent_on,
               p.removed_at, p.removed_by, p.removed_reason, p.added_by, p.added_via, p.created_at,
               p.amount_egp, p.in_kind_note,
               exists(select 1 from sp_fact_sheets s where s.company_id = c.id) as has_fact_sheet,
               (select s.sheet->'public_contacts' from sp_fact_sheets s where s.company_id = c.id
                 order by s.verified_at desc limit 1) as public_contacts,
               exists(select 1 from sp_drafts d where d.event_id = p.event_id and d.company_id = c.id
                        and d.kind = 'personalized_deck' and d.status = 'awaiting_approval') as deck_pending,
               exists(select 1 from sp_people pp where pp.id = p.person_id and pp.removed_at is null) as has_contact,
               ${showContacts ? sql`p.notes, p.person_id,
                 (select coalesce(json_agg(json_build_object('id', pp.id, 'name', pp.name, 'role', pp.role, 'email', pp.email,
                          'phone', pp.phone, 'is_main', pp.is_main) order by pp.is_main desc, pp.created_at), '[]'::json)
                    from sp_people pp where pp.company_id = c.id and pp.removed_at is null) as people,` : sql``}
               (select coalesce(json_agg(json_build_object('slug', e2.slug, 'title', e2.title, 'stage', p2.stage) order by e2.created_at desc), '[]'::json)
                  from sp_prospects p2 join sp_events e2 on e2.id = p2.event_id
                  where p2.company_id = c.id and p2.event_id <> p.event_id and p2.removed_at is null) as also_in,
               (select coalesce(json_agg(u order by u.created_at desc), '[]'::json) from (
                  select summary, next_step, next_step_date, proposed_stage, author_email, created_at, happened_on, details, private
                  from sp_updates x where x.prospect_id = p.id and (not x.private or ${showContacts}) order by happened_on desc, created_at desc limit 10) u) as updates
        from sp_prospects p join sp_companies c on c.id = p.company_id
        where p.event_id = ${event.id}
        order by p.fit_score desc nulls last, c.name`;
      // What each company still needs (same rules as the "Finish research" to-do).
      for (const p of prospects) {
        p.missing = missingParts(prospectFacts(p, event));
        p.amount_egp = p.amount_egp === null ? null : Number(p.amount_egp);
      }
      return { event, prospects };
    }
    case "prospect_update":
      return await updateProspect(sql, caller, body);
    case "note_add": {
      // "What happened?" on a company's timeline. Private: stays in the portal, Claude never sees it.
      requireRole(caller, "member", "add notes");
      const input = parse(z.object({ id: Id, text: z.string().trim().min(1).max(5000), happened_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }), body);
      return await sql.begin(async (tx: Tx) => {
        const [p] = await tx`select id from sp_prospects where id = ${input.id} and removed_at is null for update`;
        if (!p) throw new InputError("That company isn't on the event any more. Reload the page.");
        const on = input.happened_on ?? null;
        await tx`
          insert into sp_updates (prospect_id, author_email, summary, happened_on, private)
          values (${input.id}, ${caller.email}, ${input.text}, coalesce(${on}::date, (now() at time zone 'Africa/Cairo')::date), true)`;
        await tx`
          update sp_prospects set updated_at = now(),
            last_contact = greatest(last_contact, coalesce(${on}::date, (now() at time zone 'Africa/Cairo')::date))
          where id = ${input.id}`;
        return { saved: true, message: "Added to the timeline. It stays in the portal; Claude doesn't see it." };
      });
    }
    case "prospect_remove": {
      // Off this event only: kept with who, when and why, so it can be restored.
      requireRole(caller, "head", "remove companies from an event");
      const input = parse(z.object({ id: z.string().uuid(), reason: z.string().trim().max(500).default("") }), body);
      const [row] = await sql`
        update sp_prospects set removed_at = now(), removed_by = ${caller.email}, removed_reason = ${input.reason}, updated_at = now()
        where id = ${input.id} and removed_at is null returning id`;
      if (!row) throw new InputError("That company isn't on the event (already removed?).");
      return { saved: true, message: "Removed from this event. Restore it any time from the pipeline's Show list (Removed)." };
    }
    case "prospect_restore": {
      requireRole(caller, "head", "restore companies to an event");
      const input = parse(z.object({ id: z.string().uuid() }), body);
      const [row] = await sql`
        update sp_prospects set removed_at = null, removed_by = null, removed_reason = '', updated_at = now()
        where id = ${input.id} and removed_at is not null returning id`;
      if (!row) throw new InputError("That company isn't removed.");
      return { saved: true, message: "Back on the event, with its history." };
    }
    case "prospect_add": {
      // A company already in the library, put on an event by a Head (no prospect list needed).
      requireRole(caller, "head", "add companies to an event");
      const input = parse(z.object({ event_slug: Slug, domain: z.string().trim().min(1).max(120), why_fit: z.string().trim().max(800).default("") }), body);
      const event = await eventBySlug(sql, input.event_slug);
      const domain = normalizeDomain(input.domain);
      const [company] = await sql`select id, name, archived from sp_companies where domain = ${domain} and approved`;
      if (!company) throw new InputError(`${domain} is not in the companies library. Add it on the Companies page (admins) or through a prospect list (/prospect-list).`);
      if (company.archived) throw new InputError(`${company.name} is archived in the library. Restore it there first.`);
      return { saved: true, message: await addToEvent(sql, event, company, input.why_fit, caller.email) };
    }
    case "tidy_decks": {
      requireRole(caller, "head", "tidy the decks folder");
      const decks = await sql`
        select c.name as company, e.title, p.deck_url, p.deck_file_id from sp_prospects p
        join sp_companies c on c.id = p.company_id join sp_events e on e.id = p.event_id
        where p.deck_url is not null order by e.title, c.name`;
      const r = await tidyDeckFolder(decks as unknown as { company: string; title: string; deck_url: string; deck_file_id: string | null }[]);
      return { ...r, message: `Done. ${r.moved} moved into event folders, ${r.trashed} older copies moved to Drive's trash${r.skipped ? `, ${r.skipped} couldn't be found` : ""}.` + warningText(r.warnings) };
    }
    case "deck_build": {
      const input = parse(z.object({ id: Id, again: z.boolean().default(false) }), body);
      return await makeDeck(sql, caller, input.id, input.again);
    }

    /* ----- People at a company (typed by the team; never sent to Claude) ----- */
    case "person_save":
      return await savePerson(sql, caller, parse(PersonInput, body));
    case "person_remove":
      return await removePerson(sql, caller, parse(z.object({ id: Id }), body).id);
    case "person_restore":
      return await restorePerson(sql, caller, parse(z.object({ id: Id }), body).id);

    /* ----- Library ----- */
    case "library": {
      const input = parse(z.object({ include_archived: z.boolean().default(false) }), body);
      const showPeople = atLeast(caller, "member");
      const rows = await sql`
        select c.name, c.domain, c.sector, c.previously_sponsored, c.archived,
               f.verified_at, f.verified_by, (f.stale_after < now()) as stale,
               ev.events, ev.won, ev.lost, ev.given_egp, ev.last_talked,
               exists(select 1 from sp_people pp where pp.company_id = c.id and pp.removed_at is null) as has_contact,
               ${showPeople ? sql`
               (select count(*)::int from sp_people pp where pp.company_id = c.id and pp.removed_at is null) as people,
               (select json_build_object('name', pp.name, 'role', pp.role, 'email', pp.email, 'phone', pp.phone)
                  from sp_people pp where pp.company_id = c.id and pp.removed_at is null
                  order by pp.is_main desc, pp.created_at limit 1) as main_contact,
               (select coalesce(string_agg(pp.name || ' ' || pp.role, ' '), '')
                  from sp_people pp where pp.company_id = c.id and pp.removed_at is null) as people_text,` : sql``}
               c.created_at
        from sp_companies c
        left join lateral (select verified_at, verified_by, stale_after from sp_fact_sheets s
                           where s.company_id = c.id order by verified_at desc limit 1) f on true
        left join lateral (
          select count(*) filter (where p.removed_at is null)::int as events,
                 count(*) filter (where p.removed_at is null and p.stage = 'won')::int as won,
                 count(*) filter (where p.removed_at is null and p.stage = 'lost')::int as lost,
                 coalesce(sum(p.amount_egp) filter (where p.removed_at is null and p.stage = 'won'), 0) as given_egp,
                 max(greatest(p.last_contact, (select max(u.happened_on) from sp_updates u where u.prospect_id = p.id))) as last_talked
          from sp_prospects p where p.company_id = c.id) ev on true
        where c.approved and (${input.include_archived} or not c.archived)
        order by c.name`;
      for (const r of rows) r.given_egp = Number(r.given_egp);
      return rows;
    }
    case "company": {
      const input = parse(z.object({ domain: z.string() }), body);
      const domain = normalizeDomain(input.domain);
      const [company] = await sql`select * from sp_companies where domain = ${domain}`;
      if (!company) throw new InputError(`${domain} is not in the library.`);
      const sheets = await sql`
        select id, sheet, verified_by, verified_at, stale_after from sp_fact_sheets
        where company_id = ${company.id} order by verified_at desc limit 10`;
      const showPeople = atLeast(caller, "member");
      const events = await sql`
        select e.slug, e.title, e.archived as event_archived, p.id, p.stage, p.angle, p.removed_at, p.owner_email,
               p.amount_egp, p.in_kind_note, p.last_contact,
               ${showPeople ? sql`(select nullif(coalesce(nullif(pp.name, ''), pp.email, pp.phone), '') from sp_people pp
                  where pp.id = p.person_id and pp.removed_at is null) as person_name,` : sql``}
               (select max(u.happened_on) from sp_updates u where u.prospect_id = p.id) as last_update
        from sp_prospects p join sp_events e on e.id = p.event_id
        where p.company_id = ${company.id} order by e.created_at desc`;
      for (const e of events) e.amount_egp = e.amount_egp === null ? null : Number(e.amount_egp);
      return { company, sheets, events, ...(showPeople ? { people: await peopleAt(sql, company.id) } : {}) };
    }
    case "company_update": {
      requireRole(caller, "head", "change the library");
      const input = parse(z.object({
        domain: z.string(), archived: z.boolean().optional(), previously_sponsored: z.boolean().optional(),
        name: z.string().trim().min(1).max(120).optional(), sector: z.string().trim().max(80).optional(),
      }), body);
      if (input.name !== undefined || input.sector !== undefined) requireRole(caller, "admin", "rename companies or change their sector");
      const [row] = await sql`
        update sp_companies set
          archived = coalesce(${input.archived ?? null}, archived),
          previously_sponsored = coalesce(${input.previously_sponsored ?? null}, previously_sponsored),
          name = coalesce(${input.name ?? null}, name),
          sector = coalesce(${input.sector ?? null}, sector)
        where domain = ${normalizeDomain(input.domain)} returning id`;
      if (!row) throw new InputError("That company is not in the library.");
      return { saved: true };
    }

    /* ----- Connector tokens ----- */
    case "tokens":
      // App connections renew themselves hourly, so they last as long as their refresh token.
      return await sql`
        select id, label, kind, created_at, coalesce(refresh_expires_at, expires_at) as expires_at, revoked_at, last_used_at,
               (revoked_at is null and coalesce(refresh_expires_at, expires_at) > now()) as active
        from sp_tokens where email = ${caller.email} order by created_at desc limit 50`;
    case "token_create": {
      // Any role may connect Claude; viewers' connections can only read.
      const input = parse(z.object({ label: z.string().trim().max(60).default("") }), body);
      const token = newConnectorToken();
      const created = await sql.begin(async (tx: Tx) => {
        await tx`select pg_advisory_xact_lock(hashtext(${`tokens|${caller.email}`}))`;
        const [{ n }] = await tx`
          select count(*)::int as n from sp_tokens
          where email = ${caller.email} and kind = 'key' and revoked_at is null and expires_at > now()`;
        if (n >= MAX_ACTIVE_TOKENS) throw new InputError(`You already have ${n} active connections. Revoke an old one first.`);
        const [row] = await tx`
          insert into sp_tokens (token_hash, email, label, expires_at)
          values (${await hashToken(token)}, ${caller.email}, ${input.label || "Claude Code"},
                  now() + make_interval(days => ${TOKEN_LIFETIME_DAYS}))
          returning id, expires_at`;
        return row;
      });
      // The only time the token is ever shown.
      return { id: created.id, token, expires_at: created.expires_at };
    }
    /* ----- Connecting the Claude app (see oauth.ts) ----- */
    case "connect_info": {
      const input = parse(z.object({ connect: z.string().max(4000) }), body);
      return { ...(await describeConnect(input.connect, ctx.sessionSecret)), email: caller.email, role: caller.role };
    }
    case "connect_decide": {
      const input = parse(z.object({ connect: z.string().max(4000), approve: z.boolean() }), body);
      return await decide(sql, caller.email, ctx.base, ctx.sessionSecret, input.connect, input.approve);
    }

    case "token_revoke": {
      const input = parse(z.object({ id: Id }), body);
      const [row] = await sql`
        update sp_tokens set revoked_at = now()
        where id = ${input.id} and revoked_at is null and (email = ${caller.email} or ${caller.role === "admin"})
        returning id`;
      if (!row) throw new InputError("That connection is already revoked or is not yours.");
      return { revoked: true };
    }

    /* ----- Team (President only) ----- */
    case "users":
      requireRole(caller, "admin", "manage the team");
      return await sql`
        select u.email, u.name, u.role, u.active, u.created_at,
               (select count(*)::int from sp_tokens t where t.email = u.email and t.revoked_at is null
                and coalesce(t.refresh_expires_at, t.expires_at) > now()) as active_tokens
        from sp_users u order by u.active desc, u.role, u.email`;
    case "user_save": {
      requireRole(caller, "admin", "manage the team");
      const input = parse(z.object({
        email: z.string().trim().email(),
        name: z.string().trim().max(120).default(""),
        role: z.enum(ROLES),
        active: z.boolean().default(true),
      }), body);
      const email = normalizeEmail(input.email);
      if (email === caller.email && (input.role !== "admin" || !input.active)) {
        // Only an admin can change roles and never their own, so the team always keeps an admin.
        throw new InputError("You can't remove your own admin access. Make someone else admin first, and have them change yours.");
      }
      await sql.begin(async (tx: Tx) => {
        await tx`
          insert into sp_users (email, name, role, active) values (${email}, ${input.name}, ${input.role}, ${input.active})
          on conflict (email) do update set
            name = case when excluded.name = '' then sp_users.name else excluded.name end,
            role = excluded.role, active = excluded.active`;
        // Someone removed from the team loses their Claude connections at once.
        if (!input.active) await tx`update sp_tokens set revoked_at = now() where email = ${email} and revoked_at is null`;
      });
      return { saved: true };
    }

    /* ----- Sheet mirror ----- */
    case "export_now":
      requireRole(caller, "head", "update the Google Sheet copy");
      return await exportMirror(sql, caller.email);
    case "exports":
      requireRole(caller, "head", "see Google Sheet updates");
      return await sql`select started_at, finished_at, ok, error, triggered_by from sp_exports order by started_at desc limit 10`;

    default:
      throw new InputError(`Unknown action "${action}".`);
  }
}

/**
 * Makes the prospect's approved deck into Google Slides (owner or a head).
 * One build at a time per prospect; a finished one is returned as is unless
 * `again` (then the older file goes to Drive's trash).
 */
export async function makeDeck(
  sql: Sql, caller: Caller, id: string, again: boolean,
  build: (deck: Row, event: Row, keepId: string | null) => Promise<Placed> = buildDeck,
): Promise<{ deck_url: string; message: string }> {
  requireRole(caller, "member", "make decks");
  const [p] = await sql`
    select p.owner_email, p.deck, p.deck_url, p.deck_file_id, e.title, e.brief
    from sp_prospects p join sp_events e on e.id = p.event_id where p.id = ${id}`;
  if (!p) throw new InputError("That prospect does not exist.");
  if (p.owner_email !== caller.email && !atLeast(caller, "head")) {
    throw new AuthError("Only this prospect's owner or a Head can make its deck.");
  }
  if (!p.deck) throw new InputError("No approved deck yet. Run /personalized-deck in Claude, then approve it in Approvals.");
  if (p.deck_url && !again) return { deck_url: p.deck_url, message: "The deck is already made." };
  const [claimed] = await sql`
    update sp_prospects set deck_started_at = now()
    where id = ${id} and deck is not null and (${again} or deck_url is null)
      and (deck_started_at is null or deck_started_at < now() - interval '3 minutes')
    returning deck, deck_draft_id`;
  if (!claimed) throw new InputError("The deck is being made right now. Wait a minute and refresh.");
  try {
    const placed = await build(claimed.deck, { title: p.title, brief: p.brief }, p.deck_file_id ?? (driveFileId(p.deck_url) || null));
    // Only if the deck wasn't replaced by a newer approved version meanwhile.
    const [done] = await sql`
      update sp_prospects set deck_url = ${placed.url}, deck_file_id = ${placed.id}, deck_made_at = now(), deck_started_at = null
      where id = ${id} and deck_draft_id is not distinct from ${claimed.deck_draft_id} returning id`;
    if (!done) throw new InputError("A newer version of the deck was approved while this one was being made. Make the deck again.");
    return {
      deck_url: placed.url,
      message: (placed.updated ? "Updated the deck's Google Slides file (same link). Check it, then send it." : "Made the deck in Google Slides. Check it, then send it from Drive.") + warningText(placed.warnings),
    };
  } catch (error) {
    await sql`update sp_prospects set deck_started_at = null where id = ${id}`;
    throw error;
  }
}

/**
 * Field edits on one prospect. Contact details and notes: any member. Stage
 * (or accepting Claude's suggested stage): the prospect's owner or a head.
 * Owner: a head, or a member taking an unowned prospect for themselves.
 */
async function updateProspect(sql: Sql, caller: Caller, body: Row) {
  requireRole(caller, "member", "edit prospects");
  const input = parse(z.object({
    id: Id,
    stage: z.enum(STAGES).optional(),
    interest: z.enum(INTERESTS).optional(),
    deck_sent_on: OptionalDate,
    accept_proposed: z.boolean().optional(),
    dismiss_proposed: z.boolean().optional(),
    owner_email: z.string().trim().max(200).nullable().optional(),
    // The person the team talks to for this event (a person at the company, or null).
    person_id: Id.nullable().optional(),
    notes: z.string().max(5000).optional(),
    last_contact: OptionalDate,
    amount_egp: z.number().int().nonnegative().max(999_999_999_999).nullable().optional(),
    in_kind_note: z.string().trim().max(500).optional(),
    why_fit: z.string().trim().max(800).optional(),
  }), body);

  return await sql.begin(async (tx: Tx) => {
    const [p] = await tx`select * from sp_prospects where id = ${input.id} for update`;
    if (!p) throw new InputError("That prospect does not exist.");
    const isHead = atLeast(caller, "head");
    const isOwner = p.owner_email === caller.email;

    let stage = p.stage;
    let proposed = p.proposed_stage;
    if (input.stage !== undefined || input.accept_proposed || input.dismiss_proposed) {
      if (!isOwner && !isHead) throw new AuthError("Only this prospect's owner or a Head can change its stage.");
      if (input.accept_proposed) {
        if (!proposed) throw new InputError("There is no suggested stage to accept.");
        stage = proposed;
      }
      if (input.stage !== undefined) stage = input.stage;
      proposed = null;
    }
    if ((input.interest !== undefined || input.deck_sent_on !== undefined || input.amount_egp !== undefined ||
         input.in_kind_note !== undefined) && !isOwner && !isHead) {
      throw new AuthError("Only this prospect's owner or a Head can change where it stands.");
    }
    // Why they fit is read by Claude, like the one typed when a Head adds a company.
    if (input.why_fit !== undefined && !isHead) throw new AuthError("Only a Head can change why a company fits.");
    // Moving to "deck sent" records the day, unless a day was given.
    let deckSentOn = input.deck_sent_on === undefined ? p.deck_sent_on : input.deck_sent_on;
    if (stage === "deck_sent" && p.stage !== "deck_sent" && !deckSentOn) deckSentOn = new Date().toISOString().slice(0, 10);

    let owner = p.owner_email;
    if (input.owner_email !== undefined) {
      const wanted = input.owner_email ? normalizeEmail(input.owner_email) : null;
      const claimingSelf = wanted === caller.email && !p.owner_email;
      if (!isHead && !claimingSelf) throw new AuthError("Only a Head can assign or change a prospect's owner. You can take an unowned one yourself.");
      if (wanted) {
        const [user] = await tx`select 1 from sp_users where email = ${wanted} and active`;
        if (!user) throw new InputError(`${wanted} is not on the sponsorship team.`);
      }
      owner = wanted;
    }

    await tx`
      update sp_prospects set
        stage = ${stage}, proposed_stage = ${proposed}, owner_email = ${owner},
        interest = ${input.interest ?? p.interest}, deck_sent_on = ${deckSentOn},
        amount_egp = ${input.amount_egp === undefined ? p.amount_egp : input.amount_egp},
        in_kind_note = ${input.in_kind_note ?? p.in_kind_note},
        why_fit = ${input.why_fit ?? p.why_fit},
        notes = ${input.notes ?? p.notes},
        last_contact = ${input.last_contact === undefined ? p.last_contact : input.last_contact},
        updated_at = now()
      where id = ${p.id}`;
    if (input.person_id !== undefined) await pickPerson(tx, p.id, input.person_id);
    return { saved: true };
  });
}
