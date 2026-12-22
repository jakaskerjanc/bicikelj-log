# bicikelj-log

Polls the BicikeLJ GBFS feed every 5 minutes and appends per-station availability
to Azure Blob Storage (step 1), and rebuilds "typical availability" profiles once a
day from that history (step 2, see `docs/superpowers/specs/2026-09-23-typical-availability-design.md`).

## Repository layout

- `backend/` — Python package, tests and Dockerfile for the container jobs.
- `frontend/` — static Mapbox web app (Vite + React + TS) that shows the typical profiles; deployed to GitHub Pages.
  Commands below run from the repo root.
- `infra/` — Bicep for all Azure resources (shared).
- `docs/` — specs and plans.

## Local dev

```bash
pip install -e "./backend[dev]"
# start Azurite for storage tests
docker run -d -p 10000:10000 mcr.microsoft.com/azure-storage/azurite \
  azurite-blob --blobHost 0.0.0.0
pytest backend -v
```

## Run one poll locally (against Azurite)

```bash
export AZURE_STORAGE_CONNECTION_STRING="UseDevelopmentStorage=true"
export BICIKELJ_CONTAINER=bicikelj
python -m bicikelj_log
```

## Typical availability (daily build)

`python -m bicikelj_log.build_typical` reads the last 56 local days of `status/`,
computes 8 profiles (Mon–Sun + holiday, 96 × 15-min slots per station) and publishes
gzipped JSON to the public container:

```
https://<publicStorageAccount>.blob.core.windows.net/typical/v1/meta.json
https://<publicStorageAccount>.blob.core.windows.net/typical/v1/{mon,tue,wed,thu,fri,sat,sun,holiday}.json
```

The exact base URL is the `publicBaseUrl` deployment output. In Azure it runs as
`bicikelj-typical-job` daily at 01:30 UTC. Trigger it manually after the first deploy:

```bash
az containerapp job start -n bicikelj-typical-job -g bicikelj-rg
```

After the first deploy, wait ~5 minutes before this: new role assignments take time to
propagate, and an early 403 (and failure-alert email) is not a bug.

Locally (Azurite) both containers live in the dev account:

```bash
export AZURE_STORAGE_CONNECTION_STRING="UseDevelopmentStorage=true"
python -m bicikelj_log.build_typical
```

It exits 1 and publishes nothing until at least one full local day of data exists.

What the build does (half-life, empirical-Bayes shrinkage, calibrated probabilities,
special days, typical range, nowcast table): `docs/superpowers/specs/2026-12-08-availability-accuracy-design.md`;
the shrinkage K per station: `docs/superpowers/specs/2026-12-09-per-station-k-design.md`.
The job's log line also counts `dead_polls` (0 bikes and 0 docks while renting, dropped).

## Recorded history

The daily job also writes yesterday's file (local time) with every station's bikes and free docks at
every poll, about 16 KB gzipped per day, next to the typical profiles:

```
.../typical/v1/history/YYYY-MM-DD.json  {"date", "ts": [epoch s], "stations": {id: {"bikes": [], "docks": []}}}
.../typical/v1/history/index.json       {"days": ["YYYY-MM-DD"]}
```

The arrays run parallel to `ts`; `null` means nothing usable was recorded (station missing, not renting,
or a dead sensor). The app's **History** view shows the value nearest the chosen time, and "no data" if
there is none within 10 minutes. These files are public.

### Backfill

`python -m bicikelj_log.backfill_history` publishes every recorded day up to yesterday that has no file
yet, so it is safe to re-run (also to fill a day the nightly job missed). `--from` / `--to` limit the
range, `--overwrite` rebuilds, `--dry-run` only lists the days.

Against Azure it uses your `az login`. You need data roles on both storage accounts (being subscription
Owner is not enough); new role assignments take a few minutes to apply:

