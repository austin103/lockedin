import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { desc, eq } from "drizzle-orm";
import * as schema from "./schema";

// LockedIn — NBA only. Live board from ESPN's public (no-key) endpoints:
//   scoreboard site.api.espn.com/.../nba/scoreboard?dates=YYYYMMDD
//   summary    site.api.espn.com/.../nba/summary?event=<id> (leaders, injuries)
//   game log   site.web.api.espn.com/.../athletes/<id>/gamelog (last-10 stats)
//   stats      site.web.api.espn.com/.../athletes/<id>/stats (season averages,
//              used to judge whether an injured player is a "major" absence)
//   roster     site.api.espn.com/.../nba/teams/<id>/roster (next-man-up scan,
//              fetched lazily by getPropDetail for the clicked team only)
// Prop lines are LockedIn-derived from real last-10 game logs (deriveProp),
// never sportsbook odds. Board cached in board_cache for 30 minutes.
//
// "Without [star]" splits match games by ESPN event id: a teammate's game
// counts as "without" when it was played for the same team and the star's
// game log has no entry for that event id. Sample sizes are always returned
// alongside so the UI can label thin samples honestly.
//
// "Last 10 vs opponent" is NOT limited to the current season: getPropDetail
// walks the player's ESPN game log season by season (?season=YYYY, seasons
// listed in the gamelog filters) until it has 10 games against that opponent
// or runs out of seasons, and caches the result per player/current-team/
// opponent in vs_opponent_cache. Only games played FOR the player's current
// team count — games vs that opponent on a previous team are a different
// environment (role, system, teammates) and are never shown or used to
// backfill a thin sample; if fewer than 10 current-team games exist, all of
// them are shown with the honest count. The without-the-star vs-opponent
// split uses the same current-team-only deep history, checking the star's
// logs for the seasons those games fall in.

const legSchema = z.object({
  propId: z.string().min(1).max(96),
  player: z.string().min(1).max(80),
  team: z.string().min(1).max(40),
  opponent: z.string().min(1).max(40),
  category: z.enum(["points", "rebounds", "assists"]),
  line: z.number().min(0).max(100),
  hitRate: z.number().int().min(1).max(100),
  day: z.enum(["today", "tomorrow"]),
});
const parlaySchema = z.object({
  id: z.number(),
  legs: z.array(legSchema),
  combinedProbability: z.number(),
  createdAt: z.string(),
});
const teamSchema = z.object({
  id: z.string(), name: z.string(), abbr: z.string(), record: z.string(), score: z.string(),
});
const majorAbsenceSchema = z.object({
  teamId: z.string(), teamAbbr: z.string(), playerId: z.string(), player: z.string(),
  status: z.string(), gamesPlayed: z.number(), avgMinutes: z.number(),
  avgPoints: z.number(), avgRebounds: z.number(), avgAssists: z.number(),
});
const gameSchema = z.object({
  id: z.string(), tipoff: z.string(), statusDetail: z.string(), statusState: z.string(),
  venue: z.string(), broadcasts: z.array(z.string()), home: teamSchema, away: teamSchema,
  injuries: z.array(z.object({
    teamAbbr: z.string(), teamId: z.string(), playerId: z.string(),
    player: z.string(), status: z.string(),
  })),
  majorAbsences: z.array(majorAbsenceSchema),
});
const gameEntrySchema = z.object({
  date: z.string(), opponentAbbr: z.string(), value: z.number(), minutes: z.number(),
});
const propSchema = z.object({
  id: z.string(), playerId: z.string(), player: z.string(), position: z.string(),
  team: z.string(), teamAbbr: z.string(), teamId: z.string(),
  opponent: z.string(), opponentAbbr: z.string(), opponentId: z.string(),
  category: z.enum(["points", "rebounds", "assists"]),
  line: z.number(), hitRate: z.number(), hits: z.number(), gamesSampled: z.number(),
  last10: z.array(z.number()), seasonAvg: z.number(),
  vsOpponentAvg: z.number().nullable(), vsOpponentGames: z.number(),
  injuryNote: z.string().nullable(), gameId: z.string(), tipoff: z.string(),
  day: z.enum(["today", "tomorrow"]),
  // Chronological (oldest first) entries for the detail graphs.
  last10Games: z.array(gameEntrySchema),
  vsOpponentLast10: z.array(gameEntrySchema),
  majorAbsences: z.array(majorAbsenceSchema),
});
const boardDaySchema = z.object({
  day: z.enum(["today", "tomorrow"]), date: z.string(), dateLabel: z.string(),
  games: z.array(gameSchema), props: z.array(propSchema),
});
const boardSchema = z.object({
  fetchedAt: z.string(), source: z.string(), stale: z.boolean(),
  error: z.string().nullable(), days: z.array(boardDaySchema),
});
type Board = z.infer<typeof boardSchema>;
type BoardDay = z.infer<typeof boardDaySchema>;
type Game = z.infer<typeof gameSchema>;
type Prop = z.infer<typeof propSchema>;
type Category = Prop["category"];
type MajorAbsence = z.infer<typeof majorAbsenceSchema>;
type GameEntry = z.infer<typeof gameEntrySchema>;

