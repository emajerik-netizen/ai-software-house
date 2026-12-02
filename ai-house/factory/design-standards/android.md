# Design rule pack – Android (Material 3)
Loaded only for Android targets. Guidance, not a ban list.
ASSUMPTION: Material 3 names, touch-target and motion values are re-checked against current Material guidance before a release.

## Principles
- Material 3 components and colour roles first: navigation bar/rail/drawer, top app bar, buttons, text fields, dialogs, snackbars.
- Dynamic colour only when the product opts in; otherwise the product's fixed tokens mapped to Material roles.
- Material type roles (display, headline, title, body, label). No text sizes that ignore the user's font scale.
- One icon set (Material Symbols). Icon-only buttons need a content description.

## Layout and system
- Edge-to-edge: respect status bar, navigation bar and gesture insets. Nothing sits under system bars.
- Compact width: bottom bar. Medium: rail. Expanded: rail or drawer.
- System back works on every screen; predictive back where the target API level supports it (ASSUMPTION: verify minimum SDK).

## Touch, text and accessibility
- Touch targets at least 48 x 48 dp, including icon buttons.
- Test font scale 200 %. No fixed-height text containers; lists grow.
- TalkBack: content descriptions, heading semantics, logical focus order, errors announced.
- Contrast: text 4.5:1, large text and controls 3:1 (same as `web.md`).

## States and motion
- Loading, empty, error and offline for every list and detail. Pull-to-refresh only where a list exists.
- Permission requests explain the reason before the system prompt.
- Material motion (container transform, shared axis, fade) only to explain a change; respect the system animation scale.

## Anti-patterns (guidance)
- Copies of another platform's navigation; hamburger menus for fewer than three destinations.
- Icon-only actions without labels; 32 dp targets; WebView backgrounds with gradients over native screens.

## Checks (qa-tester; PASS only when executed)
- Emulator or device captures, compact and expanded width, light and dark, font scale 200 %.
- TalkBack walk: manual owner or pilot step, NOT RUN until done. Target sizes measured by a script when a runner exists.
