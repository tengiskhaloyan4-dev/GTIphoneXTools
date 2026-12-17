# GTIphoneXTools — seven-screen reference implementation

The authoritative visual references are the seven JPG files in `assets/design/`. This document maps each file to the existing interactive screen.

| Reference | Screen | Required implementation |
|---|---|---|
| `assets/design/01-home.jpg` | Home | GTIphoneXTools branding, online state, VIP/settings actions, night-city hero, keyboard tools card, profile/settings cards, info strip and bottom navigation |
| `assets/design/02-vip.jpg` | VIP | Black/gold premium treatment, crown, real VIP entitlement/expiry, benefits and promo activation |
| `assets/design/03-updates.jpg` | Updates | Real version/changelog, update check and notification preferences |
| `assets/design/04-profile.jpg` | Profile | Real avatar, nickname, player ID, role/VIP state and account actions |
| `assets/design/05-settings.jpg` | Settings | Existing settings, keyboard settings, tracker, sync, keyboard height and admin level |
| `assets/design/06-tools.jpg` | Tools | Existing commands, Admin, Fam-War, Teleport, quick replies and T9 |
| `assets/design/07-keyboard-settings.jpg` | Keyboard settings | Existing keyboard options, custom button creation/edit/delete, category, order and sync |

## Visual system
- Deep black/navy surfaces with saturated electric blue and cyan neon frames.
- Glossy raised 3D controls with clear highlights, shadows and readable contrast.
- Gold is reserved for VIP.
- Do not simulate the iOS status bar inside the app; iOS owns the real status bar.
- Preserve the existing bottom navigation and safe-area behavior.
- Match the reference layouts, spacing, hierarchy and visual details at iPhone widths.

## Non-negotiable behavior
Keep all existing event handlers, routes, account/authentication, server requests, VIP/promo logic, update flow, tracker/ReplayKit/OCR, keyboard App Group synchronization, native keyboard extension and T9 behavior. Do not replace live account data with screenshot sample values. Do not change Swift keyboard or tracker code as part of visual-only changes.

## Acceptance checks
1. All seven files resolve from `assets/design/` with the exact JPG filenames above.
2. Each corresponding app screen remains a real interactive screen, not a screenshot background.
3. No fake time/battery/network indicators are rendered inside the app.
4. Test navigation and existing actions on all seven screens at iPhone viewport widths.
5. Run the IPA workflow. A successful CI build is not a substitute for testing on a physical iPhone.
