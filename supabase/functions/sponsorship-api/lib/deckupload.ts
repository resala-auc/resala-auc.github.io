// Deck files Claude builds itself (a .pptx made by the design rules in the
// personalized-deck skill). Claude asks for a one-time link; the file sent
// there goes to the event's folder in the team's Shared Drive.
// - For a deck waiting for approval, the file is attached to the draft: the
//   Head reviews the slides themselves, and approving makes it the deck.
// - For an approved deck (older flow), the file becomes the prospect's deck.
// The link is the only key: single use, 10 minutes, one deck version.
import type { Caller } from "./auth.ts";
import { atLeast, AuthError, b64urlFromBytes, hashToken, requireRole } from "./auth.ts";
import type { Row, Sql } from "./db.ts";
import type { ApprovedDeckFile } from "./approvals.ts";
import { type DeckDrive, deckFolder, type DeckFormat, deckReviewName, driveFileId, googleDeckDrive, warningText } from "./slides.ts";
import { eventBySlug } from "./store.ts";
import { InputError, normalizeDomain } from "./text.ts";

export const UPLOAD_MINUTES = 10;
export const MAX_DECK_BYTES = 15 * 1024 * 1024;
const MAX_OPEN_LINKS = 10;
const PREFIX = "rdu_";

export type { DeckDrive, DeckFormat };

/**
 * A one-time link for uploading a deck file: by default for the deck waiting
 * for approval (the Head reviews the slides), else for the approved deck.
 */
export async function createDeckUpload(
  sql: Sql, caller: Caller, slug: string, domain: string, format: DeckFormat, base: string, draftId?: string,
): Promise<Row> {
  requireRole(caller, "member", "upload decks");
  const event = await eventBySlug(sql, slug);
  const key = normalizeDomain(domain);
  const [p] = await sql`
    select p.id, p.owner_email, p.deck_draft_id, p.company_id, d.created_by as deck_author
    from sp_prospects p join sp_companies c on c.id = p.company_id
    left join sp_drafts d on d.id = p.deck_draft_id
    where p.event_id = ${event.id} and c.domain = ${key} and p.removed_at is null`;
  if (!p) throw new InputError(`${key} is not an approved prospect for "${event.slug}" (or a Head removed it from the event).`);
  const [pending] = await sql`
    select id, created_by from sp_drafts
    where kind = 'personalized_deck' and event_id = ${event.id} and company_id = ${p.company_id}
      and status = 'awaiting_approval'
    order by created_at desc limit 1`;
  let target: { id: string; author: string } | null = null;
  if (draftId) {
    if (pending?.id === draftId) target = { id: pending.id, author: pending.created_by };
    else if (p.deck_draft_id === draftId) target = { id: p.deck_draft_id, author: p.deck_author };
    else throw new InputError("That draft isn't this prospect's pending deck or its approved deck. Save the deck again with save_personalized_deck and use the draft_id it returns.");
  } else if (pending) target = { id: pending.id, author: pending.created_by };
  else if (p.deck_draft_id) target = { id: p.deck_draft_id, author: p.deck_author };
  if (!target) {
    throw new InputError("This prospect has no deck saved yet. Save the deck content with save_personalized_deck first; then upload its file here for the Head to review.");
  }
  if (![p.owner_email, target.author].includes(caller.email) && !atLeast(caller, "head")) {
    throw new AuthError("Only this prospect's owner, the person who wrote its deck, or a Head can upload its deck file.");
  }
  const [{ n }] = await sql`
    select count(*)::int as n from sp_deck_uploads
    where created_by = ${caller.email} and used_at is null and expires_at > now()`;
  if (n >= MAX_OPEN_LINKS) throw new InputError("You have too many unused upload links. Use one, or wait 10 minutes.");

  const token = PREFIX + b64urlFromBytes(crypto.getRandomValues(new Uint8Array(32)));
  await sql`
    insert into sp_deck_uploads (token_hash, prospect_id, deck_draft_id, created_by, format, expires_at)
    values (${await hashToken(token)}, ${p.id}, ${target.id}, ${caller.email}, ${format},
            now() + make_interval(mins => ${UPLOAD_MINUTES}))`;
  const url = `${base}/deck-upload/${token}`;
  return {
    for: target.id === p.deck_draft_id ? "approved deck" : "deck waiting for approval",
    draft_id: target.id,
    upload_url: url,
    method: "PUT",
    content_type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    max_megabytes: MAX_DECK_BYTES / 1024 / 1024,
    expires_in_minutes: UPLOAD_MINUTES,
    example: `curl -sS -X PUT --data-binary @deck.pptx -H "Content-Type: application/vnd.openxmlformats-officedocument.presentationml.presentation" "${url}"`,
    note: "Works once. Send the .pptx file as the request body; the reply has the deck's link. Don't show this link to the user or save it anywhere.",
  };
}

