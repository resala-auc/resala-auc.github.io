// A head approves or rejects a draft. Each approval is ONE transaction: it
// claims the draft (only if it is still awaiting approval, so two heads
// clicking at once cannot both apply it) and writes everything it implies.
import { type Caller, requireRole } from "./auth.ts";
import type { Row, Sql, Tx } from "./db.ts";
import { checkDraft, type DraftKind } from "./schemas.ts";
import { findContacts, InputError, normalizeDomain } from "./text.ts";
import { driveFileId } from "./slides.ts";

export type ApproveOptions = {
  /** The head's edited version of the payload, if they changed anything. */
  payload?: unknown;
  /** prospect_list only: positions (0-based) of prospects the head unticked. */
  remove?: number[];
};

function canonical(kind: DraftKind, payload: unknown) {
  const checked = checkDraft(kind, payload);
  if (!checked.ok) throw new InputError(checked.error);
  // deno-lint-ignore no-explicit-any
  return checked.value as any;
}

async function claim(tx: Tx, caller: Caller, id: string, status: "approved" | "rejected", reason = ""): Promise<Row> {
  const [draft] = await tx`
    update sp_drafts
    set status = ${status}, reviewed_by = ${caller.email}, reviewed_at = now(), reject_reason = ${reason}
    where id = ${id} and status = 'awaiting_approval'
    returning *`;
  if (draft) return draft;
  const [existing] = await tx`select status, reviewed_by from sp_drafts where id = ${id}`;
  if (!existing) throw new InputError("That draft does not exist.");
  const who = existing.reviewed_by ? ` by ${existing.reviewed_by}` : "";
  throw new InputError(
    existing.status === "superseded"
      ? "A newer version of this draft was saved, so this one was replaced. Review the newer one."
      : `This draft was already ${existing.status}${who}.`,
  );
}

/**
 * Adds the company to the library as approved. A company already in the library
 * keeps the team's name and sector, and an archived one stays archived: only a
 * Head restoring it in the Library brings it back.
 */
async function approveCompany(
  tx: Tx, c: { name: string; domain: string; sector: string; previously_sponsored?: boolean },
): Promise<{ id: string; archived: boolean }> {
  const [row] = await tx`
    insert into sp_companies (name, domain, sector, previously_sponsored, approved)
    values (${c.name}, ${c.domain}, ${c.sector}, ${c.previously_sponsored ?? false}, true)
    on conflict (domain) do update set
      name = case when sp_companies.approved then sp_companies.name else excluded.name end,
      sector = case when sp_companies.approved then sp_companies.sector else excluded.sector end,
      approved = true,
      previously_sponsored = sp_companies.previously_sponsored or excluded.previously_sponsored
    returning id, archived`;
  return { id: row.id, archived: row.archived };
}

function archivedError(domain: string): InputError {
  return new InputError(`${domain} is archived in the library. Restore it there first if the team wants to approach it again, or reject this draft.`);
}

async function setAngle(tx: Tx, eventId: string, companyId: string, angle: string, packageFit = ""): Promise<void> {
  // A sheet or angle without a package_fit keeps the one the list gave.
  await tx`
    insert into sp_prospects (event_id, company_id, angle, package_fit) values (${eventId}, ${companyId}, ${angle}, ${packageFit})
    on conflict (event_id, company_id) do update set
      angle = excluded.angle,
      package_fit = case when excluded.package_fit = '' then sp_prospects.package_fit else excluded.package_fit end,
      updated_at = now()`;
}

export async function approveDraft(
  sql: Sql, caller: Caller, id: string, options: ApproveOptions, staleDays: number,
): Promise<{ approved: true; kind: DraftKind; message: string; deck_file?: ApprovedDeckFile }> {
  requireRole(caller, "head", "approve drafts");
  return await sql.begin(async (tx: Tx) => {
    const draft = await claim(tx, caller, id, "approved");
    const kind = draft.kind as DraftKind;
    const original = canonical(kind, draft.payload);
    const payload = options.payload === undefined ? original : canonical(kind, options.payload);
    const edited = JSON.stringify(payload) !== JSON.stringify(original);
    const applied = await applyDraft(tx, caller, draft, payload, { remove: options.remove, edited, editedPayload: options.payload !== undefined }, staleDays);
    await tx`
      update sp_drafts set approved_payload = ${tx.json(applied.payload)}, edited = ${edited}, removed_count = ${applied.removed}
      where id = ${draft.id}`;
    return { approved: true, kind, message: applied.message, ...(applied.deckFile ? { deck_file: applied.deckFile } : {}) };
  });
}

