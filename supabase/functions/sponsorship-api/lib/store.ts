// What the Claude connector can read and save. Nothing here returns contact
// details or notes: those live only in the portal.
import { type Caller, requireRole } from "./auth.ts";
import type { Row, Sql, Tx } from "./db.ts";
import { NEW_EVENTS_PER_DAY } from "./limits.ts";
import { checkDraft, type DraftKind, Update } from "./schemas.ts";
import { InputError, normalizeDomain, slugify, stripContacts, stripContactsDeep } from "./text.ts";

/* ---------- Reads ---------- */

export async function listEvents(sql: Sql, includeArchived = false): Promise<Row[]> {
  return await sql`
    select e.slug, e.title, e.event_date, e.status, e.brief is not null as has_brief, e.archived,
           (select count(*)::int from sp_prospects p where p.event_id = e.id and p.removed_at is null) as prospects,
           (select count(*)::int from sp_prospects p where p.event_id = e.id and p.removed_at is null and p.stage = 'won') as won,
           (select count(*)::int from sp_prospects p where p.event_id = e.id and p.removed_at is null and p.deck_url is not null) as decks,
           (select count(*)::int from sp_drafts d where d.event_id = e.id and d.status = 'awaiting_approval') as awaiting_approval
    from sp_events e where ${includeArchived ? sql`true` : sql`not e.archived`}
    order by e.archived, e.created_at desc`;
}

/** An event by its short name. Archived ones only for the portal (to view or restore them). */
export async function eventBySlug(sql: Sql | Tx, slug: string, includeArchived = false): Promise<Row> {
  const [event] = await sql`
    select * from sp_events
    where slug = ${String(slug ?? "").trim().toLowerCase()} and (${includeArchived} or not archived)`;
  if (!event) throw new InputError(`No event called "${slug}". Use list_events to see the event names.`);
  return event;
}

export async function getEvent(sql: Sql, slug: string): Promise<Row> {
  const event = await eventBySlug(sql, slug);
  const prospects = await sql`
    select c.name, c.domain, c.sector, c.previously_sponsored, p.fit_score, p.why_fit, p.sponsor_type,
           p.package_fit, p.angle, p.stage, p.proposed_stage, p.owner_email, p.last_contact,
           fs.verified_at as fact_sheet_verified_at, (fs.stale_after < now()) as fact_sheet_stale,
           u.summary as last_update, u.next_step, u.next_step_date, u.happened_on::text as last_update_on
    from sp_prospects p
    join sp_companies c on c.id = p.company_id
    left join lateral (select verified_at, stale_after from sp_fact_sheets f
                       where f.company_id = c.id order by verified_at desc limit 1) fs on true
    left join lateral (select summary, next_step, next_step_date, happened_on from sp_updates x
                       where x.prospect_id = p.id and not x.private order by happened_on desc, created_at desc limit 1) u on true
    where p.event_id = ${event.id} and p.removed_at is null
    order by p.fit_score desc nulls last, c.name`;
  return {
    slug: event.slug, title: event.title, event_date: event.event_date, status: event.status,
    brief: event.brief, packages: event.packages, pitch: event.pitch, prospects,
  };
}

/**
 * Everything Claude needs to write a personalized deck for one prospect: the
 * event's brief and pitch, the prospect, its current fact sheet, every logged
 * update with its discussion details, and the deck approved so far. Never
 * contact details or notes.
 */
export async function getProspect(sql: Sql, slug: string, domain: string): Promise<Row> {
  const event = await eventBySlug(sql, slug);
  const key = normalizeDomain(domain);
  const [prospect] = await sql`
    select p.id, c.name as company, c.domain, c.sector, c.previously_sponsored, p.fit_score, p.why_fit,
           p.sponsor_type, p.package_fit, p.angle, p.stage, p.proposed_stage, p.owner_email, p.last_contact,
           p.deck, p.deck_url is not null as deck_made, p.interest, p.deck_sent_on::text
    from sp_prospects p join sp_companies c on c.id = p.company_id
    where p.event_id = ${event.id} and c.domain = ${key} and p.removed_at is null`;
  if (!prospect) throw new InputError(`${key} is not an approved prospect for "${event.slug}" (or a Head removed it from the event). Use get_event to see the list.`);
  const updates = await sql`
    select summary, next_step, next_step_date::text, proposed_stage, details, happened_on::text, author_email
    from sp_updates where prospect_id = ${prospect.id} and not private
    order by happened_on desc, created_at desc limit 30`;
  const { id: _id, ...rest } = prospect;
  return {
    event: {
      slug: event.slug, title: event.title, event_date: event.event_date,
      brief: event.brief, packages: event.packages, pitch: event.pitch,
    },
    prospect: rest,
    fact_sheet: await getFactSheet(sql, key),
    updates,
  };
}

