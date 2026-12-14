---
name: AREA
description: An automation suite whose web client reads like a French seed catalogue, with runs sown as dots on a calendar.
colors:
  paper: "#f4f5ef"
  ink: "#17211b"
  sheet: "#ffffff"
  leaf: "#1f5a3a"
  on-leaf: "#ffffff"
  leaf-lip: "#133b25"
  leaf-tint: "#e3eee0"
  moss-wash: "#e8ece2"
  muted-wash: "#eceee6"
  hover-wash: "#e6efe2"
  quiet-ink: "#56645a"
  tomato: "#c7381f"
  on-tomato: "#ffffff"
  tomato-lip: "#8f2714"
  problem: "#b3321b"
  problem-tint: "#fbe9e5"
  sprout: "#4f9a37"
  sprout-tint: "#e5f2dc"
  sprout-ink: "#2c6420"
  sun: "#f2b631"
  sun-tint: "#fdf1d0"
  sun-ink: "#7a5500"
  hairline: "#dde2d6"
  control-edge: "#7d8a80"
  focus-ring: "#1f5a3a"
  rail: "#1f5a3a"
  rail-text: "#e3eee0"
  rail-quiet: "#b6ccb4"
  rail-sun: "#f6c445"
  rail-pill: "#ffffff"
  rail-pill-ink: "#1f5a3a"
  packet-leaf: "#1f5a3a"
  packet-teal: "#1d6f6a"
  packet-rust: "#b85d0c"
  packet-beet: "#8a2b52"
  packet-cornflower: "#2e67a6"
  packet-soot: "#24292f"
  packet-ink: "#ffffff"
typography:
  display:
    fontFamily: "Bricolage Grotesque Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "4.5rem"
    fontWeight: 800
    lineHeight: 1.02
    letterSpacing: "-0.03em"
  headline:
    fontFamily: "Bricolage Grotesque Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "3rem"
    fontWeight: 800
    lineHeight: 1.02
    letterSpacing: "-0.03em"
  title:
    fontFamily: "Bricolage Grotesque Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 800
    lineHeight: 1.333
    letterSpacing: "-0.025em"
  figure:
    fontFamily: "Bricolage Grotesque Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "2.25rem"
    fontWeight: 800
    lineHeight: 1.111
    letterSpacing: "-0.025em"
    fontFeature: "\"tnum\""
  lede:
    fontFamily: "Bricolage Grotesque Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.556
  body:
    fontFamily: "Bricolage Grotesque Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.429
  table:
    fontFamily: "Bricolage Grotesque Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Bricolage Grotesque Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.429
  label-lg:
    fontFamily: "Bricolage Grotesque Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.5
  caption:
    fontFamily: "Bricolage Grotesque Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 500
    lineHeight: 1.5
  badge:
    fontFamily: "Bricolage Grotesque Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.333
  micro:
    fontFamily: "Bricolage Grotesque Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 500
    lineHeight: 1.5
  chip:
    fontFamily: "Bricolage Grotesque Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.025em"
rounded:
  sm: "0.45rem"
  md: "0.6rem"
  lg: "0.75rem"
  xl: "1.05rem"
  2xl: "1.35rem"
  3xl: "1.65rem"
  full: "9999px"
spacing:
  unit: "0.25rem"
  rail: "15rem"
  page-gutter: "1.25rem"
  page-gutter-wide: "2.5rem"
  page-top: "2rem"
  page-top-wide: "3rem"
  stack: "2rem"
  sheet-pad: "1.25rem"
  sheet-pad-tight: "0.75rem"
  cell-x: "1rem"
  cell-y: "0.875rem"
  row-edge: "1.5rem"