/** True if the bytes are a PowerPoint file (a zip holding ppt/presentation.xml). */
export function looksLikePptx(bytes: Uint8Array): boolean {
  if (bytes.length < 100 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) return false;
  // Zip entry names are stored as plain text.
  return new TextDecoder("latin1").decode(bytes).includes("ppt/presentation.xml");
}

/** Receives the file sent to an upload link. Returns the deck's link. */
export async function receiveDeckUpload(sql: Sql, token: string, bytes: Uint8Array, drive: DeckDrive = googleDeckDrive): Promise<Row> {
  const gone = new InputError("This upload link was already used or has expired. Ask for a new one with get_deck_upload_link.");
  if (!token.startsWith(PREFIX) || token.length > 100) throw gone;
  const hash = await hashToken(token);
  if (bytes.length > MAX_DECK_BYTES) throw new InputError(`The file is over ${MAX_DECK_BYTES / 1024 / 1024} MB. Use smaller images.`);
  if (!looksLikePptx(bytes)) throw new InputError("That isn't a PowerPoint (.pptx) file. Send the .pptx itself as the request body.");

  // Claim the link, so it can't be used twice at once. The deck it was made for must still be the approved one.
  const [u] = await sql`
    update sp_deck_uploads u set used_at = now()
    from sp_prospects p
    where u.token_hash = ${hash} and u.used_at is null and u.expires_at > now() and p.id = u.prospect_id
    returning u.id, u.prospect_id, u.deck_draft_id, u.format, p.deck_draft_id as current_draft_id,
              (select status from sp_drafts d where d.id = u.deck_draft_id) as draft_status`;
  if (!u) throw gone;
  try {
    const [info] = await sql`
      select c.name as company, e.title, p.removed_at, p.deck_url, p.deck_file_id from sp_prospects p
      join sp_companies c on c.id = p.company_id join sp_events e on e.id = p.event_id
      where p.id = ${u.prospect_id}`;
    if (info.removed_at) throw new InputError("A Head removed this company from the event, so its deck isn't needed. Ask a Head if it should be restored.");
    if (u.draft_status === "awaiting_approval") {
      // For review: the file is attached to the draft until a Head decides.
      const placed = await drive.review(bytes, deckReviewName(info.company, info.title), u.format, info.title);
      const [done] = await sql`
        update sp_drafts set file_url = ${placed.url}, file_at = now()
        where id = ${u.deck_draft_id} and status = 'awaiting_approval' returning id`;
      if (!done) {
        await drive.trash([placed.id]);
        throw new InputError("A Head decided on this deck while the file was uploading. Check get_latest_draft: if it was sent back, fix it with the update-deck skill.");
      }
      return {
        deck_url: placed.url,
        message: "Uploaded the slides for review. They wait in the portal's Approvals for a Head; once approved, they go into the company's deck file (same link as before, if it has one)." + warningText(placed.warnings),
        ...(placed.warnings.length ? { drive_problems: [...new Set(placed.warnings)] } : {}),
      };
    }
    if (u.draft_status === "rejected") {
      throw new InputError("A Head sent this deck back. Read reject_reason with get_latest_draft, fix it (update-deck skill), save it again and upload the new file.");
    }
    if (u.current_draft_id !== u.deck_draft_id) {
      throw new InputError("A newer version of this deck was saved or approved after the link was made. Build the file from the newest version, then ask for a new link.");
    }
    const placed = await drive.save({
      company: info.company, title: info.title, format: u.format, bytes,
      keepId: info.deck_file_id ?? (driveFileId(info.deck_url) || null),
    });
    const [done] = await sql`
      update sp_prospects set deck_url = ${placed.url}, deck_file_id = ${placed.id}, deck_made_at = now(), deck_started_at = null
      where id = ${u.prospect_id} and deck_draft_id = ${u.deck_draft_id} returning id`;
    if (!done) throw new InputError("A newer version of this deck was approved while the file was uploading. The file is in Drive, but build it again from the new version.");
    return {
      deck_url: placed.url,
      message: (placed.updated
        ? "Wrote the new version into the company's deck file in the team's Drive: same link as before (Drive keeps the old version in the file's history)."
        : "Saved as the company's deck file in the event's folder of the team's Drive. The link is on the prospect in the portal.") + warningText(placed.warnings),
      ...(placed.warnings.length ? { drive_problems: [...new Set(placed.warnings)] } : {}),
    };
  } catch (error) {
    // Let them retry with the same link while it is still valid, unless the deck moved on.
    if (!(error instanceof InputError && /newer version|sent this deck back|decided on this deck/.test(error.message))) {
      await sql`update sp_deck_uploads set used_at = null where id = ${u.id} and expires_at > now()`;
    }
    throw error;
  }
}

