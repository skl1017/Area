---

version: 1
slug: "src"
primary_target: "src"
related_targets: []
---

# Surface brief: AREA web client (whole app)

- Scope: every page of `frontend/web` (shell, home, auth, workflows list, builder, runs list + detail, connections). Mobile app and `shared` untouched.
- Mode: Operate (the home page for logged-out visitors leans Persuade inside the same world).
- Audience/job: people building and watching their own automations; the Epitech jury watching a live demo.
- Constraints: shadcn/ui kept (restyled through tokens + variants), WCAG AA, light + dark via prefers-color-scheme, `.claude/rules` (skeletons, column-header filters, shared DataTable), `motion` library allowed, entry chunk < 500 kB, i18n FR/EN for every new string.

## Direction contract

**THESIS:** AREA's automations are things that grow on their own; the interface reads like a French seed catalogue's packet: committed leaf green, tomato red, sun yellow, a growing calendar where each day's runs are dots. It refuses the grey SaaS dashboard with one blue accent.

**OWN-WORLD:** Leaf green (#1f5a3a) owns the rail and selected states; a faintly green-white ground; white sheets with soft 18px radii and one soft shadow; tomato (#e2462c) only for the primary action and problems; sprout green for success dots; sun yellow for the avatar, running and highlights. Bricolage Grotesque everywhere (variable optical size), heavy 800 display headings tracked tight, tabular numerals. Pill buttons with a 2px bottom lip. Service chips are rounded squares in each service's colour.

**STORY:** The visitor sees at once which workflows are running, which stopped and why; clicks into the builder, adds steps, tests, watches step dots fill in live; checks runs and reconnects a service.

**FIRST VIEWPORT:** Leaf-green 240px rail (logo, Workflows / Runs / Connections / Services with counts, user card with language). Main: 46px "Your workflows" heading with a sentence naming the one that needs attention in tomato; tomato "New workflow" pill top right; status filter pills; white board table with service chip + name + trigger sentence, a 14-day dot calendar, last run, switch.

**FORM:** Seed-packet sowing calendar, grounded list position 7 of 7 (re-roll round 2). seed:56d6b5bc2541439a

**FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

## Signature and motion

- Signature move: the sowing calendar (runs per day as dots on one fixed size ramp; tomato for a day with a failure), reused in workflow rows, the runs page header and the builder.
- Raises kept: live status labels flip letter by letter when a run moves on; one dot-size ramp everywhere; the builder's grid is the real snapping grid; the next likely step is suggested one click away.
- Motion: 150-250 ms state changes with ease-out-expo; page content enters with a short rise (no orchestrated page load); list rows stagger only on first appearance (cap 200 ms); dots grow in on mount; live test steps fill as SSE events arrive. Reduced motion: opacity only.

## Recorded omissions (API truth)

- Rail counts per entry: GET /workflows and GET /runs page with an opaque cursor and send no total, so the rail shows no counts rather than a figure for one page only.
- "Failed at step N" in a workflow row: RunSummary carries no steps; only GET /runs/{id} does, and fetching it per row is not worth the requests. The row links to the run, whose timeline names the step.
- The workflows lede names the first workflow that needs an update on the current page; it does not count running workflows, for the same reason (no total).

- Rail user card: built on GET /api/v1/auth/me (declared in auth.openapi.yaml). The running stack answers 404 on it today, so the card stays hidden until auth-service serves it.

## Open decisions

- Dark theme: deep leaf ground, with the rail and demo panel a lighter deep leaf (#173f2b) so leaf still owns the shell at night.
