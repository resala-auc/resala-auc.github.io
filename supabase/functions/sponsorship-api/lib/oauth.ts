// Connecting from the Claude app (claude.ai, Desktop, mobile) without a pasted
// key: OAuth 2.1 with PKCE, as the MCP spec describes.
//
//   1. Claude calls /mcp with no token and gets 401 + a pointer to
//      /.well-known/oauth-protected-resource, which names this server as the
//      authorization server; Claude reads its metadata.
//   2. Claude registers itself (/oauth/register), then sends the person to
//      /oauth/authorize, which forwards them to the portal.
//   3. The portal signs them in with Google (as it always does) and asks
//      "Allow Claude to ...?". Approving makes a one-time code, and the portal
//      sends the browser back to Claude with it.
//   4. Claude swaps the code (plus its PKCE secret) at /oauth/token for an
//      access token (1 hour) and a refresh token (rotated on every use).
//
// Access tokens are ordinary rows in sp_tokens (kind 'app'), so roles are
// checked live, the Setup page lists them, and revoking works the same.
// Redirects only ever go to Claude's own callback or a local Claude Code
// callback, so a crafted link can't send a code anywhere else.
import { signSessionToken, verifySessionToken } from "../../_shared/google-auth.ts";
import { b64urlFromBytes, hashToken, newConnectorToken } from "./auth.ts";
import { callerByEmail, type Row, type Sql, type Tx } from "./db.ts";
import { InputError } from "./text.ts";

export const ACCESS_TOKEN_SECONDS = 3600;
const REFRESH_DAYS = 90;
const CODE_SECONDS = 300;
/** How long the person has to sign in and click Allow after Claude starts. */
const CONNECT_MINUTES = 10;
/** A rotated-out refresh token arriving later than this means it was copied: disconnect. */
const REUSE_GRACE_SECONDS = 60;
const SCOPE = "sponsorship";

/** Public URL of this function, e.g. https://<ref>.supabase.co/functions/v1/sponsorship-api */
export function publicBase(request: Request): string {
  const configured = Deno.env.get("SUPABASE_URL");
  if (configured) return `${configured.replace(/\/+$/, "")}/functions/v1/sponsorship-api`;
  return `${new URL(request.url).origin}/sponsorship-api`; // local runs and tests
}

function portalUrl(): string {
  return Deno.env.get("SPONSORSHIP_PORTAL_URL") || "https://resala-auc.github.io/sponsorship/";
}

/* ---------- Discovery ---------- */

export function protectedResourceMetadata(base: string): Row {
  return {
    resource: `${base}/mcp`,
    authorization_servers: [base],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "Resala AUC sponsorship",
  };
}

export function authorizationServerMetadata(base: string): Row {
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [SCOPE],
  };
}

/** The 401 header that points Claude at the metadata above. */
export function challenge(base: string): string {
  return `Bearer realm="resala-sponsorship", resource_metadata="${base}/.well-known/oauth-protected-resource"`;
}

/* ---------- Redirects: Claude's callback, or Claude Code on this computer ---------- */

export function allowedRedirect(uri: string): boolean {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.username || url.password || url.hash) return false;
  if (url.protocol === "https:" && (url.hostname === "claude.ai" || url.hostname === "claude.com")) {
    return url.pathname === "/api/mcp/auth_callback" && !url.port;
  }
  if (url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1")) {
    return url.pathname === "/callback";
  }
  return false;
}

/** Exact match, except a local (loopback) callback may use any port (RFC 8252). */
function sameRedirect(registered: string, given: string): boolean {
  if (registered === given) return true;
  try {
    const a = new URL(registered), b = new URL(given);
    const loopback = (u: URL) => u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
    return loopback(a) && loopback(b) && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
  } catch {
    return false;
  }
}

/** An OAuth error, answered as {error, error_description} with status 400 (or 401). */
export class OAuthError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) {
    super(message);
  }
}

const random = (bytes = 32) => b64urlFromBytes(crypto.getRandomValues(new Uint8Array(bytes)));

/* ---------- 1. Registration (Claude registers itself) ---------- */

