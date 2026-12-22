# Design System — Resala AUC Sponsorship Portal

Scope: the sponsorship portal only (`sponsorship/`). The public site and its forms keep using the shared `../forms.css`. Portal tokens live in the portal's own stylesheet, not in `forms.css`.

Preview: `~/.gstack/projects/resala-auc-resala-auc.github.io/designs/design-system-20261222/preview.html`
Approved layouts: `~/.gstack/projects/resala-auc-resala-auc.github.io/designs/portal-erp-restructure-20261222/`

## Product Context
- **What this is:** The internal work tool where the Resala AUC sponsorship team tracks events, companies and their contacts, approves Claude's drafts, and sends pitch decks.
- **Who it's for:** Student volunteers in four roles (viewer, member, head, admin). They use it daily, often on phones.
- **Space/industry:** Nonprofit fundraising / sponsorship CRM. Peers: CRMs and ERP-style work tools.
- **Project type:** Internal web app (dashboard + records + approval queue).
- **Memorable thing:** Three together: *I know exactly what to do* (clear), *this is serious, organised work* (serious), *this is Resala* (identity).

## Aesthetic Direction
- **Direction:** Calm ledger. Industrial/utilitarian at heart, warmed by Resala's cream and navy.
- **Decoration level:** Minimal. No gradients, shadows only where something floats (menus, dialogs). Type and spacing carry the hierarchy.
- **Mood:** Quiet and trustworthy. Colour is never decoration; every colour means something.
- **Brand source:** The website's live brand (navy + gold + cream, Source Sans 3), not the older Canva kit in `The brand System/`. Chosen 2026-12-22.
- **Logo:** The Resala bird (`The brand System/assets/Resala Logo with no name - source.png`, cropped) in the sidebar, white on deep navy.
- **Icons:** Simple line SVG icons (1.8px stroke, 17–20px). No emoji in the interface.

## Typography
- **Page titles / greeting:** Source Serif 4, 700. Only page titles (H1), the My work greeting, and the sign-in statement (see Sign-in page). Nowhere else.
- **Everything else (body, UI, labels, tables, buttons):** Source Sans 3, 400 / 600 / 700.
- **Arabic:** IBM Plex Sans Arabic, 400 / 600, as the fallback in the sans stack so Arabic names and notes render properly. Arabic text runs get `dir="auto"`.
- **Numbers:** `font-variant-numeric: tabular-nums` on tables, money, dates and counts so figures line up.
- **Code / keys:** system monospace (`ui-monospace, SFMono-Regular, Menlo, monospace`); only on the Connect Claude page.
- **Loading:** Google Fonts (already allowed by the portal CSP):
  `https://fonts.googleapis.com/css2?family=Source+Sans+3:wght@400;600;700&family=Source+Serif+4:opsz,wght@8..60,600;8..60,700&family=IBM+Plex+Sans+Arabic:wght@400;600&display=swap`
- **Stacks:**
  - `--font-sans: "Source Sans 3", "IBM Plex Sans Arabic", sans-serif;`
  - `--font-serif: "Source Serif 4", Georgia, serif;`
- **Scale (px):**

  | Token | Size | Use |
  |---|---|---|
  | `--fs-label` | 12, 700, uppercase, +0.06em | column heads, small section labels |
  | `--fs-meta` | 14 | secondary lines, timestamps |
  | `--fs-table` | 15 | table cells, nav items |
  | `--fs-body` | 16 | body text, inputs (16 stops iOS zoom) |
  | `--fs-section` | 18, 700 | section headings |
  | `--fs-panel` | 22, 700 | panel titles, big numbers |
  | `--fs-title` | 32, serif 700 | page titles (28 on phones) |
  | `--fs-greeting` | 40, serif 700 | My work greeting (30 on phones) |

  Line height: 1.5 for body, 1.2 for titles.

## Color
- **Approach:** Restrained. Navy for action, gold for attention, three status colours, everything else neutral.
- **Rule — gold means "this needs you":** to-do counts, nav badges, the needs-you dot on tasks, the unsaved/Save bar. Never as decoration, borders or headings.

