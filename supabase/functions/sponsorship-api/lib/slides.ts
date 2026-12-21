// Makes an approved personalized deck into a Google Slides file, drawn in the
// Resala AUC brand (The brand System/: colors, fonts, the round logo).
//
// Every deck is Resala-branded. If the event has its own design (colors taken
// from its flyer, saved as a `theme` on the brief or the deck), the deck
// blends the two: the event's colors lead the cover, the side bars and the
// accents, while Resala's deep blue titles, fonts and logo stay on every
// slide. Text colors are picked for contrast, so any event palette stays
// readable.
//
// The file is made by the Google service account, inside a folder on a
// Shared Drive (service accounts have no storage of their own, so a folder in
// someone's "My Drive" fails). Everyone with access to that Shared Drive can
// open, edit and share the deck.
import { googleAccessToken, googleCredentials } from "../../_shared/google-auth.ts";
import type { Row } from "./db.ts";
import { InputError } from "./text.ts";

/* ---------- Brand ---------- */

export const RESALA = {
  deepBlue: "#27328a",
  softBlue: "#afb8db",
  paleBlue: "#d9dce4",
  white: "#ffffff",
  mauve: "#ac8795",
  orange: "#ff9933",
  ink: "#1f2433",
  fonts: { title: "Fredoka One", subtitle: "Roboto Slab", body: "Noto Sans" },
} as const;

/** The round RESALA AUC badge, served by the site (copied there by scripts/build.mjs). */
export const LOGO_URL = "https://resala-auc.github.io/sponsorship/resala-logo.png";

export type EventTheme = { name?: string; primary: string; secondary?: string; accent?: string; source?: string };

/** The colors a deck is drawn with. */
export type Palette = {
  cover: string; // cover and closing background
  onCover: string; // text on it
  coverAccent: string; // accent line on the cover
  band: string; // strip along the cover's bottom
  bar: string; // side bar on content slides
  title: string; // titles on white
  accent: string; // underline and highlights on white
  body: string; // body text
  footer: string; // small footer text
};

function rgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
const firstVisible = (on: string, min: number, ...colors: Array<string | undefined>) =>
  colors.find((c) => isHex(c) && contrast(c, on) >= min) as string;

/** Pure: Resala's palette, blended with the event's design when there is one. */
export function palette(theme?: EventTheme | null): Palette {
  const ev = theme && isHex(theme.primary) ? theme : null;
  const cover = ev ? ev.primary.toLowerCase() : RESALA.deepBlue;
  const onCover = contrast(cover, RESALA.white) >= contrast(cover, RESALA.deepBlue) ? RESALA.white : RESALA.deepBlue;
  return {
    cover,
    onCover,
    coverAccent: firstVisible(cover, 1.8, ev?.accent, ev?.secondary, RESALA.orange, onCover),
    // With an event palette, a Resala blue strip keeps the club's identity on the cover.
    band: ev ? firstVisible(cover, 1.3, RESALA.deepBlue, RESALA.softBlue, RESALA.orange) ?? RESALA.orange : RESALA.orange,
    bar: firstVisible(RESALA.white, 1.5, ev?.primary, ev?.secondary, RESALA.deepBlue),
    title: RESALA.deepBlue,
    accent: firstVisible(RESALA.white, 1.8, ev?.accent, ev?.secondary, ev?.primary, RESALA.orange),
    body: RESALA.ink,
    footer: RESALA.deepBlue,
  };
}

/* ---------- Content ---------- */

export type SlideSpec =
  | { layout: "cover"; title: string; subtitle: string }
  | { layout: "closing"; title: string; body: string }
  | { layout: "text"; title: string; body: string }
  | { layout: "bullets"; title: string; bullets: string[] };

const egp = (n: number) => `EGP ${Math.round(n).toLocaleString("en")}`;

