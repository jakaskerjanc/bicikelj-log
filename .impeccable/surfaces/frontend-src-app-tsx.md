---
version: 1
slug: "frontend-src-app-tsx"
primary_target: "frontend/src/App.tsx"
related_targets: ["frontend/src/styles.css","frontend/src/controls/TypicalPanel.tsx","frontend/src/trip/TripSearch.tsx","frontend/src/trip/TripResultView.tsx"]
---

# Surface Brief: BicikeLJ Availability & Trip Planner

Mode: operate
Audience: BicikeLJ riders in Ljubljana on both mobile (quick check before heading out) and desktop (planning ahead).
Job: Answer whether a station will have a bike or free dock (typical or live) and find reliable stations for a trip.

## Direction contract

- **THESIS:** BicikeLJ presented as a crisp Ljubljana municipal transit sidebar and live map — calm civic precision with real-time departure clarity, refusing the generic floating Google Maps white-pill overlay.
- **OWN-WORLD:** Deep slate-pine header (`#1b2e35`), cool matte off-white sidebar (`#f8faf9`), subtle mint-slate hairline dividers (`#d5dedb`), emerald-pine primary accent (`#0f7a5a`), tabular timetable numerals, and crisp status dots/pills (emerald/amber/orange/crimson) used exclusively for station availability and risk.
- **STORY:** Riders immediately toggle Typical vs Live and Bikes vs Docks, scrub a day/time with instant tabular clock feedback, inspect any station's 24-hour curve, and plan a reliability-aware trip with pickup/drop-off chances and Live forecast labels.
- **FIRST VIEWPORT:** On desktop, a full-height 396 px left sidebar with a slate-pine `BicikeLJ` header above unified availability controls, trip planner inputs, and scrollable trip legs, beside an unobstructed full-bleed map. On mobile, the map owns the upper viewport, a slim slate-pine top brand bar carries the `Where to?` trigger and `About` button, and docked panels/sheets sit within thumb reach.
- **FORM:** Urbana Transit (IMPECCABLE'S PICK, #1 of 7 grounded candidates), `seed:94ef8643547fa284`.
- **FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