const splitSchema = z.object({
  starPlayerId: z.string(), starPlayer: z.string(), status: z.string(),
  withoutGames: z.array(gameEntrySchema),
  vsOpponentWithoutGames: z.array(gameEntrySchema),
  vsOpponentWithoutTotal: z.number(),
  gamesWithoutTotal: z.number(), gamesWithTotal: z.number(),
  avgWithout: z.number().nullable(), avgWith: z.number().nullable(),
  avgMinutesWithout: z.number().nullable(), avgMinutesWith: z.number().nullable(),
  hitsWithout: z.number(), hitRateWithout: z.number().nullable(),
});
const nextManCandidateSchema = z.object({
  playerId: z.string(), player: z.string(), position: z.string(),
  status: z.string().nullable(),
  avgMinutesLast10: z.number(), avgStatLast10: z.number(),
  gamesWithout: z.number(), gamesWith: z.number(),
  avgMinutesWithout: z.number().nullable(), avgMinutesWith: z.number().nullable(),
  minutesDelta: z.number().nullable(),
  avgStatWithout: z.number().nullable(), avgStatWith: z.number().nullable(),
  statDelta: z.number().nullable(),
  vsOpponentWithoutGames: z.number(), vsOpponentWithoutAvg: z.number().nullable(),
  last10Minutes: z.array(z.number()), last10Values: z.array(z.number()),
});
const vsOpponentSchema = z.object({
  // Chronological (oldest first), at most 10 — the player's actual last 10
  // regular-season games vs this opponent PLAYED FOR HIS CURRENT TEAM,
  // however far back they go. Previous-team games vs this opponent are
  // excluded, so totalFound may be under 10 and is never backfilled.
  games: z.array(gameEntrySchema),
  totalFound: z.number(),
  // True when every season ESPN has for the player was searched, so
  // totalFound is his full accessible count vs this opponent with his
  // current team.
  complete: z.boolean(),
  seasonsSearched: z.number(),
  earliestSeasonLabel: z.string().nullable(),
  hits: z.number(), hitRate: z.number().nullable(), avg: z.number().nullable(),
  firstDate: z.string().nullable(), lastDate: z.string().nullable(),
});
const propDetailSchema = z.object({
  fetchedAt: z.string(),
  vsOpponent: vsOpponentSchema.nullable(),
  majorAbsences: z.array(majorAbsenceSchema),
  splits: z.array(splitSchema),
  nextManUp: z.object({
    starPlayer: z.string(), starStatus: z.string(),
    candidates: z.array(nextManCandidateSchema),
    note: z.string().nullable(),
  }).nullable(),
});
type PropDetail = z.infer<typeof propDetailSchema>;

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
function arr(v: unknown): unknown[] { return Array.isArray(v) ? v : []; }
function str(v: unknown): string {
  return typeof v === "string" ? v : typeof v === "number" ? String(v) : "";
}
function num(v: unknown): number {
  const n = typeof v === "number" ? v : parseFloat(str(v));
  return Number.isFinite(n) ? n : NaN;
}
function round1(n: number): number { return Math.round(n * 10) / 10; }
function avg(values: number[]): number | null {
  return values.length ? round1(values.reduce((s, v) => s + v, 0) / values.length) : null;
}
async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, {
    headers: { accept: "application/json", "user-agent": "Mozilla/5.0 LockedIn" },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`ESPN returned ${res.status}`);
  return res.json();
}
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length) as R[];
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      const item = items[i];
      if (item !== undefined) out[i] = await fn(item);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, Math.max(items.length, 1)) }, worker));
  return out;
}

// NBA slate dates bucket in America/New_York, like ESPN's dates parameter.
function slateDate(offsetDays: number): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return new Date(Date.UTC(get("year"), get("month") - 1, get("day") + offsetDays))
    .toISOString().slice(0, 10);
}
function dateLabel(isoDate: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC", weekday: "short", month: "short", day: "numeric",
  }).format(new Date(`${isoDate}T12:00:00Z`));
}
// ESPN labels a season by the year it ends: Dec 2026 games are "2026-27" (2027).
function currentSeasonYear(): number {
  const [y = 2026, m = 1] = slateDate(0).split("-").map(Number);
  return m >= 7 ? y + 1 : y;
}

interface Candidate {
  playerId: string; player: string; position: string;
  teamId: string; team: string; teamAbbr: string;
  opponentId: string; opponent: string; opponentAbbr: string;
  category: Category; seasonAvg: number; injuryNote: string | null;
  gameId: string; tipoff: string; day: "today" | "tomorrow";
}
interface InjuredPlayer {
  playerId: string; player: string; status: string;
  teamId: string; teamAbbr: string; gameId: string;
}
const LEADER_CATEGORY: Record<string, Category> = {
  pointsPerGame: "points", reboundsPerGame: "rebounds", assistsPerGame: "assists",
};
// Statuses that can mean a player actually misses the game. Day-To-Day /
// Questionable majors are flagged as a watch, Out / Doubtful as an absence.
const ABSENCE_STATUSES = /^(out|doubtful|day-to-day|questionable)$/i;
const RULED_OUT = /^(out|doubtful)$/i;

