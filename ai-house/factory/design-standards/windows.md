# Design rule pack – Windows (Fluent, WinUI 3, WPF)
Loaded only for Windows desktop targets (.NET, Electron, Tauri UI). Guidance, not a ban list.
ASSUMPTION: control names and Fluent resource keys are re-checked against Microsoft Learn before use.

## Principles
- Fluent design and platform controls first (WinUI 3 or WPF). Custom chrome only with a stated reason.
- System theme resources and the user's accent colour where the platform provides them.
- Desktop density: system text size, compact but readable rows.
- NavigationView for app navigation, a command bar for main commands, content dialogs for confirmations.

## Keyboard and focus
- Every function reachable by keyboard; Tab order follows reading order.
- Enter activates the default button; Esc cancels dialogs; accelerators for main commands.
- Focus visuals stay visible in both themes; never removed.

## Scaling, contrast and accessibility
- Test at 100 %, 125 %, 150 % and 200 % scaling: no clipped text, layouts grow.
- Test forced colours (high contrast) in each theme; no hard-coded colours that vanish under high contrast.
- Narrator: automation names, roles and values on custom controls; errors announced.
- Contrast: text 4.5:1, large text and controls 3:1 (same as `web.md`). Pointer targets at least 32 x 32 effective px (house minimum).

## Windows 11 look
- Respect the system corner radius of windows; no aggressive rounding of inner content cards.
- Mica or acrylic only where the platform uses them; no decorative gradients on data views.

## Anti-patterns (guidance)
- Web-style hero screens in a desktop app; custom title-bar buttons that break snap layouts.
- Icon-only commands without tooltips; text baked into images.

## Checks (qa-tester; PASS only when executed)
- Keyboard walk of each screen; DPI captures at 100 % and 200 %; high-contrast captures in both themes.
- Narrator walk: manual owner or pilot step, NOT RUN until done.
