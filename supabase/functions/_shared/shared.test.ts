// Contract tests: the shared helpers must behave exactly like the code the
// submit function used before the move (frozen in testdata/submit-legacy.ts):
// same tokens byte for byte, same accepted sign-ins, same error messages.
// Google is faked: a local RSA key stands in for Google's signing keys and for
// the service account, and fetch is stubbed.
import { assert, assertEquals } from "jsr:@std/assert@1";
import * as shared from "./google-auth.ts";
import * as legacy from "./testdata/submit-legacy.ts";

const CLIENT_ID = "test-client.apps.googleusercontent.com";
const SECRET = "contract-test-secret-".padEnd(48, "z");

const rsa = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true,
  ["sign", "verify"],
);
const publicJwk = { ...(await crypto.subtle.exportKey("jwk", rsa.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", rsa.privateKey));
const PEM = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...pkcs8)).match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;

/* ---------- fake Google ---------- */
let tokenEndpoint: (body: URLSearchParams) => Response = () => Response.json({ access_token: "ya29.fake" });
const assertions: string[] = [];
globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url === "https://www.googleapis.com/oauth2/v3/certs") {
    return Promise.resolve(Response.json({ keys: [publicJwk] }, { headers: { "cache-control": "public, max-age=3600" } }));
  }
  if (url === "https://oauth2.googleapis.com/token") {
    const body = new URLSearchParams(String(init?.body));
    assertions.push(body.get("assertion")!);
    return Promise.resolve(tokenEndpoint(body));
  }
  return Promise.reject(new Error(`unexpected fetch ${url}`));
};

const b64 = (value: unknown) => shared.b64urlFromBytes(new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value)));
async function googleJwt(claims: Record<string, unknown>, header: Record<string, unknown> = { alg: "RS256", kid: "k1" }) {
  const unsigned = `${b64(header)}.${b64(claims)}`;
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", rsa.privateKey, new TextEncoder().encode(unsigned)));
  return `${unsigned}.${shared.b64urlFromBytes(sig)}`;
}

async function outcome(run: () => Promise<unknown>): Promise<string> {
  try {
    return `ok ${JSON.stringify(await run())}`;
  } catch (error) {
    return `error ${(error as Error).message}`;
  }
}

function atTime<T>(ms: number, run: () => Promise<T>): Promise<T> {
  const real = Date.now;
  Date.now = () => ms;
  return run().finally(() => { Date.now = real; });
}

Deno.test("Google sign-in: same result and message as submit's original code", async () => {
  const now = Math.floor(Date.now() / 1000);
  const good = { iss: "https://accounts.google.com", aud: CLIENT_ID, exp: now + 600, email: "  Someone@AUCegypt.edu ", email_verified: true, name: " Some One " };
  const cases: Record<string, string> = {
    valid: await googleJwt(good),
    "plain issuer": await googleJwt({ ...good, iss: "accounts.google.com" }),
    "verified as string": await googleJwt({ ...good, email_verified: "true" }),
    "other site": await googleJwt({ ...good, aud: "someone-else" }),
    "other issuer": await googleJwt({ ...good, iss: "https://evil.example" }),
    "just expired (inside skew)": await googleJwt({ ...good, exp: now - 30 }),
    expired: await googleJwt({ ...good, exp: now - 120 }),
    "exp missing": await googleJwt({ ...good, exp: undefined }),
    unverified: await googleJwt({ ...good, email_verified: false }),
    "no email": await googleJwt({ ...good, email: "" }),
    "wrong alg": await googleJwt(good, { alg: "HS256", kid: "k1" }),
    "no kid": await googleJwt(good, { alg: "RS256" }),
    "unknown kid": await googleJwt(good, { alg: "RS256", kid: "k2" }),
    tampered: (await googleJwt(good)).replace(/\.([^.]+)\./, `.${b64({ ...good, email: "attacker@x.com" })}.`),
    "two parts": "abc.def",
    garbage: "a.b.c",
    empty: "",
  };
  for (const [name, credential] of Object.entries(cases)) {
    legacy.resetGoogleKeys(); shared.resetGoogleKeys();
    legacy.settings.GOOGLE_SIGNIN_CLIENT_ID = CLIENT_ID;
    const before = await outcome(() => legacy.verifyGoogleIdToken(credential));
    const after = await outcome(() => shared.verifyGoogleIdToken(credential, CLIENT_ID));
    assertEquals(after, before, name);
  }
  // Not configured.
  legacy.settings.GOOGLE_SIGNIN_CLIENT_ID = "";
  assertEquals(await outcome(() => shared.verifyGoogleIdToken(cases.valid, "")), await outcome(() => legacy.verifyGoogleIdToken(cases.valid)));
  // Callers can choose their error type.
  class Custom extends Error {}
  let thrown: unknown;
  try { await shared.verifyGoogleIdToken("x", CLIENT_ID, (m) => new Custom(m)); } catch (e) { thrown = e; }
  assert(thrown instanceof Custom);
});

