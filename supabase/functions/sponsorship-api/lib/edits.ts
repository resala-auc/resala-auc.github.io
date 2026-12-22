// Admin edits of approved data, and companies added by hand.
//
// An edit is saved as a draft that is approved at once (created_via
// "portal-edit") and written by applyDraft, the same code that applies an
// approval. So an edit passes the same rules and contact scan as Claude's
// drafts, and every version stays in sp_drafts (history, restore).
//
//   edit_get ──► current value + version (sha-256 of it) + the rules as JSON Schema
//   edit_save(value, version) ── version changed since the form opened? ──► "reload"
//        └─ checkDraft ─► insert approved draft ─► applyDraft ─► saved
//   edit_restore(draft_id) ─► the same path with that version's approved data
//
// Claude's drafts waiting for approval are left alone: approving one later
// replaces the edit, like any newer approval.
import { applyDraft } from "./approvals.ts";
import { type Caller, requireRole } from "./auth.ts";
import type { Row, Sql, Tx } from "./db.ts";
import { checkDraft, EDITABLE_KINDS, type EditableKind } from "./schemas.ts";
import { eventBySlug } from "./store.ts";
import { InputError, normalizeDomain } from "./text.ts";

const COMPANY_KINDS = new Set<EditableKind>(["fact_sheet", "prospect_angle", "personalized_deck"]);

export function editableKind(kind: unknown): EditableKind {
  if (!EDITABLE_KINDS.includes(kind as EditableKind)) throw new InputError(`"${kind}" can't be edited here.`);
  return kind as EditableKind;
}

type Target = { kind: EditableKind; event: Row; company: Row | null; prospect: Row | null };

async function findTarget(sql: Sql | Tx, kind: EditableKind, slug: string, domain?: string): Promise<Target> {
  const event = await eventBySlug(sql, slug, true);
  if (!COMPANY_KINDS.has(kind)) return { kind, event, company: null, prospect: null };
  if (!domain) throw new InputError("Say which company.");
  const [company] = await sql`
    select id, name, domain, sector, archived from sp_companies where domain = ${normalizeDomain(domain)} and approved`;
  if (!company) throw new InputError(`${domain} is not in the companies library.`);
  const [prospect] = await sql`
    select id, angle, package_fit, deck, deck_url, removed_at from sp_prospects
    where event_id = ${event.id} and company_id = ${company.id}`;
  if (!prospect) throw new InputError(`${company.name} isn't on ${event.title}.`);
  if (prospect.removed_at) throw new InputError(`${company.name} was removed from ${event.title}. Put it back on the event first.`);
  return { kind, event, company, prospect };
}

/** What is approved now, in the shape of the kind's draft (null if nothing yet). */
async function currentValue(sql: Sql | Tx, t: Target): Promise<Row | null> {
  const fit = t.prospect?.package_fit ? { package_fit: t.prospect.package_fit } : {};
  switch (t.kind) {
    case "event_brief":
      return t.event.brief ?? null;
    case "sponsorship_packages":
      return t.event.packages ?? null;
    case "general_pitch":
      return t.event.pitch ?? null;
    case "personalized_deck":
      return t.prospect!.deck ?? null;
    case "prospect_angle":
      // Sources aren't kept after approval; an edit can add them again.
      return t.prospect!.angle ? { angle: t.prospect!.angle, source_urls: [], ...fit } : null;
    case "fact_sheet": {
      const [row] = await sql`
        select sheet from sp_fact_sheets where company_id = ${t.company!.id} order by verified_at desc limit 1`;
      if (!row) return null;
      // A library sheet plus this event's angle: the fact_sheet draft shape.
      return { ...row.sheet, angle_for_this_event: t.prospect!.angle, angle_source_urls: [], ...fit };
    }
  }
}

async function versionOf(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value ?? null));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
}

function slidesLocked(t: Target): string | null {
  if (t.kind !== "personalized_deck" || !t.prospect?.deck_url) return null;
  return `This deck has slides, so changing its text here wouldn't change them. Ask Claude instead: /update-deck ${t.company!.name} for ${t.event.title}, then say what to change.`;
}

export type EditInput = { kind: EditableKind; event_slug: string; domain?: string };

/** The form's starting point. */
export async function getEdit(sql: Sql, caller: Caller, input: EditInput) {
  requireRole(caller, "admin", "edit approved data");
  const t = await findTarget(sql, input.kind, input.event_slug, input.domain);
  const value = await currentValue(sql, t);
  const history = await sql`
    select d.id, d.created_by, d.created_via, d.reviewed_by, d.reviewed_at, d.edited
    from sp_drafts d
    where d.kind = ${t.kind} and d.event_id = ${t.event.id} and d.company_id is not distinct from ${t.company?.id ?? null}
      and d.status = 'approved'
    order by d.reviewed_at desc limit 20`;
  // No sheet yet: start the form with the company's own name, website and sector.
  const start = value ?? (t.kind === "fact_sheet"
    ? { company: t.company!.name, domain: t.company!.domain, sector: t.company!.sector, angle_for_this_event: t.prospect!.angle }
    : null);
  return { kind: t.kind, value: start, empty: value === null, version: await versionOf(value), locked: slidesLocked(t), history };
}