export async function listCompanies(sql: Sql, query = ""): Promise<Row[]> {
  const like = `%${query.trim().toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return await sql`
    select c.name, c.domain, c.sector, c.previously_sponsored,
           fs.verified_at as fact_sheet_verified_at, (fs.stale_after < now()) as fact_sheet_stale
    from sp_companies c
    left join lateral (select verified_at, stale_after from sp_fact_sheets f
                       where f.company_id = c.id order by verified_at desc limit 1) fs on true
    where c.approved and not c.archived
      and (lower(c.name) like ${like} or c.domain like ${like} or lower(c.sector) like ${like})
    order by c.name limit 200`;
}

/** The latest approved fact sheet for a company, or null if it has none. */
export async function getFactSheet(sql: Sql | Tx, domain: string): Promise<Row | null> {
  const [row] = await sql`
    select c.name, c.domain, f.sheet, f.verified_by, f.verified_at, f.stale_after, (f.stale_after < now()) as stale
    from sp_companies c join sp_fact_sheets f on f.company_id = c.id
    where c.domain = ${normalizeDomain(domain)}
    order by f.verified_at desc limit 1`;
  return row ?? null;
}

export async function getLatestDraft(sql: Sql, kind: DraftKind, slug: string, domain?: string): Promise<Row | null> {
  const event = await eventBySlug(sql, slug);
  const company = domain ? normalizeDomain(domain) : null;
  const [row] = await sql`
    select d.id, d.kind, d.status, d.reject_reason, d.created_by, d.created_at, d.reviewed_by, d.reviewed_at,
           d.payload, d.approved_payload, d.file_url
    from sp_drafts d left join sp_companies c on c.id = d.company_id
    where d.kind = ${kind} and d.event_id = ${event.id}
      and ${company === null ? sql`d.company_id is null` : sql`c.domain = ${company}`}
    order by d.created_at desc limit 1`;
  return row ?? null;
}

/* ---------- Saves (everything waits for a head's approval) ---------- */

type Saved = { draft_id: string; status: "awaiting_approval"; message: string };

async function insertDraft(
  tx: Tx, caller: Caller, kind: DraftKind, eventId: string, companyId: string | null, payload: unknown,
): Promise<string> {
  // One saver at a time per (kind, event, company), so "supersede older" can't race.
  await tx`select pg_advisory_xact_lock(hashtext(${`${kind}|${eventId}|${companyId ?? ""}`}))`;
  await tx`
    update sp_drafts set status = 'superseded'
    where kind = ${kind} and event_id = ${eventId} and company_id is not distinct from ${companyId}
      and status = 'awaiting_approval'`;
  const [draft] = await tx`
    insert into sp_drafts (kind, event_id, company_id, payload, created_by, created_via)
    values (${kind}, ${eventId}, ${companyId}, ${tx.json(payload)}, ${caller.email},
            ${caller.via === "connector" ? "claude-code" : "portal"})
    returning id`;
  return draft.id;
}

function valid(kind: DraftKind, payload: unknown) {
  const checked = checkDraft(kind, payload);
  if (!checked.ok) throw new InputError(checked.error);
  // deno-lint-ignore no-explicit-any
  return checked.value as any;
}

/** A company row for a draft to point at. Unapproved until a head approves something about it. */
async function companyFor(tx: Tx, name: string, domain: string, sector: string): Promise<string> {
  const [row] = await tx`
    insert into sp_companies (name, domain, sector) values (${name}, ${domain}, ${sector})
    on conflict (domain) do update set domain = excluded.domain
    returning id`;
  return row.id;
}

const PENDING = "It is waiting for a Head to approve it in the portal.";

/** The approved package with this name (any case), or null. */
export function findPackage(packages: Row | null, name: string | undefined): Row | null {
  const wanted = String(name ?? "").trim().toLowerCase();
  if (!packages || !wanted) return null;
  return packages.packages.find((p: Row) => String(p.name).trim().toLowerCase() === wanted) ?? null;
}

/** A package_fit must name one of the event's approved packages (or be left out). */
function checkPackageFit(event: Row, fit: string | undefined, who: string): void {
  if (!fit) return;
  if (!event.packages) throw new InputError(`"${event.slug}" has no approved packages yet, so leave package_fit out for ${who}.`);
  if (!findPackage(event.packages, fit)) {
    const names = event.packages.packages.map((p: Row) => `"${p.name}"`).join(", ");
    throw new InputError(`package_fit "${fit}" for ${who} is not one of the approved packages: ${names}.`);
  }
}

export async function saveEventBrief(sql: Sql, caller: Caller, brief: unknown, slug?: string): Promise<Saved & { event_slug: string }> {
  requireRole(caller, "member", "save drafts");
  const value = valid("event_brief", brief);
  const eventSlug = slug ? String(slug).trim().toLowerCase() : slugify(value.title);
  return await sql.begin(async (tx: Tx) => {
    let [event] = await tx`select id, archived from sp_events where slug = ${eventSlug}`;
    if (event?.archived) throw new InputError(`The event "${eventSlug}" is archived. Pick another name.`);
    if (!event) {
      if (slug && slug !== slugify(slug)) throw new InputError(`Event names use lowercase words and dashes, e.g. "${slugify(slug)}".`);
      // One at a time per person, so parallel saves can't slip past the daily cap.
      await tx`select pg_advisory_xact_lock(hashtext(${`events|${caller.email}`}))`;
      const [{ started }] = await tx`
        select count(*)::int as started from sp_events
        where owner_email = ${caller.email} and created_at > now() - interval '1 day'`;
      if (started >= NEW_EVENTS_PER_DAY) {
        throw new InputError(`You've started ${NEW_EVENTS_PER_DAY} new events in the last day, the most allowed. Use an existing event (list_events) or try again tomorrow.`);
      }
      // Two people starting the same event at once: the second reuses the first's row.
      await tx`
        insert into sp_events (slug, title, owner_email) values (${eventSlug}, ${value.title}, ${caller.email})
        on conflict (slug) do nothing`;
      [event] = await tx`select id, archived from sp_events where slug = ${eventSlug}`;
      if (event.archived) throw new InputError(`The event "${eventSlug}" is archived. Pick another name.`);
    }
    const id = await insertDraft(tx, caller, "event_brief", event.id, null, value);
    return { draft_id: id, event_slug: eventSlug, status: "awaiting_approval", message: `Saved the brief for "${eventSlug}". ${PENDING}` };
  });
}

