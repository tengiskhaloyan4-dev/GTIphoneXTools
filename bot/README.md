# GTIphoneXTools Discord approval bot

## Features
- `/menu` opens the control panel.
- Owner-only settings let the owner select one news channel and up to 10 reviewer roles.
- "Подача обновления" opens a form for title, change notes, version/build and an optional HTTPS IPA link.
- The submitted preview appears in the configured channel with Одобрить / Отказать buttons.
- Only the owner (ID configured by `BOT_OWNER_ID`) and members with at least one selected reviewer role can process a submission.
- Approval turns the preview into the public announcement and mentions `@everyone`; rejection marks it rejected without publishing it as an announcement.
- Settings and pending submissions are stored in JSON files under `BOT_DATA_DIR`.

## Required environment variables
- `DISCORD_BOT_TOKEN`: bot token (keep private; never commit it).
- `DISCORD_CLIENT_ID`: Application ID from Discord Developer Portal → General Information.
- `BOT_OWNER_ID`: Discord user ID of the owner (defaults to the project owner's configured ID).
- `BOT_DATA_DIR`: directory on a persistent disk/volume, recommended for hosted deployments.

## Run locally or on a Node.js host
1. Install Node.js 20 or newer.
2. In this directory run `npm install`.
3. Set the environment variables above in the host's secret/environment settings.
4. Start with `npm start`.

Invite the bot to your server with the `bot` and `applications.commands` scopes. Grant it View Channels, Send Messages, Embed Links and Read Message History in the selected channel. It needs no Administrator permission.

## Important deployment note
The bot must run continuously on a Node.js hosting service. GitHub Actions is used for building the iOS app and is not a permanent bot host. Configure a persistent disk/volume for `BOT_DATA_DIR`, otherwise settings and pending submissions may be lost when the host replaces its filesystem.

## Current submission flow
Submissions are created from the Discord menu form. The IPA is currently represented by an optional HTTPS download link. Automatic handoff of the IPA produced by GitHub Actions is a separate integration step and is not enabled by this bot code yet.


## Account / VIP API (first backend milestone)

The Discord release-approval bot also starts a small HTTP API on Railway's `PORT`:
- `GET /api/health` — API health.
- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/me`, `POST /api/auth/change-password`.
- `POST /api/recovery/request` (game nickname + account ID), `POST /api/recovery/reset` (one-time reset token + new password).
- `POST /api/promos/redeem`; creator-only promo creation/list/disable routes under `/api/creator/promos`.
- Creator-only player listing, nickname edits, VIP grants/removal, recovery review, audit log and failed-login history.
- Creator-only announcement publishing and VIP-button configuration; `GET /api/announcements` and `GET /api/vip/buttons` for signed-in users.
- `GET /api/developer/status` for developer/creator technical status.

Required additional Railway variables:
- `AUTH_SESSION_SECRET`: at least 32 random characters.
- `CREATOR_LOGIN` / `CREATOR_PASSWORD`: new unique creator credentials.
- `DEVELOPER_LOGIN` / `DEVELOPER_PASSWORD`: new unique developer credentials.
- `APP_ORIGIN`: the exact public app origin when known (CORS origin).
- `APP_VERSION`: optional display version.

All passwords are stored as salted scrypt hashes. Session tokens are HMAC-signed and expire after 14 days. Account and promo data are persisted under `BOT_DATA_DIR`. The API refuses requests until `AUTH_SESSION_SECRET` is configured. Do not reuse credentials that were previously posted in chat.

**Important:** this is backend groundwork, not a finished production release. The iOS client still needs to be connected to the public API URL, and the login/registration, creator and developer screens need their client-side workflows. Game nickname existence cannot be verified automatically until the game/platform and a trusted lookup API are identified. The developer status endpoint currently reports basic process/version information, not GitHub Actions logs or full server diagnostics.

## Update system
- `/update` (owner only): compares the last release with `main`, dispatches `build-ipa.yml`, shows live status + Actions link, then queues the new release.
- The poller (every 90 s) queues any new release that has an IPA into `/menu → Заявки на обновления от бота`; nothing is published until a reviewer approves. A release is published at most once.
- Env: `GITHUB_TOKEN` (fine-grained, repo `tengiskhaloyan4-dev/GTIphoneXTools`: Actions RW, Contents RW), `GITHUB_REPOSITORY` (optional; the old `bkiki7784-ux/Tools` is ignored).
- Workflow changes (version stamp, release notes, `update-manifest.json`) are in `docs/workflows-update.patch`: apply with `git apply` and push yourself (GitHub blocks app pushes to `.github/workflows`). Tests: `node bot/test-updates.js`, `node scripts/test-updates.js`.