components:
  button-primary:
    backgroundColor: "{colors.leaf}"
    textColor: "{colors.on-leaf}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "0 1.125rem"
    height: "2.5rem"
  button-action:
    backgroundColor: "{colors.tomato}"
    textColor: "{colors.on-tomato}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "0 1.125rem"
    height: "2.5rem"
  button-action-lg:
    backgroundColor: "{colors.tomato}"
    textColor: "{colors.on-tomato}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.full}"
    padding: "0 1.5rem"
    height: "3rem"
  button-outline:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "0 1.125rem"
    height: "2.5rem"
  button-outline-hover:
    backgroundColor: "{colors.hover-wash}"
  button-ghost-hover:
    backgroundColor: "{colors.hover-wash}"
    textColor: "{colors.ink}"
  button-destructive:
    backgroundColor: "{colors.problem-tint}"
    textColor: "{colors.problem}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "0 1.125rem"
    height: "2.5rem"
  badge-success:
    backgroundColor: "{colors.sprout-tint}"
    textColor: "{colors.sprout-ink}"
    typography: "{typography.badge}"
    rounded: "{rounded.full}"
    padding: "0 0.625rem"
    height: "1.5rem"
  badge-running:
    backgroundColor: "{colors.sun-tint}"
    textColor: "{colors.sun-ink}"
    typography: "{typography.badge}"
    rounded: "{rounded.full}"
    padding: "0 0.625rem"
    height: "1.5rem"
  badge-problem:
    backgroundColor: "{colors.problem-tint}"
    textColor: "{colors.problem}"
    typography: "{typography.badge}"
    rounded: "{rounded.full}"
    padding: "0 0.625rem"
    height: "1.5rem"
  sheet:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.2xl}"
    padding: "1.25rem"
  dialog:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.3xl}"
    padding: "1.5rem"
  input:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.xl}"
    padding: "0 0.875rem"
    height: "2.5rem"
  rail:
    backgroundColor: "{colors.rail}"
    textColor: "{colors.rail-text}"
    padding: "1.5rem 1rem"
    width: "15rem"
  rail-link:
    textColor: "{colors.rail-quiet}"
    rounded: "{rounded.xl}"
    padding: "0 0.875rem"
    height: "2.75rem"
  rail-link-active:
    backgroundColor: "{colors.rail-pill}"
    textColor: "{colors.rail-pill-ink}"
    rounded: "{rounded.xl}"
    padding: "0 0.875rem"
    height: "2.75rem"
  service-chip:
    backgroundColor: "{colors.packet-teal}"
    textColor: "{colors.packet-ink}"
    typography: "{typography.chip}"
    rounded: "{rounded.xl}"
    size: "2.5rem"
  switch-on:
    backgroundColor: "{colors.leaf}"
    rounded: "{rounded.full}"
    width: "2.75rem"
    height: "1.625rem"
  switch-off:
    backgroundColor: "{colors.control-edge}"
    rounded: "{rounded.full}"
    width: "2.75rem"
    height: "1.625rem"
  tabs-active:
    backgroundColor: "{colors.leaf}"
    textColor: "{colors.on-leaf}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "0 1rem"
---

# Design System: AREA

## Overview

**Creative North Star: "The Seed Catalogue"**

AREA's automations are things that grow on their own, so the interface is drawn like a French seed catalogue: a faintly green paper ground, white sheets laid on it, a leaf-green spine down the left, and a small set of printer's inks that each mean one thing. Tomato is the call to act and the sign of trouble, sprout green is what went well, sun yellow is what is running now. Nothing is decorative colour; every ink is a state.

The signature is the sowing calendar: fourteen days in a row, one dot per day, the dot's size counting the runs and its ink telling how they went. It appears wherever runs are summarised (each workflow row, the runs page header, the relay demo on the logged-out pages), always on the same size ramp, so a glance across the app reads one picture. Heavy, tightly tracked headings in a single variable grotesque give the catalogue its printed voice; everything below the headings stays plain and quiet so state carries the page.

The system rejects the grey SaaS dashboard with one blue accent: no slate greys, no blue primary, no colour that does not encode a state or the shell. Night mode is not black: it is a greenhouse at night, deep leaf grounds with the rail a lighter leaf so the shell still owns the left edge.

**Key Characteristics:**
- Leaf green owns the shell and every selected state; tomato appears once per screen as the main action, and otherwise only for problems.
- White sheets (cards, tables, dialogs) float on a green-tinted paper with one soft shadow; no borders around sheets.
- One family, Bricolage Grotesque Variable, with optical sizing on; 800-weight headings tracked to -0.03em.
- Pills everywhere you press: full-round buttons, badges, tabs and switches; filled pills stand on a 2px same-hue lip.
- Runs are dots: one six-step size ramp, one ink per outcome, a sun dot with an ink ring for running.
- Light and dark follow the system; motion is short, ease-out-expo, and turns into a plain fade under reduced motion.

