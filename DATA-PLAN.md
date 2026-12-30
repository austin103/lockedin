# Data Plan

LockedIn is NBA-only with live data. Declared runtime hosts (plain GET fetches
from the `getBoard` server action, no API key):

- `site.api.espn.com` — ESPN public scoreboard
  (`/apis/site/v2/sports/basketball/nba/scoreboard?dates=YYYYMMDD`) for today's
  and tomorrow's real NBA games (teams, records, tip times, venue, broadcasts,
  live/final scores), per-game summary
  (`/apis/site/v2/sports/basketball/nba/summary?event=<id>`) for each team's
  points/rebounds/assists leaders and the injury report, and team rosters
  (`/apis/site/v2/sports/basketball/nba/teams/<id>/roster`) for the
  next-man-up scan in `getPropDetail` (clicked team only).
- `site.web.api.espn.com` — ESPN player game logs
  (`/apis/common/v3/sports/basketball/nba/athletes/<id>/gamelog`) for each
  leader's real recent regular-season game-by-game points/rebounds/assists
  and minutes (with event id, team and opponent per game), and season
  averages (`/apis/common/v3/sports/basketball/nba/athletes/<id>/stats`)
  to judge whether an injured player is a "major" absence. The gamelog also
  accepts `?season=YYYY` and lists every season ESPN has for the player in
  its filters; `getPropDetail` walks those seasons newest → oldest until it
  has the player's actual last 10 games vs the specific opponent played
  FOR HIS CURRENT TEAM (25 when a major star is out, to feed the
  without-him vs-opponent split), however far back they go, and caches the
  result per player/current-team/opponent in the `vs_opponent_cache` table
  (12h TTL; the team in the cache id orphans older mixed-team rows).
  Games vs that opponent on a previous team are excluded entirely — a
  different role/system/environment — and never backfill the sample: if
  fewer than 10 current-team games exist in accessible data, all found are
  shown with the count and date range (e.g. Siakam vs Portland counts only
  his Pacers games, not his Raptors era). The board's this-season
  vs-opponent average follows the same current-team-only rule.
  The without-the-star vs-opponent split (and each next-man-up candidate's
  vs-opponent-without line) uses the same deep history, checking the star's
  game logs for the seasons those games fall in and only counting seasons
  where the star played for the team.

Verified live at build time (2026-12-17): scoreboard returned 3 games for
2026-12-17 and 12 for 2026-12-18; summary and game-log endpoints returned
leaders, injuries, and last-10 stats. Roster and stats endpoints verified
the same day (Indiana roster incl. Aaron Nesmith; Tyrese Haliburton season
averages 26.6 mpg / 19.9 ppg / 7.9 apg in 8 games, listed Day-To-Day vs
Portland).

Slate dates bucket in America/New_York (ESPN's `dates` convention). The board
is cached in the `board_cache` table for 30 minutes, refreshed on open when
stale, via the in-page Refresh button, and by a scheduled refresh. If ESPN is
unreachable the last cached board is shown labeled stale; with no cache, an
honest empty/error state shows. Off-days render "no games" gracefully.

Prop lines are LockedIn-derived, never sportsbook odds: for each team leader,
the line is the highest .5 line cleared in at least 80% of their last 10
regular-season games (minimum 5 games sampled; players ruled Out or Doubtful
get no prop). Hit rate, hits/sample, last-10 values, season average, and
vs-opponent average are shown on each card. Combined probability is the
product of leg hit rates and is labeled as such; a last-10 hit rate is not a
true probability.

Clicking a prop card opens detail graphs (last 10 games and last 10 vs this
opponent, prop line drawn across, hit/miss coloring) and repaints the page
background to that player's team court — the court changes only on card
clicks, never hover, and there is no manual court picker. A "major" absence
is a player averaging 27+ mpg, 16+ ppg, 9+ rpg or 6+ apg this season
(min. 5 games) listed Out, Doubtful, Day-To-Day or Questionable; players
with no current-season stats line are not flagged. "Without [star]" splits
count same-team regular-season games the star didn't appear in, matched by
ESPN event id, and always show sample sizes. Next-man-up candidates are
healthy roster teammates ranked by minutes bump without the star, weighted
down for thin samples, with last-10 minutes/stat trends.

User data (saved parlays, sign-up interest) persists in `app.db` via actions.
Reviews on the home page remain labeled sample until launch.

Team-court backgrounds are drawn procedurally in the client
(`client/src/court.tsx`) as stylized courts in each NBA team's colors —
no court photos or other external images are fetched or hotlinked. The home
hero vault (door, wheel, bolts, glowing interior, streaming bills/coins) is
likewise pure CSS/SVG in the client; "Browse today's props" animates it
opening and flies through the doorway to the Props page (skippable after
the first 600ms; the click-triggered opening always plays, while ambient
hero motion still respects a device reduced-motion setting).
