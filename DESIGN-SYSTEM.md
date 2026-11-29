# Design system

Veyra's own interface is built to the standard it measures in other sites: a documented token set, one type scale, consistent spacing, real contrast, and no component that hardcodes a colour.

- [1. Principles](#1-principles)
- [2. Colour tokens](#2-colour-tokens)
- [3. Typography](#3-typography)
- [4. Spacing, radii, elevation](#4-spacing-radii-elevation)
- [5. Layout and density](#5-layout-and-density)
- [6. Component classes](#6-component-classes)
- [7. React component kit](#7-react-component-kit)
- [8. Workspace patterns](#8-workspace-patterns)
- [9. Motion](#9-motion)
- [10. Responsive rules](#10-responsive-rules)
- [11. Accessibility](#11-accessibility)
- [12. Theming](#12-theming)
- [13. Content and honesty conventions](#13-content-and-honesty-conventions)
- [14. Implementation notes](#14-implementation-notes)
- [15. Adding a component](#15-adding-a-component)

---

## 1. Principles

1. **Tools, not marketing.** The workspace is dense, tabular and keyboard-friendly. Marketing pages get display type and generous space; workspaces get 13px base type and information per viewport.
2. **Tokens only.** Components reference `var(--color-*)` and spacing variables. A literal hex in a component is a bug.
3. **State is visible.** Every asynchronous action shows queued/running/failed with the real reason. No spinner that hides an error.
4. **Evidence over assertion.** Findings show their measured value, confidence basis and affected devices. Captures show dimensions, engine, scale and TTL.
5. **Honest degradation.** Unavailable engines, missing profiles, expired captures, partial renders and unconfigured AI all render an explanation, never a placeholder that looks like data.
6. **Dark by default, light by choice.** Both themes are complete token sets, not a filter over one another.

---

## 2. Colour tokens

### Dark (default, `:root`)

| Token                   | Value     | Use                             |
| ----------------------- | --------- | ------------------------------- |
| `--color-bg`            | `#101310` | Page background                 |
| `--color-bg-2`          | `#171B18` | Recessed areas, code wells      |
| `--color-surface`       | `#202621` | Panels, cards                   |
| `--color-surface-2`     | `#262D27` | Raised panel, selected row      |
| `--color-text`          | `#F3F4EF` | Primary text                    |
| `--color-text-2`        | `#A2AAA1` | Secondary text                  |
| `--color-text-muted`    | `#737D74` | Metadata, mono captions         |
| `--color-accent`        | `#8FAE96` | Links, active state, focus ring |
| `--color-accent-hover`  | `#A9C4AF` | Hover on accent                 |
| `--color-accent-ink`    | `#101310` | Text on an accent fill          |
| `--color-border`        | `#303832` | Default hairline                |
| `--color-border-strong` | `#3D473F` | Emphasised hairline, hover      |
| `--color-success`       | `#78B58C` | Completed, saved, measured      |
| `--color-warning`       | `#D5AD67` | Partial, estimated, pending     |
| `--color-error`         | `#D77F79` | Failed, blocked, critical       |
| `--color-info`          | `#86A8BD` | Neutral notices                 |

### Light (`[data-theme='light']`)

| Token                                            | Value                                         |
| ------------------------------------------------ | --------------------------------------------- |
| `--color-bg`                                     | `#F6F7F4`                                     |
| `--color-bg-2` / `--color-surface`               | `#FFFFFF`                                     |
| `--color-surface-2`                              | `#EEF0EB`                                     |
| `--color-text` / `-2` / `-muted`                 | `#14181A` / `#4A544C` / `#6C766E`             |
| `--color-accent` / `-hover` / `-ink`             | `#2F6B45` / `#245636` / `#FFFFFF`             |
| `--color-border` / `-strong`                     | `#D8DCD6` / `#C2C8C1`                         |
| `--color-success` / `warning` / `error` / `info` | `#2F7A4A` / `#8A6420` / `#A8413A` / `#2F5F7A` |

The light accent is a darker green than the dark theme's, because `#8FAE96` on white fails contrast for text. Both palettes were chosen so body text clears WCAG AA (4.5:1) against its background — the same rule Veyra audits in other sites.

Semantic use is fixed: `success` = it completed and is verified; `warning` = partial, estimated, pending or degraded; `error` = failed, blocked or critical; `info` = neutral explanation. A colour never carries meaning alone — every status also has a text label.

---

## 3. Typography

Three self-hosted variable fonts (no external origins; the CSP forbids font CDNs):

| Token            | Family                      | Use                                                    |
| ---------------- | --------------------------- | ------------------------------------------------------ |
| `--font-ui`      | **Inter Variable**          | All interface text                                     |
| `--font-display` | **Manrope Variable**        | Marketing headlines, page titles                       |
| `--font-mono`    | **JetBrains Mono Variable** | URLs, ids, dimensions, JSON, CSS, logs, table numerics |

Scale (base 13px — dense tooling, not a brochure):

| Token            | Size                                      | Use                                      |
| ---------------- | ----------------------------------------- | ---------------------------------------- |
| `--text-xs`      | 0.6875rem (11px)                          | Technical metadata only; never body copy |
| `--text-sm`      | 0.75rem (12px)                            | Table cells, secondary text              |
| `--text-base`    | 0.8125rem (13px)                          | Default body                             |
| `--text-md`      | 0.875rem (14px)                           | Emphasised body, list titles             |
| `--text-lg`      | 1rem (16px)                               | Card titles                              |
| `--text-xl`      | 1.25rem (20px)                            | Panel headings                           |
| `--text-2xl`     | 1.625rem (26px)                           | Workspace page titles                    |
| `--text-3xl`     | `clamp(1.75rem, 1.2rem + 2.2vw, 2.75rem)` | Document/marketing headings              |
| `--text-display` | `clamp(2.25rem, 1.4rem + 4.2vw, 4.25rem)` | Hero only                                |

Rules: mono for anything machine-produced (URLs, ids, pixel values, tokens, statuses in tables); sentence case for UI labels; `.label` class for uppercase 10–11px section captions with letter-spacing; no text below 11px; line-height 1.45–1.6 for body, 1.1–1.2 for display.

---

## 4. Spacing, radii, elevation

**Spacing** — a 9-step scale, all components snap to it:

`--space-1` 4 · `--space-2` 8 · `--space-3` 12 · `--space-4` 16 · `--space-5` 24 · `--space-6` 32 · `--space-7` 48 · `--space-8` 64 · `--space-9` 96 (px)

**Radii** — `--radius-xs` 3 · `-sm` 5 · `-md` 8 · `-lg` 12 · `-pill` 999. Panels and inputs use `-md`; chips and badges use `-pill`; nested elements use a smaller radius than their container.

**Elevation** — `--shadow-sm/md/lg` plus `--focus-ring: 0 0 0 2px var(--color-bg), 0 0 0 4px var(--color-accent)`. The double ring keeps focus visible on both light and dark surfaces. Elevation is used sparingly: dialogs, popovers and toasts. Panels rely on a hairline border, not a shadow, because dense grids of shadowed cards read as noise.

`--header-h: 56px` is the sticky navigation height; sticky offsets derive from it.

---

## 5. Layout and density

| Surface             | Max width                                         | Gutter                   |
| ------------------- | ------------------------------------------------- | ------------------------ |
| Marketing pages     | 1200px (`PageHeader`) / 6xl–5xl per section       | 16px                     |
| Workspaces          | 1600px                                            | 12–16px (`px-3 sm:px-4`) |
| Documents (`/docs`) | 1400px with a 256px nav rail and a 220px TOC rail | 16px                     |
| Settings            | 1400px                                            | 16px                     |

Workspace grid patterns:

- **Three-column lab** (inspect, redesign): `xl:grid-cols-[minmax(0,1fr)_minmax(0,370px)]` and `xl:grid-cols-[minmax(0,290px)_minmax(0,1fr)_minmax(0,340px)]`. `minmax(0,…)` is mandatory — without it a long URL blows out the track.
- **Stat rows**: `grid-cols-2 sm:grid-cols-3 xl:grid-cols-6`.
- **Capture galleries**: `grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5`.
- **Tables** scroll inside a `max-h-[52vh]`–`max-h-[62vh]` container so filters stay visible.
- Mobile adds a bottom tab bar and collapses rails into stacked panels; there is a `pb-16 lg:pb-0` reservation for the bar.

---

## 6. Component classes

Defined once in `@layer components` (`src/app/globals.css`), used everywhere:

| Class                                                              | Purpose                                                                        |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `.panel`                                                           | Surface + hairline border + `--radius-md`; the base container                  |
| `.panel-raised`                                                    | `--color-surface-2` for nested emphasis                                        |
| `.label`                                                           | Uppercase 10–11px caption, letter-spacing, `--color-text-muted`                |
| `.mono`                                                            | Mono font, tabular numerals, slight negative letter-spacing                    |
| `.btn` + `.btn-primary/secondary/ghost/danger` + `.btn-sm/.btn-lg` | Buttons; disabled state reduces opacity and blocks hover                       |
| `.field`                                                           | Input/textarea/select surface with focus ring                                  |
| `.chip`                                                            | Pill for filters, tags and metadata; `aria-pressed` when interactive           |
| `.table`                                                           | Dense table: sticky-ready header, hairline rows, hover highlight               |
| `.text-muted` / `.text-2`                                          | Semantic text colours                                                          |
| `.bg-app` / `.bg-panel`                                            | Semantic backgrounds                                                           |
| `.skeleton` / `.spin` / `.pulse`                                   | Loading states (shimmer, spinner, live-dot pulse)                              |
| `.compare-frame` / `.compare-top` / `.compare-handle`              | Before/after slider chrome                                                     |
| `.section-overlay`                                                 | Detected-section box + label, `[data-selected='true']` variant                 |
| `.md` + `.md-*`                                                    | Document renderer styles (headings, lists, tasks, code, quotes, tables, rules) |
| `.grid-lines`                                                      | Decorative engineering-grid backdrop on marketing headers                      |
| `.no-scrollbar`                                                    | Horizontal filter strips                                                       |

---

## 7. React component kit

`src/components/ui.tsx` — dependency-free, typed, accessible:

| Component                                | API highlights                                                                                  |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `Button`                                 | `variant`, `size`, `loading` (renders an inline spinner and disables), spreads native props     |
| `Field`                                  | `label`, `hint`, `error`, `required`, `htmlFor` — the only way to label a control               |
| `Input` / `Textarea` / `Select`          | `.field` styling, `invalid` flag, native props                                                  |
| `Panel`                                  | `title`, `actions`, `dense`, semantic `<section>` with a bordered header                        |
| `Stat`                                   | `label`, `value`, `hint`, `tone` (`ok`/`warn`/`bad`)                                            |
| `ProgressBar`                            | `value`, `max`, `label`, `tone`                                                                 |
| `Tabs<T>`                                | Generic over the tab id union; `role="tablist"`, `aria-selected`, `aria-controls`, count badges |
| `Chip`                                   | `active`, `onClick` (renders a `<button>` with `aria-pressed`) or plain `<span>`                |
| `StatusPill`                             | Maps any status string to a colour; pulses for live states                                      |
| `PriorityBadge`                          | `critical`/`high`/`medium`/`low`/`informational`                                                |
| `Dialog`                                 | Focus trap, `Escape` to close, focus restore, `aria-labelledby`, `width`                        |
| `EmptyState`                             | `icon`, `title`, `body`, `action` — the standard "nothing here yet, and why"                    |
| `ErrorNote` / `InfoNote`                 | `role="alert"` / tone-coloured note; `onDismiss`                                                |
| `Skeleton`                               | Shimmer placeholder with a real footprint                                                       |
| `Tooltip`                                | Hover/focus label                                                                               |
| `ToastProvider` / `useToast`             | `push(message, tone)`; stacked, auto-dismissing, `aria-live`                                    |
| `useConfirm`                             | Promise-based `confirm(title, body)` + the dialog element to render                             |
| `formatDate` / `formatBytes` / `timeAgo` | The only formatters; no ad-hoc date math in views                                               |

Feature components: `ScreenshotViewer` (zoom 0.15–6×, fit/1:1, section overlays with confidence, manual region selection reported in CSS pixels, reload key), `CompareSlider` (pointer + keyboard `←/→/Home/End`, before/after labels, aspect hint), `AiChat` (transcript, engine chip, suggestions, undo/redo, applied/rejected operations), `RecommendationCard` (accept/reject/dismiss/revisit, evidence disclosure), `CommandPalette` (fuzzy scoring, listbox semantics, grouped commands), `AppNav` (public vs authenticated links, project subnav, mobile menu + bottom tabs, ⌘K), `ThemeToggle`.

`icons.tsx` is ~40 inline SVGs with a shared `base()` prop factory — no icon dependency, which keeps the CSP free of third-party origins.

---

## 8. Workspace patterns

Repeated shapes, so a new screen reads as part of the product:

1. **Header**: `.label` eyebrow → `text-2xl` title → `text-sm text-2` one-line description naming the project and what the screen does → action buttons on the right.
2. **Stat row**: six `Stat` tiles summarising the screen's nouns, each with a hint that carries the honest caveat (`"12 temporary (24h TTL)"`).
3. **Notice band**: `InfoNote`/`ErrorNote` for capability gaps (no AI provider, engine unavailable, no profile, expired capture) placed above the work area, never buried.
4. **Filter bar**: a `Panel dense` with search, selects, kind chips and a `mono` count `"37 of 128"`.
5. **Work area + right rail**: content left, `Tabs` + contextual panels right, ending with an "Honesty notes" panel listing what the screen cannot show.
6. **Tables** for enumerable records (pages, tasks, exports, audits) with `StatusPill`, mono numerics and inline row actions.
7. **Galleries** for images, with device/kind captions and a saved-vs-temporary marker.
8. **Dialogs** for destructive or multi-field actions, always with a `useConfirm` restating what will be lost.

---

## 9. Motion

Three keyframes only: `veyra-shimmer` (skeletons), `veyra-spin` (loaders), `veyra-pulse` (live status dots). Transitions are 120–180ms on colour/opacity/transform.

`@media (prefers-reduced-motion: reduce)` disables animations and transitions globally. Nothing essential is conveyed by motion alone — a pulse accompanies a text status.

---

## 10. Responsive rules

| Breakpoint      | Behaviour                                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------------------------- |
| < 640px         | Single column; rails stack below the work area; bottom tab bar; tables scroll horizontally; stat rows go 2-up |
| 640–1024px      | 2–3 column stat/galleries; filters wrap                                                                       |
| ≥ 1280px (`xl`) | Two/three-column workspace grids engage; the docs nav rail appears                                            |
| ≥ 1536px        | Galleries reach 5 columns; max width caps at 1600px                                                           |

Non-negotiables: no fixed pixel widths on containers, `minmax(0,…)` in every grid track that holds text, `truncate` + `title` on any mono URL, `max-h` + `overflow-auto` on long lists so headers and filters stay reachable, and touch targets ≥ 32px on mobile (the product audits 44px in others; the compact tooling rail is the documented exception, with primary actions larger).

---

## 11. Accessibility

- Semantic landmarks: `header`, `nav`, `main#main`, `aside`, `footer`; one `h1` per screen.
- Every control has a label — visible or `sr-only`. Icon-only buttons carry `aria-label`.
- `Tabs` uses `role="tablist"`/`tab`/`tabpanel` with `aria-selected` and `aria-controls`; panels have matching ids.
- Toggles use `aria-pressed`; live regions use `aria-live` (toasts) and `role="alert"` (errors).
- Dialogs trap focus, close on `Escape`, and restore focus to the invoker.
- The compare slider is keyboard-operable (`←/→`, `Home/End`) and announces both labels.
- Focus ring is `--focus-ring` (2px bg + 4px accent) and never removed.
- Colour is always paired with text: status pills show the word, priority badges show the word, tone-coloured stats show a hint.
- Images carry descriptive `alt` (decorative ones `alt=""`); captures describe device, kind and dimensions.
- Contrast: body text ≥ 4.5:1, metadata ≥ 4.5:1 against its surface in both themes; accent-on-surface is used for ≥ 14px text or with an underline.
- `prefers-reduced-motion` respected; no autoplaying media.
- Zoom to 200% keeps the workspace usable because layouts are fluid and rails stack.

---

## 12. Theming

`<html data-theme="dark">` is the server-rendered default. `ThemeToggle` writes `veyra-theme` to `localStorage` and flips the attribute; the light theme is a complete token override, so no component needs a theme conditional. Tokens are the only theme surface: adding a theme means adding a `[data-theme='x']` block, not touching components.

---

## 13. Content and honesty conventions

These are design decisions, not copy preferences — the UI is built to make limitations visible:

| Situation            | Required phrasing pattern                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Emulated device      | "Desktop 1440×900 @1x" + the preset's `emulationNote`; never "iPhone" or "real device"                                               |
| Heuristic detection  | Show the confidence percentage next to the box or row                                                                                |
| Inferred finding     | `estimated` chip beside `measured` ones; expected benefit is never a promised outcome                                                |
| Partial capture      | Warning naming captured vs requested height and stating the missing area was never rendered                                          |
| Partial scan         | `partial — limit reached` chip plus the note explaining which ceiling was hit                                                        |
| Blocked page         | Status `blocked` with the reason (`robots-disallowed`, `ssrf-blocked`)                                                               |
| Failed task          | The verbatim error in the table, with `attempts/maxAttempts`                                                                         |
| Preview not rendered | "Preview rendering failed. No change has been visually confirmed."                                                                   |
| No AI provider       | "No model is configured…" plus what still works and what falls back                                                                  |
| Local parser reply   | "with the built-in deterministic parser (no AI provider configured)" + a `local parser` chip                                         |
| Rule-based direction | Labelled "rule-based (derived from measured profile values — not AI-generated)"                                                      |
| Expired artefact     | `404`/"expired" state in the viewer rather than a broken image                                                                       |
| Temporary retention  | TTL stated next to counts: "34 temporary (24h TTL)"                                                                                  |
| Isolated preview     | The fidelity statement: style-level faithful; scripts, auth-gated content and live data not reproduced; original site never modified |

Formatting rules: ids shown as `mono` 8-char prefixes with the full id available in a disclosure; counts always paired with their denominator (`37 of 128`); timestamps via `timeAgo` with an absolute `title`; bytes via `formatBytes`.

---

## 14. Implementation notes

- Tailwind for layout/spacing utilities; **CSS custom properties for every colour**, so theming does not require recompiling utility classes. `tailwind.config.ts` mirrors the palette as `veyra.*` for the rare case a utility is clearer than a variable.
- Font imports come from `@fontsource-variable/{inter,manrope,jetbrains-mono}` in `src/app/layout.tsx` — self-hosted, no layout shift from a third-party CDN, CSP-compatible.
- `next/font` is not used, because the CSP forbids external origins and the fontsource packages are already local.
- Dynamic values (a token's colour swatch, a band's percentage width) use inline `style` with `var()` references; that is why `style-src` keeps `'unsafe-inline'` while `script-src` stays `'self'`.
- The document renderer emits classes (`md-h`, `md-p`, `md-list`, `md-pre`, `md-table`, …) styled under `.md`, so repository markdown renders consistently without a CSS framework dependency.

---

## 15. Adding a component

1. Is it already in `ui.tsx`? Extend it rather than forking a variant.
2. Colours from tokens, spacing from the scale, radii from the radius tokens. No literals.
3. States: empty (with a reason), loading (skeleton with the real footprint), error (verbatim message), success, and partial/degraded if the data can be.
4. Keyboard reachable, labelled, and `aria-pressed`/`aria-current` where it toggles or navigates.
5. Responsive: check 360px, 768px, 1440px. Use `minmax(0,…)` in grids.
6. `prefers-reduced-motion` safe.
7. If it displays a measurement, show the unit, the source device and whether it is measured or estimated.
8. If it can fail because of an environment gap, render the gap.
