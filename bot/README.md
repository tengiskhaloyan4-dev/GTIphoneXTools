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
