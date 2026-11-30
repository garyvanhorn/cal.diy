# CronSlot: Railway → Vercel + Neon

## Outcome (2026-11-30)

- Railway stopped CronSlot's services around 3 PM ET (past-due bill), before the planned evening cutover. Gary said "go live now", so cutover ran ~3:05 PM ET with the data dumped at ~2:20 PM ET (all 103 tables matched row for row). The Railway database was already down, so no final re-sync was possible.
- Live on Vercel project `cronslot` (team GVX Digital). Cloudflare CNAMEs `app.cronslot.com` and `cal.gvxdigital.com` → `cname.vercel-dns.com` (DNS only). Previous targets for rollback: `7wjikn9g.up.railway.app` / `jm7s4f1l.up.railway.app` (useless while Railway is stopped).
- Database: Neon `cronslot-db` (Vercel Marketplace, free plan, Postgres 18, us-east-1).
- Fresh: database credentials, `NEXTAUTH_SECRET`, `CALENDSO_ENCRYPTION_KEY` (2FA fields re-encrypted with `scripts/reencrypt-secrets.mjs`), `CRON_API_KEY`/`CRON_SECRET`.
- **Not yet fresh:** `RESEND_API_KEY`, the Google client secret in `GOOGLE_API_CREDENTIALS`, `MS_GRAPH_CLIENT_SECRET`, `STRIPE_PRIVATE_KEY`, `STRIPE_WEBHOOK_SECRET` were copied from Railway so the site could come back immediately. Rotate them next.
- Where secrets live: Vercel project env (Production, Preview), Cloudflare Worker `cronslot-cron` secret `CRON_KEY`, GitHub Actions secret `CRONSLOT_CRON_KEY`. GitHub variable `RAILWAY_DEPLOY_FROM_GHCR=false`.
- Deploys: no Git integration yet. Deploy by running `vercel deploy --prod` from a clean `git archive` of `main` with `.vercel/project.json`; builds run on Vercel. The team enforces sensitive env vars, so `vercel build` on a laptop can't read them. The build is near the 8 GB limit, so the project build command sets `NODE_OPTIONS=--max-old-space-size=6144`.
- Migrations no longer run on boot. Before a deploy that adds migrations, run `prisma migrate deploy` with `DATABASE_DIRECT_URL` pointing at Neon.

Started 2026-11-30. Why: Railway's November 2026 security incident. On Nov 19 Gary chose to leave Railway instead of rotating keys again. CronSlot (app.cronslot.com) is the last live app there. Nothing on Railway is deleted until the hub session says so (after this move and the Argus RI move are both verified).

Names only in this file. No secret values, ever.

## 1. What runs on Railway today (inventory 2026-11-30)

Project `cal-diy` (`0b82fdef-…`), environment `production`, region `sfo`. No project webhooks, no buckets, no Railway crons, no TCP proxies.

| Railway piece | What it is | Moves to |
|---|---|---|
| `web` service | Image `ghcr.io/garyvanhorn/cal.diy:main` (built by `.github/workflows/build-image.yml`), healthcheck `/api/version`. Start script `scripts/start.sh` runs `prisma migrate deploy` + `seed-app-store.ts` on every boot | Vercel project `cronslot` (team GVX Digital, Pro), root `apps/web`, Next.js build. Migrations run as a separate step before each production deploy (see §4) |
| `Postgres` service | `postgres-ssl:18`, 5 GB volume, private network only | Neon project `cronslot` (Postgres 17 or 18, US East), pooled URL for the app, direct URL for migrations |
| Domains | `app.cronslot.com`, `cal.gvxdigital.com`, `web-production-6cc02a.up.railway.app` | Both custom domains on the Vercel project; DNS at Cloudflare (Gary OKs the change) |
| Timer | Cloudflare Worker `~/Code/cronslot-cron` calls `https://app.cronslot.com/api/...` every 5 min + daily | Unchanged (same URL). Only its `CRON_KEY` secret changes. `apps/web/vercel.json` upstream crons are emptied so the Worker stays the only timer |
| GitHub deploy step | `build-image.yml` → `railway redeploy` when `RAILWAY_DEPLOY_FROM_GHCR=true` | Set `RAILWAY_DEPLOY_FROM_GHCR=false` at cutover; later remove the step and the `RAILWAY_TOKEN` secret |

## 2. Environment variables (`web`) and what each becomes

"New" = a fresh value generated for Vercel, never the Railway one.

