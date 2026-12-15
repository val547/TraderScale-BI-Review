# TraderScale BI Review

Private TraderScale business-intelligence application.

The private published UI now loads live Account Analytics and Payouts through a
server-side, read-only BigQuery adapter at `/api/bi/snapshot`. The Google service
account is stored only as a Sites runtime secret. Other screens retain their
embedded demonstration data until their aggregate production contracts are
completed, and the interface labels this state as `LIVE · PARTIAL`.

## Production data

- BigQuery project: `trader-scale-486213`
- Location: `europe-west3`
- Commerce reporting timezone: `UTC`
- Business timezone: `Europe/London`

See [docs/data-connection.md](docs/data-connection.md) for the screen mapping,
API contract, deployment requirements and safety rules.

## Files

- `public/dashboard/index.html` — portable BI application embedded by the Site.
- `public/dashboard/production-connector.js` — production snapshot loader with demo fallback.
- `public/dashboard/data/connection-manifest.json` — machine-readable source mapping.
- `app/api/bi/snapshot/route.ts` — authenticated server-side BigQuery snapshot API.
- `sql/` — read-only GoogleSQL query templates for the first production screens.

## Railway

Railway uses `Dockerfile.railway` and `railway.toml`. Configure these production
variables in the Railway service:

- `GOOGLE_SERVICE_ACCOUNT_JSON` — secret JSON for the read-only warehouse account.
- `BI_ACCESS_EMAIL` — administrator email used on the login page.
- `BI_ACCESS_PASSWORD` — private dashboard password, at least 16 characters.
- `GOOGLE_OAUTH_CLIENT_ID` — Google OAuth web client ID.
- `GOOGLE_OAUTH_CLIENT_SECRET` — Google OAuth web client secret.
- `APP_BASE_URL` — public origin, currently `https://traderscale-bi-review-production.up.railway.app`.
- `BI_ALLOWED_GOOGLE_EMAILS` — comma-separated exact work emails allowed through Google; `BI_ACCESS_EMAIL` is always allowed.
- `TELEGRAM_BOT_TOKEN` — secret token issued by BotFather for `@traderscale_feedback_bot`.
- `TELEGRAM_CHAT_ID` — private Telegram group ID that receives feedback reports.
- `FEEDBACK_PROJECT_NAME` — report label, normally `TraderScale BI Review`.

The Google OAuth client must allow this redirect URI:
`https://traderscale-bi-review-production.up.railway.app/auth/google/callback`.

The public health check is `/health`; all dashboard files and the BI snapshot API
are protected by an HttpOnly session cookie.

### Creator Partners

Mount a persistent Railway volume on the BI service before enabling the creator
registry. The server stores `creator-partners.sqlite` under Railway's
`RAILWAY_VOLUME_MOUNT_PATH`. To place it elsewhere on the same persistent
volume, set `BI_CREATOR_PARTNERS_DB_PATH` to the absolute database path.

The BI administrator (`BI_ACCESS_EMAIL`) can manage creators after signing in
again. To enable other existing BI Google users, configure their exact work
emails in `BI_CREATOR_ADMIN_EMAILS` as a comma-separated list. The general BI
login allowlist still applies.

Export the Google Sheet as CSV or TSV and use **Affiliates → Creator Partners →
Import CSV or TSV**. Import uses the worksheet headers, including
`post_title` as the coupon code. Blank imports preserve saved values.
Registrations apply to matching historical orders. Editing a code retains
its previous assignments, and archiving stops attribution of new checkouts
while preserving history. Orders with conflicting warehouse attribution
require a verified warehouse affiliate link before they can be attributed
to the creator. The registry does not publish coupons to checkout systems.

## Feedback delivery

Opening **Review feedback** captures the visible dashboard before the dialog is
shown. Saved notes can then be sent to Jane with the screenshot, project name,
page URL and hidden browser context. The Telegram token is used only by the
Railway server and is never included in the dashboard HTML or browser response.