async function saveEdit(tx: Tx, caller: Caller, t: Target, value: unknown, staleDays: number): Promise<string> {
  const locked = slidesLocked(t);
  if (locked) throw new InputError(locked);
  const checked = checkDraft(t.kind, value);
  if (!checked.ok) throw new InputError(checked.error);
  const [draft] = await tx`
    insert into sp_drafts (kind, event_id, company_id, payload, status, created_by, created_via, reviewed_by, reviewed_at, edited)
    values (${t.kind}, ${t.event.id}, ${t.company?.id ?? null}, ${tx.json(checked.value)}, 'approved',
            ${caller.email}, 'portal-edit', ${caller.email}, now(), true)
    returning *`;
  const applied = await applyDraft(tx, caller, draft, checked.value, { edited: true, editedPayload: true }, staleDays);
  await tx`update sp_drafts set approved_payload = ${tx.json(applied.payload)} where id = ${draft.id}`;
  return draft.id;
}

/** One edit at a time per thing, so the version check can't race. */
async function lock(tx: Tx, input: EditInput): Promise<void> {
  await tx`select pg_advisory_xact_lock(hashtext(${`edit|${input.kind}|${input.event_slug}|${input.domain ?? ""}`}))`;
}

export async function saveAdminEdit(
  sql: Sql, caller: Caller, input: EditInput & { value: unknown; version: string }, staleDays: number,
): Promise<{ saved: true; message: string; version: string }> {
  requireRole(caller, "admin", "edit approved data");
  return await sql.begin(async (tx: Tx) => {
    await lock(tx, input);
    const t = await findTarget(tx, input.kind, input.event_slug, input.domain);
    if (await versionOf(await currentValue(tx, t)) !== input.version) {
      throw new InputError("Someone changed this since you opened it. Reload to see their version, then make your change again.");
    }
    await saveEdit(tx, caller, t, input.value, staleDays);
    return { saved: true, message: "Saved. Claude uses this version from now on.", version: await versionOf(await currentValue(tx, t)) };
  });
}

/** Makes an older approved version current again (as a new version, so history only grows). */
export async function restoreVersion(sql: Sql, caller: Caller, draftId: string, staleDays: number) {
  requireRole(caller, "admin", "edit approved data");
  return await sql.begin(async (tx: Tx) => {
    const [old] = await tx`
      select d.kind, d.status, coalesce(d.approved_payload, d.payload) as value, e.slug, c.domain
      from sp_drafts d join sp_events e on e.id = d.event_id left join sp_companies c on c.id = d.company_id
      where d.id = ${draftId}`;
    if (!old) throw new InputError("That version does not exist.");
    if (old.status !== "approved") throw new InputError("Only approved versions can be restored.");
    const input = { kind: editableKind(old.kind), event_slug: old.slug, domain: old.domain ?? undefined };
    await lock(tx, input);
    const t = await findTarget(tx, input.kind, input.event_slug, input.domain);
    await saveEdit(tx, caller, t, old.value, staleDays);
    return { saved: true, message: "Restored that version." };
  });
}

/**
 * Puts a library company on an event, or back on it if it was removed. The
 * why-fit text is kept when the new one is empty.
 */
/** A company put on an event by hand in the portal. Records who added it, for the "Finish research" to-do. */
export async function addToEvent(sql: Sql | Tx, event: Row, company: Row, whyFit: string, addedBy: string): Promise<string> {
  const [row] = await sql`
    insert into sp_prospects (event_id, company_id, why_fit, added_by, added_via)
    values (${event.id}, ${company.id}, ${whyFit}, ${addedBy}, 'manual')
    on conflict (event_id, company_id) do update set
      removed_at = null, removed_by = null, removed_reason = '', updated_at = now(),
      why_fit = case when excluded.why_fit = '' then sp_prospects.why_fit else excluded.why_fit end
    returning (xmax = 0) as inserted`;
  return row.inserted ? `Added ${company.name} to ${event.title}.` : `${company.name} is on ${event.title} (restored if it was removed).`;
}

/** A company the team found without Claude. Approved at once: an admin added it. */
export async function createCompany(
  sql: Sql, caller: Caller,
  input: { name: string; domain: string; sector: string; event_slug?: string; why_fit: string },
): Promise<{ saved: true; message: string; domain: string }> {
  requireRole(caller, "admin", "add companies");
  const domain = normalizeDomain(input.domain);
  return await sql.begin(async (tx: Tx) => {
    const event = input.event_slug ? await eventBySlug(tx, input.event_slug) : null;
    const [existing] = await tx`select id, name, approved, archived from sp_companies where domain = ${domain}`;
    if (existing?.approved && existing.archived) {
      throw new InputError(`${existing.name} (${domain}) is already in the library but archived. Restore it on its page.`);
    }
    if (existing?.approved && !event) throw new InputError(`${existing.name} (${domain}) is already in the library.`);
    const [company] = existing?.approved ? [existing] : await tx`
      insert into sp_companies (name, domain, sector, approved) values (${input.name}, ${domain}, ${input.sector}, true)
      on conflict (domain) do update set name = excluded.name, sector = excluded.sector, approved = true
      returning id, name`;
    const added = event ? ` ${await addToEvent(tx, event, company, input.why_fit, caller.email)}` : "";
    const message = existing?.approved ? `${company.name} was already in the library.${added}` : `Added ${company.name} to the library.${added}`;
    return { saved: true, message, domain };
  });
}