| Variable | Plan |
|---|---|
| `DATABASE_URL`, `DATABASE_DIRECT_URL` | New: Neon pooled / direct URLs |
| `DATABASE_HOST` | Drop (only used by `start.sh` wait-for-it) |
| `NEXTAUTH_SECRET` | New. Signs everyone out once (only Gary today) |
| `NEXTAUTH_URL`, `NEXT_PUBLIC_WEBAPP_URL` | Same address `https://app.cronslot.com` (preview uses its own URL) |
| `CALENDSO_ENCRYPTION_KEY` | New, **only with re-encryption** (§3). Until that script passes on the Neon copy, the old key stays |
| `CRON_API_KEY`, `CRON_SECRET` | New. Also update Worker secret `CRON_KEY` and GitHub secret `CRONSLOT_CRON_KEY` |
| `RESEND_API_KEY` | New Resend key `cronslot-vercel-2026-11`; revoke the Railway one after cutover |
| `EMAIL_FROM`, `EMAIL_FROM_NAME` | Same |
| `GOOGLE_API_CREDENTIALS` | Same OAuth client (Google verification is tied to it), **new client secret**. Add the Vercel preview redirect URI only if testing on preview needs it |
| `MS_GRAPH_CLIENT_ID` | Same |
| `MS_GRAPH_CLIENT_SECRET` | New Azure secret; delete the Railway one after cutover (calendar reminder: renewal date changes) |
| `STRIPE_PRIVATE_KEY`, `STRIPE_WEBHOOK_SECRET` | Roll the live secret key and the live webhook signing secret in the CronSlot Stripe account. The same keys are also saved in the admin form (App keys in the DB): update both |
| `NEXT_PUBLIC_STRIPE_PUBLIC_KEY` | Public; same unless the key pair is rolled |
| `NEXT_PUBLIC_*` (license, signup off, terms, privacy), `CALCOM_TELEMETRY_DISABLED` | Same values, set as Vercel env vars (Vercel builds see them, no Dockerfile ARG needed) |
| `HOSTNAME`, `PORT`, `NODE_ENV` | Drop (Docker-only) |

Where each new value lives after the move: Vercel project env (Production / Preview), Cloudflare Worker secret, GitHub Actions secret. Recorded in HANDOFF.md, names only.

## 3. `CALENDSO_ENCRYPTION_KEY` rotation

The key encrypts the admin's 2FA secret and backup codes, CalDAV/Apple/ICS/Exchange credentials, and signs some emailed links. A script (`scripts/reencrypt-secrets.ts`, to be written) runs against the Neon copy only: decrypt every encrypted field with the old key, re-encrypt with the new key, then decrypt again with the new key to prove it. Railway keeps the untouched original, so a failure costs nothing. If any row fails, keep the old key for now and note it. Links already sitting in inboxes (signed with the old key) stop working; acceptable.

Stored OAuth tokens (Google and Microsoft refresh tokens in `Credential`) were in the Railway database. After cutover, Gary reconnects Google Calendar and Outlook once so the tokens are fresh.

## 4. Things that break or log people out, and the fix

- **Sign-out:** new `NEXTAUTH_SECRET` logs everyone out. Expected.
- **Google / Microsoft OAuth redirects** use `https://app.cronslot.com/api/integrations/.../callback`. The address doesn't change, so production needs nothing new. For preview tests, use a preview with a stable alias, or test calendars only after cutover.
- **Stripe webhook** points at `https://app.cronslot.com/api/integrations/stripepayment/webhook`. Same URL; only its signing secret is rolled, on both sides at once.
- **gvx-seo lead follow-ups** (`GVX_CRONSLOT_WEBHOOK_SECRET`): that secret lives in a CronSlot webhook row (DB) and in gvx-seo, not on Railway. The row comes across with the data. gvx-seo's follow-ups are still a draft PR there, so nothing changes now.
- **Migrations:** Railway ran them on every boot. On Vercel, run `prisma migrate deploy` against the Neon direct URL before each production deploy (build step in CI, or by hand). `seed-app-store.ts` only matters when new apps are added.
- **Builds:** the app is large. Preview is built on this Mac (`vercel build` + `vercel deploy --prebuilt`) to stay clear of Vercel build limits. Long-term CI: GitHub Actions runs `vercel build` / `vercel deploy --prebuilt` (needs a team-owned `VERCEL_TOKEN` secret) or Vercel's Git integration; decided after the preview works.
- **Writes during cutover:** bookings made on Railway after the final dump would be lost. Cutover at a quiet hour (late evening ET), check there are no new rows after the dump, flip DNS, then switch Railway `web` off from the deploy pipeline (not deleted).

## 5. Order

1. This plan. ✔
2. Neon: create project, `pg_dump` from Railway (`railway ssh` into the Postgres service, so no public proxy and no password in any log), restore, compare row counts table by table.
3. Vercel: project, env vars (via `vercel env add`), re-encryption on Neon copy, preview deploy; test sign-in, booking, calendar sync, Stripe and webhook.
4. Cutover (late evening ET): final dump/restore, row-count check, Gary OKs DNS, point `app.cronslot.com` + `cal.gvxdigital.com` to Vercel, verify live, set `RAILWAY_DEPLOY_FROM_GHCR=false`, revoke old third-party keys.
5. Hub deletes Railway later.
