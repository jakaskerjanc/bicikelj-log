# Analysis scripts of the 2026-12-08 review (archived)

The scripts that produced the numbers in `../2026-12-08-data-and-methodology-review.md`, copied
as they were run (the review calls this folder `analysis/`). They need numpy, pandas, pyarrow and
`holidays`, and import the production code through `BICIKELJ_SRC`. They were run against the
backend as of commit `da6921f` (the 2026-09 recipe); `04_backtest.py`'s exactness check compares
its vectorised "PROD" with `build_profiles()`'s default recipe, so run them against that commit
(`git worktree add /tmp/old da6921f`, `BICIKELJ_SRC=/tmp/old/backend/src`).

The maintained, tested replacement for the production-vs-baselines part of `04_backtest.py` is
`python -m bicikelj_log.backtest` (see the main README, "Backtest"). The exploratory variants
(level correction, pooling Tue–Thu, medians, …) and the nowcast table exist only here.
