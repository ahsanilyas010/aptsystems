# APT CRM — Vite + React

**Assorted Produce Traders — Distribution Management System**

A full-featured CRM built with Vite + React 18, backed by a Google Apps Script Web App and Firebase Authentication.

## Features

- 🔐 **Google Sign-In** via Firebase Auth (allowlist-gated)
- 📊 **Live Dashboard** — KPIs, P&L snapshot, AR alerts
- 🧾 **Invoices** — create, view, mark paid, void, generate PDF
- 👥 **Customers & Vendors** — full ledger views
- 🛒 **Purchases & Expenses** — procurement tracking
- 📦 **Inventory** — stock levels & low-stock alerts
- 📈 **P&L, AR/AP, Reports** — financial analytics

## Project Structure

```
aptsystems/
├── index.html
├── package.json
├── vite.config.js
├── .env.example        ← template for env vars
├── .gitignore
└── src/
    ├── main.jsx
    ├── App.jsx
    ├── index.css
    └── APT_CRM_v3.1.jsx   ← main CRM component
```

## Local Development

1. Clone the repo
2. Copy `.env.example` → `.env.local` and fill in your values
3. Install & run:
   ```bash
   npm install
   npm run dev
   ```

---

## Deployment (Vercel + GAS + Firebase)

### 1 — Vercel Environment Variables

In your Vercel project dashboard → **Settings → Environment Variables**, add:

| Variable | Value |
|---|---|
| `VITE_GAS_URL` | Your GAS Web App URL (`https://script.google.com/macros/s/.../exec`) |
| `VITE_API_KEY` | Your GAS secret API key |
| `VITE_FIREBASE_API_KEY` | From Firebase project settings |
| `VITE_FIREBASE_AUTH_DOMAIN` | e.g. `your-project.firebaseapp.com` |
| `VITE_FIREBASE_PROJECT_ID` | e.g. `your-project-id` |

### 2 — Vercel Build Settings

| Setting | Value |
|---|---|
| Framework | Vite (auto-detected) |
| Build Command | `npm run build` |
| Output Directory | `dist` |
| Install Command | `npm install` |

### 3 — Firebase Authorized Domains

In [Firebase Console](https://console.firebase.google.com) → **Authentication → Settings → Authorized domains**, add:

- `your-app.vercel.app` (your Vercel deployment URL)
- Any custom domain if applicable

### 4 — Allowed Emails

The CRM restricts access to specific accounts. Adding a team member takes two steps. Doing only
the first lets Firebase accept the sign-in, but the CRM still shows "Access Denied":

1. Firebase Console → **Authentication → Users → Add user** (skip this if they will use
   "Continue with Google").
2. Add their email to `CRM_ALLOWED_EMAILS` in `shared/crm-access.js`, then redeploy:

```js
export const CRM_ALLOWED_EMAILS = Object.freeze([
  "ahsanilyas35@gmail.com",
  "tahafayyazlp@gmail.com",
  // add more team members here
]);
```

That one list is used by the sign-in screen and by the API (`/api/supabase`, `/api/invoice`),
which verifies the caller's Firebase ID token on every request, so it cannot be bypassed by
calling the API directly. It is the only list: the old Firestore `crm_config/allowed_emails`
document is no longer read.

The email address must be verified. "Continue with Google" always is. An account added with
**Add user** (email + password) is not, so on first sign-in the CRM shows a "Verify your email"
screen: the person either presses "Continue with Google" or has a verification link emailed
and clicks it. This is a one-time step per account.

To let an account you created in Firebase skip that step, also add its email to
`CRM_ADMIN_VOUCHED_EMAILS` in the same file. Do this only after the Firebase account exists.

### 5 — GAS Backend Updates

After any changes to `APT_GAS_API_v2.gs`:
1. Apps Script → **Deploy → Manage Deployments**
2. Edit → **New version** → Deploy
3. The Web App URL stays the same — no Vercel redeployment needed.

### 6 — Triggering a Vercel Redeploy

```bash
git add .
git commit -m "Update: description"
git push
```
Vercel auto-deploys within ~30 seconds of a push to `main`.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Unauthorized` error | Check `VITE_API_KEY` matches GAS script exactly |
| CORS error | Re-deploy GAS as "Anyone can access" |
| Firebase popup blocked | Allow popups in browser; check Authorized Domains |
| Data stale | Click **↻ Sync** in the CRM or wait for auto-refresh |

## Kamai OS

Kamai OS is the multi-tenant distribution platform (distributors, stores, lenders, brands, riders) built into this same Vite app alongside the legacy CRM. Full specification: [`docs/KAMAI_OS_PLAN.md`](docs/KAMAI_OS_PLAN.md).

| Path | What |
| --- | --- |
| `/` | Legacy CRM (`src/APT_CRM_v3.1.jsx`, lazily loaded, Firebase auth) |
| `/os`, `/distributor`, `/store`, `/lender`, `/brand`, `/delivery`, `/auth` | Kamai surfaces (`src/kamai/<surface>/`) |
| `src/kamai/` | Kamai code: `lib/` (supabase, auth, api, format, money, i18n, geo, csv), `ui/` (component kit), `styles/kamai.css` (Tailwind v4, no preflight) |
| `src/router.tsx` | React Router v7 route tree |
| `supabase/migrations/` | `kamai_*` objects only; existing tables of the shared project are never altered |

Route/module conventions are in [`src/kamai/README.md`](src/kamai/README.md). Run `npm run check` (typecheck + build) before committing.