export async function saveProspectList(sql: Sql, caller: Caller, slug: string, list: unknown): Promise<Saved> {
  requireRole(caller, "member", "save drafts");
  const value = valid("prospect_list", list);
  const seen = new Set<string>();
  for (const prospect of value.prospects) {
    prospect.domain = normalizeDomain(prospect.domain);
    if (seen.has(prospect.domain)) throw new InputError(`${prospect.domain} is listed twice. Keep one entry per company.`);
    seen.add(prospect.domain);
  }
  return await sql.begin(async (tx: Tx) => {
    const event = await eventBySlug(tx, slug);
    for (const p of value.prospects) checkPackageFit(event, p.package_fit, p.domain);
    const id = await insertDraft(tx, caller, "prospect_list", event.id, null, value);
    return { draft_id: id, status: "awaiting_approval", message: `Saved ${value.prospects.length} prospects for "${event.slug}". ${PENDING}` };
  });
}

/**
 * Saves a researched fact sheet. If the library already has a current
 * (unexpired) sheet for this company, only the event angle is saved, since
 * a head already verified those facts.
 */
export async function saveFactSheet(sql: Sql, caller: Caller, slug: string, sheet: unknown): Promise<Saved & { kind: DraftKind }> {
  requireRole(caller, "member", "save drafts");
  const value = valid("fact_sheet", sheet);
  value.domain = normalizeDomain(value.domain);
  return await sql.begin(async (tx: Tx) => {
    const event = await eventBySlug(tx, slug);
    checkPackageFit(event, value.package_fit, value.domain);
    const companyId = await companyFor(tx, value.company, value.domain, value.sector);
    const current = await getFactSheet(tx, value.domain);
    // A current sheet is reused (angle only), unless this one adds the contacts
    // the library sheet doesn't have yet (sheets from before contacts were kept).
    const addsContacts = value.public_contacts.length > 0 && !(current?.sheet as { public_contacts?: unknown[] } | undefined)?.public_contacts?.length;
    if (current && !current.stale && !addsContacts) {
      const angle = valid("prospect_angle", {
        angle: value.angle_for_this_event, source_urls: value.angle_source_urls,
        ...(value.package_fit ? { package_fit: value.package_fit } : {}),
      });
      const id = await insertDraft(tx, caller, "prospect_angle", event.id, companyId, angle);
      return {
        draft_id: id, kind: "prospect_angle", status: "awaiting_approval",
        message: `The library already has a current fact sheet for ${value.domain} (verified ${String(current.verified_at).slice(0, 10)}), so only the angle for "${event.slug}" was saved. ${PENDING}`,
      };
    }
    const id = await insertDraft(tx, caller, "fact_sheet", event.id, companyId, value);
    const why = current && !current.stale ? " (an update of the library sheet: it adds how to reach them)" : "";
    return { draft_id: id, kind: "fact_sheet", status: "awaiting_approval", message: `Saved the fact sheet for ${value.domain}${why}. ${PENDING}` };
  });
}

