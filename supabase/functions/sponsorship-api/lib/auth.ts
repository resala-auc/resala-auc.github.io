// Sign-in for the sponsorship portal and the Claude connector.
// Google helpers are copied from functions/submit (left untouched in v1; merged
// into _shared in Phase 2). Sessions here are signed with their own secret and
// carry aud "sponsorship", so a session from another Resala tool never works.

export class AuthError extends Error {}

export const ROLES = ["admin", "head", "member", "viewer"] as const;
export type Role = typeof ROLES[number];
export type Caller = { email: string; name: string; role: Role; via: "portal" | "connector" };

const SESSION_LIFETIME_MS = 12 * 60 * 60 * 1000;
export const TOKEN_LIFETIME_DAYS = 90;
const TOKEN_PREFIX = "rsp_";

export function normalizeEmail(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

export function b64urlFromBytes(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function bytesFromB64url(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

/* ---------- Google sign-in ---------- */

let googleKeysCache: { keys: Map<string, CryptoKey>; expiresAt: number; fetchedAt: number } | null = null;

async function googleSigningKey(kid: string): Promise<CryptoKey> {
  // Refetched on expiry, and on an unknown kid, since Google rotates its keys.
  // An unknown kid refetches at most once a minute, so forged sign-ins with
  // random kids can't make us hammer Google.
  const unknownKid = googleKeysCache && !googleKeysCache.keys.has(kid) && Date.now() - googleKeysCache.fetchedAt > 60_000;
  if (!googleKeysCache || googleKeysCache.expiresAt < Date.now() || unknownKid) {
    const response = await fetch("https://www.googleapis.com/oauth2/v3/certs");
    if (!response.ok) throw new AuthError("Could not reach Google to check the sign-in. Try again.");
    const maxAge = Number(response.headers.get("cache-control")?.match(/max-age=(\d+)/)?.[1] ?? 3600);
    const { keys } = (await response.json()) as { keys: Array<JsonWebKey & { kid: string }> };
    const imported = new Map<string, CryptoKey>();
    for (const jwk of keys) {
      imported.set(
        jwk.kid,
        await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]),
      );
    }
    googleKeysCache = { keys: imported, expiresAt: Date.now() + maxAge * 1000, fetchedAt: Date.now() };
  }
  const key = googleKeysCache.keys.get(kid);
  if (!key) throw new AuthError("Google did not recognise that sign-in. Sign in again.");
  return key;
}

export async function verifyGoogleIdToken(credential: string, clientId: string): Promise<{ email: string; name: string }> {
  if (!clientId) throw new AuthError("Google sign-in is not configured on the server.");
  const unreadable = "That sign-in could not be read. Sign in again.";
  const parts = String(credential ?? "").split(".");
  if (parts.length !== 3) throw new AuthError(unreadable);

  let header: { alg?: string; kid?: string };
  let claims: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder().decode(bytesFromB64url(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(bytesFromB64url(parts[1])));
  } catch {
    throw new AuthError(unreadable);
  }
  if (header.alg !== "RS256" || !header.kid) throw new AuthError(unreadable);

  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    await googleSigningKey(header.kid),
    bytesFromB64url(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!valid) throw new AuthError("That sign-in did not come from Google. Sign in again.");
  if (claims.iss !== "accounts.google.com" && claims.iss !== "https://accounts.google.com") {
    throw new AuthError("That sign-in did not come from Google. Sign in again.");
  }
  if (claims.aud !== clientId) throw new AuthError("That sign-in was for a different site. Sign in again.");
  if (typeof claims.exp !== "number" || claims.exp < Math.floor(Date.now() / 1000) - 60) {
    throw new AuthError("That sign-in has expired. Sign in again.");
  }
  if (claims.email_verified !== true && claims.email_verified !== "true") {
    throw new AuthError("Google has not verified that account's email address, so it cannot be used to sign in.");
  }
  const email = normalizeEmail(claims.email);
  if (!email) throw new AuthError(unreadable);
  return { email, name: String(claims.name ?? "").trim() };
}

/* ---------- Portal sessions (HMAC, aud "sponsorship") ---------- */

async function sessionKey(secret: string): Promise<CryptoKey> {
  if (secret.length < 32) throw new AuthError("Sign-in is not configured on the server.");
  return await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function createSessionToken(
  email: string,
  secret: string,
  now = Date.now(),
): Promise<{ token: string; expiresAt: number }> {
  const expiresAt = now + SESSION_LIFETIME_MS;
  const body = b64urlFromBytes(new TextEncoder().encode(JSON.stringify({ email, aud: "sponsorship", exp: expiresAt })));
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", await sessionKey(secret), new TextEncoder().encode(`sp1.${body}`)),
  );
  return { token: `sp1.${body}.${b64urlFromBytes(signature)}`, expiresAt };
}

/** The signed-in email, or null for anything missing, forged, tampered with, for another tool, or expired. */
export async function verifySessionToken(token: unknown, secret: string, now = Date.now()): Promise<string | null> {
  const [version, body, signature, extra] = String(token ?? "").split(".");
  if (version !== "sp1" || !body || !signature || extra !== undefined) return null;
  try {
    const valid = await crypto.subtle.verify(
      "HMAC",
      await sessionKey(secret),
      bytesFromB64url(signature),
      new TextEncoder().encode(`sp1.${body}`),
    );
    if (!valid) return null;
    const claims = JSON.parse(new TextDecoder().decode(bytesFromB64url(body)));
    if (claims.aud !== "sponsorship") return null;
    if (typeof claims.exp !== "number" || claims.exp < now) return null;
    return normalizeEmail(claims.email) || null;
  } catch {
    return null;
  }
}

/* ---------- Personal connector tokens ---------- */

/** A new connector token. Shown to its owner once; only its hash is stored. */
export function newConnectorToken(): string {
  return TOKEN_PREFIX + b64urlFromBytes(crypto.getRandomValues(new Uint8Array(32)));
}

export function looksLikeConnectorToken(value: string): boolean {
  return value.startsWith(TOKEN_PREFIX) && /^[A-Za-z0-9_-]{43}$/.test(value.slice(TOKEN_PREFIX.length));
}

export async function hashToken(token: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** "Bearer abc" -> "abc" */
export function bearer(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : "";
}

/* ---------- Roles ---------- */

const RANK: Record<Role, number> = { viewer: 0, member: 1, head: 2, admin: 3 };

export function atLeast(caller: Caller, role: Role): boolean {
  return RANK[caller.role] >= RANK[role];
}

export function requireRole(caller: Caller, role: Role, action: string): void {
  if (!atLeast(caller, role)) {
    const need = role === "head" ? "a Head or the President" : role === "admin" ? "the President" : `a ${role}`;
    throw new AuthError(`Only ${need} can ${action}.`);
  }
}