Deno.test("Google keys: an unknown kid refetches at most once a minute", async () => {
  shared.resetGoogleKeys();
  let fetches = 0;
  const real = globalThis.fetch;
  globalThis.fetch = (input, init) => { if (String(input).includes("certs")) fetches++; return real(input, init); };
  try {
    const now = Math.floor(Date.now() / 1000);
    const forged = await googleJwt({ aud: CLIENT_ID, exp: now + 60 }, { alg: "RS256", kid: "random" });
    for (let i = 0; i < 5; i++) await outcome(() => shared.verifyGoogleIdToken(forged, CLIENT_ID));
    assertEquals(fetches, 1);
  } finally {
    globalThis.fetch = real;
  }
});

Deno.test("Session tokens: byte-identical to submit's, and verified the same way", async () => {
  legacy.settings.SESSION_SIGNING_SECRET = SECRET;
  const t0 = 1_800_000_000_000;
  const before = await atTime(t0, () => legacy.createSessionToken("someone@aucegypt.edu", "Some One"));
  const after = await shared.signSessionToken("v1", { email: "someone@aucegypt.edu", name: "Some One", exp: t0 + 12 * 3600_000 }, SECRET);
  assertEquals(after, before.token);

  const [v, body, sig] = after.split(".");
  const other = await shared.signSessionToken("sp1", { email: "someone@aucegypt.edu", exp: t0 + 1000 }, SECRET);
  const tokens: Record<string, unknown> = {
    valid: after,
    "tampered body": `${v}.${b64({ email: "boss@aucegypt.edu", name: "", exp: t0 + 999_999 })}.${sig}`,
    "tampered signature": `${v}.${body}.${sig.slice(0, -2)}AA`,
    "another tool's token": other,
    "extra part": `${after}.x`,
    garbage: "v1.zzz.yyy",
    missing: undefined,
    number: 42,
  };
  for (const at of [t0 + 1000, t0 + 13 * 3600_000]) { // inside, then after, the 12 hours
    for (const [name, token] of Object.entries(tokens)) {
      const old = await atTime(at, () => legacy.verifySessionToken(token));
      const claims = await shared.verifySessionToken("v1", token, SECRET, at);
      const now = claims ? String(claims.email ?? "").trim().toLowerCase() || null : null;
      assertEquals(now, old, `${name} @${at - t0}`);
    }
  }
  // A short secret: creating fails with the same message; verifying returns null.
  legacy.settings.SESSION_SIGNING_SECRET = "short";
  assertEquals(
    await outcome(() => shared.signSessionToken("v1", { email: "a", exp: 1 }, "short")),
    await outcome(() => legacy.createSessionToken("a", "")),
  );
  assertEquals(await shared.verifySessionToken("v1", after, "short"), null);
  assertEquals(await legacy.verifySessionToken(after), null);
});

Deno.test("Service account: same signed request to Google, same errors", async () => {
  const SCOPES = [
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/drive.readonly",
  ];
  const json = JSON.stringify({ client_email: "robot@project.iam.gserviceaccount.com", private_key: PEM });
  const setups: Array<[string, shared.ServiceAccountEnv]> = [
    ["full JSON", { serviceAccountKey: json }],
    ["base64 JSON", { serviceAccountKey: btoa(json) }],
    ["separate variables", { clientEmail: "robot@project.iam.gserviceaccount.com", privateKey: PEM.replace(/\n/g, "\\n") }],
  ];
  for (const [name, env] of setups) {
    Object.assign(legacy.settings, { GOOGLE_SERVICE_ACCOUNT_KEY: env.serviceAccountKey ?? "", GOOGLE_CLIENT_EMAIL: env.clientEmail ?? "", GOOGLE_PRIVATE_KEY: env.privateKey ?? "" });
    assertions.length = 0;
    const t = 1_800_000_000_000;
    assertEquals(await atTime(t, () => legacy.getGoogleAccessToken()), "ya29.fake", name);
    assertEquals(await atTime(t, () => shared.googleAccessToken(SCOPES, env)), "ya29.fake", name);
    assertEquals(assertions[1], assertions[0], name); // RS256 is deterministic: identical bytes
  }
  // Google refuses: same message.
  tokenEndpoint = () => Response.json({ error: "invalid_grant", error_description: "Invalid JWT Signature." }, { status: 400 });
  assertEquals(
    await outcome(() => shared.googleAccessToken(SCOPES, setups[0][1])),
    await outcome(() => legacy.getGoogleAccessToken()),
  );
  // Nothing configured: same message.
  Object.assign(legacy.settings, { GOOGLE_SERVICE_ACCOUNT_KEY: "", GOOGLE_CLIENT_EMAIL: "", GOOGLE_PRIVATE_KEY: "" });
  assertEquals(await outcome(() => shared.googleAccessToken(SCOPES, {})), await outcome(() => legacy.getGoogleAccessToken()));
});