/** The event's general pitch. Needs the approved brief, since the pitch is built on it. */
export async function saveGeneralPitch(sql: Sql, caller: Caller, slug: string, pitch: unknown): Promise<Saved> {
  requireRole(caller, "member", "save drafts");
  const value = valid("general_pitch", pitch);
  return await sql.begin(async (tx: Tx) => {
    const event = await eventBySlug(tx, slug);
    if (!event.brief) throw new InputError(`"${event.slug}" has no approved brief yet. The pitch is built on the brief: get it approved first.`);
    const id = await insertDraft(tx, caller, "general_pitch", event.id, null, value);
    return { draft_id: id, status: "awaiting_approval", message: `Saved the general pitch for "${event.slug}". ${PENDING}` };
  });
}

/** The event's packages: drafted after the brief, reviewed after the research. */
export async function saveSponsorshipPackages(sql: Sql, caller: Caller, slug: string, packages: unknown): Promise<Saved> {
  requireRole(caller, "member", "save drafts");
  const value = valid("sponsorship_packages", packages);
  const names = new Set<string>();
  for (const p of value.packages) {
    const key = p.name.trim().toLowerCase();
    if (names.has(key)) throw new InputError(`Two packages are called "${p.name}". Give each a different name.`);
    names.add(key);
    if (p.kind !== "in_kind" && p.amount_egp === undefined) throw new InputError(`"${p.name}" is a ${p.kind} package: give its amount_egp.`);
    if (p.kind !== "money" && !p.in_kind.length) throw new InputError(`"${p.name}" is a ${p.kind} package: list its in_kind items.`);
    if (p.floor_egp !== undefined && (p.amount_egp === undefined || p.floor_egp > p.amount_egp)) {
      throw new InputError(`"${p.name}": floor_egp must be at most its amount_egp.`);
    }
  }
  return await sql.begin(async (tx: Tx) => {
    const event = await eventBySlug(tx, slug);
    if (!event.brief) throw new InputError(`"${event.slug}" has no approved brief yet. The packages are built on it: get it approved first.`);
    if (value.mode === "review" && !event.packages) {
      throw new InputError(`"${event.slug}" has no approved packages to review yet. Save them with mode "draft".`);
    }
    if (value.mode === "review" && !value.changes?.length) {
      throw new InputError('A review lists its changes (what changed and why). If nothing should change, don\'t save; tell the user the packages still hold.');
    }
    const id = await insertDraft(tx, caller, "sponsorship_packages", event.id, null, value);
    return { draft_id: id, status: "awaiting_approval", message: `Saved the packages for "${event.slug}". ${PENDING}` };
  });
}

/** A deck written for one approved prospect. Its slide file is uploaded next (get_deck_upload_link) for the Head to review. */
export async function savePersonalizedDeck(sql: Sql, caller: Caller, slug: string, domain: string, deck: unknown): Promise<Saved> {
  requireRole(caller, "member", "save drafts");
  const value = valid("personalized_deck", deck);
  const key = normalizeDomain(domain);
  return await sql.begin(async (tx: Tx) => {
    const event = await eventBySlug(tx, slug);
    if (!event.brief) throw new InputError(`"${event.slug}" has no approved brief yet. Get it approved first.`);
    const pkg = value.package;
    if (pkg.based_on) {
      const base = findPackage(event.packages, pkg.based_on);
      if (!base) {
        const names = event.packages ? event.packages.packages.map((p: Row) => `"${p.name}"`).join(", ") : "none approved yet";
        throw new InputError(`package.based_on "${pkg.based_on}" is not one of the event's approved packages (${names}).`);
      }
      const floor = base.floor_egp ?? base.amount_egp;
      if (floor !== undefined && pkg.amount_egp !== undefined && pkg.amount_egp < floor) {
        throw new InputError(`EGP ${pkg.amount_egp.toLocaleString("en")} is below the lowest amount the team accepts for "${base.name}" (EGP ${Number(floor).toLocaleString("en")}). Offer at least that, or a smaller package.`);
      }
    }
    const [prospect] = await tx`
      select p.company_id from sp_prospects p join sp_companies c on c.id = p.company_id
      where p.event_id = ${event.id} and c.domain = ${key} and p.removed_at is null`;
    if (!prospect) throw new InputError(`${key} is not an approved prospect for "${event.slug}" (or a Head removed it from the event). Use get_event to see the list.`);
    const id = await insertDraft(tx, caller, "personalized_deck", event.id, prospect.company_id, value);
    return { draft_id: id, status: "awaiting_approval", message: `Saved the deck content for ${key}. Now upload the slide file built from exactly this content: get_deck_upload_link with this draft_id. The Head reviews the slides in the portal's Approvals; once approved, the deck is ready to send.` };
  });
}

