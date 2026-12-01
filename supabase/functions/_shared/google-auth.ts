// Sign-in helpers shared by the Edge Functions (submit, sponsorship-api).
// One copy, so a security fix lands everywhere at once. Behaviour is pinned
// by _shared/shared.test.ts against a frozen copy of the code submit used
// before the move (testdata/submit-legacy.ts).
//
// Each function takes a `fail` callback for its errors, so callers keep their
// own error type (submit throws Error; sponsorship-api throws AuthError).

export type Fail = (message: string) => Error;
const plainError: Fail = (message) => new Error(message);

/* ---------- base64url ---------- */

export function b64urlFromBytes(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function bytesFromB64url(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

function normalizeEmail(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

/* ---------- Google sign-in (ID token from Google Identity Services) ---------- */

let googleKeysCache: { keys: Map<string, CryptoKey>; expiresAt: number; fetchedAt: number } | null = null;

/** For tests: start from an empty key cache. */
export function resetGoogleKeys(): void {
  googleKeysCache = null;
}

async function googleSigningKey(kid: string, fail: Fail): Promise<CryptoKey> {
  // Refetched on expiry, and on an unknown kid, since Google rotates its keys.
  // An unknown kid refetches at most once a minute, so forged sign-ins with
  // random kids can't make us hammer Google.
  const unknownKid = googleKeysCache && !googleKeysCache.keys.has(kid) && Date.now() - googleKeysCache.fetchedAt > 60_000;
  if (!googleKeysCache || googleKeysCache.expiresAt < Date.now() || unknownKid) {
    const response = await fetch("https://www.googleapis.com/oauth2/v3/certs");
    if (!response.ok) throw fail("Could not reach Google to check the sign-in. Try again.");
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
  if (!key) throw fail("Google did not recognise that sign-in. Sign in again.");
  return key;
}

/** Checks a Google sign-in for this site and returns who it is. */
export async function verifyGoogleIdToken(
  credential: string, clientId: string, fail: Fail = plainError,
): Promise<{ email: string; name: string }> {
  if (!clientId) throw fail("Google sign-in is not configured on the server.");
  const unreadable = "That sign-in could not be read. Sign in again.";
  const parts = String(credential ?? "").split(".");
  if (parts.length !== 3) throw fail(unreadable);

  let header: { alg?: string; kid?: string };
  let claims: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder().decode(bytesFromB64url(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(bytesFromB64url(parts[1])));
  } catch {
    throw fail(unreadable);
  }
  if (header.alg !== "RS256" || !header.kid) throw fail(unreadable);

  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    await googleSigningKey(header.kid, fail),
    bytesFromB64url(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!valid) throw fail("That sign-in did not come from Google. Sign in again.");
  if (claims.iss !== "accounts.google.com" && claims.iss !== "https://accounts.google.com") {
    throw fail("That sign-in did not come from Google. Sign in again.");
  }
  // Issued for this site's client, not replayed from some other app's sign-in.
  if (claims.aud !== clientId) throw fail("That sign-in was for a different site. Sign in again.");
  if (typeof claims.exp !== "number" || claims.exp < Math.floor(Date.now() / 1000) - 60) {
    throw fail("That sign-in has expired. Sign in again.");
  }
  if (claims.email_verified !== true && claims.email_verified !== "true") {
    throw fail("Google has not verified that account's email address, so it cannot be used to sign in.");
  }
  const email = normalizeEmail(claims.email);
  if (!email) throw fail(unreadable);
  return { email, name: String(claims.name ?? "").trim() };
}

/* ---------- Signed session tokens: "<version>.<claims>.<HMAC>" ---------- */

async function hmacKey(secret: string, fail: Fail): Promise<CryptoKey> {
  if (secret.length < 32) throw fail("Sign-in is not configured on the server.");
  return await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

/**
 * Signs `claims` (which must include `exp`, in ms). The version prefix keeps
 * each tool's tokens apart: submit uses "v1", sponsorship-api "sp1".
 */
export async function signSessionToken(
  version: string, claims: Record<string, unknown>, secret: string, fail: Fail = plainError,
): Promise<string> {
  const body = b64urlFromBytes(new TextEncoder().encode(JSON.stringify(claims)));
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", await hmacKey(secret, fail), new TextEncoder().encode(`${version}.${body}`)),
  );
  return `${version}.${body}.${b64urlFromBytes(signature)}`;
}

/** The claims, or null for anything missing, forged, tampered with, of another version, or expired. Never throws. */
export async function verifySessionToken(
  version: string, token: unknown, secret: string, now = Date.now(),
): Promise<Record<string, unknown> | null> {
  const [prefix, body, signature, extra] = String(token ?? "").split(".");
  if (prefix !== version || !body || !signature || extra !== undefined) return null;
  try {
    const valid = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(secret, plainError),
      bytesFromB64url(signature),
      new TextEncoder().encode(`${version}.${body}`),
    );
    if (!valid) return null;
    const claims = JSON.parse(new TextDecoder().decode(bytesFromB64url(body)));
    if (typeof claims?.exp !== "number" || claims.exp < now) return null;
    return claims;
  } catch {
    return null;
  }
}

/* ---------- Google service account (Sheets, Calendar, Drive) ---------- */

export type ServiceAccountEnv = { serviceAccountKey?: string; clientEmail?: string; privateKey?: string };

function fromEnv(): ServiceAccountEnv {
  return {
    serviceAccountKey: Deno.env.get("GOOGLE_SERVICE_ACCOUNT_KEY") ?? "",
    clientEmail: Deno.env.get("GOOGLE_CLIENT_EMAIL") ?? "",
    privateKey: Deno.env.get("GOOGLE_PRIVATE_KEY") ?? "",
  };
}

/** The service account's email and key: the full JSON (or base64 of it), or the two separate variables. */
export function googleCredentials(env: ServiceAccountEnv = fromEnv()): { clientEmail: string; privateKey: string } {
  if (env.serviceAccountKey) {
    const trimmed = env.serviceAccountKey.trim();
    const credentials = JSON.parse(trimmed.startsWith("{") ? trimmed : atob(trimmed));
    if (credentials.client_email && credentials.private_key) {
      return { clientEmail: credentials.client_email, privateKey: credentials.private_key };
    }
  }
  if (env.clientEmail && env.privateKey) {
    return { clientEmail: env.clientEmail, privateKey: env.privateKey.replace(/\\n/g, "\n") };
  }
  throw new Error("Google service account credentials are not configured.");
}

/** A one-hour Google access token for the service account, for the given scopes. */
export async function googleAccessToken(scopes: string[], env: ServiceAccountEnv = fromEnv()): Promise<string> {
  const { clientEmail, privateKey } = googleCredentials(env);
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: unknown) => b64urlFromBytes(new TextEncoder().encode(JSON.stringify(value)));
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    iss: clientEmail,
    scope: scopes.join(" "),
    aud: "https://oauth2.googleapis.com/token",
    exp: now + 3600,
    iat: now,
  })}`;
  const der = bytesFromPem(privateKey);
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)));
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${b64urlFromBytes(signature)}`,
    }),
  });
  const body = await response.json();
  if (!response.ok || !body.access_token) throw new Error(`Google auth failed: ${JSON.stringify(body)}`);
  return body.access_token;
}

function bytesFromPem(pem: string): Uint8Array<ArrayBuffer> {
  const base64 = pem.replace(/-----BEGIN PRIVATE KEY-----/g, "").replace(/-----END PRIVATE KEY-----/g, "").replace(/\s/g, "");
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}