/** Pure: approved deck + event -> the slides, in order. */
export function deckSlides(deck: Row, event: Row): SlideSpec[] {
  const brief = event.brief ?? {};
  const when = brief.date ? ` · ${brief.date}` : "";
  const slides: SlideSpec[] = [
    { layout: "cover", title: deck.title, subtitle: `${deck.company} × Resala AUC\n${event.title}${when}` },
    { layout: "text", title: `Why ${deck.company}`, body: deck.why_you },
    { layout: "bullets", title: "What matters to you", bullets: deck.their_priorities.map((p: Row) => `${p.priority}: ${p.how_we_meet_it}`) },
  ];
  const eventBullets = [
    brief.one_liner,
    brief.audience ? `Who it reaches: ${[brief.audience.size, brief.audience.who].filter(Boolean).join(", ")}` : "",
    brief.reach_channels?.length ? `Seen on: ${brief.reach_channels.join(" · ")}` : "",
  ].filter(Boolean);
  if (eventBullets.length) slides.push({ layout: "bullets", title: event.title, bullets: eventBullets });
  const pkg = deck.package;
  slides.push({
    layout: "bullets", title: `The partnership: ${pkg.name}`,
    bullets: [
      ...(pkg.amount_egp ? [`Contribution: ${egp(pkg.amount_egp)}`] : []),
      ...(pkg.in_kind?.length ? [`In kind: ${pkg.in_kind.join(", ")}`] : []),
      ...pkg.benefits,
    ],
  });
  if (deck.proof_points?.length) {
    slides.push({ layout: "bullets", title: "What we've done", bullets: deck.proof_points.map((p: Row) => p.text) });
  }
  if (deck.concerns_answered?.length) {
    slides.push({ layout: "bullets", title: "Your questions, answered", bullets: deck.concerns_answered.map((c: Row) => `${c.concern}: ${c.answer}`) });
  }
  slides.push({ layout: "closing", title: "Next step", body: deck.next_step });
  return slides;
}

/* ---------- Drawing (Slides API requests; the page is 720 × 405 pt) ---------- */

const W = 720;
const H = 405;
const color = (hex: string) => {
  const [red, green, blue] = rgb(hex);
  return { rgbColor: { red, green, blue } };
};
const box = (page: string, x: number, y: number, w: number, h: number) => ({
  pageObjectId: page,
  size: { width: { magnitude: w, unit: "PT" }, height: { magnitude: h, unit: "PT" } },
  transform: { scaleX: 1, scaleY: 1, translateX: x, translateY: y, unit: "PT" },
});

function rect(id: string, page: string, x: number, y: number, w: number, h: number, fill: string): Row[] {
  return [
    { createShape: { objectId: id, shapeType: "RECTANGLE", elementProperties: box(page, x, y, w, h) } },
    {
      updateShapeProperties: {
        objectId: id,
        shapeProperties: { shapeBackgroundFill: { solidFill: { color: color(fill) } }, outline: { propertyState: "NOT_RENDERED" } },
        fields: "shapeBackgroundFill.solidFill.color,outline.propertyState",
      },
    },
  ];
}

function textBox(
  id: string, page: string, x: number, y: number, w: number, h: number, text: string,
  style: { font: string; size: number; color: string; bold?: boolean; bullets?: boolean; spaceBelow?: number },
): Row[] {
  const requests: Row[] = [
    { createShape: { objectId: id, shapeType: "TEXT_BOX", elementProperties: box(page, x, y, w, h) } },
    { insertText: { objectId: id, text: text || " " } },
    {
      updateTextStyle: {
        objectId: id, textRange: { type: "ALL" },
        style: {
          fontFamily: style.font, fontSize: { magnitude: style.size, unit: "PT" },
          foregroundColor: { opaqueColor: color(style.color) },
          bold: Boolean(style.bold),
        },
        fields: "fontFamily,fontSize,foregroundColor,bold",
      },
    },
  ];
  if (style.spaceBelow) {
    requests.push({
      updateParagraphStyle: {
        objectId: id, textRange: { type: "ALL" },
        style: { spaceBelow: { magnitude: style.spaceBelow, unit: "PT" }, lineSpacing: 115 },
        fields: "spaceBelow,lineSpacing",
      },
    });
  }
  if (style.bullets) {
    requests.push({ createParagraphBullets: { objectId: id, textRange: { type: "ALL" }, bulletPreset: "BULLET_DISC_CIRCLE_SQUARE" } });
  }
  return requests;
}

/** Smaller type for longer text, so nothing spills off the slide. */
export function bodySize(text: string, lines = 1): number {
  const weight = text.length + lines * 40;
  return weight > 900 ? 12 : weight > 650 ? 14 : weight > 420 ? 16 : 18;
}

/**
 * Pure: Slides API requests that draw `slides` starting at `index`. Object ids
 * start with `prefix`. `footer` is the small line on every content slide.
 */