async function fetchDay(
  day: "today" | "tomorrow",
  date: string,
): Promise<{ boardDay: BoardDay; candidates: Candidate[]; injured: InjuredPlayer[] }> {
  const data = rec(await fetchJson(
    `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${date.replaceAll("-", "")}&limit=50`,
  ));
  const games: Game[] = [];
  for (const ev of arr(data.events)) {
    const event = rec(ev);
    const comp = rec(arr(event.competitions)[0]);
    const competitors = arr(comp.competitors).map(rec);
    const side = (homeAway: string) => {
      const c = competitors.find((x) => str(x.homeAway) === homeAway) ?? rec(undefined);
      const team = rec(c.team);
      const record = arr(c.records).map(rec).find((r) => str(r.type) === "total");
      return {
        id: str(team.id), name: str(team.displayName), abbr: str(team.abbreviation),
        record: str(record?.summary), score: str(c.score),
      };
    };
    const status = rec(rec(event.status).type);
    const venue = rec(comp.venue);
    games.push({
      id: str(event.id), tipoff: str(event.date),
      statusDetail: str(status.detail) || str(status.shortDetail),
      statusState: str(status.state),
      venue: [str(venue.fullName), str(rec(venue.address).city)].filter(Boolean).join(" · "),
      broadcasts: Array.from(new Set(
        arr(comp.broadcasts).flatMap((b) => arr(rec(b).names).map(str)).filter(Boolean),
      )),
      home: side("home"), away: side("away"), injuries: [], majorAbsences: [],
    });
  }
  games.sort((a, b) => a.tipoff.localeCompare(b.tipoff));

  const candidates: Candidate[] = [];
  const injured: InjuredPlayer[] = [];
  await mapLimit(games, 8, async (game) => {
    try {
      const summary = rec(await fetchJson(
        `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${game.id}`,
      ));
      const injuryByPlayer = new Map<string, string>();
      for (const teamInj of arr(summary.injuries).map(rec)) {
        const team = rec(teamInj.team);
        const abbr = str(team.abbreviation);
        const teamId = str(team.id);
        for (const inj of arr(teamInj.injuries).map(rec)) {
          const athlete = rec(inj.athlete);
          const playerId = str(athlete.id);
          const status = str(inj.status);
          game.injuries.push({
            teamAbbr: abbr, teamId, playerId,
            player: str(athlete.displayName), status,
          });
          if (playerId) {
            injuryByPlayer.set(playerId, status);
            if (ABSENCE_STATUSES.test(status)) {
              injured.push({
                playerId, player: str(athlete.displayName), status,
                teamId, teamAbbr: abbr, gameId: game.id,
              });
            }
          }
        }
      }
      for (const teamLeaders of arr(summary.leaders).map(rec)) {
        const isHome = str(rec(teamLeaders.team).abbreviation) === game.home.abbr;
        const team = isHome ? game.home : game.away;
        const opponent = isHome ? game.away : game.home;
        for (const cat of arr(teamLeaders.leaders).map(rec)) {
          const category = LEADER_CATEGORY[str(cat.name)];
          if (!category) continue;
          const leader = rec(arr(cat.leaders)[0]);
          const athlete = rec(leader.athlete);
          const playerId = str(athlete.id);
          if (!playerId) continue;
          const injury = injuryByPlayer.get(playerId) ?? null;
          if (injury && RULED_OUT.test(injury)) continue;
          candidates.push({
            playerId, player: str(athlete.displayName),
            position: str(rec(athlete.position).abbreviation),
            teamId: team.id, team: team.name, teamAbbr: team.abbr,
            opponentId: opponent.id, opponent: opponent.name, opponentAbbr: opponent.abbr,
            category, seasonAvg: num(leader.value),
            injuryNote: injury ? `${str(athlete.displayName)}: ${injury}` : null,
            gameId: game.id, tipoff: game.tipoff, day,
          });
        }
      }
    } catch {
      // One game's summary failing shouldn't sink the slate.
    }
  });
  return { boardDay: { day, date, dateLabel: dateLabel(date), games, props: [] }, candidates, injured };
}

interface GameLogRow {
  eventId: string; date: string; teamId: string;
  opponentId: string; opponentAbbr: string;
  minutes: number; points: number; rebounds: number; assists: number;
}

function parseGameLog(data: Record<string, unknown>): GameLogRow[] {
  const names = arr(data.names).map(str);
  const idx = {
    minutes: names.indexOf("minutes"), points: names.indexOf("points"),
    rebounds: names.indexOf("totalRebounds"), assists: names.indexOf("assists"),
  };
  const events = rec(data.events);
  const rows: GameLogRow[] = [];
  for (const seasonType of arr(data.seasonTypes).map(rec)) {
    if (!/regular season/i.test(str(seasonType.displayName))) continue;
    for (const cat of arr(seasonType.categories).map(rec)) {
      for (const ev of arr(cat.events).map(rec)) {
        const eventId = str(ev.eventId);
        const meta = rec(events[eventId]);
        const opponent = rec(meta.opponent);
        const opponentId = str(opponent.id);
        const homeTeamId = str(meta.homeTeamId);
        const awayTeamId = str(meta.awayTeamId);
        const stats = arr(ev.stats);
        const minutes = num(stats[idx.minutes]);
        const row: GameLogRow = {
          eventId, date: str(meta.gameDate),
          teamId: homeTeamId === opponentId ? awayTeamId : homeTeamId,
          opponentId, opponentAbbr: str(opponent.abbreviation),
          minutes: Number.isFinite(minutes) ? minutes : 0,
          points: num(stats[idx.points]), rebounds: num(stats[idx.rebounds]),
          assists: num(stats[idx.assists]),
        };
        if (row.date && Number.isFinite(row.points) && Number.isFinite(row.rebounds)
          && Number.isFinite(row.assists) && row.minutes > 0) {
          rows.push(row);
        }
      }
    }
  }
  rows.sort((a, b) => b.date.localeCompare(a.date));
  return rows;
}

async function fetchGameLog(playerId: string, season?: number): Promise<GameLogRow[]> {
  const query = season ? `?season=${season}` : "";
  const data = rec(await fetchJson(
    `https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/${playerId}/gamelog${query}`,
  ));
  return parseGameLog(data);
}

// One default gamelog call returns both the current-season rows and, in its
// filters, every season ESPN has for the player (newest first) — the map for
// walking back through history.
async function fetchGameLogIndex(
  playerId: string,
): Promise<{ seasons: number[]; rows: GameLogRow[] }> {
  const data = rec(await fetchJson(
    `https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/${playerId}/gamelog`,
  ));
  const seasonFilter = arr(data.filters).map(rec).find((f) => str(f.name) === "season");
  const seasons = arr(seasonFilter?.options).map(rec)
    .map((o) => num(o.value)).filter(Number.isFinite)
    .sort((a, b) => b - a);
  return { seasons, rows: parseGameLog(data) };
}

