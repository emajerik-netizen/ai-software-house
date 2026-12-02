---
name: sh-preview
description: Predbežný náhľad aplikácie - the owner sees design mockups of a product's screens before anything is built. Brief the ui-designer, register previews, pick up owner feedback and approve or request changes in the dashboard.
disable-model-invocation: true
---

# /sh-preview

- **Purpose:** Let the owner see and decide on a screen design as a clickable-looking mockup (a static preview, not the real app) before implementation.
- **Input:** product id, screen name, what the screen must do, audience, light/dark and device frames needed.
- **Agents:** ui-designer (writes the mockup and registers it); solution-architect only if the screen changes architecture.
- **When:** "show me how it will look", "mockup", "náhľad", a redesign before implementation, or the owner asked for changes to an existing preview.
- **Quality gates:** Design review (owner decision in the dashboard). A design approval never replaces the real-app acceptance check.
- **Output:** registered preview(s) with a status, owner decision, and a RECORD line per registration.
- **Done when:** the owner approved the preview in the dashboard, or the owner asked for changes and the ui-designer has registered a new iteration.

## Where the owner sees it

Dashboard (Control Center) tab **"Predbežný náhľad aplikácie"**. The tab shows an empty state until the first preview exists. Each preview has a badge **NÁVRH (mockup – nie je to skutočná appka)**, the light/dark switch, and the phone/tablet/desktop frames. Details are under "Pre pokročilých".

## Subcommands (for the CEO)

Run through `node ~/.claude/ai-house/bin/house.mjs preview …`. Exit 0 = accepted, 1 = refused, 2 = usage error.

1. **`add`** – the ui-designer registers a mockup file (HTML, SVG or PNG):
   `preview add <file> --product <id> --screen <slug> --title "<title>" [--note "<text>"] [--supersedes p-NNN] [--theme light,dark] [--frames phone,tablet,desktop] [--review]`
   - `--review` opens a design approval for the owner. Without it the preview stays a draft.
   - `--supersedes p-NNN` is the way to make a new iteration of the same screen; it always opens a new design approval.
   - A refused file prints `line N: reason`. The designer fixes those lines and registers again; the file is never rewritten by the tool.
   - The last line `RECORD <recId> <nonce>` is the attestation record; keep it in the handoff.
2. **`list`** – `preview list --product <id> [--status <status>] [--json]`, newest first. Useful statuses: `in-review`, `changes-requested`, `approved`, `rejected`.
3. **`show`** – `preview show <p-NNN> --product <id> [--json]` shows one preview with its review comment.

There is no `review` subcommand in the CLI. Decisions are made in the dashboard (see below).

## Briefing the designer

Give the ui-designer only what it needs: product id and name, audience, screen name and purpose, the states that must be shown (loading, empty, error), theme and frames, any brand palette, and `vision: true` only if the designer should review real screenshots. Remind it: synthetic data only, one file per screen, no scripts or external resources.

## Owner decisions (dashboard only)

In the dashboard tab the owner chooses:
- **Schváliť** (approve) – the design approval is closed as approved for this design.
- **Požiadať o zmenu** (request changes) – a comment is required. The preview becomes `changes-requested`.
- **Zamietnuť** (reject) – the design is rejected.

A decision is always linked to a `design` approval. A design approval covers only the design review of this product, never the acceptance of the real app.

**Decision in chat:** only if the owner literally says the decision in chat. The CLI in this slice has no command that records a chat decision, so the CEO asks the owner to confirm it in the dashboard unless a recording path is available (ASSUMPTION until the feature is confirmed).

## Picking up owner feedback

1. Find the items waiting for changes: `house.mjs preview list --product <id> --status changes-requested`.
2. Read the owner's comment: `house.mjs preview show <p-NNN> --product <id>`.
3. Re-brief the ui-designer with the product id, the preview id, and the owner's comment word for word. Ask for a new iteration with `--supersedes <p-NNN>` on the same screen.
4. When the new iteration is registered with `--review`, tell the owner that it is ready in the dashboard tab.

## Steps

1. Brief the ui-designer (see above).
2. Verify the designer's handoff: every preview is registered (exit 0) and has a RECORD line.
3. Tell the owner where to look: the dashboard tab "Predbežný náhľad aplikácie", and that the preview is a mockup.
4. Wait for the decision. Do not start implementation before the owner approved the design.
5. Afterwards check that the implemented screen matches the approved preview as a separate acceptance check on the real app.

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
