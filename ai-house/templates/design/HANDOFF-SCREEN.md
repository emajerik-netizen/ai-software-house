# Handoff – screen {{SCREEN_ID}} ({{SCREEN_NAME}})

The section headings below are the contract for the handoff check. Do not rename them. Fill every section; write "N/A - reason" when a section does not apply.

## Screen
- Screen ID: {{SCREEN_ID}} · Product: {{PRODUCT_ID}} · Platform: {{PLATFORM}}
- Design version: {{DESIGN_VERSION}} (date and the DESIGN.md status at the time)

## Approved previews
| Preview ID | Approved by owner (yes/no) | sha256 of the file | Theme / frame |
|---|---|---|---|
| p-NNN | yes | ... | light, dark / phone, desktop |

## Layout and components
- Layout: regions, order, grid, widths.
- Components: system components only, with their variant and size. Anything else is a listed deviation.

## Tokens
- Token names used (colour, type, spacing, radius, focus, motion). No raw colour values in the implementation.

## States
- default, hover, focus, active, disabled (reason shown), loading, empty, error, selected, and the screen-specific states from SCREENS.md.

## Interactions
- Each action: trigger, result, feedback, and the request or data change it causes.
- Keyboard: order, shortcuts, Esc behaviour, focus return after dialogs.

## Responsive
- 390 px: ...
- 820 px: ...
- 1280 px: ...

## Accessibility
- Names and roles for every control; headings; table headers; live-region announcements for errors and status.
- Contrast pairs used (with the computed ratio or NOT RUN).
- Text scaling and reflow requirement; reduced-motion behaviour.

## Assets and licences
- Icons (name, set, licence). Images and fonts (source, licence). Any asset not verified: marked MISSING, never a placeholder shipped as final.

## Acceptance criteria
- [ ] AC-1: ...
- [ ] AC-2: ...

## Edge cases
- Empty data, very long text, large lists, no permission, session expired, offline, failed save.

## Reference screenshots
- Mockup (design, not a screenshot): preview id.
- Real screenshot of the build: path, viewport, theme, state, fixture, capture time (or NOT CAPTURED).

## Deviations
- Deviation: what differs from the approved preview · reason · who accepted it (design director recommendation, owner decision if significant).
