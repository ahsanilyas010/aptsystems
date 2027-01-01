// Tests for the CRM API gate (api/_crm-auth.js) and the handlers behind it.
// Run with: npm test
//
// Nothing here touches the network: fetch is replaced, so Google's key endpoint serves a key made
// for this run and "Supabase" is a recorder. A request that is rejected must never reach it.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";

const PROJECT = "apt-test-project";
const ALLOWED = "ahsanilyas35@gmail.com";
const GOOGLE_KEYS = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

process.env.VITE_FIREBASE_PROJECT_ID = PROJECT;
process.env.SUPABASE_URL = "http://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role";
process.env.INV_API_KEY = "test-invoice-key";

const pem = (k) => k.export({ type: "spki", format: "pem" });
const google = generateKeyPairSync("rsa", { modulusLength: 2048 });   // stands in for Google's key
const rotated = generateKeyPairSync("rsa", { modulusLength: 2048 });  // a key Google "rotates in" later
const attacker = generateKeyPairSync("rsa", { modulusLength: 2048 });
let servedKeys = { "kid-1": pem(google.publicKey) };

let keyFetches = 0;
let supabaseCalls = [];
globalThis.fetch = async (input) => {
  const url = String(input?.url ?? input);
  if (url === GOOGLE_KEYS) {
    keyFetches++;
    return new Response(JSON.stringify(servedKeys), { headers: { "cache-control": "public, max-age=3600" } });
  }
  supabaseCalls.push(url);
  return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
};

const { default: supabaseHandler } = await import("../api/supabase.js");
const { default: invoiceHandler } = await import("../api/invoice.js");
const { verifyFirebaseIdToken } = await import("../api/_crm-auth.js");
const { checkCrmAccess, CRM_ALLOWED_EMAILS, CRM_ADMIN_VOUCHED_EMAILS } = await import("../shared/crm-access.js");

const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const nowS = () => Math.floor(Date.now() / 1000);
function claimsFor(overrides = {}) {
  return {
    iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: "uid-1", user_id: "uid-1",
    auth_time: nowS() - 30, iat: nowS() - 30, exp: nowS() + 3600,
    email: ALLOWED, email_verified: true, ...overrides,
  };
}
function mint(overrides = {}, { key = google.privateKey, kid = "kid-1", alg = "RS256" } = {}) {
  const head = `${b64({ alg, kid, typ: "JWT" })}.${b64(claimsFor(overrides))}`;
  return `${head}.${sign("RSA-SHA256", Buffer.from(head), key).toString("base64url")}`;
}

async function call(handler, { method = "POST", headers = {}, body, token } = {}) {
  const req = { method, body, headers: { host: "apt.assorted.group", ...headers } };
  if (token) req.headers.authorization = `Bearer ${token}`;
  const res = {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(d) { this.body = d; return this; },
    end() { return this; },
  };
  await handler(req, res);
  return res;
}

// Every `case "x":` in the handler, so a newly added action is covered without editing this file.
const ACTIONS = [...readFileSync(new URL("../api/supabase.js", import.meta.url), "utf8").matchAll(/^\s*case "([a-z_]+)":/gm)].map((m) => m[1]);

before(() => assert.ok(ACTIONS.length >= 50, `expected the full action list, found ${ACTIONS.length}`));
beforeEach(() => { supabaseCalls = []; });

test("every action is rejected without a token, and nothing reaches Supabase", async () => {
  for (const action of ACTIONS) {
    const res = await call(supabaseHandler, { body: { action } });
    assert.equal(res.statusCode, 401, action);
    assert.equal(res.body.success, false, action);
  }
  assert.deepEqual(supabaseCalls, []);
});

test("every action is rejected for a valid token whose email is not on the allowlist", async () => {
  const token = mint({ email: "someone.else@gmail.com" });
  for (const action of ACTIONS) {
    assert.equal((await call(supabaseHandler, { body: { action }, token })).statusCode, 403, action);
  }
  assert.deepEqual(supabaseCalls, []);
});