export async function register(sql: Sql, body: Row): Promise<Row> {
  const uris = body?.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 5 || !uris.every((u) => typeof u === "string")) {
    throw new OAuthError("invalid_redirect_uri", "Give 1-5 redirect_uris.");
  }
  const bad = uris.find((u: string) => !allowedRedirect(u));
  if (bad) throw new OAuthError("invalid_redirect_uri", "Only Claude can connect to this server.");
  const method = body.token_endpoint_auth_method ?? "none";
  if (method !== "none") throw new OAuthError("invalid_client_metadata", "Only public clients (token_endpoint_auth_method none) are supported.");
  const name = String(body.client_name ?? "Claude").slice(0, 100);
  const clientId = `rspc_${random(16)}`;
  await sql`insert into sp_oauth_clients (client_id, client_name, redirect_uris) values (${clientId}, ${name}, ${uris})`;
  return {
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: name,
    redirect_uris: uris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

async function client(sql: Sql | Tx, clientId: string): Promise<Row | null> {
  const [row] = await sql`select * from sp_oauth_clients where client_id = ${String(clientId ?? "")}`;
  return row ?? null;
}

const CHALLENGE = /^[A-Za-z0-9_-]{43,128}$/;

/** What the portal shows on the "Allow Claude?" screen, signed by the server so it can't be altered or reused later. */
export type ConnectRequest = { client_id: string; redirect_uri: string; code_challenge: string; state: string };

async function readConnect(token: string, secret: string): Promise<ConnectRequest> {
  const claims = await verifySessionToken("cn1", token, secret);
  if (!claims) throw new InputError("This connection request has expired or isn't valid. Start again from Claude.");
  return claims as unknown as ConnectRequest;
}

/** Who is connecting, in words, from where the code will go. */
function connectingApp(redirectUri: string): string {
  const host = new URL(redirectUri).hostname;
  return host === "claude.ai" || host === "claude.com" ? "Claude app" : "Claude Code";
}

/* ---------- 2. Authorize: check the request, then hand over to the portal ---------- */

/**
 * Returns where to send the browser. Problems with the client or the redirect
 * are shown as a page (never redirected, per the spec); anything else goes
 * back to Claude as an error.
 */
export async function authorize(sql: Sql, url: URL, base: string, secret: string): Promise<{ redirect: string } | { page: string }> {
  const p = url.searchParams;
  const found = await client(sql, p.get("client_id") ?? "");
  const redirectUri = p.get("redirect_uri") ?? "";
  if (!found || !found.redirect_uris.some((r: string) => sameRedirect(r, redirectUri))) {
    return { page: "This connection request is not valid. Start again from Claude (Settings, Connectors)." };
  }
  const state = p.get("state") ?? "";
  const fail = (error: string, description: string) => {
    const back = new URL(redirectUri);
    back.searchParams.set("error", error);
    back.searchParams.set("error_description", description);
    if (state) back.searchParams.set("state", state);
    back.searchParams.set("iss", base);
    return { redirect: back.toString() };
  };
  if (p.get("response_type") !== "code") return fail("unsupported_response_type", "Only response_type=code is supported.");
  const codeChallenge = p.get("code_challenge") ?? "";
  if (p.get("code_challenge_method") !== "S256" || !CHALLENGE.test(codeChallenge)) {
    return fail("invalid_request", "PKCE with code_challenge_method=S256 is required.");
  }
  const resource = p.get("resource");
  if (resource && resource !== `${base}/mcp` && resource !== base) return fail("invalid_target", "Unknown resource.");

  const request: ConnectRequest = { client_id: found.client_id, redirect_uri: redirectUri, code_challenge: codeChallenge, state };
  const portal = new URL(portalUrl());
  portal.searchParams.set("connect", await signSessionToken("cn1", { ...request, exp: Date.now() + CONNECT_MINUTES * 60_000 }, secret));
  return { redirect: portal.toString() };
}

/* ---------- 3. The person approves (or not) in the portal ---------- */

/** For the "Allow?" screen: what is connecting. */
export async function describeConnect(token: string, secret: string): Promise<{ app: string }> {
  const request = await readConnect(token, secret);
  return { app: connectingApp(request.redirect_uri) };
}

/** Called by the portal for the signed-in person. Returns the URL to send the browser back to Claude. */
export async function decide(
  sql: Sql, email: string, base: string, secret: string, connect: string, approve: boolean,
): Promise<{ redirect: string }> {
  const input = await readConnect(connect, secret);
  const found = await client(sql, input.client_id);
  if (!found || !found.redirect_uris.some((r: string) => sameRedirect(r, input.redirect_uri)) || !allowedRedirect(input.redirect_uri)) {
    throw new InputError("This connection request is not valid. Start again from Claude.");
  }
  if (!CHALLENGE.test(input.code_challenge)) throw new InputError("This connection request is not valid. Start again from Claude.");
  const back = new URL(input.redirect_uri);
  if (input.state) back.searchParams.set("state", input.state);
  back.searchParams.set("iss", base);
  if (!approve) {
    back.searchParams.set("error", "access_denied");
    return { redirect: back.toString() };
  }
  const code = random();
  await sql`
    insert into sp_oauth_codes (code_hash, client_id, email, redirect_uri, code_challenge, expires_at)
    values (${await hashToken(code)}, ${found.client_id}, ${email}, ${input.redirect_uri}, ${input.code_challenge},
            now() + make_interval(secs => ${CODE_SECONDS}))`;
  back.searchParams.set("code", code);
  return { redirect: back.toString() };
}

/* ---------- 4. Tokens ---------- */

async function s256(verifier: string): Promise<string> {
  return b64urlFromBytes(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}

function tokenResponse(access: string, refresh: string): Row {
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_TOKEN_SECONDS, refresh_token: refresh, scope: SCOPE };
}

const newRefreshToken = () => `rspr_${random()}`;

export async function token(sql: Sql, body: Record<string, unknown>): Promise<Row> {
  // Only strings count; anything else (a JSON object, a number) is treated as missing.
  const form: Record<string, string> = Object.fromEntries(
    Object.entries(body ?? {}).filter(([, v]) => typeof v === "string"),
  ) as Record<string, string>;
  const grant = form.grant_type;
  if (grant === "authorization_code") return await exchangeCode(sql, form);
  if (grant === "refresh_token") return await refresh(sql, form);
  throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
}

async function exchangeCode(sql: Sql, form: Record<string, string>): Promise<Row> {
  const { code = "", code_verifier: verifier = "", client_id: clientId = "", redirect_uri: redirectUri = "" } = form;
  if (!code || !verifier || !clientId) throw new OAuthError("invalid_request", "code, code_verifier and client_id are required.");
  return await sql.begin(async (tx: Tx) => {
    // Single use: only the first exchange claims the code.
    const [row] = await tx`
      update sp_oauth_codes set used_at = now()
      where code_hash = ${await hashToken(code)} and used_at is null and expires_at > now()
      returning *`;
    if (!row || row.client_id !== clientId) throw new OAuthError("invalid_grant", "The code is invalid, expired or already used.");
    if (redirectUri && redirectUri !== row.redirect_uri) throw new OAuthError("invalid_grant", "redirect_uri does not match.");
    if ((await s256(verifier)) !== row.code_challenge) throw new OAuthError("invalid_grant", "PKCE verification failed.");
    const caller = await callerByEmail(tx, row.email, "connector");
    if (!caller) throw new OAuthError("invalid_grant", "That account is no longer on the sponsorship team.");
    await tx`update sp_oauth_clients set last_used_at = now() where client_id = ${clientId}`;
    const access = newConnectorToken();
    const refreshToken = newRefreshToken();
    // Labelled by where it connects from (the self-chosen client name is not trusted).
    await tx`
      insert into sp_tokens (token_hash, email, label, expires_at, kind, client_id, refresh_hash, refresh_expires_at)
      values (${await hashToken(access)}, ${caller.email}, ${connectingApp(row.redirect_uri)},
              now() + make_interval(secs => ${ACCESS_TOKEN_SECONDS}), 'app', ${clientId},
              ${await hashToken(refreshToken)}, now() + make_interval(days => ${REFRESH_DAYS}))`;
    return tokenResponse(access, refreshToken);
  });
}

async function refresh(sql: Sql, form: Record<string, string>): Promise<Row> {
  const old = form.refresh_token ?? "";
  if (!/^rspr_[A-Za-z0-9_-]{43}$/.test(old)) throw new OAuthError("invalid_grant", "The refresh token is invalid.");
  const access = newConnectorToken();
  const next = newRefreshToken();
  const oldHash = await hashToken(old);
  // Rotation: the old refresh token stops working the moment it is used.
  // (SET reads the row's old values, so prev_refresh_hash gets the one just used.)
  const [row] = await sql`
    update sp_tokens t set
      token_hash = ${await hashToken(access)}, expires_at = now() + make_interval(secs => ${ACCESS_TOKEN_SECONDS}),
      prev_refresh_hash = t.refresh_hash, rotated_at = now(),
      refresh_hash = ${await hashToken(next)}, refresh_expires_at = now() + make_interval(days => ${REFRESH_DAYS}),
      last_used_at = now()
    where t.refresh_hash = ${oldHash} and t.kind = 'app' and t.revoked_at is null
      and t.refresh_expires_at > now() and (${form.client_id ?? null}::text is null or t.client_id = ${form.client_id ?? null})
      and exists (select 1 from sp_users u where u.email = t.email and u.active)
    returning t.id`;
  if (!row) {
    // An already-rotated token coming back well after its rotation means two
    // parties hold it: someone copied it. Disconnect, so the copy is useless.
    // (Within the grace period it's just two refreshes racing; refuse only that one.)
    const [reused] = await sql`
      update sp_tokens set revoked_at = now()
      where prev_refresh_hash = ${oldHash} and kind = 'app' and revoked_at is null
        and rotated_at < now() - make_interval(secs => ${REUSE_GRACE_SECONDS})
      returning id, email`;
    if (reused) {
      console.warn("sponsorship-api: reused refresh token; connection revoked", reused.id);
      throw new OAuthError("invalid_grant", "This connection was used from two places, so it was disconnected for safety. Connect again from Claude.");
    }
    throw new OAuthError("invalid_grant", "The refresh token is invalid, expired or revoked. Connect again from Claude.");
  }
  return tokenResponse(access, next);
}

/** Nightly: drop used/expired codes, and registrations unused for 30 days (Claude may reuse one for a while). */
export async function pruneOAuth(sql: Sql): Promise<void> {
  await sql`delete from sp_oauth_codes where expires_at < now() - interval '1 day'`;
  await sql`
    delete from sp_oauth_clients c
    where coalesce(c.last_used_at, c.created_at) < now() - interval '30 days'
      and not exists (select 1 from sp_tokens t where t.client_id = c.client_id)`;
}
