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

/** Makes the Slides file and returns its link. */
export async function buildDeck(deck: Row, event: Row, folderId = deckFolder()): Promise<string> {
  if (!folderId) {
    throw new InputError("Google Slides decks aren't set up yet: the President needs to set SPONSORSHIP_DECK_FOLDER_ID (see the plugin README).");
  }
  const token = await googleAccessToken([
    "https://www.googleapis.com/auth/drive",
    "https://www.googleapis.com/auth/presentations",
  ]);
  const name = deckFileName(deck.company, event.title);
  const folder = await eventFolder(token, folderId, event.title);
  const file = await google(token, `${DRIVE}?supportsAllDrives=true&fields=id`, {
    name, parents: [folder], mimeType: "application/vnd.google-apps.presentation",
  });
  const id = encodeURIComponent(file.id);
  const slidesApi = `https://slides.googleapis.com/v1/presentations/${id}`;
  // A new presentation starts with one empty slide. Ours go in first and that
  // one is deleted after, so the file never has zero slides part-way through.
  const { slides: existing = [] } = await google(token, `${slidesApi}?fields=slides(objectId)`);
  const prefix = `rs${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
  const requests = slideRequests(deckSlides(deck, event), 0, prefix, palette(themeFor(deck, event)), `Resala AUC × ${deck.company} · ${event.title}`);
  for (const s of existing as Row[]) requests.push({ deleteObject: { objectId: s.objectId } });
  await google(token, `${slidesApi}:batchUpdate`, { requests });
  await trashOlderCopies(token, file.id, name, [folder, folderId]);
  return `https://docs.google.com/presentation/d/${id}/edit`;
}

export type DeckFormat = "slides" | "pptx";
export const PPTX_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

/**
 * Puts a deck file Claude built into the deck folder and returns its link.
 * "slides" converts it to Google Slides (editable by the team); "pptx" keeps the file as is.
 */
export async function uploadDeckFile(
  bytes: Uint8Array, name: string, format: DeckFormat, eventTitle: string, folderId = deckFolder(),
): Promise<string> {
  if (!folderId) {
    throw new InputError("Deck uploads aren't set up yet: the President needs to set SPONSORSHIP_DECK_FOLDER_ID (see the plugin README).");
  }
  const token = await googleAccessToken(["https://www.googleapis.com/auth/drive"]);
  const folder = await eventFolder(token, folderId, eventTitle);
  // Resumable upload: one call for the details, one for the bytes (no 5 MB cap).
  const start = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,webViewLink", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": PPTX_TYPE },
    body: JSON.stringify({
      name: name.slice(0, 200), parents: [folder],
      mimeType: format === "slides" ? "application/vnd.google-apps.presentation" : PPTX_TYPE,
    }),
  });
  if (!start.ok) throw explain(start.status, await start.text());
  await start.body?.cancel();
  const session = start.headers.get("location");
  if (!session) throw new Error("Google didn't return an upload address.");
  const put = await fetch(session, { method: "PUT", headers: { "Content-Type": PPTX_TYPE }, body: new Blob([bytes as Uint8Array<ArrayBuffer>]) });
  const text = await put.text();
  if (!put.ok) throw explain(put.status, text);
  const file = JSON.parse(text);
  await trashOlderCopies(token, file.id, name.slice(0, 200), [folder, folderId]);
  return format === "slides"
    ? `https://docs.google.com/presentation/d/${encodeURIComponent(file.id)}/edit`
    : String(file.webViewLink ?? `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/view`);
}

/* ---------- One folder per event, one file per company ---------- */

const DRIVE = "https://www.googleapis.com/drive/v3/files";
const FOLDER_TYPE = "application/vnd.google-apps.folder";

/** The deck's file name. The same company and event always get the same name, so older copies can be found. */
export function deckFileName(company: string, eventTitle: string): string {
  return `${company} × Resala AUC: ${eventTitle}`.slice(0, 200);
}

/** The name of a deck file waiting for a Head's review. */
export function deckReviewName(company: string, eventTitle: string): string {
  return `${deckFileName(company, eventTitle).slice(0, 180)} (for review)`;
}

