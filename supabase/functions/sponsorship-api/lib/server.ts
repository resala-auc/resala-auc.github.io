// Request routing for the sponsorship API. See ../index.ts for the routes.
import { AuthError, bearer, verifySessionToken } from "./auth.ts";
import { callerByEmail, callerByToken, db } from "./db.ts";
import { clientIp, hit, pruneLimits, RateLimited } from "./limits.ts";
import { MAX_DECK_BYTES, pruneDeckUploads, receiveDeckUpload } from "./deckupload.ts";
import { mcpHandler } from "./mcp.ts";
import * as oauth from "./oauth.ts";
import { handle, signin } from "./portal.ts";
import { exportMirror } from "./sheet.ts";
import { InputError } from "./text.ts";

const MAX_BODY_BYTES = 100_000;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, accept, mcp-protocol-version, mcp-session-id, x-cron-secret",
  "Access-Control-Expose-Headers": "www-authenticate, mcp-session-id",
  "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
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
    // The header tells the Claude app where to start signing in (see oauth.ts).
    return json(
      { error: "Your sponsorship connection is missing, expired or revoked. Make a new one in the portal (Setup page) and run /sponsorship-setup." },
      401,
      { "WWW-Authenticate": oauth.challenge(oauth.publicBase(request)) },
    );
  }
  const response = await mcpHandler.fetch(request, {
    authInfo: { token, clientId: caller.email, scopes: [caller.role], extra: { caller, base: oauth.publicBase(request) } },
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
    await hit(sql, "signin", clientIp(request));
    return json(await signin(sql, { googleClientId: env("GOOGLE_SIGNIN_CLIENT_ID"), sessionSecret: env("SPONSORSHIP_SESSION_SECRET") }, body));
  }
  const email = await verifySessionToken(bearer(request), env("SPONSORSHIP_SESSION_SECRET"));
  const caller = email ? await callerByEmail(sql, email, "portal") : null;
  if (!caller) return json({ error: "Sign in again.", signin: true }, 401);
  return json(await handle(sql, caller, action, body, { base: oauth.publicBase(request), sessionSecret: env("SPONSORSHIP_SESSION_SECRET") }));
}

/** Reads a body up to a size, without trusting Content-Length. Null if it's bigger. */
async function readCapped(request: Request, max: number): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.length;
    if (size > max) return null;
    chunks.push(chunk);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** A deck file Claude built, sent to a one-time link (see deckupload.ts). */
async function handleDeckUpload(request: Request, token: string): Promise<Response> {
  if (request.method !== "PUT" && request.method !== "POST") return json({ error: "Send the file with PUT." }, 405);
  const sql = db();
  await hit(sql, "upload", clientIp(request));
  const bytes = await readCapped(request, MAX_DECK_BYTES);
  if (!bytes) return json({ error: `The file is over ${MAX_DECK_BYTES / 1024 / 1024} MB. Use smaller images.` }, 413);
  return json(await receiveDeckUpload(sql, token, bytes));
}

/** The Claude app's sign-in steps. Errors use OAuth's {error, error_description} shape. */
async function handleOAuth(request: Request, path: string): Promise<Response> {
  const base = oauth.publicBase(request);
  const sql = db();
  try {
    if (path === "/oauth/authorize" && request.method === "GET") {
      const next = await oauth.authorize(sql, new URL(request.url), base, env("SPONSORSHIP_SESSION_SECRET"));
      if ("redirect" in next) return new Response(null, { status: 302, headers: { Location: next.redirect, "Cache-Control": "no-store" } });
      return new Response(`<!doctype html><meta charset="utf-8"><title>Resala sponsorship</title><p style="font:16px sans-serif;margin:40px">${next.page}</p>`, {
        status: 400, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
    if (request.method !== "POST") return json({ error: "invalid_request", error_description: "Use POST." }, 405);
    const text = await request.text();
    if (text.length > 10_000) return json({ error: "invalid_request", error_description: "Too large." }, 413);
    const isJson = (request.headers.get("content-type") ?? "").includes("application/json");
    let body: Record<string, unknown>;
    try {
      body = isJson ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text));
    } catch {
      return json({ error: "invalid_request", error_description: "Unreadable body." }, 400);
    }
    if (path === "/oauth/register") {
      // Per IP, plus a cap for everyone together in case the IP can be faked.
      await hit(sql, "oauth", clientIp(request));
      await hit(sql, "oauth_register_all", "all");
      return json(await oauth.register(sql, body), 201);
    }
    if (path === "/oauth/token") {
      // Per app registration: Claude's servers refresh everyone's connections from shared IPs.
      await hit(sql, "oauth", `client:${typeof body.client_id === "string" ? body.client_id : clientIp(request)}`);
      return json(await oauth.token(sql, body), 200, { Pragma: "no-cache" });
    }
    return json({ error: "Not found." }, 404);
  } catch (error) {
    if (error instanceof oauth.OAuthError) return json({ error: error.code, error_description: error.message }, error.status);
    if (error instanceof RateLimited) return json({ error: "slow_down", error_description: error.message }, 429, { "Retry-After": "60" });
    throw error;
  }
}

async function handleCron(request: Request): Promise<Response> {
  if (!sameSecret(request.headers.get("x-cron-secret") ?? "", env("SPONSORSHIP_CRON_SECRET"))) {
    return json({ error: "Not allowed." }, 403);
  }
  await pruneLimits(db());
  await oauth.pruneOAuth(db());
  await pruneDeckUploads(db());
  return json(await exportMirror(db(), "nightly"));
}

export async function serve(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (env("SPONSORSHIP_API_DISABLED") === "true") {
    return json({ error: "The sponsorship system is switched off for maintenance. Try again later." }, 503);
  }
  const path = route(new URL(request.url));
  const upload = path.match(/^\/deck-upload\/([^/]+)$/);
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > (upload ? MAX_DECK_BYTES : MAX_BODY_BYTES)) return json({ error: "That request is too large." }, 413);
  try {
    if (upload) return await handleDeckUpload(request, decodeURIComponent(upload[1]));
    if (path === "/health") return json({ ok: true });
    // Public: the portal needs the Google client id to draw the sign-in button.
    if (path === "/config") return json({ googleClientId: env("GOOGLE_SIGNIN_CLIENT_ID") });
    if (path === "/mcp") return await handleMcp(request);
    // Discovery for the Claude app. Both the plain and the path-suffixed
    // forms are served, since clients differ in which they try.
    if (path === "/.well-known/oauth-protected-resource" || path === "/.well-known/oauth-protected-resource/mcp") {
      return json(oauth.protectedResourceMetadata(oauth.publicBase(request)));
    }
    if (path === "/.well-known/oauth-authorization-server" || path === "/.well-known/openid-configuration") {
      return json(oauth.authorizationServerMetadata(oauth.publicBase(request)));
    }
    if (path.startsWith("/oauth/")) return await handleOAuth(request, path);
    if (path === "/portal") return await handlePortal(request);
    if (path === "/cron/export" && request.method === "POST") return await handleCron(request);
    return json({ error: "Not found." }, 404);
  } catch (error) {
    if (error instanceof AuthError) return json({ error: error.message }, 403);
    if (error instanceof RateLimited) return json({ error: error.message }, 429, { "Retry-After": "60" });
    if (error instanceof InputError) return json({ error: error.message }, 400);
    console.error("sponsorship-api failed", error);
    return json({ error: "Something went wrong on the server. Try again." }, 500);
  }
}