export function slideRequests(slides: SlideSpec[], index: number, prefix: string, colors: Palette, footer: string): Row[] {
  const F = RESALA.fonts;
  const requests: Row[] = [];
  slides.forEach((slide, i) => {
    const page = `${prefix}_${i}`;
    const id = (part: string) => `${page}_${part}`;
    requests.push({ createSlide: { objectId: page, insertionIndex: index + i, slideLayoutReference: { predefinedLayout: "BLANK" } } });
    const background = slide.layout === "cover" || slide.layout === "closing" ? colors.cover : RESALA.white;
    requests.push({
      updatePageProperties: {
        objectId: page,
        pageProperties: { pageBackgroundFill: { solidFill: { color: color(background) } } },
        fields: "pageBackgroundFill.solidFill.color",
      },
    });

    if (slide.layout === "cover" || slide.layout === "closing") {
      requests.push(...rect(id("band"), page, 0, H - 22, W, 22, colors.band));
      requests.push({ createImage: { objectId: id("logo"), url: LOGO_URL, elementProperties: box(page, 40, 32, 72, 72) } });
      const titleSize = slide.title.length > 70 ? 28 : 34;
      requests.push(...textBox(id("t"), page, 40, 122, 640, 118, slide.title, { font: F.title, size: titleSize, color: colors.onCover }));
      requests.push(...rect(id("line"), page, 42, 248, 90, 5, colors.coverAccent));
      const sub = slide.layout === "cover" ? slide.subtitle : slide.body;
      requests.push(...textBox(id("b"), page, 40, 264, 640, 100, sub, {
        font: slide.layout === "cover" ? F.subtitle : F.body, size: slide.layout === "cover" ? 16 : bodySize(sub), color: colors.onCover,
      }));
      return;
    }

    requests.push(...rect(id("bar"), page, 0, 0, 12, H, colors.bar));
    requests.push(...textBox(id("t"), page, 40, 26, 600, 52, slide.title, { font: F.title, size: slide.title.length > 45 ? 22 : 26, color: colors.title }));
    requests.push(...rect(id("line"), page, 42, 80, 60, 4, colors.accent));
    const text = slide.layout === "text" ? slide.body : slide.bullets.join("\n");
    const lines = slide.layout === "text" ? 1 : slide.bullets.length;
    requests.push(...textBox(id("b"), page, 40, 98, 630, 250, text, {
      font: F.body, size: bodySize(text, lines), color: colors.body, bullets: slide.layout === "bullets" && lines > 0, spaceBelow: 6,
    }));
    requests.push(...textBox(id("f"), page, 40, H - 34, 560, 20, footer, { font: F.body, size: 9, color: colors.footer }));
    requests.push({ createImage: { objectId: id("logo"), url: LOGO_URL, elementProperties: box(page, W - 62, H - 54, 40, 40) } });
  });
  return requests;
}

/* ---------- Google calls ---------- */

export function deckFolder(): string {
  return (Deno.env.get("SPONSORSHIP_DECK_FOLDER_ID") ?? "").trim();
}

function robotEmail(): string {
  try { return googleCredentials().clientEmail; } catch { return "the sponsorship service account"; }
}

/** Turns Google's errors into what the person in the portal should do. */
function explain(status: number, body: string): Error {
  if (/storageQuotaExceeded|storage quota/i.test(body)) {
    return new InputError("Google refused: the deck folder is in someone's My Drive. It has to be a folder on a Shared Drive. Tell the President.");
  }
  if (/SERVICE_DISABLED|has not been used|is disabled/i.test(body)) {
    return new InputError("The Google Slides API isn't turned on for the project. Tell the President (Google Cloud console → APIs → enable Google Slides API).");
  }
  if (/retrieve the image|image.*(fetch|access|retriev)/i.test(body)) {
    return new InputError("Google couldn't load the Resala logo for the deck. Check that the website is up, then try again.");
  }
  if (status === 404 || status === 403) {
    return new InputError(`Google can't reach the deck folder. Add ${robotEmail()} to the Shared Drive as Content manager. Tell the President.`);
  }
  return new Error(`Google ${status}: ${body.slice(0, 300)}`);
}

async function google(token: string, url: string, body?: unknown): Promise<Row> {
  const response = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw explain(response.status, text);
  return text ? JSON.parse(text) : {};
}

/** The design a deck uses: its own (from a flyer given for this deck), else the event's, else none. */
export function themeFor(deck: Row, event: Row): EventTheme | null {
  return deck.theme ?? event.brief?.theme ?? null;
}

