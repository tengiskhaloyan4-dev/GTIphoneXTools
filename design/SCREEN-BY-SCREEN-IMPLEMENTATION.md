# GTIphoneXTools — reference redesign implementation

This document is the implementation contract for the seven supplied visual references.

## Visual system
- Background: near-black navy (#020817), with restrained deep-blue radial lighting.
- Primary accent: electric blue / cyan (#087CFF / #19DCFF), luminous borders and restrained glow.
- VIP accent only: saturated gold (#FFD43B), black/gold card and VIP state.
- Cards: glossy dark-blue gradients, rounded corners, visible depth, high-contrast white text.
- No simulated iOS status bar inside app content. The native iOS status bar remains owned by iOS.
- Bottom navigation: Home, VIP, Updates, Profile; selected item uses cyan, VIP uses gold.

## Screen mapping
| Asset | Screen | Required content |
|---|---|---|
| `01-home.png` | Home | GTIphoneXTools header, online indicator, VIP and settings actions, night-city hero banner, VIP / Keyboard Tools / Profile / Settings cards, tools strip, bottom navigation |
| `02-vip.png` | VIP | Gold crown hero, premium benefits, current VIP status and expiry, VIP management / promo activation |
| `03-updates.png` | Updates | Large update emblem, current version, changelog, check updates action, notification preference |
| `04-profile.png` | Profile | Avatar, nickname, player ID, real account/VIP state, statistics only when backed by actual data, profile actions |
| `05-settings.png` | Settings | General settings, keyboard settings, tracker controls, keyboard sync/size, admin level, language, about/update actions |
| `06-tools.png` | Tools | Ordinary commands, Admin, Fam-War, Teleport, Quick Replies, T9 keyboard |
| `07-keyboard-settings.png` | Keyboard settings | Keyboard banner, menu button, hints, key sounds, custom buttons, themes, reset |

## Implementation constraints
1. Keep account registration, authentication, server requests, VIP entitlement logic, promo logic, tracker/ReplayKit integration, keyboard App Group synchronization, native keyboard extension, and T9 behavior intact.
2. Do not change Swift keyboard or ReplayKit/OCR code as part of a CSS-only redesign.
3. Do not invent player statistics, VIP dates, update versions, promo balances, or account identity.
4. Keep every existing action connected to its current handler. Visual changes must not turn functional controls into decorative elements.
5. The supplied images are design references, not replacement screenshots to display as the live application UI.
6. Verify all seven screens at iPhone viewport widths and verify interactive flows before release.

## Current implementation note
The current branch adds a consolidated electric-blue/gold visual override to the existing HTML UI. It is a visual pass, not proof of pixel-perfect parity or device testing. The original seven reference image files must be committed under `assets/design/` before claiming the repository contains the complete image reference set.