interface VsOpponentHistory {
  // Every current-team game vs the opponent found so far, newest first
  // (may exceed the requested need when a whole season batch lands at once).
  rows: GameLogRow[];
  seasonsSearched: number;
  earliestSeasonSearched: number | null;
  // True when all of the player's ESPN seasons were searched.
  complete: boolean;
}

const vsOpponentCachePayloadSchema = z.object({
  rows: z.array(z.object({
    eventId: z.string(), date: z.string(), teamId: z.string(),
    opponentId: z.string(), opponentAbbr: z.string(),
    minutes: z.number(), points: z.number(), rebounds: z.number(), assists: z.number(),
  })),
  seasonsSearched: z.number(),
  earliestSeasonSearched: z.number().nullable(),
  complete: z.boolean(),
});
const VS_OPPONENT_CACHE_TTL_MS = 12 * 60 * 60 * 1000;

// The player's actual last games vs one opponent FOR HIS CURRENT TEAM
// (teamId), however far back they go: walk ESPN seasons newest → oldest
// (4 at a time) until `need` current-team games are found or the seasons
// run out. Games vs the opponent while on a previous team are skipped, not
// counted toward `need` and never used to backfill. Cached per
// player/current-team/opponent — the team in the cache id also orphans
// pre-filter cache rows (old `player:opponent` ids), so mixed-team history
// can never be served again. A cached entry is reused while fresh and
// either complete or already holding `need` games, otherwise the walk
// resumes deeper and overwrites it.
async function loadVsOpponentHistory(
  ctx: Ctx, playerId: string, teamId: string, opponentId: string, need = 10,
): Promise<VsOpponentHistory> {
  const db = ctx.db<typeof schema>();
  const cacheId = `${playerId}:${teamId}:${opponentId}`;
  const [cached] = await db.select().from(schema.vsOpponentCache)
    .where(eq(schema.vsOpponentCache.id, cacheId));
  if (cached && Date.now() - cached.fetchedAt.getTime() < VS_OPPONENT_CACHE_TTL_MS) {
    const parsed = vsOpponentCachePayloadSchema.safeParse(JSON.parse(cached.payloadJson));
    if (parsed.success) {
      // Belt-and-braces: never serve a row that isn't a current-team game
      // vs this opponent, whatever an older payload might contain.
      const rows = parsed.data.rows.filter(
        (r) => r.teamId === teamId && r.opponentId === opponentId,
      );
      if (parsed.data.complete || rows.length >= need) {
        return { ...parsed.data, rows };
      }
    }
  }
  const { seasons, rows: currentRows } = await fetchGameLogIndex(playerId);
  const found = new Map<string, GameLogRow>();
  const collect = (rows: GameLogRow[]) => {
    for (const row of rows) {
      // Current team only: a game vs this opponent in a previous team's
      // jersey doesn't count, however recent it was.
      if (row.opponentId === opponentId && row.teamId === teamId) {
        found.set(row.eventId, row);
      }
    }
  };
  collect(currentRows);
  let seasonsSearched = seasons.length > 0 ? 1 : 0;
  let earliestSeasonSearched: number | null = seasons[0] ?? null;
  let failedSeasons = 0;
  const remaining = seasons.slice(1);
  for (let i = 0; i < remaining.length && found.size < need; i += 4) {
    const batch = remaining.slice(i, i + 4);
    const batchRows = await mapLimit(batch, 4, async (season) => {
      try { return await fetchGameLog(playerId, season); }
      catch { failedSeasons++; return [] as GameLogRow[]; }
    });
    for (const rows of batchRows) collect(rows);
    seasonsSearched += batch.length;
    earliestSeasonSearched = batch[batch.length - 1] ?? earliestSeasonSearched;
  }
  const history: VsOpponentHistory = {
    rows: [...found.values()].sort((a, b) => b.date.localeCompare(a.date)),
    seasonsSearched,
    earliestSeasonSearched,
    complete: seasonsSearched >= seasons.length && failedSeasons === 0,
  };
  // Don't cache a walk with holes in it — the next click retries the gaps.
  if (failedSeasons === 0) {
    await db.insert(schema.vsOpponentCache)
      .values({
        id: cacheId, playerId, opponentId,
        payloadJson: JSON.stringify(history), fetchedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: schema.vsOpponentCache.id,
        set: { payloadJson: JSON.stringify(history), fetchedAt: new Date() },
      });
  }
  return history;
}

// ESPN labels a season by the year it ends; a game in Oct 2024 is 2024-25.
function seasonOfDate(iso: string): number {
  const d = new Date(iso);
  return d.getUTCMonth() >= 6 ? d.getUTCFullYear() + 1 : d.getUTCFullYear();
}
function seasonLabel(seasonYear: number): string {
  return `${seasonYear - 1}-${String(seasonYear).slice(2)}`;
}

interface SeasonAverages {
  gamesPlayed: number; avgMinutes: number;
  avgPoints: number; avgRebounds: number; avgAssists: number;
}