/* ---------- One deck file per company and event ---------- */
//
// Every company has ONE deck file per event, in that event's folder of the
// team's Shared Drive. A new version is written INTO that file, so its link,
// sharing and Drive version history stay the same:
//
//   new version (uploaded .pptx, reviewed slides, or a plain build)
//        │
//        ▼
//   the company's deck file still there? ──no──▶ the new version becomes the file
//        │yes                                    (older copies → Drive's trash)
//        ▼
//   write the new version into it ──fails──▶ same as "no", and the reason is
//        │                                    reported (e.g. a missing Drive role)
//        ▼
//   rename it, move it to the event's folder, trash the review copy
//
// Nothing in Drive is ever silently skipped: problems come back as warnings
// that Claude and the portal show.

export type DeckFormat = "slides" | "pptx";
export const PPTX_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const SLIDES_TYPE = "application/vnd.google-apps.presentation";
const DRIVE = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER_TYPE = "application/vnd.google-apps.folder";

/** Where a deck version ended up. `updated`: written into the deck's existing file (same link). */
export type Placed = { url: string; id: string; updated: boolean; warnings: string[] };

/** A new version of a company's deck. Its content: `bytes` (a .pptx), or `fromId` (a Drive file, e.g. the reviewed slides). */
export type SaveDeck = {
  company: string; title: string; keepId?: string | null; format: DeckFormat;
  bytes?: Uint8Array; fromId?: string;
};

/** What the server does in Drive for decks (a fake in tests). */
export type DeckDrive = {
  /** A file waiting for a Head's review, in the event's folder. */
  review(bytes: Uint8Array, name: string, format: DeckFormat, eventTitle: string): Promise<Placed>;
  /** A new version of the company's deck: written into `keepId` when it still exists. */
  save(input: SaveDeck): Promise<Placed>;
  /** Moves files to Drive's trash. Returns what went wrong, if anything. */
  trash(ids: string[]): Promise<string[]>;
};

/** A Drive request that failed, with Google's status. */
class DriveError extends Error {
  constructor(readonly status: number, body: string) { super(`Google ${status}: ${body.slice(0, 300)}`); }
}

/** What to tell the team when Drive refuses to change or trash a file. */
export function driveHelp(error: unknown): string {
  const status = error instanceof DriveError ? error.status : 0;
  if (status === 403 || status === 404) {
    return `the portal's Google account (${robotEmail()}) can add files to the Shared Drive but not change or trash them. ` +
      `In the Shared Drive, Manage members, give it the Content manager role (tell the President)`;
  }
  return error instanceof Error ? error.message : String(error);
}

/** Warnings as one sentence for a message, or "". */
export function warningText(warnings: string[]): string {
  const unique = [...new Set(warnings)];
  return unique.length ? ` Drive problem: ${unique.join(" ")}` : "";
}

async function driveFetch(token: string, url: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
  if (!response.ok) {
    const text = await response.text();
    // The folder-level problems keep their own explanations.
    if (/storageQuotaExceeded|storage quota|SERVICE_DISABLED|has not been used|is disabled/i.test(text)) throw explain(response.status, text);
    throw new DriveError(response.status, text);
  }
  return response;
}

const enc = encodeURIComponent;
const linkFor = (id: string, mimeType: string) =>
  mimeType === SLIDES_TYPE ? `https://docs.google.com/presentation/d/${enc(id)}/edit` : `https://drive.google.com/file/d/${enc(id)}/view`;

/** A file's details, or null if it's gone or out of reach. */
async function fileInfo(token: string, id: string | null | undefined): Promise<Row | null> {
  if (!id) return null;
  try {
    const r = await driveFetch(token, `${DRIVE}/${enc(id)}?supportsAllDrives=true&fields=id,name,mimeType,parents,trashed`);
    return await r.json();
  } catch { return null; }
}

/** Resumable upload (no 5 MB cap): one call for the details, one for the bytes. */
async function sendBytes(token: string, method: "POST" | "PATCH", url: string, meta: Row, bytes: Uint8Array): Promise<Row> {
  const start = await driveFetch(token, url, {
    method,
    headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": PPTX_TYPE },
    body: JSON.stringify(meta),
  });
  await start.body?.cancel();
  const session = start.headers.get("location");
  if (!session) throw new Error("Google didn't return an upload address.");
  const put = await fetch(session, { method: "PUT", headers: { "Content-Type": PPTX_TYPE }, body: new Blob([bytes as Uint8Array<ArrayBuffer>]) });
  const text = await put.text();
  if (!put.ok) throw new DriveError(put.status, text);
  return JSON.parse(text);
}

