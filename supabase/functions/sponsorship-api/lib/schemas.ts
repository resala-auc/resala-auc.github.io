// The ONE definition of every draft format. MCP tools publish these as their
// inputSchema (so Claude sees them), and the server validates with them. Skill
// files describe judgment and workflow, never field lists.
import { z } from "./deps.ts";
import { findContacts, isHttpUrl } from "./text.ts";

export const MAX_PAYLOAD_BYTES = 20_000;

export const STAGES = ["approved", "contacted", "in_discussion", "deck_sent", "won", "lost"] as const;
export const Stage = z.enum(STAGES);

const text = (max: number) => z.string().trim().min(1).max(max);
const SourceUrl = z.string().trim().max(2000).refine(isHttpUrl, "Must be an http(s) link to the source page.");
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");

/** A fact plus the page that says it. */
const Claim = z.object({
  text: text(1000).describe("The fact, written as the source states it."),
  source_url: SourceUrl.describe("A page you opened that actually says this."),
});
const DatedClaim = Claim.extend({
  date: z.string().trim().max(20).optional().describe("When it happened, as precise as the source allows (e.g. 2026-03 or 2024)."),
});

export const EventBrief = z.object({
  title: text(120),
  one_liner: text(300).describe("What the event is, in one sentence."),
  what_happens: text(1500),
  date: z.string().trim().max(60).optional().describe("Date or period, e.g. 2027-02 or 'Ramadan 2027'."),
  audience: z.object({
    size: z.string().trim().max(120).describe("How many people, as known (e.g. '8,000 families')."),
    who: text(500),
  }),
  reach_channels: z.array(text(200)).max(15).describe("Where the event is seen, with numbers when known."),
  ask: z.object({
    money_egp: z.number().nonnegative().optional().describe("Total money needed from sponsors, if any."),
    in_kind: z.array(text(200)).max(20).describe("Goods or services a sponsor could give instead of money."),
  }),
  tiers: z.array(z.object({
    name: text(60),
    amount_egp: z.number().nonnegative().optional(),
    benefits: z.array(text(200)).max(15),
  })).max(8),
  ideal_sponsor_profile: z.object({ sectors: z.array(text(80)).max(15), why: text(800) }),
  assumptions: z.array(text(600)).max(15).describe("Anything you assumed because the organizer didn't say."),
});

export const ProspectList = z.object({
  prospects: z.array(z.object({
    name: text(120),
    domain: text(120).describe("Egypt website domain, or '<global-domain>-egypt' if only a global site exists."),
    sector: text(80),
    fit_score: z.number().int().min(1).max(5),
    previously_sponsored: z.boolean(),
    sponsor_type: z.enum(["money", "in-kind", "both"]),
    why_fit: text(800).describe("Specific to this event, resting on the sources."),
    source_urls: z.array(SourceUrl).min(1).max(5),
  })).min(1).max(25),
  not_included: z.array(text(600)).max(20).describe("Companies considered but left out, and why.").optional(),
});

export const FactSheet = z.object({
  company: text(120),
  domain: text(120).describe("Egypt website domain, or '<global-domain>-egypt' if only a global site exists."),
  sector: text(80),
  what_they_fund: z.array(Claim).max(20),
  csr_focus: z.array(Claim).max(20),
  past_student_or_ngo_sponsorships: z.array(DatedClaim).max(20),
  size_signal: Claim.nullable(),
  recent_news: z.array(DatedClaim).max(15),
  unknowns: z.array(text(800)).max(20).describe("What you looked for and could not find. Never guess instead."),
  angle_for_this_event: text(1500).describe("Why this company should sponsor this event, in their terms."),
  angle_source_urls: z.array(SourceUrl).max(10),
});

export const ProspectAngle = z.object({
  angle: text(1500),
  source_urls: z.array(SourceUrl).max(10),
});

export const Update = z.object({
  summary: text(2000).describe("A summary of the conversation. Do not paste raw chats or contact details."),
  next_step: z.string().trim().max(500).default(""),
  next_step_date: IsoDate.optional(),
  happened_on: IsoDate.optional().describe("The date the call, meeting or chat happened (YYYY-MM-DD). Leave out if it was today."),
  proposed_stage: Stage.optional().describe("Suggest a new pipeline stage; the owner or a head accepts it."),
});

export const DRAFT_SCHEMAS = {
  event_brief: EventBrief,
  prospect_list: ProspectList,
  fact_sheet: FactSheet,
  prospect_angle: ProspectAngle,
} as const;
export type DraftKind = keyof typeof DRAFT_SCHEMAS;

/**
 * Validates a draft payload: shape, size, and no contact details anywhere
 * (Claude must never store emails or phone numbers). Returns the parsed value
 * or a readable message Claude can act on.
 */
export function checkDraft(kind: DraftKind, payload: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  const parsed = DRAFT_SCHEMAS[kind].safeParse(payload);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 8)
      .map((issue) => `${issue.path.join(".") || "(top)"}: ${issue.message}`).join("; ");
    return { ok: false, error: `The ${kind} is not in the right format: ${issues}` };
  }
  const json = JSON.stringify(parsed.data);
  if (new TextEncoder().encode(json).length > MAX_PAYLOAD_BYTES) {
    return { ok: false, error: `The ${kind} is too long (over ${MAX_PAYLOAD_BYTES / 1000} KB). Shorten it.` };
  }
  // Source links are full of digits (article ids), so they skip the phone
  // check, but an email or a WhatsApp chat link in one is still a contact.
  const URL_FIELDS = /"(?:source_url|source_urls|angle_source_urls)":(?:"[^"]*"|\[[^\]]*\])/g;
  const urls = (json.match(URL_FIELDS) ?? []).join(" ");
  const contacts = [
    ...findContacts(json.replace(URL_FIELDS, "")),
    ...(urls.match(/[A-Za-z0-9._%+-]+(?:@|%40)[A-Za-z0-9.-]+\.[A-Za-z]{2,}|wa\.me\/\S*?(?=")|whatsapp\.com\/send\S*?(?=")/gi) ?? []),
  ];
  if (contacts.length) {
    return { ok: false, error: `Remove contact details before saving (found: ${contacts.slice(0, 3).join(", ")}). People add contacts in the portal.` };
  }
  return { ok: true, value: parsed.data };
}
