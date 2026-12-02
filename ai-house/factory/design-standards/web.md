# Design rule pack – Web (WCAG 2.2 AA)
Loaded only for web targets. Guidance for designers and reviewers, not a ban list. Standard: W3C WCAG 2.2, Level AA.
ASSUMPTION: thresholds below are from the WCAG 2.2 text; re-check the wording when a product depends on it.

## Principles
- One primary action per view; secondary actions visually quieter.
- Semantic HTML first: header, nav, main, footer; `button` for actions, `a` for navigation; real lists and tables.
- Spacing on a 4/8 px scale; reading text capped at roughly 60-80 characters per line.
- One type scale. Body 14-16 px, labels 12-13 px at minimum. No oversized hero headings inside apps.
- Semantic colour tokens (background, surface, text, border, accent, success, warning, error).
- Colour is never the only signal: pair status colour with an icon and text.

## Contrast and focus
- Text 4.5:1; large text (24 px or 18.66 px bold and larger) 3:1 (1.4.3).
- Control borders needed to identify a control, icons and focus indicators 3:1 (1.4.11).
- Visible focus on every interactive element (2.4.7); focus not hidden under sticky headers (2.4.11).
- Pointer targets at least 24 x 24 CSS px (2.5.8). House recommendation: 44 px on touch layouts.

## Responsive and zoom
- No horizontal scrolling at 320 CSS px width (1.4.10); text resizable to 200 % (1.4.4).
- House check widths: 390, 820 and 1280 px, light and dark.

## Forms and feedback
- Every input has a visible label. Errors sit next to the field, say what to fix, and are announced (`role="alert"` or `aria-live`).
- Loading, empty, error and success states for every data view (see SCREENS.md).
- Login without cognitive tests that block paste or password managers (3.3.8).

## Motion
- Animate only to explain a change. Respect `prefers-reduced-motion` (house requirement; WCAG 2.3.3 is AAA).

## Anti-patterns (guidance)
- Decorative gradients or glass effects on data screens; nested cards; dashboard tiles with decorative charts.
- Placeholder text left as content; buttons without an effect; fake data shown as real.

## Checks (qa-tester; PASS only when executed)
- Keyboard walk, visible focus, computed contrast, reflow at 320 px, 200 % zoom, reduced motion emulated, no console errors.
