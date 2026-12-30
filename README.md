# LockedIn — NBA Player Props & Parlay Builder

A live NBA player-props and parlay-building web app. It pulls today's and tomorrow's games, derives prop lines from each player's last-10 game logs, and lets users build and save parlays with hit-rate context.

## Features
- Live today/tomorrow NBA schedule and game data (ESPN)
- Derived last-10 prop lines with hit-rate history per player
- Inline last-10 and vs-opponent performance graphs (current-team games only)
- "Next Man Up" splits showing how a player's production changes when a teammate is out
- Saved parlays
- Glassmorphism UI over team-court backgrounds that switch per game

## Tech stack
- React + TypeScript (client)
- TypeScript server actions, Drizzle ORM / SQLite
- Recharts for data visualization, Tailwind CSS
- Bun runtime/build

## Notes
Prop lines are derived from recent game logs for analysis and education; they are not sportsbook odds, and a last-10 hit rate is not a true probability.
