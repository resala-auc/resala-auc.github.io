// The board evaluation pages on this computer, with a made-up Board and a
// pretend calendar, for clicking through before a deploy.
//
//   supabase db start && supabase migration up && npm run build
//   EVALUATION_TEST_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
//   deno run --no-config -A supabase/functions/submit/evaluation-dev.ts
//
// Then open one of:
//   http://localhost:8790/as/president/board-evaluation/
//   http://localhost:8790/as/salma/board-meeting/       (any first name below)
//   http://localhost:8790/presidential-feedback/?api=http://localhost:8790/api
//
// Wipes the ev_* tables of the database it is pointed at: LOCAL ONLY.
import { extname, join, normalize } from "node:path";
import { EvalError, EVALUATION, SELF_EVALUATION } from "./evaluation.ts";
import { connect, evaluationService, handleEvaluation } from "./evaluation-store.ts";
import type { RosterPerson } from "./team-match.ts";

const DB_URL = Deno.env.get("EVALUATION_TEST_DB_URL") ?? "";
if (!/^postgres(ql)?:\/\/[^@]*@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) throw new Error("Set EVALUATION_TEST_DB_URL to a LOCAL database.");
const PORT = Number(Deno.env.get("PORT") ?? 8790);
const sql = connect(DB_URL);

const PEOPLE: Array<[string, string, string, RosterPerson["tier"]]> = [
  ["Laila Mansour", "Presidential Team", "President", "presidential"], ["Salma Adel", "Branding / Media", "Director", "upper"],
  ["Nour Hassan", "HR", "Vice-Director", "upper"], ["Mariam Tarek", "Operations", "Director", "upper"], ["Hana Ibrahim", "Tech", "Director", "upper"],
  ["Omar Nabil", "Branding / Media", "Head", "high"], ["Karim Fawzy", "HR", "Head", "high"], ["Ali Mostafa", "Visits", "The Builder", "high"]
];
const board = PEOPLE.map(([name, committee, role, tier]) => ({ name, committee, role, tier, email: `${name.split(" ")[0].toLowerCase()}@aucegypt.edu` }));
let events = 0;
const service = evaluationService({
  sql,
  roster: () => Promise.resolve(board),
  continuity: () => Promise.resolve({
    questions: [{ key: "position", header: "Current Board Position & Team" }, { key: "learned", header: "What I Learned" }, { key: "boardConsideration", header: "Board Position Next Semester" }],
    byEmail: { "salma@aucegypt.edu": { submittedAt: "2026-12-20T10:00:00Z", position: "Director, Branding", learned: "To plan earlier.", boardConsideration: "Yes, but I am open to a different position" } }
  }),
  calendar: {
    create: () => Promise.resolve({ eventId: `dev${++events}`, meetLink: `https://meet.google.com/dev-${events}` }),
    move: () => Promise.resolve(true), cancel: () => Promise.resolve()
  }
});

/* Sample data: a meeting today, one tomorrow, one finished profile. */
await sql`truncate ev_feedback, ev_meetings, ev_slots, ev_profiles`;
await sql`insert into ev_slots (cycle, starts_at) select '2026-fall', ((now() at time zone 'Africa/Cairo')::date + d + t) at time zone 'Africa/Cairo'
  from generate_series(0, 5) d, unnest(array[time '12:00', time '12:45', time '13:30', time '14:15', time '20:00', time '20:45', time '23:10']) t`;
const slots = (await service.dashboard()).slots;
const sample = (sections: typeof EVALUATION) => Object.fromEntries(sections.flatMap((s) => s.questions).map((q) =>
  [q.id, q.type === "multi" ? [q.options![1]] : q.options ? q.options[1] : q.type === "number" ? "4" : "A sample answer about the Ramadan packing day."]));
await service.setMeeting("salma@aucegypt.edu", slots[6].id, "dev");
await service.setMeeting("omar@aucegypt.edu", slots[8].id, "dev");
await service.saveEvaluation({ email: "salma@aucegypt.edu", answers: { ...sample(EVALUATION), A7: "Yes", "1.5": "1" }, submit: true, version: 0 }, "dev");
await service.saveSelfEvaluation("salma@aucegypt.edu", sample(SELF_EVALUATION));

const TYPES: Record<string, string> = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".svg": "image/svg+xml" };
Deno.serve({ port: PORT, hostname: "127.0.0.1" }, async (request) => {
  const url = new URL(request.url);
  if (url.pathname === "/api") {
    if (request.method === "GET") return Response.json({ ok: true, clientId: "" });
    const payload = JSON.parse(await request.text());
    const email = String(payload.session ?? "");
    try {
      return Response.json({ ok: true, ...(await handleEvaluation(service, payload, {
        member: () => email,
        viewer: () => { if (email !== "laila@aucegypt.edu") throw new EvalError("This account cannot open the Board Evaluation dashboard."); return email; }
      })) });
    } catch (error) {
      if (!(error instanceof EvalError)) console.error(error);
      return Response.json({ ok: false, error: (error as Error).message }, { status: 400 });
    }
  }
  const as = url.pathname.match(/^\/as\/([a-z]+)\/([a-z-]+)\/$/);
  if (as) {
    const session = { token: `${as[1] === "president" ? "laila" : as[1]}@aucegypt.edu`, expiresAt: Date.now() + 9e6 };
    const to = `/${as[2]}/?api=${url.origin}/api`;
    return new Response(`<script>localStorage.setItem("resala-admin-session", ${JSON.stringify(JSON.stringify(session))}); location.replace(${JSON.stringify(to)})</script>`, { headers: { "Content-Type": "text/html" } });
  }
  let path = join("dist", normalize(decodeURIComponent(url.pathname)));
  if (path.endsWith("/")) path += "index.html";
  try { return new Response(await Deno.readFile(path), { headers: { "Content-Type": TYPES[extname(path)] ?? "application/octet-stream" } }); }
  catch { return new Response("Not found", { status: 404 }); }
});