```bash
ME=$(az ad signed-in-user show --query id -o tsv)
RAW=<rawStorageAccount> PUB=<publicStorageAccount>   # az storage account list -g bicikelj-rg -o table
id() { az storage account show -n "$1" -g bicikelj-rg --query id -o tsv; }
az role assignment create --assignee "$ME" --role "Storage Blob Data Reader" --scope "$(id $RAW)"
az role assignment create --assignee "$ME" --role "Storage Blob Data Contributor" --scope "$(id $PUB)"

pip install -e ./backend
export BICIKELJ_STORAGE_ACCOUNT_URL=https://$RAW.blob.core.windows.net
export BICIKELJ_PUBLIC_ACCOUNT_URL=https://$PUB.blob.core.windows.net
python -m bicikelj_log.backfill_history --dry-run
python -m bicikelj_log.backfill_history
```

Locally (Azurite) set only `AZURE_STORAGE_CONNECTION_STRING="UseDevelopmentStorage=true"`.

## Analytics summaries

The Analytics page reads small per-day, per-station summaries of the recorded history, published
under `typical/v1/`:

- `analytics/YYYY-MM.json`: one month. Per day the polled minutes per hour, and per station the
  pickups and returns per hour, the bikes added and removed by likely restocking, and how often the
  station was empty or full.
- `analytics/index.json`: the published months and one small row per day.

Fields and definitions are in the
[design spec](docs/superpowers/specs/2026-12-22-analytics-page-design.md). The nightly job rebuilds
the month that contains yesterday, then the index.

To build the months recorded before this existed, or to apply a changed definition:

```bash
python -m bicikelj_log.backfill_analytics --dry-run
python -m bicikelj_log.backfill_analytics            # optional: --from 2026-09 --to 2026-11
```

It reads and writes only the public account, so it needs Storage Blob Data Contributor there and
nothing on the raw account. `BICIKELJ_STORAGE_ACCOUNT_URL` must still be set, because the shared
configuration requires it. It always overwrites. After a `backfill_history` of an earlier month, run
it too.

## Saved weather