// Current-season averages from ESPN's stats endpoint. Returns null when the
// player has no current-season line (e.g. out all year) — such a player is
// not flagged "major", because the rotation has already adapted without them.
async function fetchSeasonAverages(playerId: string, teamId: string): Promise<SeasonAverages | null> {
  const data = rec(await fetchJson(
    `https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/${playerId}/stats`,
  ));
  const averages = arr(data.categories).map(rec).find((c) => str(c.name) === "averages");
  if (!averages) return null;
  const names = arr(averages.names).map(str);
  const idx = {
    gp: names.indexOf("gamesPlayed"), min: names.indexOf("avgMinutes"),
    pts: names.indexOf("avgPoints"), reb: names.indexOf("avgRebounds"),
    ast: names.indexOf("avgAssists"),
  };
  const seasonYear = currentSeasonYear();
  const lines = arr(averages.statistics).map(rec)
    .filter((line) => num(rec(line.season).year) === seasonYear);
  const line = lines.find((l) => str(l.teamId) === teamId) ?? lines[lines.length - 1];
  if (!line) return null;
  const stats = arr(line.stats);
  const result: SeasonAverages = {
    gamesPlayed: num(stats[idx.gp]), avgMinutes: num(stats[idx.min]),
    avgPoints: num(stats[idx.pts]), avgRebounds: num(stats[idx.reb]),
    avgAssists: num(stats[idx.ast]),
  };
  return Object.values(result).every(Number.isFinite) ? result : null;
}

// "Major" = a real rotation piece whose absence moves minutes/usage:
// 27+ mpg, or 16+ ppg, or 9+ rpg, or 6+ apg this season (min. 5 games).
function isMajor(a: SeasonAverages): boolean {
  return a.gamesPlayed >= 5
    && (a.avgMinutes >= 27 || a.avgPoints >= 16 || a.avgRebounds >= 9 || a.avgAssists >= 6);
}

async function findMajorAbsences(injured: InjuredPlayer[]): Promise<MajorAbsence[]> {
  const unique = Array.from(new Map(injured.map((i) => [`${i.gameId}-${i.playerId}`, i])).values());
  const results = await mapLimit(unique, 16, async (player): Promise<MajorAbsence | null> => {
    try {
      const averages = await fetchSeasonAverages(player.playerId, player.teamId);
      if (!averages || !isMajor(averages)) return null;
      return {
        teamId: player.teamId, teamAbbr: player.teamAbbr,
        playerId: player.playerId, player: player.player, status: player.status,
        gamesPlayed: averages.gamesPlayed,
        avgMinutes: round1(averages.avgMinutes), avgPoints: round1(averages.avgPoints),
        avgRebounds: round1(averages.avgRebounds), avgAssists: round1(averages.avgAssists),
      };
    } catch {
      return null;
    }
  });
  return results.filter((r): r is MajorAbsence => r !== null);
}

function toEntries(rows: GameLogRow[], category: Category): GameEntry[] {
  // Rows arrive newest-first; graphs read oldest → newest.
  return [...rows].reverse().map((r) => ({
    date: r.date, opponentAbbr: r.opponentAbbr, value: r[category], minutes: r.minutes,
  }));
}

// LockedIn line: highest .5 line cleared in at least 80% of the last 10
// regular-season games. Derived from real game logs — not a sportsbook line.
function deriveProp(
  candidate: Candidate,
  log: GameLogRow[],
  majorAbsences: MajorAbsence[],
): Prop | null {
  const last = log.slice(0, 10);
  if (last.length < 5) return null;
  const values = last.map((r) => r[candidate.category]);
  const sortedDesc = [...values].sort((a, b) => b - a);
  const threshold = sortedDesc[Math.ceil(0.8 * values.length) - 1];
  if (threshold === undefined) return null;
  const line = threshold - 0.5;
  if (line < 0.5) return null;
  const hits = values.filter((v) => v > line).length;
  // Current team only, matching the deep history: if he was traded
  // mid-season, games vs this opponent for his previous team don't count.
  const vsOpp = log.filter(
    (r) => r.opponentId === candidate.opponentId && r.teamId === candidate.teamId,
  );
  return {
    id: `${candidate.gameId}-${candidate.playerId}-${candidate.category}`,
    playerId: candidate.playerId, player: candidate.player, position: candidate.position,
    team: candidate.team, teamAbbr: candidate.teamAbbr, teamId: candidate.teamId,
    opponent: candidate.opponent, opponentAbbr: candidate.opponentAbbr,
    opponentId: candidate.opponentId,
    category: candidate.category, line,
    hitRate: Math.round((hits / values.length) * 100), hits,
    gamesSampled: values.length, last10: values,
    seasonAvg: Number.isFinite(candidate.seasonAvg) ? round1(candidate.seasonAvg) : 0,
    vsOpponentAvg: avg(vsOpp.map((r) => r[candidate.category])),
    vsOpponentGames: vsOpp.length,
    injuryNote: candidate.injuryNote, gameId: candidate.gameId,
    tipoff: candidate.tipoff, day: candidate.day,
    last10Games: toEntries(last, candidate.category),
    vsOpponentLast10: toEntries(vsOpp.slice(0, 10), candidate.category),
    majorAbsences,
  };
}

