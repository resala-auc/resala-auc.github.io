// FROZEN copy of supabase/functions/submit/index.ts sign-in and Google
// service-account helpers, taken verbatim before they moved to _shared/
// (Phase 2, T13). The contract tests compare _shared/ against this copy, so
// the move provably changes nothing for the submit function. Do not edit
// these function bodies; only the settings below are made adjustable.
// deno-lint-ignore-file
export const settings = {
  GOOGLE_SIGNIN_CLIENT_ID: "",
  SESSION_SIGNING_SECRET: "",
  SESSION_LIFETIME_MS: 12 * 60 * 60 * 1000,
  GOOGLE_SERVICE_ACCOUNT_KEY: "",
  GOOGLE_CLIENT_EMAIL: "",
  GOOGLE_PRIVATE_KEY: "",
};

function normalize(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function b64urlFromBytes(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function bytesFromB64url(value: string) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

let googleKeysCache: { keys: Map<string, CryptoKey>; expiresAt: number } | null = null;

async function googleSigningKey(kid: string): Promise<CryptoKey> {
  // Refetched on expiry, and on an unknown kid, since Google rotates its keys.
  if (!googleKeysCache || googleKeysCache.expiresAt < Date.now() || !googleKeysCache.keys.has(kid)) {
    const response = await fetch("https://www.googleapis.com/oauth2/v3/certs");
    if (!response.ok) throw new Error("Could not reach Google to check the sign-in. Try again.");
    const maxAge = Number(response.headers.get("cache-control")?.match(/max-age=(\d+)/)?.[1] ?? 3600);
    const { keys } = (await response.json()) as { keys: Array<JsonWebKey & { kid: string }> };
    const imported = new Map<string, CryptoKey>();
    for (const jwk of keys) {
      imported.set(
        jwk.kid,
        await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"])
      );
    }
    googleKeysCache = { keys: imported, expiresAt: Date.now() + maxAge * 1000 };
  }
  const key = googleKeysCache.keys.get(kid);
  if (!key) throw new Error("Google did not recognise that sign-in. Sign in again.");
  return key;
}

async function verifyGoogleIdToken(credential: string): Promise<{ email: string; name: string }> {
  if (!settings.GOOGLE_SIGNIN_CLIENT_ID) throw new Error("Google sign-in is not configured on the server.");
  const unreadable = "That sign-in could not be read. Sign in again.";
  const parts = credential.split(".");
  if (parts.length !== 3) throw new Error(unreadable);

  let header: { alg?: string; kid?: string };
  let claims: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder().decode(bytesFromB64url(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(bytesFromB64url(parts[1])));
  } catch {
    throw new Error(unreadable);
  }
  if (header.alg !== "RS256" || !header.kid) throw new Error(unreadable);

  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    await googleSigningKey(header.kid),
    bytesFromB64url(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  );
  if (!valid) throw new Error("That sign-in did not come from Google. Sign in again.");
  if (claims.iss !== "accounts.google.com" && claims.iss !== "https://accounts.google.com") {
    throw new Error("That sign-in did not come from Google. Sign in again.");
  }
  // Issued for this site's client, not replayed from some other app's sign-in.
  if (claims.aud !== settings.GOOGLE_SIGNIN_CLIENT_ID) throw new Error("That sign-in was for a different site. Sign in again.");
  if (typeof claims.exp !== "number" || claims.exp < Math.floor(Date.now() / 1000) - 60) {
    throw new Error("That sign-in has expired. Sign in again.");
  }
  if (claims.email_verified !== true && claims.email_verified !== "true") {
    throw new Error("Google has not verified that account's email address, so it cannot be used to sign in.");
  }
  const email = normalize(claims.email);
  if (!email) throw new Error(unreadable);
  return { email, name: String(claims.name ?? "").trim() };
}

async function sessionKey(): Promise<CryptoKey> {
  if (settings.SESSION_SIGNING_SECRET.length < 32) throw new Error("Sign-in is not configured on the server.");
  return await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(settings.SESSION_SIGNING_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

async function createSessionToken(email: string, name: string): Promise<{ token: string; expiresAt: number }> {
  const expiresAt = Date.now() + settings.SESSION_LIFETIME_MS;
  const body = b64urlFromBytes(new TextEncoder().encode(JSON.stringify({ email, name, exp: expiresAt })));
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", await sessionKey(), new TextEncoder().encode(`v1.${body}`))
  );
  return { token: `v1.${body}.${b64urlFromBytes(signature)}`, expiresAt };
}

/* Null for anything missing, forged, tampered with or expired — never a throw,
   because applicant-facing requests carry no session at all. */
async function verifySessionToken(token: unknown): Promise<string | null> {
  const [version, body, signature, extra] = String(token ?? "").split(".");
  if (version !== "v1" || !body || !signature || extra !== undefined) return null;
  try {
    const valid = await crypto.subtle.verify(
      "HMAC",
      await sessionKey(),
      bytesFromB64url(signature),
      new TextEncoder().encode(`v1.${body}`)
    );
    if (!valid) return null;
    const claims = JSON.parse(new TextDecoder().decode(bytesFromB64url(body)));
    if (typeof claims.exp !== "number" || claims.exp < Date.now()) return null;
    return normalize(claims.email) || null;
  } catch {
    return null;
  }
}


async function getGoogleAccessToken(): Promise<string> {
  const credentials = getGoogleCredentials();
  const now = Math.floor(Date.now() / 1000);
  const jwtHeader = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const jwtClaim = base64UrlEncode(
    JSON.stringify({
      iss: credentials.clientEmail,
      scope:
        "https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/drive.readonly",
      aud: "https://oauth2.googleapis.com/token",
      exp: now + 3600,
      iat: now
    })
  );
  const unsignedJwt = `${jwtHeader}.${jwtClaim}`;
  const signature = await signJwt(unsignedJwt, credentials.privateKey);

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsignedJwt}.${signature}`
    })
  });

  const body = await response.json();
  if (!response.ok || !body.access_token) {
    throw new Error(`Google auth failed: ${JSON.stringify(body)}`);
  }

  return body.access_token;
}

function getGoogleCredentials(): { clientEmail: string; privateKey: string } {
  if (settings.GOOGLE_SERVICE_ACCOUNT_KEY) {
    const decoded = decodeMaybeBase64(settings.GOOGLE_SERVICE_ACCOUNT_KEY);
    const credentials = JSON.parse(decoded);

    if (credentials.client_email && credentials.private_key) {
      return {
        clientEmail: credentials.client_email,
        privateKey: credentials.private_key
      };
    }
  }

  if (settings.GOOGLE_CLIENT_EMAIL && settings.GOOGLE_PRIVATE_KEY) {
    return {
      clientEmail: settings.GOOGLE_CLIENT_EMAIL,
      privateKey: settings.GOOGLE_PRIVATE_KEY.replace(/\\n/g, "\n")
    };
  }

  throw new Error("Google service account credentials are not configured.");
}

async function signJwt(unsignedJwt: string, privateKey: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(privateKey),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsignedJwt));
  return base64UrlEncode(signature);
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const base64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s/g, "");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes.buffer;
}

function base64UrlEncode(value: string | ArrayBuffer): string {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : new Uint8Array(value);
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}


function decodeMaybeBase64(value: string): string {
  const trimmed = value.trim();

  if (trimmed.startsWith("{")) {
    return trimmed;
  }

  return atob(trimmed);
}


export { createSessionToken, getGoogleAccessToken, verifyGoogleIdToken, verifySessionToken };
/** Lets a test start from an empty Google key cache. */
export function resetGoogleKeys() { googleKeysCache = null; }