Rain and temperature at Ljubljana Bežigrad come from ARSO's archive
([meteo.arso.gov.si](https://meteo.arso.gov.si/)); its terms allow reuse with the credit `Vir: ARSO`.
Published under `typical/v1/`:

- `weather/YYYY-MM.json`: hourly rain (mm) and temperature (°C) per local day. The saved archive.
- `weather/daily.json`: daytime (06:00-22:00) rain and mean temperature per day, what the page reads.

The nightly job asks for the last 35 days, because ARSO runs a day or so late and corrects values. A
saved value is never replaced by a missing one. A weather failure is logged (`"ok": false`) but does
not fail the job, so nobody is emailed about it.

Backfill (needs only Storage Blob Data Contributor on the public account):

```bash
python -m bicikelj_log.backfill_weather            # optional: --from 2026-09-11 --to 2026-12-20
```

The endpoint is undocumented. If it can't be reached from Azure (see the nightly log line), run the
backfill command from any other machine; bike data is unaffected.

## Backtest

`python -m bicikelj_log.backtest` replays the nightly build leave-future-out: for each test
day it builds the profiles the 01:30 job would have published that morning (using the
production `build_profiles` / `build_calibrated`, from earlier days only) and scores them
against the day's real per-slot values (bikes/docks MAE, `p_empty` / `p_full` Brier), next
to the pre-2026-12 recipe (`legacy`) and simple baselines. It also prints how often each map
colour band of the published `p_empty` / `p_full` was actually empty / full.

It reads raw status files from a local directory. Download them read-only (key auth via
your `az login`; the key is never printed), into a scratch directory outside the repo:

```bash
az storage blob download-batch --account-name <rawStorageAccount> -s bicikelj \
  --pattern 'status/*' --auth-mode key -d /tmp/bicikelj-raw
cd backend
python -I -m bicikelj_log.backtest --data /tmp/bicikelj-raw                # last 21 full days
python -I -m bicikelj_log.backtest --data /tmp/bicikelj-raw --end-offset 21 --csv per_day.csv
```

The last local day in the data is treated as partial (today), and public holidays are not
scored. It needs at least 21 days of history before the first test day. Each test day
rebuilds ~25 profile sets, so 21 days take about 9 minutes on 8 cores (`--jobs`, default
up to 8). Treat downloaded data as untrusted (`python -I`). Differences under ~1 % are within
noise; see the review (`docs/research/2026-12-08-data-and-methodology-review.md` §4.7).

## Frontend (typical availability map)

`frontend/` is a static site that reads the published `typical/v1/*.json` and shows each
station's chance of being empty (bikes) or full (docks) for any weekday and 15-minute
slot. Live at `https://bicikelj.jakas.si/`. Design:
`docs/superpowers/specs/2026-10-01-typical-availability-frontend-design.md`.

The **Live** button in the availability panel switches the map to the stations' current
bikes / free docks, read straight from the operator's GBFS `station_status.json` (CORS-open)
and refreshed every 30 s while the tab is visible. Override the feed with
`VITE_LIVE_STATUS_URL` if needed. The trip planner reads the same feed: for pickups and
drop-offs within 8 hours it shows a live-adjusted forecast (labelled "Live forecast")
instead of the typical value; see `docs/superpowers/specs/2026-12-08-availability-accuracy-design.md` §3.

```bash
cd frontend
npm ci
cp .env.example .env.local   # then fill in both values
npm run dev                  # http://localhost:5173/
npm test && npm run typecheck
```

**Analytics** (`#analytics`, linked beside the About button) shows totals, pickups over time and by
hour, busiest, emptiest and fullest stations, a morning and afternoon net gain/loss map, and how usage
changed with rain and temperature. It reads `analytics/` and `weather/daily.json` (see "Analytics
summaries" and "Saved weather") and does all aggregation in the browser. Design:
`docs/superpowers/specs/2026-12-22-analytics-page-design.md`.

Before the backend has published anything, use synthetic data:

```bash
npm run fake-data
VITE_DATA_BASE_URL=/dev-data/v1/ npm run dev
```

The `frontend` workflow tests every PR and deploys `main` to GitHub Pages. One-time setup:

1. Repo Settings → Pages → Source: **GitHub Actions**; Custom domain: `bicikelj.jakas.si`,
   with DNS `CNAME bicikelj → jakaskerjanc.github.io`; then tick **Enforce HTTPS**.
2. Mapbox: create a public (`pk.`) token with URL restrictions
   `https://bicikelj.jakas.si/` and `http://localhost:5173`.
3. Repo secret `MAPBOX_TOKEN` = that token; repo variable `DATA_BASE_URL` = the
   `publicBaseUrl` deployment output (ends in `/typical/v1/`).

## Deploy to Azure

Infra is defined in `infra/main.bicep` and deployed via the `deploy` GitHub Actions
workflow (`workflow_dispatch`, manual trigger only — it never runs on push).

1. Push to `main` → GitHub Actions builds and pushes the image to ghcr.io.
2. Make the ghcr package **public** so Container Apps can pull it.
3. One-time: create an Azure AD app registration with a federated credential for
   this repo's GitHub Actions OIDC, grant it Contributor + User Access Administrator
   on the target resource group, and set `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`,
   `AZURE_SUBSCRIPTION_ID`, `ALERT_EMAIL` (address to notify on job failures) as
   repo secrets.
4. Run the `deploy` workflow from the Actions tab (Run workflow), passing the
   resource group name.
5. Manual test run: `az containerapp job start -n bicikelj-log-job -g bicikelj-rg`.
6. Verify blobs appear under `status/YYYY/MM/DD.jsonl` in the storage account.

A failed execution of either job (`bicikelj-log-job` or `bicikelj-typical-job`) emails
`ALERT_EMAIL` via an Azure Monitor alert on that job's `Executions` metric. Each job has
its own alert, but both notify the same action group, so no extra deploy parameters are
needed. The alerts are stateful (auto-resolve), so a sustained outage sends one email
when it fires and one when it resolves, not one per failed run.

Region defaults to `francecentral`: subscription policy allows only a few EU regions,
and `germanywestcentral` hits the Container Apps environment quota.

To preview or apply changes locally instead of via CI:

```bash
az deployment group create -g bicikelj-rg -f infra/main.bicep -p alertEmailAddress=you@example.com
```
