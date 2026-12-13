# GTIphoneXTools — Design reference assets

The seven approved screen references are supplied in the companion archive `GTIphoneXTools-design-reference-assets.zip` under `assets/design/`. Keep the source images unchanged when adding them to this repository.

| Asset path | Screen | Visual specification |
|---|---|---|
| `assets/design/01-home.jpg` | Home | Black/navy background, electric-blue neon frame, palm/night-city/sports-car hero, crown, gold VIP card, true 2x2 card grid, info strip, four-item bottom nav. |
| `assets/design/02-vip.jpg` | VIP | Black and gold VIP content, crown/laurel, benefit checklist, active status/date, VIP management action. |
| `assets/design/03-updates.jpg` | Updates | Blue neon update symbol, latest-version state, what's-new checklist, check-updates action, notifications toggle. |
| `assets/design/04-profile.jpg` | Profile | Blue neon avatar with VIP star, three stats, statistics/achievements/history/avatar/logout rows. Use real account data only. |
| `assets/design/05-settings.jpg` | Settings | Blue neon grouped settings: general, keyboard, additional; compact rows and blue switches. Preserve existing settings and behavior. |
| `assets/design/06-tools.jpg` | Tools | Six blue neon rows: Ordinary, Admin, Fam-War, Teleport, Quick Replies, T9 keyboard. Preserve existing destinations/actions. |
| `assets/design/07-keyboard-settings.jpg` | Keyboard settings | Blue keyboard-and-wrench hero, main settings switches, custom buttons, keyboard themes, reset. Preserve native keyboard sync and behavior. |

## Mandatory implementation requirements
- These are screen-by-screen visual references, not full-screen backgrounds. Rebuild the UI using real HTML/CSS and functional controls.
- Match layout, spacing, hierarchy, typography, borders, glow, colors, and icon placement at iPhone viewport sizes.
- Normal screens use black/deep navy with electric blue/cyan. VIP content uses black/gold. Remove leftover purple and red styling.
- Home cards must be a true two-column 2x2 grid. Updates belongs in bottom navigation, not as a fifth home card.
- Preserve app logic, account data, promo-code logic, keyboard synchronization, native iOS keyboard extension, ReplayKit, OCR, and all existing actions.
- Never fabricate profile statistics, VIP dates, update status, or user data.
- Do not hide/remove the iOS status bar unless the app already controls it; screenshots show the system status bar.
- Do not merge to `main` without explicit user approval.

## Current asset status
This document defines the canonical paths and requirements. The binary JPEGs are packaged in the companion archive and still need to be committed under `assets/design/`; do not claim they are already present in the repository until verified.