test("an allowlisted address that is not verified is rejected", async () => {
  for (const email_verified of [false, undefined, "true"]) {
    const res = await call(supabaseHandler, { body: { action: "stores" }, token: mint({ email_verified }) });
    assert.equal(res.statusCode, 403);
  }
  assert.deepEqual(supabaseCalls, []);
});

test("an account an admin vouches for is served without a verified address", async () => {
  for (const email of CRM_ADMIN_VOUCHED_EMAILS) {
    for (const email_verified of [false, undefined, true]) {
      assert.equal((await call(supabaseHandler, { body: { action: "stores" }, token: mint({ email, email_verified }) })).statusCode, 200);
    }
    const forged = mint({ email, email_verified: false }, { key: attacker.privateKey });
    assert.equal((await call(supabaseHandler, { body: { action: "stores" }, token: forged })).statusCode, 401);
  }
});

test("vouching applies only to the listed accounts, which are all on the allowlist", () => {
  for (const email of CRM_ALLOWED_EMAILS) {
    assert.equal(checkCrmAccess({ email, emailVerified: false }).ok, CRM_ADMIN_VOUCHED_EMAILS.includes(email), email);
  }
  for (const email of CRM_ADMIN_VOUCHED_EMAILS) assert.ok(CRM_ALLOWED_EMAILS.includes(email), email);
});

test("a token with no email is rejected", async () => {
  assert.equal((await call(supabaseHandler, { body: { action: "stores" }, token: mint({ email: undefined }) })).statusCode, 403);
});

test("an allowlisted, verified user is served (email match ignores case)", async () => {
  for (const email of [ALLOWED, " Ahsanilyas35@Gmail.com "]) {
    const res = await call(supabaseHandler, { body: { action: "stores" }, token: mint({ email }) });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { success: true, data: [] });
  }
  assert.equal(supabaseCalls.length, 2);
  assert.match(supabaseCalls[0], /^http:\/\/supabase\.test\/rest\/v1\/stores/);
});

test("forged and malformed tokens are rejected", async () => {
  const hs256Head = `${b64({ alg: "HS256", kid: "kid-1" })}.${b64(claimsFor())}`;
  const [h, p, s] = mint().split(".");
  const bad = {
    "not a JWT": "hello",
    "empty segments": "..",
    "signed by another key": mint({}, { key: attacker.privateKey }),
    "unknown key id": mint({}, { key: attacker.privateKey, kid: "kid-evil" }),
    "alg none": `${b64({ alg: "none", kid: "kid-1" })}.${b64(claimsFor())}.`,
    "HS256 keyed with the public key": `${hs256Head}.${createHmac("sha256", pem(google.publicKey)).update(hs256Head).digest("base64url")}`,
    "payload swapped after signing": `${h}.${b64(claimsFor({ email: ALLOWED, sub: "other" }))}.${s}`,
    "signature truncated": `${h}.${p}.${s.slice(0, -8)}`,
    "another Firebase project (aud)": mint({ aud: "other-project" }),
    "another Firebase project (iss)": mint({ iss: "https://securetoken.google.com/other-project" }),
    "a Google account token, not a Firebase one": mint({ iss: "https://accounts.google.com" }),
    "expired": mint({ exp: nowS() - 3600 }),
    "issued in the future": mint({ iat: nowS() + 3600 }),
    "no subject": mint({ sub: "" }),
    "no expiry": mint({ exp: undefined }),
  };
  for (const [name, token] of Object.entries(bad)) {
    const res = await call(supabaseHandler, { body: { action: "stores" }, token });
    assert.equal(res.statusCode, 401, name);
  }
  assert.deepEqual(supabaseCalls, []);
});