/** A new file in the folder. "slides" converts the .pptx to Google Slides (editable by the team). */
async function createFile(token: string, bytes: Uint8Array, name: string, format: DeckFormat, folder: string): Promise<Row> {
  return await sendBytes(token, "POST", `${UPLOAD}?uploadType=resumable&supportsAllDrives=true&fields=id,mimeType`, {
    name: name.slice(0, 200), parents: [folder], mimeType: format === "slides" ? SLIDES_TYPE : PPTX_TYPE,
  }, bytes);
}

/** Replaces a file's content, keeping its id, link and sharing (Drive keeps the old version in its history). */
async function writeInto(token: string, id: string, bytes: Uint8Array): Promise<void> {
  await sendBytes(token, "PATCH", `${UPLOAD}/${enc(id)}?uploadType=resumable&supportsAllDrives=true&fields=id`, {}, bytes);
}

/** A deck file's content as a .pptx (Google Slides files are exported). */
async function pptxOf(token: string, id: string): Promise<Uint8Array> {
  const info = await fileInfo(token, id);
  if (!info) throw new InputError("The new slides aren't in Drive anymore. Upload the deck again.");
  const url = info.mimeType === SLIDES_TYPE
    ? `${DRIVE}/${enc(id)}/export?mimeType=${enc(PPTX_TYPE)}`
    : `${DRIVE}/${enc(id)}?alt=media&supportsAllDrives=true`;
  return new Uint8Array(await (await driveFetch(token, url)).arrayBuffer());
}