async function fetchBoard(): Promise<Board> {
  const [todayResult, tomorrowResult] = await Promise.all([
    fetchDay("today", slateDate(0)),
    fetchDay("tomorrow", slateDate(1)),
  ]);
  const days = [todayResult.boardDay, tomorrowResult.boardDay];
  const candidates = [...todayResult.candidates, ...tomorrowResult.candidates];
  const injured = [...todayResult.injured, ...tomorrowResult.injured];
  const [logs, majors] = await Promise.all([
    (async () => {
      const map = new Map<string, GameLogRow[]>();
      await mapLimit(Array.from(new Set(candidates.map((c) => c.playerId))), 12, async (playerId) => {
        try { map.set(playerId, await fetchGameLog(playerId)); }
        catch { map.set(playerId, []); }
      });
      return map;
    })(),
    findMajorAbsences(injured),
  ]);
  // Attach majors to their game (for game cards) and to teammates' props.
  const majorsByGameTeam = new Map<string, MajorAbsence[]>();
  for (const day of days) {
    for (const game of day.games) {
      game.majorAbsences = majors.filter(
        (m) => injured.some((i) => i.gameId === game.id && i.playerId === m.playerId),
      );
      for (const teamId of [game.home.id, game.away.id]) {
        majorsByGameTeam.set(
          `${game.id}-${teamId}`,
          game.majorAbsences.filter((m) => m.teamId === teamId),
        );
      }
    }
  }
  for (const candidate of candidates) {
    const teamMajors = (majorsByGameTeam.get(`${candidate.gameId}-${candidate.teamId}`) ?? [])
      .filter((m) => m.playerId !== candidate.playerId);
    const prop = deriveProp(candidate, logs.get(candidate.playerId) ?? [], teamMajors);
    if (prop) days.find((d) => d.day === candidate.day)?.props.push(prop);
  }
  for (const day of days) {
    day.props.sort((a, b) => b.hitRate - a.hitRate || b.seasonAvg - a.seasonAvg
      || a.tipoff.localeCompare(b.tipoff));
  }
  return {
    fetchedAt: new Date().toISOString(),
    source: "ESPN (public scoreboard, game summaries, injury reports, season averages & player game logs)",
    stale: false, error: null, days,
  };
}

const CACHE_TTL_MS = 30 * 60 * 1000;
// Bumped to 2 when vs-opponent numbers became current-team-only, so a
// still-fresh board cached under the old mixed-team rule is never served.
const BOARD_CACHE_ID = 2;

function statusSeverity(status: string): number {
  if (/^out$/i.test(status)) return 3;
  if (/^doubtful$/i.test(status)) return 2;
  return 1;
}