| Token | Hex | Use |
|---|---|---|
| `--navy` | #0c2c80 | primary buttons, links, selected row/tab, focus ring base |
| `--navy-hover` | #0a246b | primary button hover |
| `--navy-deep` | #081d57 | sidebar, page titles |
| `--gold` | #eac262 | needs-you badges and dots (text on gold: `--gold-ink` #2f1a05) |
| `--gold-soft` | #fbf0da | unsaved-changes bar background |
| `--page` | #fbf8f2 | page background (warm cream) |
| `--surface` | #ffffff | panels, tables, inputs |
| `--surface-2` | #f6f8fb | table header, quiet fills |
| `--ink` | #1b1f23 | main text |
| `--muted` | #5b626b | secondary text (passes 4.5:1 on white and cream) |
| `--line` | #e3e8f0 | dividers, panel borders |
| `--line-strong` | #cfd6e2 | input and secondary-button borders |
| `--sky` | #a7d4f2 | focus ring |
| `--sky-pale` | #e0f0fa | info banners |
| `--selected` | #eef4ff | selected table row (plus 3px navy left edge) |

- **Semantic:**

| Meaning | Text / solid | Soft background | Use |
|---|---|---|---|
| Success | #237a4b | #e3f4ea | Won, Saved, checks passed |
| Danger | #b3261e | #fdecea | Overdue, errors, Remove |
| Warning | #a15c00 | #fdf1dc | stale fact sheet, needs a check |
| Info | #0c2c80 | #e0f0fa | neutral notices |

- **Stage ramp (chips):** progress reads as pale → full navy.

| Stage | Background | Text |
|---|---|---|
| Approved | #e0f0fa | #0c2c80 |
| Contacted | #c5e2f6 | #0c2c80 |
| In discussion | #8fbfe6 | #08205e |
| Deck sent | #0c2c80 | #ffffff |
| Won | #e3f4ea | #237a4b |
| Lost | #eef0f3 | #5b626b |

  Stage is always written in words, never colour alone.
- **Money bars:** won = success green, deck sent = navy, talking = #8fbfe6, track = #e8edf4. Always show the figure and a text legend.
- **Dark mode:** Not planned (out of scope in the restructure plan).

## Spacing
- **Base unit:** 4px.
- **Density:** Comfortable-compact. Table rows ≈ 44px; every tap target ≥ 44×44px.
- **Scale:** 2xs 2 · xs 4 · sm 8 · md 12 · base 16 · lg 24 · xl 32 · 2xl 48 · 3xl 64.
- Panel padding 14–16px; page padding 24–26px desktop, 16px phone; gap between panels 16px.

## Layout
- **Approach:** Grid-disciplined app shell (layouts are fixed by the restructure plan).
- **Shell:** ≥1100px sidebar 220px (deep navy) + main; 900–1099px 64px icon rail; <900px bottom bar with 4 items + "More".
- **Main content max width:** 1280px. Two-column pages split about 1.4fr / 1fr; stack to one column under 900px.
- **Tables:** sticky header, left-aligned text, right-aligned numbers, whole row clickable. On phones a table becomes a list of rows (name + stage chip + one key line).
- **Border radius:** `--r-sm` 6px (buttons, inputs, chips are `--r-full`), `--r-md` 8px (panels, cards), 12px (app frame / dialogs), `--r-full` 999px (chips, badges, dots). Nothing larger.

