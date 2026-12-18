# GTIphoneXTools Update System — setup

## Discord bot environment

Configure these variables in the Railway service that runs `bot/index.js`:

- `GITHUB_REPOSITORY=tengiskhaloyan4-dev/GTIphoneXTools`
- `GITHUB_TOKEN=<GitHub token>`

The GitHub token must be allowed to read repository contents and releases and to dispatch GitHub Actions workflows (Actions: write; Contents: read). The build workflow itself uses the repository's `GITHUB_TOKEN` with `contents: write` to publish the IPA release and its update manifest.

Keep `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_ID`, and `BOT_OWNER_ID` configured as before. Only the configured bot owner can run `/update`.

## Release flow

1. The owner runs `/update` in Discord.
2. The bot compares `main` with the latest published release tag. On the first release, it uses recent commits on `main`.
3. The bot sends the commit subjects as a draft changelog to the `build-ipa.yml` workflow.
4. GitHub Actions builds and verifies the unsigned IPA.
5. On `main`, the workflow publishes `GTIphoneXTools.ipa` and `update-manifest.json` as assets of the same GitHub Release.
6. The existing bot release watcher detects the release and places it in the existing approval queue. The creator/reviewer can inspect the notes before the news post is published.

## Important

- Commit subjects are only a draft changelog. They do not prove that a user-facing feature was added; review the text before publication.
- The IPA produced by this workflow is unsigned and must be signed for the target device before installation.
- The app now checks GitHub Releases automatically when opened and while it remains active, then shows an update panel when the published manifest has a higher build number. The panel displays release notes, downloads the IPA with a progress indicator when the iOS WebView permits streaming, verifies its SHA-256, accepts a manually selected IPA with the same hash check, and offers the documented a-Shell/BariStore handoff.
- iOS may block cross-origin streaming or file sharing in some WebView configurations. The client includes a direct-download fallback; the BariStore handoff must still be tested on the actual iPhone with a-Shell and BariStore installed.
- Web/command/quick-reply OTA replacement is not part of this phase; the manifest currently marks releases as requiring IPA.
