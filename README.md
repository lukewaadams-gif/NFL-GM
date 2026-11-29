# NFL GM (prototype)

A non-commercial, single-player NFL general manager simulation in the spirit of deep text-management games: roster, salary cap, contracts, trades, scouting, the draft and your staff. The prototype covers the 2026 season and the 2027 offseason, starting at Week 1, 2026 and ending at Week 1, 2027.

## Run it

```bash
npm install
```

```bash
npm run dev
```

Other commands: `npm test` (engine tests), `npm run sim` (headless full-year run that prints sanity numbers), `node scripts/build-artifact.mjs` (one self-contained page plus data files in `dist-page/`).

A development shortcut opens any screen directly: `/?team=CHI&screen=roster&simto=2026-11-01`.

## Layout

- `src/engine/` is the game: pure TypeScript with no browser dependencies. The whole game is one JSON-serialisable `GameState` (`types.ts`); `season.ts` advances it a day at a time.
- `src/ui/` is the interface (Preact). `app.tsx` is the shell and navigation; screens live in `src/ui/screens/`.
- `public/data/` is the data pack. Real people live only here, so it can be swapped for a fictional pack.
- `pipeline/` rebuilds the data pack from public sources. Raw downloads are not committed.
- `tests/` has engine tests; `scripts/` has headless runs and calibration.

## Data and what is estimated

| Data | Source | Notes |
|---|---|---|
| Week 1 2026 rosters, schedule, results history, draft pick trades | nflverse public data releases | Free agents are the players listed as cut at Week 1. |
| Contracts by year | nflverse contracts file (from public cap data) | Void years, incentives and option clauses are incomplete. Dead money per club is a placeholder so cap totals are plausible. |
| Player ratings, potential, personality | Derived | Blend of pay, draft slot, playing time and 2025-26 production; editable in the pack. |
| Coaches (head coach and three coordinators per club) | Researched profiles with sources; tendencies measured from 2026 play-by-play and charting data | Ratings are editorial estimates. |
| Owners and real general managers | Hand-entered in `pipeline/manual/teams_manual.json` | Trait numbers are estimates; correct them there. |
| 2027 draft class | Published big boards (17 outlets), ESPN rosters and college stats | 500 real prospects; ratings follow consensus rank with noise. Fictional players fill thin positions. |
| Scouts, trainers, strength coaches, doctors | Fictional | Generated per career. |

To rebuild the pack: download the files listed at the top of each `pipeline/*.py` script into `pipeline/raw/`, then run `build_pack.py`, `fetch_espn.py`, `build_prospects.py` and `build_coaches.py`.

## Known simplifications

- Practice-squad game-day elevations, RFA offer sheets and three-team trades are not modelled.
- Compensatory picks for 2027 are not awarded, because the game starts after 2026 free agency.
- Waiver claims replace the claimed contract with a minimum deal.
- Draft order is the same in every round.
- Real playbooks are not public; schemes are six offensive and six defensive families with measured tendencies layered on top.
