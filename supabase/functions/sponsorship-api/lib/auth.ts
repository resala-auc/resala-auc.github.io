// Sign-in for the sponsorship portal and the Claude connector.
// Google sign-in and HMAC sessions come from ../../_shared/google-auth.ts
// (shared with submit). Sessions here are signed with their own secret and
// carry aud "sponsorship", so a session from another Resala tool never works.
import * as shared from "../../_shared/google-auth.ts";
import { b64urlFromBytes } from "../../_shared/google-auth.ts";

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

export { b64urlFromBytes, bytesFromB64url } from "../../_shared/google-auth.ts";

/* ---------- Google sign-in and portal sessions (shared with submit) ---------- */

const authError = (message: string) => new AuthError(message);

export async function verifyGoogleIdToken(credential: string, clientId: string): Promise<{ email: string; name: string }> {
  return await shared.verifyGoogleIdToken(credential, clientId, authError);
}

/** Portal sessions are signed with their own secret and carry aud "sponsorship" and version "sp1". */
export async function createSessionToken(
  email: string,
  secret: string,
  now = Date.now(),
): Promise<{ token: string; expiresAt: number }> {
  const expiresAt = now + SESSION_LIFETIME_MS;
  return { token: await shared.signSessionToken("sp1", { email, aud: "sponsorship", exp: expiresAt }, secret, authError), expiresAt };
}

/** The signed-in email, or null for anything missing, forged, tampered with, for another tool, or expired. */
export async function verifySessionToken(token: unknown, secret: string, now = Date.now()): Promise<string | null> {
  const claims = await shared.verifySessionToken("sp1", token, secret, now);
  if (!claims || claims.aud !== "sponsorship") return null;
  return normalizeEmail(claims.email) || null;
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
