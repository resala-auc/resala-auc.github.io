// Small pure helpers for text that comes from people or from Claude.

export class InputError extends Error {}

const DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(-egypt)?$/;

/**
 * The library key for a company: its website domain, lowercased, without
 * scheme, "www.", port or path. An Egypt business that only has a global site
 * is filed as "<global-domain>-egypt" so it never collides with the group.
 *   "https://www.SCBank.com.eg/en/" -> "scbank.com.eg"
 *   "nestle.com-egypt"              -> "nestle.com-egypt"
 */
export function normalizeDomain(input: unknown): string {
  let value = String(input ?? "").trim().toLowerCase();
  value = value.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "");
  value = value.split(/[/?#]/)[0].split(":")[0].replace(/\.$/, "");
  const egypt = value.endsWith("-egypt");
  if (egypt) value = value.slice(0, -"-egypt".length);
  const domain = egypt ? `${value}-egypt` : value;
  if (!DOMAIN.test(domain)) throw new InputError(`"${String(input ?? "")}" is not a website domain (expected e.g. "example.com.eg").`);
  return domain;
}

/** "Ramadan Packs 2027!" -> "ramadan-packs-2027" */
export function slugify(title: string): string {
  const slug = title.toLowerCase().normalize("NFKD").replace(/[\u0080-\uffff]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
  if (!slug) throw new InputError("Give the event a title with at least one letter or digit.");
  return slug;
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// Phone numbers: a run starting with "+" or a leading 0 (Egyptian mobiles and
// landlines), with spaces, dashes, dots or brackets between digits, 9-15 digits
// in total; or an Egyptian mobile written without its 0 (1012345678). Amounts
// and years never look like that, so they are left alone. This is a safety net,
// not a guarantee: the skills also tell Claude never to write contacts down.
const PHONE_RUN = /(?:\+|\b0)\d[\d\s().-]{6,18}\d|\b1[0125]\d{8}\b/g;
function isPhone(run: string): boolean {
  const digits = run.replace(/\D/g, "").length;
  return digits >= 9 && digits <= 15;
}

/** Contact details found in free text (emails and phone numbers). */
export function findContacts(text: string): string[] {
  return [...(text.match(EMAIL) ?? []), ...(text.match(PHONE_RUN) ?? []).filter(isPhone)];
}

/** Replaces emails and phone numbers so pasted chats never store contacts. */
export function stripContacts(text: string): string {
  return text.replace(EMAIL, "[email removed]").replace(PHONE_RUN, (run) => isPhone(run) ? "[phone removed]" : run);
}

/** stripContacts on every string inside a JSON value (objects and arrays). */
export function stripContactsDeep<T>(value: T): T {
  if (typeof value === "string") return stripContacts(value) as T;
  if (Array.isArray(value)) return value.map(stripContactsDeep) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stripContactsDeep(v)])) as T;
  }
  return value;
}

export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}
