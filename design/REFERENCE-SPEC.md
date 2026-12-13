# GTIphoneXTools — visual reference specification

## Source of truth
Use the user-provided seven-screen reference collage as the visual target. Do not approximate it with a generic dark theme. Reproduce its composition, spacing, hierarchy, neon borders, icon scale, gradients, and glow as closely as the existing app architecture permits.

## Global rules
- The final app screens must NOT show the iOS status bar in the design/reference artwork: no time, moon/focus indicator, cellular bars, Wi-Fi, or battery percentage/icon. The uploaded collage is only a visual guide for screen content; the user's explicit no-status-bar instruction overrides the tiny status-bar examples visible in that collage.
- App shell: near-black background, electric blue/cyan neon outlines and glow, glossy dark navy panels, bright white text.
- VIP surfaces and VIP active states: black + luminous gold, not blue.
- Rounded panels with luminous double-edge treatment, subtle diagonal light streaks, deep shadows, and controlled glow.
- Keep existing app navigation and behavior. Visual changes must not rewrite the native iOS keyboard layout/typing logic or ReplayKit capture code.
- Main home screen keeps the bottom navigation: Главная, VIP, Обновления, Профиль.
- When VIP is active, show a clear VIP crown/badge in the top header near the app identity, in gold. When VIP expires, remove the active VIP badge and restore the ordinary player theme.
- Do not replace real app features with static mockups or decorative non-functional buttons.

## Screen references

### 1. Главная
- Header: GTI app mark on the left, GTIphoneXTools wordmark, green online indicator, gold VIP control, blue glowing settings gear.
- Wide hero banner: blue night city skyline, palm trees, helicopter, wet reflective road, low sports car, centered glowing crown and GTIphoneXTools title, tagline below. Banner has a bright blue beveled neon frame.
- Four large cards in a two-column grid:
  - VIP: gold crown/laurel, gold frame and gold Open button.
  - Клавиатура Инструменты: keyboard + wrench illustration, blue frame and blue Open button.
  - Профиль: blue user silhouette with small gold star.
  - Настройки: luminous blue gear.
- Bottom information strip: electric bolt, GTIphoneXTools name, short tagline.
- Bottom navigation is a separate glossy black/navy dock with four evenly spaced icon+label items and a blue selected-state glow.
- Do not leave an Updates card in the home grid; Updates remains in bottom navigation.

### 2. VIP
- Dark black/gold premium treatment, gold top/back controls and crown.
- Large crown with laurel, VIP title and premium subtitle.
- Clearly legible benefit list with gold checkmarks.
- Prominent status card showing whether VIP is active and its expiration date.
- Gold management/action button.
- Active VIP also activates the gold VIP header badge and VIP visual theme.

### 3. Обновления
- Blue neon header with back arrow, title, refresh action.
- Large glowing circular update/sync symbol.
- Current version/status text.
- What's new panel with concise release notes and green check marks.
- Check updates button and notification toggle.
- Preserve actual update checking and notification functionality.

### 4. Профиль
- Blue neon header with back arrow, title, settings shortcut.
- Profile hero with user avatar/silhouette, nickname and user ID.
- Three compact statistics: actions, rating, achievements.
- Luminous menu rows for statistics, achievements, activity history, avatar change, and sign out.
- Preserve actual account and profile behavior.

### 5. Настройки
- Blue neon header with back arrow and gear.
- Group settings into titled sections, including General, Keyboard, and Additional.
- Use icon-led rows, readable values, chevrons, and illuminated toggles.
- Examples shown in reference: app language, theme, notifications, keyboard press selection, key sound, vibration, about, check updates.
- Every control must remain connected to its real setting.

### 6. Инструменты
- Blue neon header with back arrow and keyboard icon.
- List of distinct tool categories with icon, title, short description, and chevron:
  - Обычный — Команды
  - Админ — Админ-команды
  - Fam-War — Family War
  - Телепорт — Места и координаты
  - Быстрые ответы — Готовые сообщения
  - T9-клавиатура — Отдельная клавиатура для iPhone
- Keep the existing category-specific functionality and custom button synchronization.

### 7. Настройка клавиатуры
- Blue neon header with back arrow and keyboard icon.
- Large illustrated keyboard + wrench hero panel.
- Group controls under Основные настройки.
- Include real controls for menu button visibility, hints, key sounds, custom button management, keyboard themes, and reset.
- The custom button manager must allow creating, editing, deleting, reordering, assigning a category/tab, and saving custom buttons (title, emoji/icon, color, text/command).
- Do not change the native keyboard's ordinary key layout, typing behavior, or ReplayKit.

## Acceptance checklist
- [ ] All seven screens follow their corresponding reference, not one generic card theme.
- [ ] No status bar is visible in the app artwork/screens.
- [ ] Main screen has no Updates tile; it has the Keyboard Tools tile.
- [ ] VIP card and VIP screen use gold, while ordinary screens use blue neon.
- [ ] Active VIP shows a gold VIP badge in the header.
- [ ] Every displayed control works and retains existing behavior.
- [ ] Custom buttons persist and sync to the existing keyboard bridge.
- [ ] Swift keyboard extension and ReplayKit logic remain untouched unless a separate, explicitly approved bug fix is required.
- [ ] Build and browser checks pass; do not claim real iPhone validation unless performed on a device.