export async function saveProspectAngle(sql: Sql, caller: Caller, slug: string, domain: string, angle: unknown): Promise<Saved> {
  requireRole(caller, "member", "save drafts");
  const value = valid("prospect_angle", angle);
  const key = normalizeDomain(domain);
  return await sql.begin(async (tx: Tx) => {
    const event = await eventBySlug(tx, slug);
    checkPackageFit(event, value.package_fit, key);
    const [company] = await tx`
      select c.id from sp_companies c
      where c.domain = ${key} and c.approved and exists (select 1 from sp_fact_sheets f where f.company_id = c.id)`;
    if (!company) throw new InputError(`${key} has no approved fact sheet in the library yet. Save a fact sheet for it instead.`);
    const id = await insertDraft(tx, caller, "prospect_angle", event.id, company.id, value);
    return { draft_id: id, status: "awaiting_approval", message: `Saved the angle for ${key}. ${PENDING}` };
  });
}

/** Logs a call/meeting/chat summary. Updates are facts, not drafts, so they save directly. */
export async function saveUpdate(
  sql: Sql, caller: Caller, slug: string, domain: string, update: unknown,
): Promise<{ saved: true; contacts_removed: boolean; message: string }> {
  requireRole(caller, "member", "log updates");
  const parsed = Update.safeParse(update);
  if (!parsed.success) {
    throw new InputError(`The update is not in the right format: ${parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  const summary = stripContacts(parsed.data.summary);
  const nextStep = stripContacts(parsed.data.next_step);
  const details = parsed.data.discussion ?? {};
  const cleanDetails = stripContactsDeep(details);
  const removed = summary !== parsed.data.summary || nextStep !== parsed.data.next_step ||
    JSON.stringify(cleanDetails) !== JSON.stringify(details);
  const key = normalizeDomain(domain);
  const happened = parsed.data.happened_on ?? null;
  return await sql.begin(async (tx: Tx) => {
    const [{ today }] = await tx`select ((now() at time zone 'Africa/Cairo')::date)::text as today`;
    if (happened && happened > today) throw new InputError(`happened_on (${happened}) is in the future. Use the date the conversation took place.`);
    const event = await eventBySlug(tx, slug);
    const [prospect] = await tx`
      select p.id from sp_prospects p join sp_companies c on c.id = p.company_id
      where p.event_id = ${event.id} and c.domain = ${key} and p.removed_at is null`;
    if (!prospect) throw new InputError(`${key} is not an approved prospect for "${event.slug}" (or a Head removed it from the event). Use get_event to see the list.`);
    await tx`
      insert into sp_updates (prospect_id, author_email, summary, next_step, next_step_date, proposed_stage, happened_on, details)
      values (${prospect.id}, ${caller.email}, ${summary}, ${nextStep}, ${parsed.data.next_step_date ?? null},
              ${parsed.data.proposed_stage ?? null}, ${happened ?? today}, ${tx.json(cleanDetails)})`;
    // An older conversation logged late never moves "last contact" backwards.
    await tx`
      update sp_prospects
      set last_contact = greatest(last_contact, ${happened ?? today}::date), updated_at = now(),
          proposed_stage = coalesce(${parsed.data.proposed_stage ?? null}, proposed_stage)
      where id = ${prospect.id}`;
    const stage = parsed.data.proposed_stage ? ` The stage change to "${parsed.data.proposed_stage}" waits for the owner or a Head to accept it.` : "";
    const scrubbed = removed ? " Contact details were removed; add them in the portal instead." : "";
    return { saved: true, contacts_removed: removed, message: `Logged the update for ${key}.${stage}${scrubbed}` };
  });
}
