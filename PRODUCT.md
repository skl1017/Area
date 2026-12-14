# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

(The repository also ships an Expo Android client in `frontend/mobile`; this file and the design work it drives cover the web client in `frontend/web`. The mobile client and `frontend/shared` are out of scope for web redesigns.)

## Users

- **People automating their own accounts.** They connect services (Linear, GitHub, Gmail, Discord, Telegram…) and build workflows: one trigger, an optional condition, then actions. They come back to check that runs went through, fix a failing step, or switch a workflow on or off.
- **The Epitech jury.** The web client is demonstrated live at the milestones (MVP 16/12, Final). It must read as a finished product within seconds and make the workflow engine legible while someone watches.

Both audiences count equally: the redesign has to hold up in a demo and in daily use.

## Product Purpose

AREA is an automation suite in the spirit of IFTTT / Zapier: a trigger in one service starts a run that executes a chain of actions in others. The web client is the only place to build workflows (graph and list editor); it also lists workflows, shows run history with per-step inputs and outputs, and manages connections to third-party services. Success: a user goes from an empty account to a working, tested workflow without help, and can tell at a glance whether their automations are healthy.

## Positioning

The engine is visible rather than magic: workflows are stored as a graph of nodes and edges, validated on save with precise per-field errors, versioned immutably, testable on demand, and every run exposes each step's status, inputs and outputs. Templates `{{ nodeId.key }}` reference earlier steps explicitly and are never evaluated as code.

## Operating Context

- Desktop browser for building (the graph canvas is desktop-only; below `md` the builder falls back to the list view). Mobile browsers get card lists instead of tables.
- Served behind a Traefik gateway at `/api/v1`; catalog of services/nodes comes from the server (`/api/v1/catalog`), never hard-coded in the client.
- French and English (i18next); every string goes through locale files.

## Capabilities and Constraints

- Pages: home (service catalog), login / register / email verification / OIDC callback, workflows list, workflow builder (new / edit, graph + list views, step picker, step editor, reference picker, test run panel), runs list and run detail (live via SSE), connections (OAuth connect / disconnect, callback).
- Stack (fixed): React 19 + Vite, TanStack Router (file routes), TanStack Query, TanStack Form, TanStack Table, React Flow (`@xyflow/react`), shadcn/ui (radix-nova style) on Tailwind v4, lucide icons, sonner toasts. The `motion` library is approved for animation. Entry chunk must stay under 500 kB.
- Frontend rules in `frontend/.claude/rules/` are binding: skeletons are the only loading idiom; table filters live in their column header; every list goes through the shared `DataTable`; mutations in feature folders.
- Engine rules are binding (one trigger, at most one condition and never in a branch, no cycles, no merges).
- The redesign may restructure flows (onboarding, home, builder ordering) as long as engine rules and API contracts hold.

## Brand Commitments

- Name: AREA. No logo or brand palette exists yet.

## Evidence on Hand

- Real catalog data comes from the running stack (`make dev`). No testimonials, metrics or customer names exist: do not invent any.

## Product Principles

1. Show the engine: state, step order and data flow are always visible, never hidden behind magic.
2. Clear failure: every error names the step, the field and the fix.
3. One builder, two readings: the graph and the list edit the same draft and stay equivalent.
4. Demo-ready means daily-ready: no effect that would slow down a returning user.

## Accessibility & Inclusion

WCAG 2.1 AA is a hard requirement: text contrast 4.5:1, control boundaries and focus ring 3:1, a visible 3px focus ring, skip link, screen-reader announcements for builder edits, keyboard moves on the canvas, `prefers-reduced-motion` honored. Light and dark themes both follow `prefers-color-scheme`.
