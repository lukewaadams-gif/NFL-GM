# NFL GM (prototype)

A non-commercial, single-player NFL general manager simulation: roster, cap, contracts, trades, scouting, draft and staff.
Prototype scope: the 2026 season and the 2027 offseason.

- `pipeline/` builds the data pack from public data (nflverse releases, ESPN public site API, Wikipedia). Raw downloads are not committed.
- `public/data/` holds the generated data pack. Real people live only here, so the pack can be swapped for a fictional one.
- `src/` is the game (TypeScript).

Player ratings, personalities, coach ratings and owner/GM traits are derived estimates, not official figures.