export const Actions = {
  getBoard: defineAction({
    description: "Returns today's and tomorrow's live NBA games with LockedIn props derived from real last-10 game logs, refreshing from ESPN when the cache is stale.",
    request: z.object({ force: z.boolean().optional() }),
    response: boardSchema,
    async handler(ctx, args): Promise<Board> {
      const db = ctx.db<typeof schema>();
      const [cached] = await db.select().from(schema.boardCache).where(eq(schema.boardCache.id, BOARD_CACHE_ID));
      let cachedBoard: Board | null = null;
      if (cached) {
        const parsed = boardSchema.safeParse(JSON.parse(cached.payloadJson));
        if (parsed.success) cachedBoard = parsed.data;
      }
      const fresh = cachedBoard
        && cachedBoard.days[0]?.date === slateDate(0)
        && Date.now() - new Date(cachedBoard.fetchedAt).getTime() < CACHE_TTL_MS;
      if (cachedBoard && fresh && !args.force) return cachedBoard;
      try {
        const board = await fetchBoard();
        await db.insert(schema.boardCache)
          .values({ id: BOARD_CACHE_ID, payloadJson: JSON.stringify(board), fetchedAt: new Date() })
          .onConflictDoUpdate({
            target: schema.boardCache.id,
            set: { payloadJson: JSON.stringify(board), fetchedAt: new Date() },
          });
        ctx.invalidateQueries();
        return board;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Couldn't reach ESPN just now.";
        if (cachedBoard) return { ...cachedBoard, stale: true, error: message };
        return {
          fetchedAt: new Date().toISOString(),
          source: "ESPN (public scoreboard, game summaries, injury reports, season averages & player game logs)",
          stale: true, error: message,
          days: (["today", "tomorrow"] as const).map((day, i) => ({
            day, date: slateDate(i), dateLabel: dateLabel(slateDate(i)), games: [], props: [],
          })),
        };
      }
    },
  }),

  getPropDetail: defineAction({
    description: "For one prop, returns the player's actual last 10 games vs this opponent played for his current team only (previous-team games excluded, walked back through ESPN seasons, cached per player/current-team/opponent), the without-the-injured-star split (last 10 and vs this opponent), and the next-man-up teammates most likely to absorb the star's minutes.",
    request: z.object({
      playerId: z.string().min(1).max(20),
      teamId: z.string().min(1).max(20),
      opponentId: z.string().min(1).max(20),
      gameId: z.string().min(1).max(20),
      category: z.enum(["points", "rebounds", "assists"]),
      line: z.number().min(0).max(100),
    }),
    response: propDetailSchema,
    async handler(ctx, args): Promise<PropDetail> {
      const summary = rec(await fetchJson(
        `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${args.gameId}`,
      ));
      const injuredTeammates: InjuredPlayer[] = [];
      const statusByPlayer = new Map<string, string>();
      for (const teamInj of arr(summary.injuries).map(rec)) {
        const team = rec(teamInj.team);
        if (str(team.id) !== args.teamId) continue;
        for (const inj of arr(teamInj.injuries).map(rec)) {
          const athlete = rec(inj.athlete);
          const playerId = str(athlete.id);
          const status = str(inj.status);
          if (!playerId) continue;
          statusByPlayer.set(playerId, status);
          if (playerId !== args.playerId && ABSENCE_STATUSES.test(status)) {
            injuredTeammates.push({
              playerId, player: str(athlete.displayName), status,
              teamId: args.teamId, teamAbbr: str(team.abbreviation), gameId: args.gameId,
            });
          }
        }
      }
      const majors = (await findMajorAbsences(injuredTeammates))
        .sort((a, b) => statusSeverity(b.status) - statusSeverity(a.status)
          || b.avgMinutes - a.avgMinutes);

      const logCache = new Map<string, GameLogRow[]>();
      const loadLog = async (playerId: string): Promise<GameLogRow[]> => {
        const hit = logCache.get(playerId);
        if (hit) return hit;
        let rows: GameLogRow[] = [];
        try { rows = await fetchGameLog(playerId); } catch { rows = []; }
        logCache.set(playerId, rows);
        return rows;
      };

      const [playerLog, starLogs] = await Promise.all([
        loadLog(args.playerId),
        mapLimit(majors, 6, (m) => loadLog(m.playerId)),
      ]);

      // Deep vs-opponent history: walk seasons until 10 games vs this
      // opponent FOR HIS CURRENT TEAM are found (25 when a star is out, so
      // the without-him subset has something to work with); previous-team
      // games vs this opponent never count or backfill. Null on failure —
      // the UI then falls back to this season's current-team games.
      let history: VsOpponentHistory | null = null;
      try {
        history = await loadVsOpponentHistory(
          ctx, args.playerId, args.teamId, args.opponentId,
          majors.length > 0 ? 25 : 10,
        );
      } catch { history = null; }
      const vsOpponent: PropDetail["vsOpponent"] = history ? (() => {
        const last10 = history.rows.slice(0, 10);
        const hits = last10.filter((r) => r[args.category] > args.line).length;
        return {
          games: toEntries(last10, args.category),
          totalFound: history.rows.length,
          complete: history.complete,
          seasonsSearched: history.seasonsSearched,
          earliestSeasonLabel: history.earliestSeasonSearched !== null
            ? seasonLabel(history.earliestSeasonSearched) : null,
          hits,
          hitRate: last10.length ? Math.round((hits / last10.length) * 100) : null,
          avg: avg(last10.map((r) => r[args.category])),
          firstDate: last10[last10.length - 1]?.date ?? null,
          lastDate: last10[0]?.date ?? null,
        };
      })() : null;

      // For deep without-the-star checks: the star's event ids and on-team
      // seasons across the seasons a set of games falls in. A game only
      // counts as "without" if the star actually played for this team that
      // season and didn't appear in that game.
      const starSeasonCache = new Map<string, Promise<GameLogRow[]>>();
      const loadStarSeason = (starId: string, season: number): Promise<GameLogRow[]> => {
        const key = `${starId}:${season}`;
        let hit = starSeasonCache.get(key);
        if (!hit) {
          hit = fetchGameLog(starId, season).catch(() => [] as GameLogRow[]);
          starSeasonCache.set(key, hit);
        }
        return hit;
      };
      const deepWithout = async (
        starId: string, rows: GameLogRow[],
      ): Promise<GameLogRow[]> => {
        const sameTeam = rows.filter((r) => r.teamId === args.teamId);
        if (sameTeam.length === 0) return [];
        const seasonsNeeded = Array.from(new Set(sameTeam.map((r) => seasonOfDate(r.date))));
        const starRows = (await mapLimit(seasonsNeeded, 6, (s) => loadStarSeason(starId, s))).flat();
        const starEvents = new Set(starRows.map((r) => r.eventId));
        const seasonsOnTeam = new Set(
          starRows.filter((r) => r.teamId === args.teamId).map((r) => seasonOfDate(r.date)),
        );
        return sameTeam.filter(
          (r) => seasonsOnTeam.has(seasonOfDate(r.date)) && !starEvents.has(r.eventId),
        );
      };

      const teamGames = playerLog.filter((r) => r.teamId === args.teamId);
      const splits = await mapLimit(
        majors.map((major, i) => ({ major, i })), 4, async ({ major, i }) => {
        const starEvents = new Set((starLogs[i] ?? []).map((r) => r.eventId));
        const without = teamGames.filter((r) => !starEvents.has(r.eventId));
        const withStar = teamGames.filter((r) => starEvents.has(r.eventId));
        // Vs this opponent without the star, from the deep history when we
        // have it; otherwise this season's log only.
        const vsOppWithout = history
          ? await deepWithout(major.playerId, history.rows)
          : without.filter((r) => r.opponentId === args.opponentId);
        const last10Without = without.slice(0, 10);
        const hits = last10Without.filter((r) => r[args.category] > args.line).length;
        return {
          starPlayerId: major.playerId, starPlayer: major.player, status: major.status,
          withoutGames: toEntries(last10Without, args.category),
          vsOpponentWithoutGames: toEntries(vsOppWithout.slice(0, 10), args.category),
          vsOpponentWithoutTotal: vsOppWithout.length,
          gamesWithoutTotal: without.length, gamesWithTotal: withStar.length,
          avgWithout: avg(without.map((r) => r[args.category])),
          avgWith: avg(withStar.map((r) => r[args.category])),
          avgMinutesWithout: avg(without.map((r) => r.minutes)),
          avgMinutesWith: avg(withStar.map((r) => r.minutes)),
          hitsWithout: hits,
          hitRateWithout: last10Without.length
            ? Math.round((hits / last10Without.length) * 100) : null,
        };
      });

      let nextManUp: PropDetail["nextManUp"] = null;
      const primary = majors[0];
      if (primary) {
        const starEvents = new Set((starLogs[0] ?? []).map((r) => r.eventId));
        let note: string | null = null;
        let candidates: z.infer<typeof nextManCandidateSchema>[] = [];
        try {
          const rosterData = rec(await fetchJson(
            `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/${args.teamId}/roster`,
          ));
          const roster = arr(rosterData.athletes).map(rec)
            .map((a) => ({
              playerId: str(a.id), player: str(a.displayName),
              position: str(rec(a.position).abbreviation),
            }))
            .filter((a) => a.playerId && a.playerId !== primary.playerId
              && !RULED_OUT.test(statusByPlayer.get(a.playerId) ?? ""));
          const scored = await mapLimit(roster, 12, async (mate) => {
            const log = await loadLog(mate.playerId);
            const teamRows = log.filter((r) => r.teamId === args.teamId);
            const last10 = log.slice(0, 10);
            const without = teamRows.filter((r) => !starEvents.has(r.eventId));
            const withStar = teamRows.filter((r) => starEvents.has(r.eventId));
            const vsOppWithout = without.filter((r) => r.opponentId === args.opponentId);
            const avgMinWithout = avg(without.map((r) => r.minutes));
            const avgMinWith = avg(withStar.map((r) => r.minutes));
            const avgStatWithout = avg(without.map((r) => r[args.category]));
            const avgStatWith = avg(withStar.map((r) => r[args.category]));
            const candidate: z.infer<typeof nextManCandidateSchema> = {
              playerId: mate.playerId, player: mate.player, position: mate.position,
              status: statusByPlayer.get(mate.playerId) ?? null,
              avgMinutesLast10: avg(last10.map((r) => r.minutes)) ?? 0,
              avgStatLast10: avg(last10.map((r) => r[args.category])) ?? 0,
              gamesWithout: without.length, gamesWith: withStar.length,
              avgMinutesWithout: avgMinWithout, avgMinutesWith: avgMinWith,
              minutesDelta: avgMinWithout !== null && avgMinWith !== null
                ? round1(avgMinWithout - avgMinWith) : null,
              avgStatWithout, avgStatWith,
              statDelta: avgStatWithout !== null && avgStatWith !== null
                ? round1(avgStatWithout - avgStatWith) : null,
              vsOpponentWithoutGames: vsOppWithout.length,
              vsOpponentWithoutAvg: avg(vsOppWithout.map((r) => r[args.category])),
              last10Minutes: [...last10].reverse().map((r) => r.minutes),
              last10Values: [...last10].reverse().map((r) => r[args.category]),
            };
            // Rank by minutes soaked up without the star, weighted down for
            // thin samples on both sides so a fringe player with one
            // 4-minute game alongside the star doesn't outrank a proven
            // bump, and credit absolute minutes without the star too.
            const weight = Math.sqrt(Math.min(without.length, 10) / 10)
              * Math.sqrt(Math.min(withStar.length, 10) / 10);
            const proven = candidate.minutesDelta !== null
              && without.length >= 2 && withStar.length >= 3;
            const score = proven
              ? (candidate.minutesDelta ?? 0) * weight
                + (candidate.statDelta ?? 0) * 0.25 * weight
                + (candidate.avgMinutesWithout ?? 0) * 0.15
              : -100 + candidate.avgMinutesLast10 / 100;
            return { candidate, games: log.length, score };
          });
          candidates = scored
            .filter((s) => s.games >= 5
              && (s.candidate.avgMinutesLast10 >= 10
                || (s.candidate.avgMinutesWithout ?? 0) >= 15))
            .sort((a, b) => b.score - a.score)
            .slice(0, 5)
            .map((s) => s.candidate);
          // Same deep treatment for each candidate's vs-opponent-without
          // line: walk his history vs this opponent (cached) instead of
          // only this season. Falls back to the this-season numbers above
          // if the history can't be loaded.
          await mapLimit(candidates, 5, async (candidate) => {
            try {
              const candidateHistory = await loadVsOpponentHistory(
                ctx, candidate.playerId, args.teamId, args.opponentId, 10,
              );
              const deep = await deepWithout(primary.playerId, candidateHistory.rows);
              candidate.vsOpponentWithoutGames = deep.length;
              candidate.vsOpponentWithoutAvg = avg(deep.map((r) => r[args.category]));
            } catch { /* keep this-season fallback */ }
          });
          if (candidates.length === 0) {
            note = "No healthy teammate has enough recent games to rank as a next man up.";
          }
        } catch {
          note = "Couldn't load the team roster from ESPN just now, so next-man-up candidates are unavailable.";
        }
        nextManUp = {
          starPlayer: primary.player, starStatus: primary.status, candidates, note,
        };
      }

      return {
        fetchedAt: new Date().toISOString(),
        vsOpponent,
        majorAbsences: majors, splits, nextManUp,
      };
    },
  }),

  listParlays: defineAction({
    description: "Lists saved parlays, newest first, with their legs and combined probability.",
    request: z.object({}),
    response: z.object({ parlays: z.array(parlaySchema) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.parlays).orderBy(desc(schema.parlays.id));
      return {
        parlays: rows.map((row) => ({
          id: row.id,
          legs: z.array(legSchema).parse(JSON.parse(row.legsJson)),
          combinedProbability: row.combinedProbability,
          createdAt: row.createdAt.toISOString(),
        })),
      };
    },
  }),

  saveParlay: defineAction({
    description: "Saves a parlay built from selected prop legs and returns it with its combined probability.",
    request: z.object({ legs: z.array(legSchema).min(1).max(12) }),
    response: z.object({ parlay: parlaySchema }),
    async handler(ctx, args) {
      const combined = args.legs.reduce((acc, leg) => acc * (leg.hitRate / 100), 1) * 100;
      const db = ctx.db<typeof schema>();
      const [inserted] = await db.insert(schema.parlays)
        .values({ legsJson: JSON.stringify(args.legs), combinedProbability: combined })
        .returning();
      if (!inserted) throw new Error("Couldn't save that parlay. Try again.");
      ctx.invalidateQueries();
      return { parlay: { id: inserted.id, legs: args.legs, combinedProbability: combined, createdAt: inserted.createdAt.toISOString() } };
    },
  }),

  deleteParlay: defineAction({
    description: "Deletes one saved parlay by id.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.parlays).where(eq(schema.parlays.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  signUp: defineAction({
    description: "Records a sign-up interest entry (name and email) for the upcoming launch.",
    request: z.object({
      name: z.string().trim().min(1, "Enter your name.").max(80),
      email: z.string().trim().email("Enter a valid email address.").max(160),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.insert(schema.signups).values({ name: args.name, email: args.email });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