/** A value inside a Drive search, quoted. */
const quoted = (v: string) => `'${v.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

/** The file id inside a Google Slides or Drive link, or "" if there isn't one. */
export function driveFileId(url: string | null | undefined): string {
  return /\/d\/([A-Za-z0-9_-]{10,})/.exec(String(url ?? ""))?.[1] ?? "";
}

async function driveSearch(token: string, query: string): Promise<Row[]> {
  const url = `${DRIVE}?supportsAllDrives=true&includeItemsFromAllDrives=true&corpora=allDrives&orderBy=createdTime` +
    `&pageSize=100&fields=${encodeURIComponent("files(id,name,parents)")}&q=${encodeURIComponent(query)}`;
  return (await google(token, url)).files ?? [];
}

async function drivePatch(token: string, id: string, params: string, body: Row): Promise<void> {
  const response = await fetch(`${DRIVE}/${encodeURIComponent(id)}?supportsAllDrives=true${params}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw explain(response.status, text);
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
 * Moves other files with this deck's name (older versions, re-uploads) to the
 * Drive trash, where they stay 30 days. Never fails the upload: the new file is
 * already in place.
 */
async function trashOlderCopies(token: string, keepId: string, name: string, folders: string[]): Promise<number> {
  try {
    const inFolders = [...new Set(folders)].map((f) => `${quoted(f)} in parents`).join(" or ");
    const copies = await driveSearch(token,
      `(${inFolders}) and name = ${quoted(name)} and mimeType != '${FOLDER_TYPE}' and trashed = false`);
    let n = 0;
    for (const f of copies) {
      if (f.id === keepId) continue;
      await drivePatch(token, f.id, "", { trashed: true });
      n++;
    }
    return n;
  } catch (error) {
    console.error("Couldn't move older deck copies to the trash:", error);
    return 0;
  }
}

/**
 * Tidies the deck folder: each company's current deck goes into its event's
 * folder, and other files with the same name go to the Drive trash.
 */
export async function tidyDeckFolder(
  decks: { company: string; title: string; deck_url: string }[], root = deckFolder(),
): Promise<{ moved: number; trashed: number; skipped: number }> {
  if (!root) throw new InputError("Deck uploads aren't set up yet: the President needs to set SPONSORSHIP_DECK_FOLDER_ID (see the plugin README).");
  const token = await googleAccessToken(["https://www.googleapis.com/auth/drive"]);
  const result = { moved: 0, trashed: 0, skipped: 0 };
  const folders = new Map<string, string>();
  for (const d of decks) {
    const r = await placeDeck(token, root, d, folders);
    if (r === null) { result.skipped++; continue; }
    result.moved += r.moved ? 1 : 0;
    result.trashed += r.trashed;
  }
  return result;
}

/**
 * Makes one deck file the company's deck for the event: named as the final
 * deck, in the event's folder, with older copies in the trash. null if the
 * file can't be found.
 */
async function placeDeck(
  token: string, root: string, d: { company: string; title: string; deck_url: string }, folders = new Map<string, string>(),
): Promise<{ moved: boolean; trashed: number } | null> {
  const id = driveFileId(d.deck_url);
  if (!id) return null;
  let folder = folders.get(d.title);
  if (!folder) { folder = await eventFolder(token, root, d.title); folders.set(d.title, folder); }
  let file: Row;
  try {
    file = await google(token, `${DRIVE}/${encodeURIComponent(id)}?supportsAllDrives=true&fields=name,parents,trashed`);
  } catch { return null; } // gone, or outside the team's Drive
  const parents: string[] = file.parents ?? [];
  const name = deckFileName(d.company, d.title);
  const moved = !parents.includes(folder);
  if (moved) {
    await drivePatch(token, id, `&addParents=${encodeURIComponent(folder)}&removeParents=${encodeURIComponent(parents.join(","))}`, { name, trashed: false });
  } else if (file.name !== name || file.trashed) {
    await drivePatch(token, id, "", { name, trashed: false });
  }
  return { moved, trashed: await trashOlderCopies(token, id, name, [folder, root]) };
}

/** After a Head approves a deck's slides: the reviewed file becomes the deck (renamed, older copies trashed). */
export async function finalizeApprovedDeck(d: { company: string; title: string; deck_url: string }, root = deckFolder()): Promise<void> {
  if (!root) return;
  const token = await googleAccessToken(["https://www.googleapis.com/auth/drive"]);
  await placeDeck(token, root, d);
}
