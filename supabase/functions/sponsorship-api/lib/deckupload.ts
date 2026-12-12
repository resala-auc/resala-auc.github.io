// Deck files Claude builds itself (a .pptx made by the design rules in the
// personalized-deck skill). Claude asks for a one-time link; the file sent
// there goes to the team's Shared Drive and its link is saved on the prospect.
// The link is the only key: single use, 10 minutes, one approved deck.
import type { Caller } from "./auth.ts";
import { atLeast, AuthError, b64urlFromBytes, hashToken, requireRole } from "./auth.ts";
import type { Row, Sql } from "./db.ts";
import { type DeckFormat, deckFileName, uploadDeckFile } from "./slides.ts";
import { eventBySlug } from "./store.ts";
import { InputError, normalizeDomain } from "./text.ts";

export const UPLOAD_MINUTES = 10;
export const MAX_DECK_BYTES = 15 * 1024 * 1024;
const MAX_OPEN_LINKS = 10;
const PREFIX = "rdu_";

export type Uploader = (bytes: Uint8Array, name: string, format: DeckFormat, eventTitle: string) => Promise<string>;

/** A one-time link for uploading the file of one prospect's approved deck. */
export async function createDeckUpload(
  sql: Sql, caller: Caller, slug: string, domain: string, format: DeckFormat, base: string,
): Promise<Row> {
  requireRole(caller, "member", "upload decks");
  const event = await eventBySlug(sql, slug);
  const key = normalizeDomain(domain);
  const [p] = await sql`
    select p.id, p.owner_email, p.deck_draft_id, d.created_by as deck_author
    from sp_prospects p join sp_companies c on c.id = p.company_id
    left join sp_drafts d on d.id = p.deck_draft_id
    where p.event_id = ${event.id} and c.domain = ${key}`;
  if (!p) throw new InputError(`${key} is not an approved prospect for "${event.slug}".`);
  if (!p.deck_draft_id) {
    throw new InputError("This prospect has no approved deck yet. Save it with save_personalized_deck and have a Head approve it first; the file is built from the approved version.");
  }
  if (![p.owner_email, p.deck_author].includes(caller.email) && !atLeast(caller, "head")) {
    throw new AuthError("Only this prospect's owner, the person who wrote its deck, or a Head can upload its deck file.");
  }
  const [{ n }] = await sql`
    select count(*)::int as n from sp_deck_uploads
    where created_by = ${caller.email} and used_at is null and expires_at > now()`;
  if (n >= MAX_OPEN_LINKS) throw new InputError("You have too many unused upload links. Use one, or wait 10 minutes.");

  const token = PREFIX + b64urlFromBytes(crypto.getRandomValues(new Uint8Array(32)));
  await sql`
    insert into sp_deck_uploads (token_hash, prospect_id, deck_draft_id, created_by, format, expires_at)
    values (${await hashToken(token)}, ${p.id}, ${p.deck_draft_id}, ${caller.email}, ${format},
            now() + make_interval(mins => ${UPLOAD_MINUTES}))`;
  const url = `${base}/deck-upload/${token}`;
  return {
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
export async function receiveDeckUpload(sql: Sql, token: string, bytes: Uint8Array, upload: Uploader = uploadDeckFile): Promise<Row> {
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
    returning u.id, u.prospect_id, u.deck_draft_id, u.format, p.deck_draft_id as current_draft_id`;
  if (!u) throw gone;
  try {
    if (u.current_draft_id !== u.deck_draft_id) {
      throw new InputError("A newer version of this deck was approved after the link was made. Build the file from the approved version (get_prospect), then ask for a new link.");
    }
    const [info] = await sql`
      select c.name as company, e.title from sp_prospects p
      join sp_companies c on c.id = p.company_id join sp_events e on e.id = p.event_id
      where p.id = ${u.prospect_id}`;
    const url = await upload(bytes, deckFileName(info.company, info.title), u.format, info.title);
    const [done] = await sql`
      update sp_prospects set deck_url = ${url}, deck_made_at = now(), deck_started_at = null
      where id = ${u.prospect_id} and deck_draft_id = ${u.deck_draft_id} returning id`;
    if (!done) throw new InputError("A newer version of this deck was approved while the file was uploading. The file is in Drive, but build it again from the new version.");
    return { deck_url: url, message: "Uploaded to the event's folder in the team's Drive, replacing any older copy (moved to Drive's trash). The link is on the prospect in the portal." };
  } catch (error) {
    // Let them retry with the same link while it is still valid, unless the deck moved on.
    if (!(error instanceof InputError && /newer version/.test(error.message))) {
      await sql`update sp_deck_uploads set used_at = null where id = ${u.id} and expires_at > now()`;
    }
    throw error;
  }
}

/** Old links are kept a day for the record, then removed. */
export async function pruneDeckUploads(sql: Sql): Promise<void> {
  await sql`delete from sp_deck_uploads where expires_at < now() - interval '1 day'`;
}
