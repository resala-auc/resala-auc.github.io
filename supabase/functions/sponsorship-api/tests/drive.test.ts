// One deck file per company and event: saveDeckWith against a fake Google
// Drive (fetch is replaced; nothing leaves the machine).
//
//   files: id -> { name, mimeType, parents, trashed, content }
//   rules: what the fake refuses (a Contributor-only account, a failed import)
import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { reviewFileWith, saveDeckWith } from "../lib/slides.ts";

const SLIDES = "application/vnd.google-apps.presentation";
const FOLDER = "application/vnd.google-apps.folder";
type File = { name: string; mimeType: string; parents: string[]; trashed: boolean; content: string };
type Rules = { noTrashOrMove?: boolean; noWriteInto?: boolean };

function fakeDrive(files: Record<string, File>, rules: Rules = {}) {
  let next = 0;
  const sessions = new Map<string, { id?: string; meta?: Record<string, unknown> }>();
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const refuse = () => json({ error: { code: 403, message: "insufficientFilePermissions" } }, 403);
  const handler = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body || "{}") : init.body;
    const path = url.pathname;
    // Bytes sent to an upload session.
    if (url.host === "upload.test") {
      const s = sessions.get(path)!;
      const content = await new Response(body as Blob).text();
      if (s.id) {
        if (rules.noWriteInto) return json({ error: { code: 400, message: "conversion not supported" } }, 400);
        files[s.id].content = content;
        return json({ id: s.id });
      }
      const id = `file${++next}aaaaaaaa`;
      const meta = s.meta as { name: string; parents: string[]; mimeType: string };
      files[id] = { name: meta.name, mimeType: meta.mimeType, parents: meta.parents, trashed: false, content };
      return json({ id, mimeType: meta.mimeType });
    }
    // Starting an upload: a new file (POST) or new content for one (PATCH).
    if (path.startsWith("/upload/drive/v3/files")) {
      const id = path.split("/")[5];
      if (id && !files[id]) return json({}, 404);
      const session = `/s${sessions.size}`;
      sessions.set(session, id ? { id } : { meta: body });
      return new Response(null, { status: 200, headers: { location: `https://upload.test${session}` } });
    }
    const [, , , , id, extra] = path.split("/"); // /drive/v3/files/{id}/{export}
    if (!id && method === "GET") { // search
      const q = url.searchParams.get("q")!;
      const name = /name = '([^']*)'/.exec(q)![1];
      const parents = [...q.matchAll(/'([^']+)' in parents/g)].map((m) => m[1]);
      const folders = q.includes(`mimeType = '${FOLDER}'`);
      const found = Object.entries(files).filter(([, f]) =>
        f.name === name && !f.trashed && f.parents.some((p) => parents.includes(p)) && (f.mimeType === FOLDER) === folders);
      return json({ files: found.map(([fid, f]) => ({ id: fid, name: f.name, parents: f.parents })) });
    }
    if (!id && method === "POST") { // a folder or an empty Slides file
      const fid = `made${++next}aaaaaaaa`;
      files[fid] = { name: body.name, mimeType: body.mimeType, parents: body.parents, trashed: false, content: "" };
      return json({ id: fid });
    }
    const f = files[id];
    if (!f) return json({}, 404);
    if (extra === "export" || url.searchParams.get("alt") === "media") return new Response(f.content);
    if (method === "GET") return json({ id, ...f });
    if (method === "PATCH") {
      const moving = url.searchParams.has("addParents");
      if (rules.noTrashOrMove && (moving || body.trashed === true)) return refuse();
      if (moving) f.parents = [url.searchParams.get("addParents")!];
      if (body.name) f.name = body.name;
      if (typeof body.trashed === "boolean") f.trashed = body.trashed;
      return json({ id });
    }
    return json({}, 400);
  };
  return handler;
}

async function withDrive<T>(files: Record<string, File>, rules: Rules, run: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = fakeDrive(files, rules) as typeof fetch;
  try { return await run(); } finally { globalThis.fetch = real; }
}

const bytes = (text: string) => new TextEncoder().encode(text);
const NAME = "Banque Misr × Resala AUC: Ramadan Packs 2027";
const start = (): Record<string, File> => ({
  root: { name: "Decks", mimeType: FOLDER, parents: [], trashed: false, content: "" },
  evfolder00001: { name: "Ramadan Packs 2027", mimeType: FOLDER, parents: ["root"], trashed: false, content: "" },
  deck00000001: { name: NAME, mimeType: SLIDES, parents: ["evfolder00001"], trashed: false, content: "v1" },
});
const live = (files: Record<string, File>) => Object.entries(files).filter(([, f]) => f.mimeType !== FOLDER && !f.trashed);

