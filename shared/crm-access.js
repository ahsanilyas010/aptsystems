// Who may use the APT CRM.
//
// This is the ONLY allowlist. It is imported by the browser (src/APT_CRM_v3.1.jsx) to pick the
// screen to show, and by the API (api/_crm-auth.js) to decide whether a request is served, so the
// two cannot disagree. To add or remove a team member, edit CRM_ALLOWED_EMAILS and redeploy.
//
// This file ships in the browser bundle: never put secrets in it.

export const CRM_ALLOWED_EMAILS = Object.freeze([
  "ahsanilyas35@gmail.com",
  "tahafayyazlp@gmail.com",
  "mamoonaasim01@gmail.com",
  "raheeelaa.03@gmail.com",
  "rehmanismail920@gmail.com",
  "hameedj708@gmail.com",
]);

// Accounts an admin created in the Firebase console and vouches for: they may sign in without
// Firebase's email verification. Must also be on the list above.
// Only add an address whose Firebase account ALREADY EXISTS. Firebase allows one account per address,
// so nobody else can register it. Remove the address here before deleting its Firebase account.
export const CRM_ADMIN_VOUCHED_EMAILS = Object.freeze([
  "hameedj708@gmail.com",
]);

const normalizeEmail = (email) => (typeof email === "string" ? email.trim().toLowerCase() : "");
const ALLOWED = new Set(CRM_ALLOWED_EMAILS.map(normalizeEmail));
const VOUCHED = new Set(CRM_ADMIN_VOUCHED_EMAILS.map(normalizeEmail));

export function isCrmEmailAllowed(email) {
  const e = normalizeEmail(email);
  return e !== "" && ALLOWED.has(e);
}

// The single access decision, used on both sides. Pass the Firebase user's `email` and
// `emailVerified` in the browser, and the ID token's `email` and `email_verified` claims on the server.
//
// The address must be verified, unless an admin vouches for the account (see above). Firebase lets
// anyone create a password account under any address that has no account yet, so an unverified address
// says nothing about who is signing in. Google sign-in always yields a verified address.
export function checkCrmAccess({ email, emailVerified }) {
  if (!isCrmEmailAllowed(email)) return { ok: false, reason: "not_allowed" };
  if (emailVerified !== true && !VOUCHED.has(normalizeEmail(email))) return { ok: false, reason: "email_unverified" };
  return { ok: true };
}