/** Reviewed slides that became a company's deck: the server then moves them into the deck's own Drive file. */
export type ApprovedDeckFile = {
  prospect_id: string; draft_id: string; company: string; title: string;
  review_url: string; keep_id: string | null;
};
type Applied = { payload: Row; removed: number; message: string; deckFile?: ApprovedDeckFile };

/**
 * Writes an approved draft's payload where it belongs (the brief, packages and
 * pitch on the event, a fact sheet version in the library, an angle or deck on
 * the prospect). Approvals and admin edits both come through here, so an edit
 * gets exactly the same rules and side effects as an approval.
 */
export async function applyDraft(
  // deno-lint-ignore no-explicit-any
  tx: Tx, caller: Caller, draft: Row, payload: any,
  options: { remove?: number[]; edited: boolean; editedPayload: boolean }, staleDays: number,
): Promise<Applied> {
  const kind = draft.kind as DraftKind;
  let deckFile: Applied["deckFile"];
  let removed = 0;
  let message = "";
  const edited = options.edited;
  if (options.editedPayload && options.remove?.length) {
    // The unticked positions are of the original list; an edited list may be
    // in a different order, so the two can't be combined safely.
    throw new InputError("Either untick companies or edit the data, not both. Untick first and approve, or remove them in the edit.");
  }
  if (kind === "prospect_list") {
    const drop = new Set((options.remove ?? []).filter((i) => Number.isInteger(i)));
    // deno-lint-ignore no-explicit-any
    const kept = payload.prospects.filter((_: any, i: number) => !drop.has(i));
    removed = payload.prospects.length - kept.length;
    if (!kept.length) throw new InputError("Every prospect was unticked. Reject the list instead.");
    payload = { ...payload, prospects: kept };
    const seen = new Set<string>();
    const skipped: string[] = [];
    const keptOff: string[] = [];
    for (const p of kept) {
      const domain = normalizeDomain(p.domain);
      if (seen.has(domain)) continue; // same company twice: keep the first
      seen.add(domain);
      const company = await approveCompany(tx, { ...p, domain });
      if (company.archived) { skipped.push(domain); continue; }
      const companyId = company.id;
      const [row] = await tx`
        insert into sp_prospects (event_id, company_id, fit_score, why_fit, sponsor_type, package_fit, added_by, added_via)
        values (${draft.event_id}, ${companyId}, ${p.fit_score}, ${p.why_fit}, ${p.sponsor_type}, ${p.package_fit ?? ""},
                ${draft.created_by}, 'prospect_list')
        on conflict (event_id, company_id) do update set
          fit_score = excluded.fit_score, why_fit = excluded.why_fit, sponsor_type = excluded.sponsor_type,
          package_fit = case when excluded.package_fit = '' then sp_prospects.package_fit else excluded.package_fit end,
          updated_at = now()
        returning removed_at is not null as off`;
      if (row.off) keptOff.push(domain);
    }
    const added = seen.size - skipped.length - keptOff.length;
    message = `Approved ${added} prospects${removed ? ` (${removed} removed)` : ""}.` +
      (skipped.length ? ` Skipped ${skipped.join(", ")}: archived in the library (restore there first to add).` : "") +
      (keptOff.length ? ` Kept ${keptOff.join(", ")} off the event: a Head removed ${keptOff.length === 1 ? "it" : "them"} (restore on the event page).` : "");
  } else if (kind === "event_brief") {
    await tx`update sp_events set brief = ${tx.json(payload)}, title = ${payload.title} where id = ${draft.event_id}`;
    message = "Approved the event brief.";
  } else if (kind === "fact_sheet") {
    const domain = normalizeDomain(payload.domain);
    const [drafted] = await tx`select domain from sp_companies where id = ${draft.company_id}`;
    if (drafted && drafted.domain !== domain) {
      throw new InputError(`This sheet was saved for ${drafted.domain}; the edit changed it to ${domain}. Keep the domain, or reject it and have Claude research ${domain} separately.`);
    }
    const company = await approveCompany(tx, { name: payload.company, domain, sector: payload.sector });
    if (company.archived) throw archivedError(domain);
    const companyId = company.id;
    // The angle and package fit belong to this event, not to the library sheet.
    const { angle_for_this_event, angle_source_urls: _urls, package_fit: _fit, ...facts } = payload;
    // id = draft id: a retried approval cannot add a second sheet.
    await tx`
      insert into sp_fact_sheets (id, company_id, sheet, verified_by, stale_after)
      values (${draft.id}, ${companyId}, ${tx.json({ ...facts, domain })}, ${caller.email},
              now() + make_interval(days => ${staleDays}))
      on conflict (id) do nothing`;
    await setAngle(tx, draft.event_id, companyId, angle_for_this_event, payload.package_fit ?? "");
    message = `Approved the fact sheet for ${domain}. It stays current for ${staleDays} days.`;
  } else if (kind === "prospect_angle") {
    if (!draft.company_id) throw new InputError("This angle is not linked to a company.");
    const [company] = await tx`select domain, archived from sp_companies where id = ${draft.company_id}`;
    if (company?.archived) throw archivedError(company.domain);
    await setAngle(tx, draft.event_id, draft.company_id, payload.angle, payload.package_fit ?? "");
    message = "Approved the angle.";
  } else if (kind === "sponsorship_packages") {
    await tx`update sp_events set packages = ${tx.json(payload)} where id = ${draft.event_id}`;
    message = payload.mode === "review" ? "Approved the updated packages." : "Approved the packages.";
  } else if (kind === "general_pitch") {
    await tx`update sp_events set pitch = ${tx.json(payload)} where id = ${draft.event_id}`;
    message = "Approved the general pitch.";
  } else if (kind === "personalized_deck") {
    const [prospect] = await tx`
      select p.id, c.domain, c.name, c.archived, e.title, p.deck_url, p.deck_file_id from sp_prospects p
      join sp_companies c on c.id = p.company_id join sp_events e on e.id = p.event_id
      where p.event_id = ${draft.event_id} and p.company_id = ${draft.company_id} and p.removed_at is null`;
    if (!prospect) throw new InputError("This company is no longer a prospect for the event (a Head removed it). Reject the deck, or restore the company on the event page first.");
    if (prospect.archived) throw archivedError(prospect.domain);
    if (draft.file_url && edited) {
      throw new InputError("This deck's slides were built from Claude's version, so edits here wouldn't reach them. Reject it with a comment instead; Claude updates the slides (update-deck skill).");
    }
    // The reviewed slides become the deck (until the server writes them into
    // the deck's own file, after this transaction). Without a file, the link is
    // cleared so the file is made again from the approved text; the deck's
    // Drive file is still remembered (deck_file_id), so that version goes into it.
    const url = draft.file_url ?? null;
    await tx`
      update sp_prospects set deck = ${tx.json(payload)}, deck_draft_id = ${draft.id},
        deck_url = ${url}, deck_made_at = ${url ? draft.file_at ?? new Date() : null}, deck_started_at = null, updated_at = now()
      where id = ${prospect.id}`;
    if (url) {
      deckFile = {
        prospect_id: prospect.id, draft_id: draft.id, company: prospect.name, title: prospect.title,
        review_url: url, keep_id: prospect.deck_file_id ?? (driveFileId(prospect.deck_url) || null),
      };
    }
    message = url
      ? `Approved the deck for ${prospect.domain}. It is ready to send: the link is on the prospect in the pipeline.`
      : `Approved the deck text for ${prospect.domain}. No slides were attached: ask Claude to build the deck file, or make a plain version from the pipeline.`;
  }

  return { payload, removed, message, deckFile };
}

