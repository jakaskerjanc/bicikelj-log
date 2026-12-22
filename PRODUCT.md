# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

BicikeLJ bike-share riders in Ljubljana in two equally important moments:
- **On-the-go mobile checks:** checking right before walking to a station whether a bike or free dock is available now or likely in the next few minutes, or planning a quick trip.
- **Desktop planning ahead of time:** checking typical weekday or holiday availability patterns for commutes and recurring trips, and comparing station reliability along a route.

## Product Purpose

Show how likely each BicikeLJ station in Ljubljana is to have a bike or free dock at any weekday/holiday and 15-minute time slot, alongside live station counts and a reliability-aware trip planner. Success means riders can answer "will there be a bike/dock there?" and "which stations should I pick for this trip?" in seconds on both phone and desktop.

## Positioning

Unlike a live-only bike-share map that shows current counts with no memory, this app builds 8-week recency-weighted typical profiles (with calibrated empty/full probabilities and usual count ranges) from 5-minute GBFS polls, and blends them with live counts to produce near-term **Live forecast** probabilities for trips within 8 hours.

## Operating Context

- Runs as a static web app at `https://bicikelj.jakas.si/` with no custom API server.
- Reads precomputed static JSON profiles (`typical/v1/meta.json` and `{mon..sun,holiday}.json`) published daily from Azure Blob Storage.
- Reads the operator's CORS-open GBFS `station_status.json` feed directly in the browser, refreshing every 30 seconds while visible.
- Uses Mapbox GL JS for the map, geocoding/directions for the trip planner, and `@visx` for the per-station day chart.
- Existing UI language is English. Both layout and copy/labels are open to rethinking for clarity, while preserving all underlying factual accuracy and features.

## Capabilities and Constraints

- **Availability views:** Typical (by weekday/holiday and 15-minute slot, 96 slots/day) and Live (current bikes/free docks, refreshed every 30 s, with stale and error states).
- **Mode toggle:** Bikes (chance empty / count of bikes) and Docks (chance full / count of free docks).
- **History:** a third view picks any past date and time and shows each station's recorded bikes and free docks (nearest poll within 10 minutes, with its time), with that day's actual counts in the station chart.
- **Station detail:** Station name, live counts (when in Live mode), typical count and empty/full probability, usual range, capacity, low-confidence flag, and interactive 24-hour bar chart (48 half-hour bars on phones, 96 15-minute bars on desktop) that lets users jump to a slot.
- **Trip planner:** From/To place search (station search, Mapbox geocoding, current location for From, pick-on-map / draggable A & B pins constrained to Ljubljana boundary), swap/close controls, Leave at / Arrive by toggle, Safe / Risky threshold toggle, and route result showing walking/biking legs, duration, pickup/dropoff chances, Live forecast vs Typical source labels, walking-is-faster case, no-station-within-1-km case, past-time warning, and retry states.
- **Analytics:** a scrolling page at `#analytics` with a date range and a weekday / weekend filter: totals, pickups over time (with rain and temperature) and by hour, busiest / most often empty / most often full stations, morning and afternoon net gain or loss on a map, and usage on rainy, warmer and colder days. Figures are estimates from 5-minute counts; there are no trips or routes.
- **About dialog:** Explains the 5-minute logging, 8-week profiles, Typical vs Live, and trip planner, linking to the GitHub repository.
- **Technical constraints:** Keep existing React 19 + TypeScript + Vite + Mapbox GL JS + `@visx` stack; maintain passing `npm test` (Vitest) and `npm run typecheck`; keep mobile tap targets accessible (44 px minimum) and `prefers-reduced-motion` support.
- **Open for redesign:** Both layout structure and UI copy/labels may be reorganized or rewritten for clarity.

## Brand Commitments

No pinned brand colors or visual identity. Fresh palette and light/dark map pairing are welcome. Name remains **BicikeLJ** (Ljubljana's public bike-share system).

## Evidence on Hand

- Live/synthetic profile fixtures: `frontend/public/dev-data/v1/{meta,mon..sun}.json`
- Frontend source and tests: `frontend/src/`
- Design and methodology docs: `docs/superpowers/specs/` and `docs/research/`
- Note: `frontend/.env.local` is not checked in; live Mapbox token may not be present in local shell without env configuration.

## Product Principles

1. **Answer the reliability question first:** Make bike/dock likelihood and risk unmistakable at a glance before showing supporting detail.
2. **Equal craft on phone and desktop:** Treat thumb-reachable on-the-go mobile checks and wide-canvas desktop planning as co-equal primary modes.
3. **One unified mental model:** Keep Typical, Live, and Trip planning clearly connected (especially around the shared day/time control and live-adjusted forecast).
4. **Honest about uncertainty:** Preserve clear cues for thin/limited data, stale live feeds, failed fetches, and forecast vs. typical sources.
5. **Restraint and scanability:** Keep the map as the hero and avoid cluttering it with competing chrome.