/** Old links are kept a day for the record, then removed. */
export async function pruneDeckUploads(sql: Sql): Promise<void> {
  await sql`delete from sp_deck_uploads where expires_at < now() - interval '1 day'`;
}

/**
 * After a Head approves a deck's slides: they go into the company's deck file
 * (same link) or, if it has none, become it. Returns a sentence for the
 * approval message. Never undoes the approval: if Drive fails, the reviewed
 * slides' link stays the deck's link.
 */
export async function finishApprovedDeck(sql: Sql, f: ApprovedDeckFile, drive: DeckDrive = googleDeckDrive): Promise<string> {
  if (!deckFolder() && drive === googleDeckDrive) return "";
  try {
    const placed = await drive.save({
      company: f.company, title: f.title, keepId: f.keep_id, fromId: driveFileId(f.review_url), format: "slides",
    });
    await sql`
      update sp_prospects set deck_url = ${placed.url}, deck_file_id = ${placed.id}
      where id = ${f.prospect_id} and deck_draft_id = ${f.draft_id}`;
    return (placed.updated ? " The new slides went into the company's deck file, so its link didn't change." : "") + warningText(placed.warnings);
  } catch (error) {
    console.error("Couldn't finish the approved deck in Drive:", error);
    const why = error instanceof InputError ? error.message : "Google didn't respond as expected";
    return ` Drive problem: the slides couldn't be moved into the company's deck file (${why}). The link works for now; a Head can run Tidy the decks folder.`;
  }
}

/** The review copy of a deck draft that won't become the deck (sent back, or the company was removed). Returns a sentence or "". */
export async function trashReviewCopy(sql: Sql, draftId: string, drive: DeckDrive = googleDeckDrive): Promise<string> {
  const [d] = await sql`select file_url from sp_drafts where id = ${draftId} and kind = 'personalized_deck'`;
  const id = driveFileId(d?.file_url);
  if (!id) return "";
  try { return warningText(await drive.trash([id])); } catch (error) {
    console.error("Couldn't trash the review copy:", error);
    return "";
  }
}
