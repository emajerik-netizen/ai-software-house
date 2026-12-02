# Design rule pack – iOS (Human Interface Guidelines)
Loaded only for iOS targets (and macOS targets for the keyboard and menu rules). Guidance, not a ban list.
ASSUMPTION: HIG sizes and names are re-checked against Apple's current documentation before a release.

## Principles
- System components and SF Symbols first; standard navigation (stack, tab bar, sheets) before custom navigation.
- System colours and semantic roles. Dark Mode uses the same layout and tokens.
- One primary action per screen; content, not chrome, is the focus.

## Touch and layout
- Touch targets at least 44 x 44 pt.
- Respect safe areas and the home indicator; no content under the home indicator.
- Standard margins and the system grid; no fixed pixel positions.

## Text and accessibility
- Dynamic Type: every text scales; no fixed-height labels; test the largest accessibility size.
- System text styles (title, headline, body, callout, footnote, caption) before custom sizes.
- VoiceOver: labels on every control, hints only where the label is not enough, correct traits, logical order, errors announced.
- Contrast: text 4.5:1, large text and controls 3:1 (same as `web.md`).

## Motion, feedback and dialogs
- Respect Reduce Motion; no decorative animation. Haptics only for meaningful feedback.
- Sheets have a clear dismiss. Destructive alerts name the action on the button (not only "OK").
- Explain permission requests in the app before the system prompt.
- Loading, empty, error and offline states for each list and detail; pull-to-refresh only where a list exists.

## macOS (if target)
- Menu bar commands with standard shortcuts; every function keyboard-reachable; system sidebars and toolbars.

## Anti-patterns (guidance)
- Android-style floating action buttons and hamburger menus; custom tab bars that ignore system behaviour.
- Text inside images; fixed font sizes; hard-coded white backgrounds that break Dark Mode.

## Checks (qa-tester; PASS only when executed)
- Simulator or device captures, light and dark, largest Dynamic Type size; Reduce Motion emulated.
- VoiceOver walk: manual owner or pilot step, NOT RUN until done. Target sizes measured by a script when a runner exists.