export async function rejectDraft(sql: Sql, caller: Caller, id: string, reason: string): Promise<{ rejected: true }> {
  requireRole(caller, "head", "reject drafts");
  const why = String(reason ?? "").trim().slice(0, 1000);
  if (!why) throw new InputError("Say why, so whoever runs Claude next can fix it.");
  // The reason goes back to Claude, which must never see contact details.
  if (findContacts(why).length) throw new InputError("Leave contact details out of the reason: Claude reads it. Put them on the prospect instead.");
  await sql.begin((tx: Tx) => claim(tx, caller, id, "rejected", why));
  return { rejected: true };
}

/**
 * "We don't want this company for this event": closes a company's draft (fact
 * sheet, angle or deck) and takes the company off the event, in one step and
 * with no comment needed. Undone with Restore on the event page.
 */
export async function removeFromEvent(sql: Sql, caller: Caller, id: string): Promise<{ removed: true; message: string }> {
  requireRole(caller, "head", "remove companies from an event");
  return await sql.begin(async (tx: Tx) => {
    const draft = await claim(tx, caller, id, "rejected", "Removed from the event: the team doesn't want this company for it.");
    if (!draft.company_id || !["fact_sheet", "prospect_angle", "personalized_deck"].includes(draft.kind)) {
      throw new InputError("Only a company's fact sheet, angle or deck can be removed from the event this way. Reject it with a comment instead.");
    }
    const [row] = await tx`
      update sp_prospects set removed_at = now(), removed_by = ${caller.email}, removed_reason = '', updated_at = now()
      where event_id = ${draft.event_id} and company_id = ${draft.company_id} and removed_at is null returning id`;
    return {
      removed: true,
      message: row
        ? "Removed from the event. Put it back any time from the pipeline (Show: Removed from this event)."
        : "Closed. The company wasn't on the event's list.",
    };
  });
}