Deno.test("Deck: a new version goes INTO the company's existing file (same id, same link)", async () => {
  const files = start();
  files.dup000000001 = { name: NAME, mimeType: SLIDES, parents: ["evfolder00001"], trashed: false, content: "stray copy" };
  const r = await withDrive(files, {}, () =>
    saveDeckWith("t", "root", { company: "Banque Misr", title: "Ramadan Packs 2027", keepId: "deck00000001", bytes: bytes("v2"), format: "slides" }));
  assertEquals([r.id, r.updated, r.warnings], ["deck00000001", true, []]);
  assertEquals(r.url, "https://docs.google.com/presentation/d/deck00000001/edit");
  assertEquals(files.deck00000001.content, "v2");
  assertEquals(live(files).map(([id]) => id), ["deck00000001"]); // the stray copy went to the trash
});

Deno.test("Deck: approved review slides are copied into the deck file and the review copy is trashed", async () => {
  const files = start();
  files.review000001 = { name: `${NAME} (for review)`, mimeType: SLIDES, parents: ["evfolder00001"], trashed: false, content: "v3" };
  const r = await withDrive(files, {}, () =>
    saveDeckWith("t", "root", { company: "Banque Misr", title: "Ramadan Packs 2027", keepId: "deck00000001", fromId: "review000001", format: "slides" }));
  assertEquals([r.id, r.updated], ["deck00000001", true]);
  assertEquals(files.deck00000001.content, "v3");
  assert(files.review000001.trashed);
});

Deno.test("Deck: after a rename, the same file is renamed and moved (no second deck)", async () => {
  const files = start();
  const r = await withDrive(files, {}, () =>
    saveDeckWith("t", "root", { company: "Banque Misr Group", title: "Ramadan Packs 2027 (Cairo)", keepId: "deck00000001", bytes: bytes("v2"), format: "slides" }));
  assertEquals([r.id, r.updated], ["deck00000001", true]);
  assertEquals(files.deck00000001.name, "Banque Misr Group × Resala AUC: Ramadan Packs 2027 (Cairo)");
  const folder = files.deck00000001.parents[0];
  assertEquals(files[folder].name, "Ramadan Packs 2027 (Cairo)");
  assertEquals(live(files).length, 1);
});

Deno.test("Deck: no deck file yet (or it was deleted): the new version becomes the file", async () => {
  const files = start();
  delete files.deck00000001;
  const r = await withDrive(files, {}, () =>
    saveDeckWith("t", "root", { company: "Banque Misr", title: "Ramadan Packs 2027", keepId: "deck00000001", bytes: bytes("v1"), format: "slides" }));
  assertEquals([r.updated, r.warnings], [false, []]);
  assertEquals([files[r.id].name, files[r.id].parents], [NAME, ["evfolder00001"]]);
});

Deno.test("Deck: Drive won't take the new content: saved as a new file, old one trashed, and it says so", async () => {
  const files = start();
  const r = await withDrive(files, { noWriteInto: true }, () =>
    saveDeckWith("t", "root", { company: "Banque Misr", title: "Ramadan Packs 2027", keepId: "deck00000001", bytes: bytes("v2"), format: "slides" }));
  assert(!r.updated);
  assert(r.id !== "deck00000001");
  assert(files.deck00000001.trashed);
  assertEquals(live(files).map(([, f]) => f.content), ["v2"]);
  assertStringIncludes(r.warnings.join(" "), "link changed");
});

Deno.test("Deck: an account without Content manager: the content is still updated, and the problem is reported", async () => {
  const files = start();
  files.dup000000001 = { name: NAME, mimeType: SLIDES, parents: ["evfolder00001"], trashed: false, content: "stray copy" };
  const r = await withDrive(files, { noTrashOrMove: true }, () =>
    saveDeckWith("t", "root", { company: "Banque Misr", title: "Ramadan Packs 2027", keepId: "deck00000001", bytes: bytes("v2"), format: "slides" }));
  assertEquals([r.id, r.updated], ["deck00000001", true]);
  assertEquals(files.deck00000001.content, "v2");
  assertStringIncludes(r.warnings.join(" "), "Content manager");
});

Deno.test("Deck: a review copy is its own file; an older review copy of the same deck is trashed", async () => {
  const files = start();
  files.oldreview001 = { name: `${NAME} (for review)`, mimeType: SLIDES, parents: ["evfolder00001"], trashed: false, content: "r1" };
  const r = await withDrive(files, {}, () => reviewFileWith("t", "root", bytes("r2"), `${NAME} (for review)`, "slides", "Ramadan Packs 2027"));
  assert(r.id !== "deck00000001");
  assertEquals(files.deck00000001.content, "v1"); // the sponsor's link never shows unapproved slides
  assert(files.oldreview001.trashed);
  assertEquals(r.warnings, []);
});