## Components
- **Buttons:** 40px min height (44px on touch), 15px/600. Primary = navy fill, white text, at most one per area. Secondary = white with `--line-strong` border, navy text. Ghost = text only. Danger = white with red text and soft red border; destructive actions confirm inline.
- **Chips:** 13px/700, pill, 2px × 9px padding. Stage chips use the ramp above; status chips use semantic soft backgrounds.
- **Badges:** gold pill, 12px/700, in the nav and on page headers ("5 to do").
- **Click to change (editing style A):** editable text has a dashed 1px underline (#9fb0d0) and a text cursor. Click or Enter opens it in place with a 2px navy ring. Saves on blur or Enter (Ctrl/Cmd+Enter for multi-line). Esc cancels. "✓ Saved · Undo" in success green for 5 seconds. No pop-up dialogs for editing.
- **Inputs:** 16px text, 1px `--line-strong` border, 6px radius, 8×10px padding, navy ring on focus. Label above, help text in `--muted` below, error text in danger red below.
- **Focus:** every interactive element shows a 3px `--sky` outline with 2px offset on `:focus-visible`.
- **Empty states:** one plain sentence on what goes here, plus the single action that fills it.
- **Loading:** skeleton rows in `--surface-2`; never a full-page spinner.

## Sign-in page
The one screen people see before the work starts; its job is to make a volunteer feel proud and ready to keep going. Approved direction: "Statement" (mockup A, `~/.gstack/projects/resala-auc-resala-auc.github.io/designs/signin-20261222/variant-A.png`).
- **Layout:** split screen. Left about 46% (min 380px) is a `--navy-deep` brand panel, content vertically centred, padding 48px x clamp(28px, 5vw, 72px). Right is `--page` cream with the sign-in card centred, max 460px wide. Under 900px the navy panel stacks on top (padding 32/20px) and the card follows straight after, no empty gap.
- **Brand panel, top to bottom:** the round Resala AUC logo (`assets/resala-logo.png`, 96px; 72px on phones), then the statement block. Nothing else: the H1 "Resala Sponsorship" stays for screen readers only (visually hidden).
- **Statement block:** 3px `--sky` left rule, 22px gap (16px on phones). The statement is Source Serif 4 700, 40px/1.22 (27px on phones), white, with the closing call "Keep knocking." in `--sky`.
- **Words:** "Behind every closed door is a yes we haven't heard yet. Keep knocking." Change only with the team's agreement; it is the page's message.
- **Sign-in card:** standard portal card. "Sign in", Google's pill button (260px), then a centred muted help line ("Trouble signing in? Ask the Admin circle to add you to the team."), then the error/status line. No description line (only when Claude is connecting: one line saying it will ask to allow Claude).
- **Not here:** no gold (nothing needs the user yet), no photos, no gradients, no door or illustration art (considered in mockup B, not chosen).

## Motion
- **Approach:** Minimal-functional.
- **Easing:** enter ease-out, exit ease-in.
- **Duration:** 150ms for fades, hovers and the Saved notice; 200ms for panels opening. Nothing longer.
- Respect `prefers-reduced-motion: reduce` (turn all transitions off).

## Accessibility
- Text contrast ≥ 4.5:1 (all tokens above pass on white and cream; gold is never used for text on light backgrounds).
- Landmarks: `nav`, `main`, one `h1` per page. Live region (`aria-live="polite"`) for Saved / errors.
- Keyboard: every action reachable; `j/k` row moves and `Enter` to open in Approvals as planned.

## Decisions Log
| Date | Decision | Rationale |
|------|----------|-----------|
| 2026-12-22 | Statement changed to "Behind every closed door is a yes we haven't heard yet. Keep knocking."; card description removed; help line points to the Admin circle | User wanted a stronger line and a lighter card |
| 2026-12-22 | Sign-in panel trimmed to the Resala logo and the statement only | User found the label, why-line and description too much; the quote carries the page alone |
| 2026-12-22 | Design system created by /design-consultation | Keep the website's navy/gold/cream brand, refined for an ERP-style work tool |
| 2026-12-22 | Follow the website brand, not the Canva kit | Every live page uses navy #0c2c80 + gold + Source Sans 3; the portal should match |
| 2026-12-22 | Serif page titles (Source Serif 4) | Reads as a real organisation; same family as the body font; already loaded |
| 2026-12-22 | Gold reserved for "needs you" | One learnable signal for what needs attention |
| 2026-12-22 | Warm cream page background | Resala warmth instead of generic grey |
| 2026-12-22 | IBM Plex Sans Arabic fallback | Arabic company names and notes rendered properly |
| 2026-12-22 | Sign-in page: split navy "Statement" layout (mockup A) | Feeling "proud and motivated": the team's statement is the hero; same brand as inside the portal |
| 2026-12-22 | Serif allowed for the sign-in statement | On that page the statement is the real headline, so it gets the title face; still nowhere else |
