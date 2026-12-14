// Shared gate for the CRM's serverless functions (/api/supabase, /api/invoice).
//
// These functions act with the Supabase service role key, so the caller must prove who they are
// on every request: a Firebase ID token for this project, for a verified address on the CRM
// allowlist (shared/crm-access.js, the same list the browser uses). The browser's sign-in screen
// is a convenience; this is the check that counts.
//
// The leading underscore keeps Vercel from exposing this file as an endpoint.
import { createPublicKey, verify as verifySignature } from "node:crypto";
import { checkCrmAccess } from "../shared/crm-access.js";

// Browsers on other sites may not call these functions. Same-host requests (including Vercel
// preview deployments and local `npm run dev`) are always allowed.
export const ALLOWED_ORIGINS = [
  "https://apt.assorted.group",
  "https://apt.assortedtrade.com",
  "https://aptsystems.vercel.app",
];

// Public keys that sign Firebase ID tokens: { "<kid>": "<X.509 certificate PEM>" }.
const GOOGLE_CERTS_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
const CLOCK_SKEW_SECONDS = 60;
const UNKNOWN_KID_REFETCH_MS = 60_000;

class AuthError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const invalidToken = () => new AuthError(401, "Invalid sign-in token. Please sign in again.");

let keyCache = { keys: new Map(), expiresAt: 0, fetchedAt: 0 };
let keyFetch = null;

async function fetchSigningKeys() {
  const r = await fetch(GOOGLE_CERTS_URL);
  if (!r.ok) throw new Error(`Google public key endpoint returned ${r.status}`);
  const certs = await r.json();
  const keys = new Map(Object.entries(certs).map(([kid, pem]) => [kid, createPublicKey(pem)]));
  if (!keys.size) throw new Error("Google public key endpoint returned no keys");
  // Google states how long the keys may be cached in Cache-Control: max-age.
  const maxAge = Number(/max-age=(\d+)/.exec(r.headers.get("cache-control") || "")?.[1]) || 3600;
  keyCache = { keys, expiresAt: Date.now() + maxAge * 1000, fetchedAt: Date.now() };
}

async function getSigningKey(kid) {
  const expired = Date.now() >= keyCache.expiresAt;
  // A key id we have not seen usually means Google rotated its keys. Refetch for that, but at most
  // once a minute, so a flood of junk tokens cannot turn every request into a call to Google.
  const rotated = !keyCache.keys.has(kid) && Date.now() - keyCache.fetchedAt > UNKNOWN_KID_REFETCH_MS;
  if (expired || rotated) {
    keyFetch ??= fetchSigningKeys().finally(() => { keyFetch = null; });
    try {
      await keyFetch;
    } catch (e) {
      // Keep serving from keys we already hold if Google is briefly unreachable.
      if (!keyCache.keys.size) throw new AuthError(503, "Could not verify sign-in right now. Please retry.");
      console.error("[crm-auth] key refresh failed, using cached keys:", e?.message || e);
    }
  }
  return keyCache.keys.get(kid) || null;
}

const decodeSegment = (segment) => JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
const isTime = (v) => typeof v === "number" && Number.isFinite(v);

// Verifies a Firebase ID token as Firebase specifies for third-party JWT libraries: RS256 signed by
// one of Google's securetoken keys, issued for this project, not expired. Returns the claims, or
// throws an AuthError (401, or 503 if Google's keys cannot be fetched).
export async function verifyFirebaseIdToken(token, projectId) {
  const parts = typeof token === "string" ? token.split(".") : [];
  if (parts.length !== 3) throw invalidToken();
  let header, claims;
  try { header = decodeSegment(parts[0]); claims = decodeSegment(parts[1]); } catch { throw invalidToken(); }
  if (!header || !claims || typeof claims !== "object") throw invalidToken();

  // Only RS256 is accepted, whatever the token claims, so "alg: none" or HMAC tokens never verify.
  if (header.alg !== "RS256" || typeof header.kid !== "string") throw invalidToken();
  const key = await getSigningKey(header.kid);
  if (!key) throw invalidToken();
  const signed = Buffer.from(`${parts[0]}.${parts[1]}`);
  if (!verifySignature("RSA-SHA256", signed, key, Buffer.from(parts[2], "base64url"))) throw invalidToken();

  const now = Math.floor(Date.now() / 1000);
  if (claims.aud !== projectId) throw invalidToken();
  if (claims.iss !== `https://securetoken.google.com/${projectId}`) throw invalidToken();
  if (typeof claims.sub !== "string" || !claims.sub) throw invalidToken();
  if (!isTime(claims.iat) || claims.iat > now + CLOCK_SKEW_SECONDS) throw invalidToken();
  if (!isTime(claims.auth_time) || claims.auth_time > now + CLOCK_SKEW_SECONDS) throw invalidToken();
  if (!isTime(claims.exp)) throw invalidToken();
  if (claims.exp <= now - CLOCK_SKEW_SECONDS) throw new AuthError(401, "Sign-in expired. Please sign in again.");
  return claims;
}

function deny(res, status, error) {
  res.status(status).json({ success: false, error });
  return null;
}

// Call first in a handler. Resolves to the caller ({ uid, email }) when the request may proceed.
// Otherwise the response has already been sent (preflight, 401, 403, 405, 5xx) and it resolves to
// null, so the handler must return without doing anything:
//
//   const caller = await authorizeCrmRequest(req, res);
//   if (!caller) return;
export async function authorizeCrmRequest(req, res, { methods = ["POST"] } = {}) {
  const origin = req.headers.origin;
  if (origin) {
    let sameHost = false;
    try { sameHost = !!req.headers.host && new URL(origin).host === req.headers.host; } catch { /* malformed Origin */ }
    if (!sameHost && !ALLOWED_ORIGINS.includes(origin)) return deny(res, 403, "Origin not allowed");
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", [...methods, "OPTIONS"].join(", "));
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Access-Control-Max-Age", "86400");
  }
  if (req.method === "OPTIONS") { res.status(204).end(); return null; }
  if (!methods.includes(req.method)) return deny(res, 405, "Method not allowed");

  // The same project the browser signs in to. Without it no token can be checked: refuse everything.
  const projectId = process.env.VITE_FIREBASE_PROJECT_ID;
  if (!projectId) return deny(res, 500, "Server is not configured: VITE_FIREBASE_PROJECT_ID is missing");

  const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || "");
  if (!bearer) return deny(res, 401, "Sign in required");

  let claims;
  try {
    claims = await verifyFirebaseIdToken(bearer[1].trim(), projectId);
  } catch (e) {
    if (e instanceof AuthError) return deny(res, e.status, e.message);
    console.error("[crm-auth]", e);
    return deny(res, 500, "Could not verify sign-in");
  }

  const access = checkCrmAccess({ email: claims.email, emailVerified: claims.email_verified });
  if (!access.ok) {
    return deny(res, 403, access.reason === "email_unverified"
      ? "Your email address is not verified. Sign in with Google, or verify your email, then try again."
      : "This account is not authorised to use the CRM.");
  }
  return { uid: claims.sub, email: claims.email };
}