test("only the app's own origins may call the API from a browser", async () => {
  const token = mint();
  const from = (origin, extra = {}) => call(supabaseHandler, { body: { action: "stores" }, token, headers: { origin }, ...extra });

  const foreign = await from("https://evil.example");
  assert.equal(foreign.statusCode, 403);
  assert.equal(foreign.headers["access-control-allow-origin"], undefined);

  const listed = await from("https://apt.assortedtrade.com");
  assert.equal(listed.statusCode, 200);
  assert.equal(listed.headers["access-control-allow-origin"], "https://apt.assortedtrade.com");

  // Same host as the request: local dev and Vercel preview deployments.
  const preview = await from("https://aptsystems-git-x.vercel.app", { headers: { origin: "https://aptsystems-git-x.vercel.app", host: "aptsystems-git-x.vercel.app" } });
  assert.equal(preview.statusCode, 200);

  assert.equal((await from("null")).statusCode, 403);
  assert.deepEqual(supabaseCalls.length, 2);
});

test("preflight is answered without a token; other methods are refused", async () => {
  const pre = await call(supabaseHandler, { method: "OPTIONS", headers: { origin: "https://apt.assorted.group" } });
  assert.equal(pre.statusCode, 204);
  assert.match(pre.headers["access-control-allow-headers"], /Authorization/);
  assert.equal((await call(supabaseHandler, { method: "GET", token: mint() })).statusCode, 405);
  assert.deepEqual(supabaseCalls, []);
});

test("/api/invoice applies the same gate", async () => {
  assert.equal((await call(invoiceHandler, { body: { invId: "INV-1" } })).statusCode, 401);
  assert.equal((await call(invoiceHandler, { body: { invId: "INV-1" }, token: mint({ email: "someone.else@gmail.com" }) })).statusCode, 403);
  assert.equal((await call(invoiceHandler, { body: { invId: "INV-1" }, headers: { origin: "https://evil.example" }, token: mint() })).statusCode, 403);
  assert.deepEqual(supabaseCalls, []);
  // An authorised caller gets past the gate and the handler starts reading the invoice.
  await call(invoiceHandler, { body: { invId: "INV-1" }, token: mint() });
  assert.ok(supabaseCalls.some((url) => url.startsWith("http://supabase.test/rest/v1/invoices")));
});

test("without VITE_FIREBASE_PROJECT_ID the API refuses everyone", async () => {
  delete process.env.VITE_FIREBASE_PROJECT_ID;
  try {
    assert.equal((await call(supabaseHandler, { body: { action: "stores" }, token: mint() })).statusCode, 500);
    assert.deepEqual(supabaseCalls, []);
  } finally {
    process.env.VITE_FIREBASE_PROJECT_ID = PROJECT;
  }
});

test("Google's keys are cached, and a rotated key is picked up", async (t) => {
  await verifyFirebaseIdToken(mint(), PROJECT);
  const fetchesBefore = keyFetches;
  await verifyFirebaseIdToken(mint(), PROJECT);
  assert.equal(keyFetches, fetchesBefore, "a cached key must not trigger another fetch");

  // Google starts signing with a new key. An unknown key id is rejected straight away…
  servedKeys = { "kid-2": pem(rotated.publicKey) };
  const fresh = () => mint({}, { key: rotated.privateKey, kid: "kid-2" });
  await assert.rejects(verifyFirebaseIdToken(fresh(), PROJECT), { status: 401 });
  assert.equal(keyFetches, fetchesBefore, "unknown key ids must not refetch more than once a minute");

  // …and accepted once the refetch window has passed. The retired key no longer verifies.
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  t.mock.timers.tick(61_000);
  const claims = await verifyFirebaseIdToken(fresh(), PROJECT);
  assert.equal(claims.email, ALLOWED);
  assert.equal(keyFetches, fetchesBefore + 1);
  await assert.rejects(verifyFirebaseIdToken(mint(), PROJECT), { status: 401 });
});
