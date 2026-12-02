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

const Hex = z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Use a 6-digit hex color, e.g. "#f2b134".');

/**
 * An event's own design, read from its flyer or poster. Decks blend it with
 * Resala's brand: these colors lead, Resala's blue, fonts and logo stay.
 */
export const EventTheme = z.object({
  name: z.string().trim().max(80).optional().describe('A short name for the look, e.g. "Ramadan lanterns: night blue and gold".'),
  primary: Hex.describe("The event design's main color (its background or dominant color)."),
  secondary: Hex.optional().describe("A second color from the design, if it has one."),
  accent: Hex.optional().describe("The highlight color (buttons, small details), if it has one."),
  source: text(300).describe('What the colors were taken from, e.g. "Ramadan Packs 2027 Instagram flyer".'),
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
  theme: EventTheme.optional().describe("Only if the user shared the event's flyer or design: its colors, for the decks."),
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

/**
 * A point about Resala or the event that backs the pitch. It comes from the
 * approved brief, from the organizer (said in the chat), or from a web page.
 */
const ProofPoint = z.object({
  text: text(500).describe("The point, e.g. 'Last Ramadan we delivered 6,500 packs'."),
  source: z.string().trim().max(2000).refine(
    (s) => s === "event brief" || s === "organizer" || isHttpUrl(s),
    'Use "event brief", "organizer" (the person told you), or an http(s) link to the page that says it.',
  ).describe('"event brief", "organizer", or the link to the page that says it.'),
});

export const GeneralPitch = z.object({
  headline: text(150).describe("One line a sponsor remembers."),
  summary: text(1200).describe("The pitch in one paragraph: the event, who it helps, why sponsoring it matters."),
  the_need: text(1000).describe("Who the event helps and why it is needed, in plain words."),
  what_sponsors_get: z.array(text(250)).min(1).max(10).describe("What a sponsor gets, from the brief's tiers and reach."),
  proof_points: z.array(ProofPoint).max(8),
  call_to_action: text(400).describe("What we ask the company to do next."),
  outreach_email: z.object({
    subject: text(150),
    body: text(3000).describe("A first-contact email. Mark the parts to fill per company in [square brackets], e.g. [their CSR focus]. No names or contact details."),
  }),
});

export const PersonalizedDeck = z.object({
  company: text(120),
  title: text(150).describe("The cover line, written for this company."),
  why_you: text(1200).describe("Why this company and this event belong together, in their terms (2-4 sentences)."),
  their_priorities: z.array(z.object({
    priority: text(300).describe("What the company cares about, as they said it or as their fact sheet shows."),
    how_we_meet_it: text(500).describe("How this event serves that priority."),
  })).min(1).max(6),
  concerns_answered: z.array(z.object({
    concern: text(300).describe("An objection they raised in a discussion."),
    answer: text(600),
  })).max(5),
  package: z.object({
    name: text(80).describe("The tier offered, from the brief, or a custom name."),
    amount_egp: z.number().nonnegative().optional(),
    in_kind: z.array(text(200)).max(10).describe("Goods or services they could give instead of, or as well as, money."),
    benefits: z.array(text(250)).min(1).max(12).describe("What they get, adjusted to what they asked for."),
  }),
  proof_points: z.array(ProofPoint).max(6),
  next_step: text(400).describe("The concrete next step proposed to them."),
  source_urls: z.array(SourceUrl).max(10).describe("Pages behind the claims about the company."),
  theme: EventTheme.optional().describe("Only if the user shared a flyer or design for this deck and the brief has no theme, or a different one is wanted: its colors. Otherwise leave out (the brief's theme, or Resala's own look, is used)."),
});

/** What a sponsor said in a real discussion. All optional: a plain update has none of it. */
export const DiscussionDetails = z.object({
  sponsor_priorities: z.array(text(300)).max(8).optional()
    .describe("What they said they care about (their goals, audience, CSR themes), in their words."),
  objections: z.array(z.object({
    concern: text(300),
    our_answer: z.string().trim().max(600).optional().describe("What we answered, if anything."),
    resolved: z.boolean().default(false),
  })).max(8).optional().describe("Doubts or objections they raised."),
  asks: z.array(text(300)).max(8).optional()
    .describe("What they asked of us (e.g. logo on the bags, a report after the event, employee volunteering)."),
  budget_signal: z.string().trim().max(300).optional()
    .describe("Anything they said about amounts or budget timing, e.g. 'budget for Q1 is set in December'."),
  decision_process: z.string().trim().max(300).optional()
    .describe("Who decides and how, by role (never names), e.g. 'CSR committee meets monthly'."),
});

export const Update = z.object({
  summary: text(2000).describe("A summary of the conversation. Do not paste raw chats or contact details."),
  next_step: z.string().trim().max(500).default(""),
  next_step_date: IsoDate.optional(),
  happened_on: IsoDate.optional().describe("The date the call, meeting or chat happened (YYYY-MM-DD). Leave out if it was today."),
  proposed_stage: Stage.optional().describe("Suggest a new pipeline stage; the owner or a head accepts it."),
  discussion: DiscussionDetails.optional().describe("For a real discussion (a meeting or a call where they engaged): their priorities, objections and asks."),
});

export const DRAFT_SCHEMAS = {
  event_brief: EventBrief,
  prospect_list: ProspectList,
  fact_sheet: FactSheet,
  prospect_angle: ProspectAngle,
  general_pitch: GeneralPitch,
  personalized_deck: PersonalizedDeck,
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
  const URL_FIELDS = /"(?:source_url|source_urls|angle_source_urls|source)":(?:"[^"]*"|\[[^\]]*\])/g;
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
