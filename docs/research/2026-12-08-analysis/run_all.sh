#!/usr/bin/env bash
# Reproduce every number in docs/research/2026-12-08-data-and-methodology-review.md
# Prereq: raw blobs downloaded read-only into ../raw (see report §4.1), analysis venv in .venv
set -euo pipefail
cd "$(dirname "$0")"
export BICIKELJ_SRC=/home/jakas/Projects/bicikelj-log/backend/src   # production code, imported as-is
PY=".venv/bin/python -I"
mkdir -p out out_early
$PY 01_load.py ../raw all.parquet                    # raw JSONL -> parquet (audit only)
$PY 03_daily.py ../raw daily.npz                     # production SlotAccumulator -> dense (field,station,day,slot)
$PY 02_audit.py all.parquet ../raw > out/audit.txt   # task A
$PY 05_signal.py daily.npz > out/signal.txt          # weekday signal vs noise
$PY 04_backtest.py daily.npz out > out/backtest.txt                            # test days 2026-11-17..12-07
TEST_END_OFFSET=21 $PY 04_backtest.py daily.npz out_early > out_early/backtest.txt  # test days 2026-10-27..11-16