async function drivePatch(token: string, id: string, params: string, body: Row): Promise<void> {
  const r = await driveFetch(token, `${DRIVE}/${enc(id)}?supportsAllDrives=true${params}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  await r.body?.cancel();
}

/** Names the file as the deck, takes it out of the trash, and moves it into the event's folder. */
async function placeFile(token: string, file: Row, folder: string, name: string): Promise<boolean> {
  const parents: string[] = file.parents ?? [];
  const moved = !parents.includes(folder);
  if (moved) {
    await drivePatch(token, file.id, `&addParents=${enc(folder)}&removeParents=${enc(parents.join(","))}`, { name, trashed: false });
  } else if (file.name !== name || file.trashed) {
    await drivePatch(token, file.id, "", { name, trashed: false });
  }
  return moved;
}

/** Moves files to Drive's trash (kept 30 days). Returns what went wrong. */
async function trashIds(token: string, ids: string[]): Promise<string[]> {
  const warnings: string[] = [];
  for (const id of new Set(ids.filter(Boolean))) {
    try { await drivePatch(token, id, "", { trashed: true }); } catch (error) {
      if (error instanceof DriveError && error.status === 404) continue; // already gone
      warnings.push(`An older copy couldn't be moved to Drive's trash: ${driveHelp(error)}.`);
    }
  }
  return warnings;
}

/** A value inside a Drive search, quoted. */
const quoted = (v: string) => `'${v.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

async function driveSearch(token: string, query: string): Promise<Row[]> {
  const url = `${DRIVE}?supportsAllDrives=true&includeItemsFromAllDrives=true&corpora=allDrives&orderBy=createdTime` +
    `&pageSize=100&fields=${enc("files(id,name,parents)")}&q=${enc(query)}`;
  return (await (await driveFetch(token, url)).json()).files ?? [];
}

/** Other files with this deck's name (older versions, re-uploads) go to the trash. */
async function trashSameName(token: string, keepId: string, name: string, folders: string[]): Promise<{ trashed: number; warnings: string[] }> {
  try {
    const inFolders = [...new Set(folders)].map((f) => `${quoted(f)} in parents`).join(" or ");
    const copies = await driveSearch(token,
      `(${inFolders}) and name = ${quoted(name)} and mimeType != '${FOLDER_TYPE}' and trashed = false`);
    const ids = copies.map((f) => f.id).filter((id) => id !== keepId);
    const warnings = await trashIds(token, ids);
    return { trashed: ids.length - warnings.length, warnings };
  } catch (error) {
    return { trashed: 0, warnings: [`Couldn't look for older copies: ${driveHelp(error)}.`] };
  }
}

/** The deck's file name. The same company and event always get the same name. */
export function deckFileName(company: string, eventTitle: string): string {
  return `${company} × Resala AUC: ${eventTitle}`.slice(0, 200);
}

/** The name of a deck file waiting for a Head's review. */
export function deckReviewName(company: string, eventTitle: string): string {
  return `${deckFileName(company, eventTitle).slice(0, 180)} (for review)`;
}

/** The file id inside a Google Slides or Drive link, or "" if there isn't one. */
export function driveFileId(url: string | null | undefined): string {
  return /\/d\/([A-Za-z0-9_-]{10,})/.exec(String(url ?? ""))?.[1] ?? "";
}

/** The event's folder inside the deck folder, made the first time. Named after the event. */
export async function eventFolder(token: string, root: string, eventTitle: string): Promise<string> {
  const name = eventTitle.replace(/[\r\n]+/g, " ").trim().slice(0, 200) || "Event";
  const found = await driveSearch(token,
    `${quoted(root)} in parents and name = ${quoted(name)} and mimeType = '${FOLDER_TYPE}' and trashed = false`);
  if (found.length) return found[0].id;
  const made = await google(token, `${DRIVE}?supportsAllDrives=true&fields=id`, { name, parents: [root], mimeType: FOLDER_TYPE });
  return made.id;
}

/**
 * Saves a new version of a company's deck (see the diagram above). The deck's
 * existing file (`keepId`) gets the new content when it can; otherwise the new
 * version becomes the file and the old one goes to the trash.
 */
export async function saveDeckWith(token: string, root: string, input: SaveDeck): Promise<Placed> {
  if (!input.bytes && !input.fromId) throw new Error("A deck version needs its bytes or a file to copy.");
  const folder = await eventFolder(token, root, input.title);
  const name = deckFileName(input.company, input.title);
  const warnings: string[] = [];
  const keep = input.keepId && input.keepId !== input.fromId ? await fileInfo(token, input.keepId) : null;

  if (keep) {
    try {
      await writeInto(token, keep.id, input.bytes ?? await pptxOf(token, input.fromId!));
      try { await placeFile(token, keep, folder, name); } catch (error) {
        warnings.push(`The deck couldn't be renamed or moved into the event's folder: ${driveHelp(error)}.`);
      }
      if (input.fromId) warnings.push(...await trashIds(token, [input.fromId]));
      warnings.push(...(await trashSameName(token, keep.id, name, [folder, root])).warnings);
      return { id: keep.id, url: linkFor(keep.id, keep.mimeType), updated: true, warnings };
    } catch (error) {
      if (error instanceof InputError) throw error;
      warnings.push(`The new version couldn't be written into the deck's existing file (${driveHelp(error)}), so it was saved as a new file and the deck's link changed.`);
    }
  }

  // No existing file (or it couldn't be changed): the new version becomes the file.
  let file: Row | null;
  if (input.fromId) {
    file = await fileInfo(token, input.fromId);
    if (!file) throw new InputError("The new slides aren't in Drive anymore. Upload the deck again.");
    try { await placeFile(token, file, folder, name); } catch (error) {
      warnings.push(`The deck couldn't be renamed or moved into the event's folder: ${driveHelp(error)}.`);
    }
  } else {
    file = await createFile(token, input.bytes!, name, input.format, folder);
  }
  if (keep) warnings.push(...await trashIds(token, [keep.id]));
  warnings.push(...(await trashSameName(token, file!.id, name, [folder, root])).warnings);
  return { id: file!.id, url: linkFor(file!.id, file!.mimeType), updated: false, warnings };
}

/** A file waiting for a Head's review (its own file, so the sponsor's link never shows unapproved slides). */
export async function reviewFileWith(token: string, root: string, bytes: Uint8Array, name: string, format: DeckFormat, eventTitle: string): Promise<Placed> {
  const folder = await eventFolder(token, root, eventTitle);
  const file = await createFile(token, bytes, name, format, folder);
  const { warnings } = await trashSameName(token, file.id, name.slice(0, 200), [folder, root]);
  return { id: file.id, url: linkFor(file.id, file.mimeType), updated: false, warnings };
}

function rootOrThrow(root = deckFolder()): string {
  if (!root) {
    throw new InputError("Deck uploads aren't set up yet: the President needs to set SPONSORSHIP_DECK_FOLDER_ID (see the plugin README).");
  }
  return root;
}

const driveToken = () => googleAccessToken(["https://www.googleapis.com/auth/drive"]);

/** The real Drive. */
export const googleDeckDrive: DeckDrive = {
  review: async (bytes, name, format, eventTitle) => {
    const root = rootOrThrow();
    return await reviewFileWith(await driveToken(), root, bytes, name, format, eventTitle);
  },
  save: async (input) => {
    const root = rootOrThrow();
    return await saveDeckWith(await driveToken(), root, input);
  },
  trash: async (ids) => {
    if (!deckFolder() || !ids.filter(Boolean).length) return [];
    return await trashIds(await driveToken(), ids);
  },
};

/**
 * Makes the deck in Google Slides from its approved text. If the company's
 * deck is already a Google Slides file, its slides are replaced in place (same
 * link); otherwise a new file is made and saved as the deck.
 */
export async function buildDeck(deck: Row, event: Row, keepId?: string | null, folderId = deckFolder()): Promise<Placed> {
  if (!folderId) {
    throw new InputError("Google Slides decks aren't set up yet: the President needs to set SPONSORSHIP_DECK_FOLDER_ID (see the plugin README).");
  }
  const token = await googleAccessToken([
    "https://www.googleapis.com/auth/drive",
    "https://www.googleapis.com/auth/presentations",
  ]);
  const name = deckFileName(deck.company, event.title);
  const folder = await eventFolder(token, folderId, event.title);
  const keep = await fileInfo(token, keepId);
  const inPlace = keep?.mimeType === SLIDES_TYPE;
  const id = inPlace ? keep!.id : (await google(token, `${DRIVE}?supportsAllDrives=true&fields=id`, {
    name, parents: [folder], mimeType: SLIDES_TYPE,
  })).id;
  const slidesApi = `https://slides.googleapis.com/v1/presentations/${enc(id)}`;
  // Ours go in first and the old ones are deleted after, so the file never has zero slides part-way through.
  const { slides: existing = [] } = await google(token, `${slidesApi}?fields=slides(objectId)`);
  const prefix = `rs${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
  const requests = slideRequests(deckSlides(deck, event), 0, prefix, palette(themeFor(deck, event)), `Resala AUC × ${deck.company} · ${event.title}`);
  for (const s of existing as Row[]) requests.push({ deleteObject: { objectId: s.objectId } });
  await google(token, `${slidesApi}:batchUpdate`, { requests });
  if (inPlace) {
    const warnings: string[] = [];
    try { await placeFile(token, keep!, folder, name); } catch (error) {
      warnings.push(`The deck couldn't be renamed or moved into the event's folder: ${driveHelp(error)}.`);
    }
    warnings.push(...(await trashSameName(token, id, name, [folder, folderId])).warnings);
    return { id, url: linkFor(id, SLIDES_TYPE), updated: true, warnings };
  }
  // A new Slides file: it becomes the deck (an older .pptx deck gets its content, keeping that link).
  return await saveDeckWith(token, folderId, { company: deck.company, title: event.title, keepId, fromId: id, format: "slides" });
}

/**
 * Tidies the deck folder: each company's current deck goes into its event's
 * folder under the deck's name, and other files with the same name go to the trash.
 */
export async function tidyDeckFolder(
  decks: { company: string; title: string; deck_url: string; deck_file_id?: string | null }[], root = deckFolder(),
): Promise<{ moved: number; trashed: number; skipped: number; warnings: string[] }> {
  rootOrThrow(root);
  const token = await driveToken();
  const result = { moved: 0, trashed: 0, skipped: 0, warnings: [] as string[] };
  const folders = new Map<string, string>();
  for (const d of decks) {
    const file = await fileInfo(token, d.deck_file_id || driveFileId(d.deck_url));
    if (!file) { result.skipped++; continue; }
    let folder = folders.get(d.title);
    if (!folder) { folder = await eventFolder(token, root, d.title); folders.set(d.title, folder); }
    const name = deckFileName(d.company, d.title);
    try { if (await placeFile(token, file, folder, name)) result.moved++; } catch (error) {
      result.warnings.push(`${d.company}'s deck couldn't be moved or renamed: ${driveHelp(error)}.`);
    }
    const t = await trashSameName(token, file.id, name, [folder, root]);
    result.trashed += t.trashed;
    result.warnings.push(...t.warnings);
  }
  return result;
}