## Colors

A committed, state-encoding palette of leaf, tomato, sprout and sun on green-tinted paper; every frontmatter value is the light theme, and each token has a dark counterpart in `src/index.css` (recorded in the sidecar).

### Primary
- **Leaf** (#1f5a3a, `--primary`): the brand ink. Filled primary buttons, the active tab, the checked switch, the selected graph node border, step numerals in the builder, links, text caret. 8.1:1 under white.
- **Leaf Lip** (#133b25, `--primary-lip`): the 2px pressed edge under a filled leaf pill.
- **Leaf Tint** (#e3eee0, `--primary-soft`): selected table rows, reference chips, leaf-tinted highlights.

### Secondary
- **Tomato** (#c7381f, `--action`): the one main action of a screen ("New workflow", "Register"). 5.2:1 under white. Never a second tomato button on the same screen.
- **Tomato Lip** (#8f2714, `--action-lip`): the 2px pressed edge under the tomato pill.
- **Problem** (#b3321b, `--destructive`): failure text, the failed status dot, failed calendar days, invalid field borders, the name of a workflow needing attention in the page lede. AA as text on paper (5.7:1) and on its tint (5.3:1).
- **Problem Tint** (#fbe9e5, `--destructive-soft`): ground of destructive buttons and failure badges.

### Tertiary
- **Sprout** (#4f9a37, `--success`): success dots and calendar days with runs that went through (3.5:1 against white, a graphic, never text).
- **Sprout Tint / Sprout Ink** (#e5f2dc / #2c6420, `--success-soft` / `--success-foreground`): the succeeded badge.
- **Sun** (#f2b631, `--running`): running dots, the pulse ring, text selection. Always drawn with an ink ring (`ring-foreground`) so it holds 3:1 on white.
- **Sun Tint / Sun Ink** (#fdf1d0 / #7a5500, `--running-soft` / `--running-foreground`): the running badge.
- **Packet inks** (Leaf #1f5a3a, Teal #1d6f6a, Rust #b85d0c, Beet #8a2b52, Cornflower #2e67a6, Soot #24292f; `--packet-1` to `--packet-6`, white `--packet-foreground` on all, each at least 4.5:1): service chips only. A chip's ink is hashed from the service id, never from a hand-written list of services.

### Neutral
- **Paper** (#f4f5ef, `--background`): the page ground, faintly green.
- **Ink** (#17211b, `--foreground`): body text and the ink ring around sun dots.
- **Sheet** (#ffffff, `--card`, `--popover`): cards, tables, dialogs, inputs, menus.
- **Moss Wash** (#e8ece2, `--secondary`): secondary buttons, the tab track, the builder canvas, skeleton blocks.
- **Muted Wash** (#eceee6, `--muted`): disabled input ground, card and dialog footers.
- **Hover Wash** (#e6efe2, `--accent`): hover ground of ghost and outline buttons, menu items and table rows.
- **Quiet Ink** (#56645a, `--muted-foreground`): secondary text, table headers, ledes. 5.7:1 on paper.
- **Hairline** (#dde2d6, `--border`): row separators and empty calendar days; decorative only.
- **Control Edge** (#7d8a80, `--input`): borders of form controls, the unchecked switch, graph edges and canvas dots. 3.3:1 on paper (WCAG 1.4.11).
- **Focus Ring** (#1f5a3a, `--ring`): the 3px outline; it turns to Rail Sun inside the rail.
- **Rail family** (`--sidebar-*`): Rail #1f5a3a, Rail Text #e3eee0 (6.8:1), Rail Quiet #b6ccb4 (4.8:1), Rail Sun #f6c445 (avatar, relay dots, focus ring on leaf), Rail Pill #ffffff with Rail Pill Ink #1f5a3a for the current page, and a white 14% hairline.

### Named Rules
**The One Tomato Rule.** Tomato is spent once per screen, on the main action; every other appearance of red means something failed. If a screen shows two tomato buttons, one of them is wrong.

**The Ink Is State Rule.** Sprout means succeeded, sun means running, problem-red means failed, leaf means selected or the shell. A colour that does not encode one of these does not belong on the page; service chips draw from the packet inks only.

**The Ringed Sun Rule.** Sun yellow never stands alone on a light ground: every running dot carries an ink ring, so it keeps a 3:1 boundary and reads in greyscale.

## Typography

**Display / Body Font:** Bricolage Grotesque Variable (fallbacks system-ui, -apple-system, Segoe UI, Roboto, sans-serif), with `font-optical-sizing: auto` so the big headings get the tight display cut and small text the open text cut. One family carries the whole app; the catalogue voice comes from weight (800 against 400 to 600) and tracking, not from a second face.

**Label / Mono Font:** No dedicated mono token. Node ids and template keys use the platform monospace stack (`font-mono`) inline, sparingly.

### Hierarchy
- **Display** (800, 4.5rem from `md`, 3rem below; line-height 1.02; -0.03em): the hero heading of the logged-out home page only.
- **Headline** (800, 3rem from `md`, 2.25rem below; line-height 1.02; -0.03em; balanced wrap): the h1 of every page, rendered by `PageHeader`, never a skeleton.
- **Title** (800, 1.5rem; -0.025em): section headings inside a page (the builder's steps heading) and the wordmark.
- **Figure** (800, 2.25rem; -0.025em; tabular numerals): counts that stand alone, such as the 14-day run total; builder step numerals use the same weight in leaf at 1.875rem to 2.25rem.
- **Lede** (400, 1.125rem, quiet ink; 1.25rem on the hero, max 36rem): the sentence under a page heading naming the page's state.
- **Body** (400, 0.875rem): card text, descriptions, form help.
- **Table** (400, 0.9375rem): table cells; row names sit at 1rem, 600, tracking tight.
- **Label** (600, 0.875rem; 1rem on large buttons): buttons, tabs.
- **Caption** (500, 0.8125rem, quiet ink): table column headers and small buttons.
- **Badge** (600, 0.75rem): badges and status labels.
- **Micro** (500, 0.6875rem, uppercase, quiet ink): the day initials above a calendar; today is set in 800 ink.

### Named Rules
**The Heavy Head Rule.** Headings are 800 and tracked tight (-0.03em at page level); body and labels never go above 600. The contrast in weight is the hierarchy; do not add a second display face or an eyebrow above the heading.

**The Tabular Count Rule.** Any number that is compared or updated live (run totals, durations, step numbers) uses tabular numerals.

## Layout

The logged-in app is a fixed 15rem leaf rail on the left from `md` (48rem) up, with the page offset by the same width; below `md` the rail folds into a 4rem leaf bar with a left sheet holding the same navigation. Logged out, a light top bar sits in the content column instead.

Page content is a single centred column capped at 76rem (`--container-content`) with 1.25rem side gutters (2.5rem from `md`) and 2rem top padding (3rem from `md`); sections stack with a 2rem gap. Forms before an account are capped at 26rem (`--container-form`), and from `lg` (64rem) the auth pages split into a 28rem form sheet beside the leaf relay demo.

Spacing runs on Tailwind's 0.25rem unit. Sheets pad at 1.25rem (0.75rem for the small card size), table cells at 1rem by 0.875rem with 1.5rem at the row ends, and the page header pushes its actions to the bottom-right with a 2rem column gap. Tables are a desktop form: below `md` every list becomes a stack of cards with a 0.75rem gap, and the builder's graph canvas gives way to the list view.

## Elevation & Depth

Depth is one soft paper shadow plus tonal layering; sheets have no border. The page is paper, content sits on white sheets, washes (moss, muted, hover) sit inside sheets, and only floating things (dialogs, a hovered graph node, the sliding rail pill) lift further. In dark mode the shadow colour deepens to black at 45% and the sheets step up in lightness from the ground instead.

**Shadow Vocabulary**
- **Sheet** (`0 1px 2px var(--shadow-color), 0 10px 28px -14px var(--shadow-color)`, shadow colour ink at 10%): every card, table, calendar panel, canvas frame and the rail's current-page pill.
- **Lift** (`0 2px 4px var(--shadow-color), 0 18px 40px -18px var(--shadow-color)`): dialogs, alert dialogs, a hovered graph node.
- **Lip** (`0 2px 0 var(--action-lip)`) and **Leaf Lip** (`0 2px 0 var(--primary-lip)`): the pressed edge under filled tomato and leaf pills. On `:active` the button drops 2px and the lip disappears, as if pressed into the page.

### Named Rules
**The One Shadow Rule.** A surface is either flat, a sheet, or lifted; there is no third elevation and no shadow built ad hoc. New depth is a new token in `index.css`.

**The Lip Belongs to Filled Pills Rule.** The 2px lip is a same-hue darker edge under a filled leaf or tomato pill and nothing else: never black, never offset sideways, never on outline, ghost or secondary buttons, cards or chips.

## Shapes

Radii derive from one base (`--radius`, 0.75rem) and grow with the size of the thing: small rounded squares for service chips at 1.5rem (0.6rem radius), 1.05rem for inputs, menus, rail links and default chips, 1.35rem for sheets, tables, graph nodes and the canvas, 1.65rem for dialogs, the auth sheet and the relay demo panel. Everything pressable or status-like is a full pill: buttons, badges, tabs and their track, switches, the skip link, the avatar, and every calendar dot. Borders are rare: inputs and outline buttons carry a 1px control edge, table rows a hairline, and a graph node a 2px border only when it is selected (leaf) or has an issue (problem).

## Components

### Buttons
Rounded pills that press into the page. Default height 2.5rem with 1.125rem side padding, label type, 0.5rem icon gap; sizes xs (1.5rem), sm (2rem), lg (3rem, label-lg). Variants: **primary** (leaf on white text, leaf lip), **action** (tomato, tomato lip; the screen's one main action, usually size lg), **outline** (white with a control-edge border; hover turns the border leaf and the ground hover wash), **secondary** (moss wash), **ghost** (transparent, hover wash), **destructive** (problem text on its tint; the confirm in a destructive dialog), **link** (leaf, underline on hover). Hover darkens a filled ground by mixing in about 10 to 12% ink; `:active` translates 2px down and drops the lip; disabled is 50% opacity with no pointer events; invalid shows a problem border and a soft problem ring. Transitions run 200ms on ease-out-expo. A mutation in flight shows an inline spinner icon inside its button, the only place a spinner appears.

### Badges and status
Full pills, 1.5rem tall, badge type. Status badges pair a 0.5rem status dot with the word: sprout for succeeded, ringed sun for running, problem for failed, an outlined control-edge dot for pending and queued, a quiet dot for cancelled and skipped. When a live run changes status, the label turns over letter by letter like a split-flap board (380ms per letter, 28ms stagger); screen readers get the whole word.

### Sheets (cards)
White, 1.35rem radius, sheet shadow, no border, 1.25rem internal spacing (0.75rem for the small size). Titles are 1rem 600 tracked tight; descriptions quiet ink; footers sit on a half-strength muted wash with a hairline above.

### Inputs and selects
2.5rem tall, 1.05rem radius, white ground, 1px control-edge border that darkens toward ink on hover and turns ring-coloured on focus; placeholder in quiet ink; caret in leaf. Disabled: muted wash at 60% opacity. Invalid: problem border plus a soft problem ring, with the message under the field naming the fix.

### Switches
2.75rem by 1.625rem pill (sm: 2.125rem by 1.25rem). Checked is leaf, unchecked is control edge, the thumb is white and slides on a 300ms ease-out-expo. In a workflow row the switch is the enable toggle, and a paused workflow greys its service chip.

### Tables (DataTable)
Every list goes through one `DataTable`: a white sheet with no outer border, caption-type column headers in quiet ink, rows separated by hairlines, hover in a 60% hover wash, selected rows in leaf tint. Filters live in the column header (a drawer below `md`). Rows rise in on first appearance, staggered 35ms each up to the ninth row. While a page change loads, the previous page stays at 60% opacity; first loads show skeleton rows under the real header.

### Navigation (the rail)
A 15rem leaf column: wordmark and sun-and-leaf mark at the top, four links (icon plus 0.95rem medium label in rail quiet), and at the bottom, past a white 14% hairline, the user card, language switch and log out. The current page sits on a white pill with the sheet shadow that slides between links on a 500ms ease-out-expo; link icons tilt 6 degrees on hover. Focus rings in the rail turn sun yellow. Below `md`, a 4rem leaf bar opens the same content in a left sheet.

### Page header
Headline h1 (also the document title), a lede sentence that names the page's state (a workflow needing attention is named in problem red), and page actions aligned bottom-right. It is static and never replaced by a skeleton.

### Service chip
A rounded square in a packet ink with the service's two-letter monogram in white 800 type: 1.5rem (sm), 2.5rem (default) or 3.5rem (lg) square. Decorative; the service name is always written next to it.

### Signature: the sowing calendar
A row of fourteen equal columns, one dot per day, read by screen readers as one image with a summary sentence. Dot size follows one ramp for the whole app (0 runs: 0.25rem hairline dot; 1: 0.5rem; 2 to 3: 0.6875rem; 4 to 7: 0.875rem; 8 to 15: 1.0625rem; 16 and more: 1.25rem). Ink: sprout for a good day, problem red if any run that day failed, sun with a 2px ink ring and a pulsing ring while one is running. Dots sprout in on mount (520ms, 22ms stagger). Day initials sit above in micro type with today in ink, and a legend underneath explains volume, failure and running. While runs load, the same columns show small skeleton dots.

### Builder
The graph canvas is a moss-wash sheet whose dot grid is the real snapping grid, with control-edge links at 2px. Step nodes are 16rem white sheets (1.35rem radius) carrying a small service chip, a 2px leaf border when selected, a problem border when invalid, and a pulse ring while running during a test. The list view numbers steps with big leaf figures joined by a hairline spine; steps enter with a short rise and reorder on the shared settle spring.

### Relay demo
On the logged-out pages, a leaf panel (1.65rem radius) shows a trigger, a condition and a reaction as white rounded blocks that light up sun yellow in turn (4.8s loop), over an example calendar captioned as an illustration.

## Do's and Don'ts

### Do:
- **Do** style components with the semantic token utilities only (`bg-primary`, `text-muted-foreground`, `shadow-sheet`); a new visual value is a new token in `src/index.css`, defined for both light and dark.
- **Do** keep tomato (#c7381f) to one main action per screen and to problems.
- **Do** draw every run summary with the sowing calendar and its one size ramp; never invent a second dot scale.
- **Do** ring every sun-yellow dot in ink (2px on calendar dots, 1px on status dots).
- **Do** use skeletons as the only loading idiom, shaped like what they replace and taken from `ui-kit/skeletons.tsx`; mutations show state on their own button.
- **Do** put table filters in their column header, and render loading and empty states inside the table body under the real header.
- **Do** keep text at WCAG AA (4.5:1) and control boundaries, status dots and the focus ring at 3:1; every focusable element shows the 3px ring with a 2px offset.
- **Do** let light and dark follow `prefers-color-scheme`, and let reduced motion turn every animation token into a 160ms fade with loops stopped.
- **Do** use the ease-out-expo curve (`cubic-bezier(0.16, 1, 0.3, 1)`) for state changes of 150 to 300ms and the single settle spring for layout moves.

### Don't:
- **Don't** introduce a grey SaaS palette or a blue primary; neutrals stay green-tinted and the primary is leaf.
- **Don't** write a hex, px or arbitrary value (`bg-[#…]`) in a component.
- **Don't** add borders around sheets or a second shadow style; depth is the sheet or the lift shadow.
- **Don't** put the 2px lip on anything but a filled leaf or tomato pill, and never make it black or sideways.
- **Don't** hard-code a list of services or their colours; packet inks are hashed from the service id.
- **Don't** use a spinner, a "Loading…" string or a blank region in place of content.
- **Don't** add an eyebrow or kicker above a page heading; the headline and its lede carry the page.
- **Don't** orchestrate page loads: a page rises in once (420ms), rows stagger only on first appearance.
