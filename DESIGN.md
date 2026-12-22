# Design System — BicikeLJ (Urbana Transit)

Visual system for the BicikeLJ availability & trip planner web app, inspired by Ljubljana municipal transit signage and departure timetables.

## Core Tokens

Defined in `frontend/src/styles.css`:

| Token | Value | Role |
|---|---|---|
| `--ink-shell` | `#1b2e35` | Slate-pine header bar, active day chip, destination pin (B), toast & mobile trip pill |
| `--ink-shell-soft` | `#253d46` | Subtle pill badge surface inside the slate-pine header |
| `--surface` | `#f8faf9` | Sidebar background, availability panel, trip search section |
| `--surface-raised` | `#ffffff` | Trip results pane, station popup, bottom sheet, inputs, raised segmented thumb |
| `--surface-track` | `#e6ecea` | Segmented toggle track, chance badge ground, skeleton base |
| `--text` | `#172126` | Primary text |
| `--muted` | `#4e6167` | Secondary text, labels, chart ticks, inactive controls |
| `--line` | `#d3ddda` | Primary dividers, sidebar border, input border |
| `--line-subtle` | `#e2e9e7` | Internal section dividers, leg separators |
| `--hover` | `#edf2f0` | Hover state for interactive surfaces |
| `--accent` | `#0f7a5a` | Primary emerald-pine accent, slider fill, active bike leg, start pin (A), focus ring |
| `--accent-hover` | `#0c654a` | Darker accent hover state |
| `--accent-soft` | `#e2f2ec` | Selection highlight, autocomplete hover, retry hover |
| `--danger` | `#a3201d` | Error text, stale feed alerts, below-threshold trip warnings |
| `--danger-soft` | `#fbeae9` | Subtle tinted ground for error retry button and warning chance badge |

## Availability Status Palette

Used exclusively to encode station empty/full probability (Typical) and count buckets (Live) in `frontend/src/data/colors.ts`:
- Available / 5+: `#1ea362`
- Low risk: `#f2c12e`
- Moderate risk: `#f26b3a`
- High risk / None: `#a3201d`
- No data: `#9aa0a6`

## Analytics colours

Used only on the Analytics page, never the availability palette, and always with a label or sign.

| Pair | Colours | Encodes |
|---|---|---|
| Day type | weekdays `#0f7a5a`, weekends & holidays `#7a4fb5` | the two lines of the hour chart |
| Net change | gain `#2563a8`, loss `#b4540a` (little change `#7b8a8f`) | circles on the net gain/loss map |

Rain (`#2563a8`) and temperature (`#4e6167`) sit in their own labelled strips under the trend. Trend bars are slate (`#5d757e`), the picked one `--ink-shell`.

## Analytics page patterns

In `frontend/src/analytics/`:
- **Card anatomy:** heading, optional `.a-sub` (what the figure shows), the figure, then `.a-foot` / `.a-credit` (what to keep in mind). Prose stops at `72ch`. Reference text (the measurement notes) is a `plain` section without a card face.
- **Charts:** one tab stop each, arrow keys and Home/End move inside, a dragged finger scrubs. x-axis ticks are drawn like the time slider's.
- **Column charts** (trend, hour): the picked column is read out above the chart and marked in every strip under it.
- **Dot charts** (weather): no readout; the picked dot is darkened (ringed in accent for the keyboard) only while its box is open. Taller than column charts (`224px`), with a `12px` muted title for each axis and the unit there, not on every tick.
- **Hover box:** every chart shows the picked figures beside the point on hover, tap or keyboard focus. It goes under a point near the top of a plot so it stays inside it, stays above a bare strip, and closes on Escape, a press elsewhere or a scroll.
- **Ranked lists:** ruled rows with a muted rank number and a right-aligned figure, like a departure timetable.
- **Changing the range:** the last figures stay, dimmed, with a running accent line under the filters. They stay mounted (hidden) through errors and empty selections, so choices survive and the map isn't loaded again. Skeletons are for the first load only.
- **Phones:** the sticky filters are two rows; the date fields sit behind a calendar button unless a custom range is active.

## Typography

- **Stack:** `ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif` (zero webfont delay, native clarity on mobile and desktop).
- **Tabular numerals:** Enabled (`font-variant-numeric: tabular-nums`) on clocks, trip headers, status timestamps, chance pills, chart ticks, and station counts so changing values never jitter.
- **Scale:** Brand wordmark `20px` bold (`-0.025em`); trip header `17px` bold; station heading `16.5px` bold; active day/time readout `15px` bold; body/inputs `13.5–14px`; segmented controls `13px` semibold; ticks/badges `11–12.5px`.

## Layout & Responsive Grammar

- **Desktop (≥ 640 px):** Two-column flex shell (`app-desktop`). Full-height `396px` left sidebar (`.side`) with a pinned `#1b2e35` brand header (`.side-head`) above a scrollable body containing the availability panel, trip planner, and trip results. The map occupies its own full-height pane (`.map-stage`) beside the sidebar with uniform `60px` route fit padding.
- **Mobile (< 640 px):** Vertical flex shell (`app-mobile`). Map fills the upper viewport, floating `#1b2e35` `Where to?` pill and `About` button sit at the top, selected stations open in a bottom sheet, and the availability/trip dock sits at the bottom with safe-area padding and `44px` minimum hit targets.

## Motion & Accessibility

- Short `120–140ms` ease transitions on segmented thumbs, chips, and icon buttons; all animations and transitions respect `prefers-reduced-motion: reduce`.
- Focus rings use `2px solid var(--accent)` with `2px` offset.
- Risk warnings combine color dots with an alert icon so status is never communicated by color alone.
