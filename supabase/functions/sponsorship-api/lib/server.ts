// Request routing for the sponsorship API. See ../index.ts for the routes.
import { AuthError, bearer, verifySessionToken } from "./auth.ts";
import { callerByEmail, callerByToken, db } from "./db.ts";
import { mcpHandler } from "./mcp.ts";
import { handle, signin } from "./portal.ts";
import { exportMirror } from "./sheet.ts";
import { InputError } from "./text.ts";

const MAX_BODY_BYTES = 100_000;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, accept, mcp-protocol-version, mcp-session-id, x-cron-secret",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store", ...extra },
  });
}

function env(name: string): string {
  return Deno.env.get(name) ?? "";
}

function sameSecret(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function route(url: URL): string {
  // Locally and on Supabase the path starts with /sponsorship-api; tolerate both.
  return url.pathname.replace(/^\/(functions\/v1\/)?sponsorship-api/, "").replace(/\/+$/, "") || "/";
}

async function handleMcp(request: Request): Promise<Response> {
  const token = bearer(request);
  const caller = token ? await callerByToken(db(), token) : null;
  if (!caller) {
    return json(
      { error: "Your sponsorship connection is missing, expired or revoked. Make a new one in the portal (Setup page) and run /sponsorship-setup." },
      401,
      { "WWW-Authenticate": 'Bearer realm="resala-sponsorship"' },
    );
  }
  const response = await mcpHandler.fetch(request, {
    authInfo: { token, clientId: caller.email, scopes: [caller.role], extra: { caller } },
  });
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(response.body, { status: response.status, headers });
}

async function handlePortal(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Use POST." }, 405);
  let body: Record<string, unknown>;
  try {
    // Content-Length can be absent (chunked), so measure the body itself.
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return json({ error: "That request is too large." }, 413);
    body = JSON.parse(text);
  } catch {
    return json({ error: "Send a JSON body." }, 400);
  }
  const action = String(body?.action ?? "");
  const sql = db();
  if (action === "signin") {
    return json(await signin(sql, { googleClientId: env("GOOGLE_SIGNIN_CLIENT_ID"), sessionSecret: env("SPONSORSHIP_SESSION_SECRET") }, body));
  }
  const email = await verifySessionToken(bearer(request), env("SPONSORSHIP_SESSION_SECRET"));
  const caller = email ? await callerByEmail(sql, email, "portal") : null;
  if (!caller) return json({ error: "Sign in again.", signin: true }, 401);
  return json(await handle(sql, caller, action, body));
}

async function handleCron(request: Request): Promise<Response> {
  if (!sameSecret(request.headers.get("x-cron-secret") ?? "", env("SPONSORSHIP_CRON_SECRET"))) {
    return json({ error: "Not allowed." }, 403);
  }
  return json(await exportMirror(db(), "nightly"));
}

export async function serve(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (env("SPONSORSHIP_API_DISABLED") === "true") {
    return json({ error: "The sponsorship system is switched off for maintenance. Try again later." }, 503);
  }
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return json({ error: "That request is too large." }, 413);

  const path = route(new URL(request.url));
  try {
    if (path === "/health") return json({ ok: true });
    // Public: the portal needs the Google client id to draw the sign-in button.
    if (path === "/config") return json({ googleClientId: env("GOOGLE_SIGNIN_CLIENT_ID") });
    if (path === "/mcp") return await handleMcp(request);
    if (path === "/portal") return await handlePortal(request);
    if (path === "/cron/export" && request.method === "POST") return await handleCron(request);
    return json({ error: "Not found." }, 404);
  } catch (error) {
    if (error instanceof AuthError) return json({ error: error.message }, 403);
    if (error instanceof InputError) return json({ error: error.message }, 400);
    console.error("sponsorship-api failed", error);
    return json({ error: "Something went wrong on the server. Try again." }, 500);
  }
}

