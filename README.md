# Token Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/bhepayours/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard)
[![reward](https://make.fun/badge/token-radar-01/bhepayours/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

A token launch radar: it scores every pre-token protocol with an
implied-value model and a risk score, and writes a ranked board of 197 rows
plus a dashboard. Built for the make.fun bounty
"Build the best token launch radar" (`token-radar-01`).
Rank 1: Steakhouse Financial, $811.04M implied value.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input input/snapshot.json
```

## Files

- `main.ts` — the entrypoint (Node 22, standard library only).
- `lib/radar.ts` — the scoring model (implied value + risk score).
- `vendor/makefun-board.ts` — the vendored make.fun board library.
- `dashboard/` — the board dashboard (index.html, app.css, app.js).
- `screenshots/` — three captures of the dashboard.
- `LICENSE` — MIT.
