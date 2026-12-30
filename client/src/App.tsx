import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import {
  Bar, BarChart, CartesianGrid, Cell, LabelList, ReferenceLine,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { CourtBackground, courtForAbbr, courtForName, hexToRgba } from "./court";

const FIELDS = actionFields<typeof Actions>();

type Page = "home" | "props" | "players" | "parlays";
type Category = "points" | "rebounds" | "assists";
type Day = "today" | "tomorrow";
type Board = ApiResponse<typeof api, "getBoard">;
type BoardDay = Board["days"][number];
type Game = BoardDay["games"][number];
type Prop = BoardDay["props"][number];
type SavedParlay = ApiResponse<typeof api, "listParlays">["parlays"][number];
type PropDetail = ApiResponse<typeof api, "getPropDetail">;
type GameEntry = Prop["last10Games"][number];
type MajorAbsence = Prop["majorAbsences"][number];

const CATEGORY_LABEL: Record<Category, string> = {
  points: "Points",
  rebounds: "Rebounds",
  assists: "Assists",
};

function combinedProbability(legs: Prop[]): number {
  return legs.reduce((acc, leg) => acc * (leg.hitRate / 100), 1) * 100;
}
function initials(name: string): string {
  return name.split(" ").map((part) => part[0] ?? "").join("").slice(0, 2).toUpperCase();
}
function tipTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  }).format(d);
}

export function App() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState<Page>("home");
  // Land at the top of the new page — otherwise the scroll position from
  // Home (e.g. after the vault fly-through) carries over and the Props
  // board opens mid-page.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [page]);
  const [slipIds, setSlipIds] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  // Which team's court paints the page background. It changes ONLY when the
  // user clicks a card (prop, player, game, bundle, saved parlay) — there is
  // no manual picker and no hover switching, so the court stays put.
  const [courtAbbr, setCourtAbbr] = useState<string | null>(null);
  const court = courtForAbbr(courtAbbr);
  const showCourt = (abbr: string) => setCourtAbbr(abbr);
  // Clicking a prop card expands it inline (detail graphs drop down inside
  // the card) and repaints the court. One card expanded at a time; clicking
  // the expanded card again collapses it.
  const [expandedPropId, setExpandedPropId] = useState<string | null>(null);
  const toggleExpandProp = (prop: Prop) => {
    setCourtAbbr(prop.teamAbbr);
    setExpandedPropId((prev) => (prev === prop.id ? null : prop.id));
  };

  const boardQuery = useQuery({
    queryKey: ["board"],
    queryFn: () => api.getBoard({}),
    staleTime: 5 * 60 * 1000,
  });
  const board = boardQuery.data;
  // Default court: the first game's home team, until a card is clicked.
  useEffect(() => {
    if (courtAbbr !== null || !board) return;
    const firstHome = board.days.find((d) => d.day === "today")?.games[0]?.home.abbr
      ?? board.days.find((d) => d.day === "tomorrow")?.games[0]?.home.abbr;
    if (firstHome) setCourtAbbr(firstHome);
  }, [board, courtAbbr]);
  const allProps = useMemo(() => board?.days.flatMap((d) => d.props) ?? [], [board]);

  const refreshBoard = useMutation({
    mutationFn: () => api.getBoard({ force: true }),
    onSuccess: (data) => {
      queryClient.setQueryData(["board"], data);
      setNotice(data.error ? `Refresh hit a snag (${data.error}) — showing the last board.` : "Board refreshed from ESPN.");
    },
    onError: (error) => setNotice(`Couldn't refresh: ${error.message}`),
  });

  const parlaysQuery = useQuery({
    queryKey: ["parlays"],
    queryFn: () => api.listParlays({}),
  });
  const savedParlays = parlaysQuery.data?.parlays ?? [];

  const slip = useMemo(
    () => slipIds.map((id) => allProps.find((p) => p.id === id)).filter((p): p is Prop => Boolean(p)),
    [slipIds, allProps],
  );

  const toggleProp = (prop: Prop) => {
    setNotice("");
    setSlipIds((prev) =>
      prev.includes(prop.id) ? prev.filter((id) => id !== prop.id) : [...prev, prop.id],
    );
  };

  const saveParlay = useMutation({
    mutationFn: () =>
      api.saveParlay({
        legs: slip.map((p) => ({
          propId: p.id, player: p.player, team: p.team, opponent: p.opponent,
          category: p.category, line: p.line, hitRate: p.hitRate, day: p.day,
        })),
      }),
    onSuccess: () => {
      setSlipIds([]);
      setNotice("Parlay saved — find it under Your Parlays.");
      setPage("parlays");
    },
    onError: (error) => setNotice(`Couldn't save that parlay: ${error.message}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["parlays"] }),
  });

  const deleteParlay = useMutation({
    mutationFn: (id: number) => api.deleteParlay({ id }),
    onSuccess: () => setNotice("Parlay deleted."),
    onError: (error) => setNotice(`Couldn't delete that parlay: ${error.message}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["parlays"] }),
  });

  return (
    <div className="relative min-h-screen text-[var(--text)]">
      <CourtBackground team={court} />
      <SafeAreaTopScrim backgroundColor="transparent" />
      <header className="glass-strong sticky top-0 z-20 pt-safe" style={{ borderLeft: "none", borderRight: "none", borderTop: "none" }}>
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-3">
          <button
            type="button"
            onClick={() => setPage("home")}
            aria-label="LockedIn home"
            className="mr-1 text-lg font-extrabold tracking-tight"
          >
            Locked<span className="text-[var(--accent)]">In</span>
            <span className="ml-2 rounded-full bg-[var(--surface2)] px-2 py-0.5 align-middle text-xs font-bold text-[var(--dim)]">NBA</span>
          </button>
          <nav aria-label="Main" className="flex flex-wrap items-center gap-2">
            <NavButton label="Props" active={page === "props"} onClick={() => setPage("props")} />
            <NavButton label="Players" active={page === "players"} onClick={() => setPage("players")} />
          </nav>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <NavButton
              label={`Your Parlays${savedParlays.length ? ` (${savedParlays.length})` : ""}`}
              active={page === "parlays"}
              onClick={() => setPage("parlays")}
            />
            <span aria-label="Profile" role="img" className="hidden h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface2)] text-sm min-[480px]:flex">
              👤
            </span>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-6xl px-4 pb-40">
        {/* On Home the cinematic hero fills the first viewport and carries the
            live-board status itself; other pages get the status bar. */}
        {page !== "home" && (
          <BoardStatus
            board={board}
            loading={boardQuery.isPending}
            error={boardQuery.error ? String(boardQuery.error.message ?? boardQuery.error) : null}
            refreshing={refreshBoard.isPending}
            onRefresh={() => refreshBoard.mutate()}
          />
        )}
        {notice && (
          <p role="status" className="glass mt-4 rounded-[var(--radius)] px-4 py-3 text-sm">
            {notice}
          </p>
        )}

        {page === "home" && (
          <HomePage board={board} loading={boardQuery.isPending} onBrowseProps={() => setPage("props")} onShowCourt={showCourt} onNavigate={setPage} refreshing={refreshBoard.isPending} onRefresh={() => refreshBoard.mutate()} />
        )}
        {page === "props" && (
          <PropsPage
            board={board}
            loading={boardQuery.isPending}
            slipIds={slipIds}
            onToggle={toggleProp}
            onAddMany={(ids) => setSlipIds((prev) => Array.from(new Set([...prev, ...ids])))}
            onShowCourt={showCourt}
            expandedPropId={expandedPropId}
            onToggleExpand={toggleExpandProp}
          />
        )}
        {page === "players" && (
          <PlayersPage board={board} loading={boardQuery.isPending} slipIds={slipIds} onToggle={toggleProp} onShowCourt={showCourt} expandedPropId={expandedPropId} onToggleExpand={toggleExpandProp} />
        )}
        {page === "parlays" && (
          <ParlaysPage
            parlays={savedParlays}
            loading={parlaysQuery.isPending}
            error={parlaysQuery.error ? String(parlaysQuery.error.message ?? parlaysQuery.error) : null}
            onDelete={(id) => deleteParlay.mutate(id)}
            deleting={deleteParlay.isPending}
            onBrowseProps={() => setPage("props")}
            onShowCourt={showCourt}
          />
        )}

        <footer id="disclaimer" className="glass mt-16 rounded-3xl p-5 text-xs leading-5 text-[var(--dim)] sm:p-6">
          <p>
            Live NBA schedule, injury reports and player game logs from{" "}
            <a href="https://www.espn.com/" target="_blank" rel="noreferrer" className="underline">ESPN</a>.
            LockedIn lines are derived from each team leader&apos;s real last-10 games — the highest
            .5 line cleared in at least 80% of them. They are not sportsbook lines and carry no odds;
            a last-10 hit rate is not a true probability, and combined probability is simply the
            product of the legs&apos; hit rates. A “major” absence is a player averaging 27+ minutes,
            16+ points, 9+ rebounds or 6+ assists this season (min. 5 games) who is Out, Doubtful,
            Day-To-Day or Questionable. “Without [star]” splits count same-team games the star
            didn&apos;t appear in, matched by ESPN game ID — always check the sample size before
            trusting a split.
          </p>
          <p className="mt-2">
            Responsible gambling: betting involves risk and no system guarantees profit. Only bet what
            you can afford to lose, check that sports betting is legal where you live, and never chase
            losses. If gambling stops being fun, seek help from your local problem-gambling helpline.
            18+/19+ only, depending on your jurisdiction. LockedIn provides information only and
            accepts no bets.
          </p>
        </footer>
      </main>

      {slip.length > 0 && page !== "parlays" && (
        <div className="glass-strong fixed inset-x-0 bottom-0 z-20 pb-safe" style={{ borderLeft: "none", borderRight: "none", borderBottom: "none" }}>
          <div className="mx-auto max-w-6xl px-4 py-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <p className="font-bold">Parlay slip · {slip.length} {slip.length === 1 ? "leg" : "legs"}</p>
              <p className="text-sm text-[var(--dim)]">
                Combined Probability:{" "}
                <span className="font-extrabold text-[var(--green)]">{combinedProbability(slip).toFixed(1)}%</span>
              </p>
              <button type="button" onClick={() => setSlipIds([])} className="rounded-full border border-[var(--border)] px-3 py-1 text-sm">
                Clear slip
              </button>
              <button
                type="button"
                disabled={saveParlay.isPending}
                onClick={() => saveParlay.mutate()}
                className="ml-auto rounded-full bg-[var(--accent)] px-5 py-2 font-bold text-[var(--on-accent)] disabled:opacity-60"
              >
                {saveParlay.isPending ? "Saving…" : "Save Parlay"}
              </button>
            </div>
            <ul className="mt-2 flex flex-wrap gap-2">
              {slip.map((leg) => (
                <li key={leg.id}>
                  <button
                    type="button"
                    onClick={() => toggleProp(leg)}
                    aria-label={`Remove ${leg.player} over ${leg.line} ${CATEGORY_LABEL[leg.category]} from slip`}
                    className="rounded-full bg-[var(--surface2)] px-3 py-1 text-xs"
                  >
                    {leg.player} OVER {leg.line} {CATEGORY_LABEL[leg.category].toUpperCase()} · {leg.hitRate}% ✕
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

function NavButton({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button" onClick={onClick} aria-pressed={active}
      className={`rounded-full px-4 py-2 text-sm font-semibold ${
        active ? "bg-[var(--accent)] text-[var(--on-accent)]"
          : "glass text-[var(--text)]"
      }`}
    >
      {label}
    </button>
  );
}

function BoardStatus({
  board, loading, error, refreshing, onRefresh,
}: {
  board: Board | undefined; loading: boolean; error: string | null;
  refreshing: boolean; onRefresh: () => void;
}) {
  return (
    <div className="glass mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--radius)] px-4 py-3 text-sm">
      <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${board && !board.stale ? "bg-[var(--green)]" : "bg-[var(--orange)]"}`} />
      {loading ? (
        <p>Loading today&apos;s and tomorrow&apos;s NBA slate from ESPN…</p>
      ) : error ? (
        <p role="alert" className="font-semibold text-[var(--orange)]">Couldn&apos;t load the live board: {error}</p>
      ) : board ? (
        <p className="text-[var(--dim)]">
          <span className="font-bold text-[var(--text)]">Live NBA board</span> ·{" "}
          {board.days.map((d) => `${d.day === "today" ? "Today" : "Tomorrow"} ${d.dateLabel}: ${d.games.length} ${d.games.length === 1 ? "game" : "games"}`).join(" · ")}
          <br className="sm:hidden" />
          <span> Updated {new Date(board.fetchedAt).toLocaleString()} · Source: {board.source}
          {board.stale ? " · showing last saved board" : ""}</span>
        </p>
      ) : null}
      <button
        type="button" onClick={onRefresh} disabled={refreshing || loading}
        className="ml-auto rounded-full border border-[var(--border)] bg-[var(--surface2)] px-4 py-1.5 font-semibold disabled:opacity-60"
      >
        {refreshing ? "Refreshing…" : "Refresh"}
      </button>
    </div>
  );
}

function GameCard({ game, onShowCourt }: { game: Game; onShowCourt: (abbr: string) => void }) {
  const live = game.statusState === "in";
  const done = game.statusState === "post";
  const home = courtForAbbr(game.home.abbr);
  return (
    <article
      className="glass-card p-4"
      style={{ background: `linear-gradient(135deg, ${hexToRgba(home.primary, 0.2)}, rgba(255,255,255,0.1) 55%, ${hexToRgba(home.secondary, 0.15)})` }}
      onClick={() => onShowCourt(game.home.abbr)}
      title={`Click to show the ${home.name} court`}
    >
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h3 className="font-extrabold">
          {game.away.abbr} <span className="font-normal text-[var(--dim)]">at</span> {game.home.abbr}
        </h3>
        <span className={`ml-auto text-sm font-bold ${live ? "text-[var(--green)]" : "text-[var(--accent)]"}`}>
          {live || done ? game.statusDetail : tipTime(game.tipoff)}
        </span>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {game.away.name}{game.away.record ? ` (${game.away.record})` : ""}
        {live || done ? ` ${game.away.score}` : ""} at {game.home.name}
        {game.home.record ? ` (${game.home.record})` : ""}
        {live || done ? ` ${game.home.score}` : ""}
      </p>
      {(game.venue || game.broadcasts.length > 0) && (
        <p className="mt-1 text-xs text-[var(--dim)]">
          {[game.venue, game.broadcasts.join(", ")].filter(Boolean).join(" · ")}
        </p>
      )}
      {game.majorAbsences.length > 0 && (
        <p className="mt-3 rounded-lg bg-[var(--orange)] px-3 py-2 text-xs font-bold text-[#1a0d02]">
          Next Man Up watch: {game.majorAbsences.map((m) =>
            `${m.teamAbbr} ${m.player} (${m.status}, ${m.avgMinutes} mpg)`).join(" · ")}
          {" "}— click a teammate&apos;s prop card for the without-them split.
        </p>
      )}
      {game.injuries.length > 0 && (
        <p className="mt-3 rounded-lg bg-[var(--orange)] px-3 py-2 text-xs font-bold text-[#1a0d02]">
          Injuries: {game.injuries.map((i) => `${i.teamAbbr} ${i.player} (${i.status})`).join(" · ")}
        </p>
      )}
    </article>
  );
}

function GamesStrip({ boardDay, loading, onShowCourt }: { boardDay: BoardDay | undefined; loading: boolean; onShowCourt: (abbr: string) => void }) {
  if (loading) return <p className="mt-5 text-sm text-[var(--dim)]">Loading games…</p>;
  if (!boardDay || boardDay.games.length === 0) {
    return (
      <EmptyState text={`No NBA games scheduled ${boardDay?.day === "tomorrow" ? "tomorrow" : "today"}${boardDay ? ` (${boardDay.dateLabel})` : ""} — off day. Check the other tab.`} />
    );
  }
  return (
    <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {boardDay.games.map((game) => <GameCard key={game.id} game={game} onShowCourt={onShowCourt} />)}
    </div>
  );
}

/* The hero bank vault: circular steel-and-gold door (bolts, wheel handle,
   engraved name) sitting a crack ajar over a glowing interior stacked with
   gold bars, bills and coins streaming out. Ambient motion lives in
   theme.css (.vault-* / .bill-flow); when the hero gets .vault-opening the
   wheel spins, bolts retract, the door swings on its hinge and the whole
   vault zooms past the camera into the Props page. Pure CSS/SVG — no images. */
function VaultHero() {
  // Ambient money: [left%, top%, dx, dy, rotFrom, rotTo, dur, delay, width]
  const bills: Array<[number, number, number, number, number, number, number, number, number]> = [
    [50, 68, -190, 210, -14, 38, 6.4, 0, 58],
    [54, 64, 210, 190, 18, -42, 7.1, -1.6, 62],
    [46, 70, -90, 260, 8, 64, 5.8, -3.1, 50],
    [58, 60, 300, 120, -22, 30, 7.6, -4.4, 54],
    [42, 62, -300, 130, 26, -36, 7.9, -2.3, 56],
    [52, 72, 90, 280, -8, 52, 6.1, -5.2, 48],
    [62, 52, 330, 40, 14, -58, 8.3, -0.8, 52],
    [38, 54, -330, 50, -18, 46, 8.6, -6.0, 52],
    [56, 66, 150, 250, 30, -20, 6.7, -2.9, 60],
    [44, 66, -150, 240, -30, 22, 6.9, -4.9, 60],
    [64, 44, 300, -30, 10, 70, 9.0, -3.7, 46],
    [36, 46, -300, -20, -12, -64, 9.2, -1.2, 46],
    [50, 74, 10, 300, 4, 40, 5.5, -0.4, 54],
    [60, 70, 240, 230, -26, 18, 7.3, -6.6, 50],
  ];
  // Coins: [left%, top%, dx, dy, dur, delay, size]
  const coins: Array<[number, number, number, number, number, number, number]> = [
    [50, 70, -130, 240, 5.2, -0.7, 24],
    [55, 66, 170, 220, 5.7, -2.1, 28],
    [45, 68, -230, 180, 6.0, -3.8, 22],
    [60, 58, 280, 110, 6.4, -1.3, 26],
    [40, 60, -280, 120, 6.6, -4.6, 24],
    [52, 74, 60, 300, 4.9, -5.4, 20],
    [48, 72, -60, 290, 5.4, -2.8, 26],
    [63, 50, 320, 30, 7.0, -0.2, 22],
    [37, 52, -320, 40, 7.2, -5.9, 22],
    [57, 72, 200, 270, 5.9, -3.3, 20],
  ];
  // Money rushing past during the fly-through: [dx, dy, rotTo, delay]
  const rush: Array<[number, number, number, number]> = [
    [-420, -260, -120, 0], [440, -220, 130, 0.05], [-480, 60, -160, 0.1],
    [500, 90, 150, 0.02], [-360, 320, -90, 0.12], [380, 340, 100, 0.08],
    [-140, -420, -70, 0.06], [180, -440, 80, 0.14], [-60, 460, 60, 0.04],
    [90, 480, -55, 0.1],
  ];
  const boltAngles = Array.from({ length: 10 }, (_, i) => (i * 36 + 18) * (Math.PI / 180));
  const billStyle = (dx: number, dy: number, r0: number, r1: number, dur: number, delay: number) =>
    ({
      "--dx": `${dx}px`, "--dy": `${dy}px`, "--r0": `${r0}deg`, "--r1": `${r1}deg`,
      "--dur": `${dur}s`, "--delay": `${delay}s`, translate: "-50% -50%",
    }) as CSSProperties;
  const billFace = (
    <>
      <span aria-hidden="true" className="absolute inset-[3px] rounded-full border border-emerald-100/40" />
      <span aria-hidden="true" className="relative text-[11px] font-black text-emerald-50/90">$</span>
    </>
  );

  return (
    <div aria-hidden="true"
      className="pointer-events-none absolute left-1/2 top-[40%] z-0 w-[min(540px,92vw)] -translate-x-1/2 -translate-y-1/2">
      <div className="vault-float relative">
        <div className="vault-zoomer relative aspect-square" style={{ perspective: "1200px" }}>
          {/* Halo + rotating light rays behind the vault */}
          <div className="vault-halo absolute -inset-12 rounded-full blur-3xl"
            style={{ background: "radial-gradient(circle, rgba(245,200,90,0.5) 0%, rgba(201,162,75,0.22) 45%, transparent 70%)" }} />
          <div className="vault-rays absolute inset-[1%] rounded-full" />
          {/* Vault wall + glowing interior with gold bars and coins */}
          <div className="absolute inset-[3.5%] rounded-full"
            style={{
              background: "radial-gradient(circle at 38% 32%, #3d4c68 0%, #1c2942 52%, #0a1322 100%)",
              boxShadow: "0 60px 110px rgba(0,0,0,0.7), inset 0 2px 0 rgba(255,255,255,0.25), inset 0 -26px 50px rgba(0,0,0,0.65)",
            }} />
          <div className="absolute inset-[6%] overflow-hidden rounded-full"
            style={{ background: "radial-gradient(circle at 50% 42%, #fff7d6 0%, #f7d774 34%, #d99a2b 62%, #7a5510 88%, #4a3408 100%)" }}>
            <div className="vault-interior-core absolute left-1/2 top-[38%] h-[46%] w-[46%] -translate-x-1/2 -translate-y-1/2 rounded-full blur-2xl"
              style={{ background: "radial-gradient(circle, rgba(255,251,232,0.95), rgba(247,224,139,0.35) 60%, transparent 75%)" }} />
            {/* Gold bar pyramid */}
            <div className="absolute bottom-[13%] left-1/2 flex -translate-x-1/2 flex-col items-center gap-1">
              {[1, 2, 3].map((count) => (
                <div key={count} className="flex gap-1.5">
                  {Array.from({ length: count }, (_, i) => (
                    <span key={i} className="block h-[1.05rem] w-16"
                      style={{
                        clipPath: "polygon(14% 0, 86% 0, 100% 100%, 0 100%)",
                        background: "linear-gradient(180deg, #ffe9a3 0%, #f0c94e 45%, #b8860b 100%)",
                        filter: "drop-shadow(0 3px 4px rgba(74,52,8,0.55))",
                      }} />
                  ))}
                </div>
              ))}
            </div>
            {/* Coin pile */}
            {[[30, 10, 26], [38, 8, 20], [62, 9, 24], [70, 11, 18], [46, 7, 22], [55, 8, 18]].map(([left = 0, bottom = 0, size = 20], i) => (
              <span key={i} className="absolute flex items-center justify-center rounded-full border border-[#a9822f] text-[9px] font-black text-[#7a5a18]"
                style={{
                  left: `${left}%`, bottom: `${bottom}%`, width: size, height: size,
                  background: "radial-gradient(circle at 35% 30%, #fff3c4, #f0c94e 55%, #b8860b)",
                }}>$</span>
            ))}
          </div>

          {/* Outer frame ring with rivets */}
          <svg viewBox="0 0 400 400" className="absolute inset-0 z-[6] h-full w-full" role="presentation">
            <defs>
              <linearGradient id="vaultFrame" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#8fa3c4" />
                <stop offset="35%" stopColor="#46587a" />
                <stop offset="62%" stopColor="#c9a24b" />
                <stop offset="100%" stopColor="#2a3a58" />
              </linearGradient>
            </defs>
            <circle cx="200" cy="200" r="190" fill="none" stroke="url(#vaultFrame)" strokeWidth="17" />
            <circle cx="200" cy="200" r="179" fill="none" stroke="rgba(245,217,139,0.75)" strokeWidth="2" />
            <circle cx="200" cy="200" r="198" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="1.5" />
            {Array.from({ length: 24 }, (_, i) => {
              const a = (i * 15) * (Math.PI / 180);
              return (
                <circle key={i} cx={200 + 190 * Math.cos(a)} cy={200 + 190 * Math.sin(a)} r="3.4"
                  fill="#dbe6f7" stroke="#1c2942" strokeWidth="1" opacity="0.9" />
              );
            })}
          </svg>

          {/* The door: steel face, engraved name, wheel handle, rim bolts */}
          <div className="vault-door absolute inset-[6.5%] z-10 overflow-hidden rounded-full"
            style={{ boxShadow: "inset 0 2px 0 rgba(255,255,255,0.35), inset 0 -30px 55px rgba(0,0,0,0.6), 18px 24px 50px rgba(0,0,0,0.55)" }}>
            <svg viewBox="0 0 400 400" className="absolute inset-0 h-full w-full" role="presentation">
              <defs>
                <radialGradient id="vaultDoorFace" cx="0.38" cy="0.3" r="0.95">
                  <stop offset="0%" stopColor="#5d7196" />
                  <stop offset="42%" stopColor="#2e405f" />
                  <stop offset="78%" stopColor="#16233c" />
                  <stop offset="100%" stopColor="#0b1526" />
                </radialGradient>
                <linearGradient id="vaultGold" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#f7e08b" />
                  <stop offset="50%" stopColor="#c9a24b" />
                  <stop offset="100%" stopColor="#8a6a24" />
                </linearGradient>
              </defs>
              <circle cx="200" cy="200" r="200" fill="url(#vaultDoorFace)" />
              <circle cx="200" cy="200" r="186" fill="none" stroke="url(#vaultGold)" strokeWidth="5" opacity="0.9" />
              <circle cx="200" cy="200" r="168" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="2" strokeDasharray="3 7" />
              <circle cx="200" cy="200" r="128" fill="none" stroke="rgba(201,162,75,0.4)" strokeWidth="2" />
              <circle cx="200" cy="200" r="96" fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="10" />
              {Array.from({ length: 18 }, (_, i) => {
                const a = (i * 20 + 10) * (Math.PI / 180);
                return (
                  <circle key={i} cx={200 + 152 * Math.cos(a)} cy={200 + 152 * Math.sin(a)} r="4"
                    fill="#93a8c9" stroke="#0b1526" strokeWidth="1.2" opacity="0.85" />
                );
              })}
              <text x="200" y="66" textAnchor="middle" fontSize="17" fontWeight="800"
                letterSpacing="6" fill="#e8c877" opacity="0.9">LOCKEDIN</text>
              <text x="200" y="350" textAnchor="middle" fontSize="11" fontWeight="700"
                letterSpacing="4" fill="#c9d6ee" opacity="0.55">PROBABILITY ENGINEERING</text>
              {/* Wheel handle — turns slowly at rest, spins to unlock */}
              <g className="vault-wheel">
                <circle cx="200" cy="200" r="64" fill="none" stroke="url(#vaultGold)" strokeWidth="11" />
                <circle cx="200" cy="200" r="50" fill="none" stroke="rgba(219,230,247,0.5)" strokeWidth="3" />
                {Array.from({ length: 5 }, (_, i) => {
                  const a = (i * 72 - 90) * (Math.PI / 180);
                  const x = 200 + 64 * Math.cos(a);
                  const y = 200 + 64 * Math.sin(a);
                  return (
                    <g key={i}>
                      <line x1="200" y1="200" x2={x} y2={y} stroke="url(#vaultGold)" strokeWidth="9" strokeLinecap="round" />
                      <circle cx={x} cy={y} r="10" fill="url(#vaultGold)" stroke="#6e5518" strokeWidth="2" />
                    </g>
                  );
                })}
                <circle cx="200" cy="200" r="21" fill="url(#vaultGold)" stroke="#6e5518" strokeWidth="2.5" />
                <circle cx="200" cy="200" r="8" fill="#16233c" stroke="#f7e08b" strokeWidth="2" />
              </g>
            </svg>
            {/* Sheen sweeping the steel */}
            <div className="absolute inset-0 opacity-50"
              style={{ background: "linear-gradient(118deg, transparent 32%, rgba(255,255,255,0.2) 46%, transparent 60%)" }} />
            {/* Rim bolts — retract inward as the vault unlocks */}
            {boltAngles.map((a, i) => (
              <span key={i} className="vault-bolt absolute block h-[5%] w-[5%] rounded-full border border-[#0b1526]/70"
                style={{
                  left: `${50 + 44 * Math.cos(a)}%`, top: `${50 + 44 * Math.sin(a)}%`,
                  translate: "-50% -50%",
                  background: "radial-gradient(circle at 35% 30%, #f4f7fd, #93a8c9 45%, #3d4c68 85%)",
                  boxShadow: "0 2px 6px rgba(0,0,0,0.6), inset 0 -2px 3px rgba(0,0,0,0.45)",
                  "--ix": `${-Math.cos(a) * 15}px`, "--iy": `${-Math.sin(a) * 15}px`,
                } as CSSProperties} />
            ))}
          </div>

          {/* Hinge barrels on the left edge */}
          {[30, 62].map((top) => (
            <span key={top} className="absolute left-[4%] z-20 block h-[9%] w-[3.4%] rounded-full border border-[#6e5518]/60"
              style={{
                top: `${top}%`,
                background: "linear-gradient(90deg, #8a6a24, #f0c94e 45%, #8a6a24)",
                boxShadow: "0 6px 14px rgba(0,0,0,0.55)",
              }} />
          ))}

          {/* Bills and coins streaming out */}
          {bills.map(([left, top, dx, dy, r0, r1, dur, delay, width], i) => (
            <span key={`bill-${i}`} className="bill-flow absolute z-30 flex items-center justify-center rounded-[3px] border border-emerald-200/50 shadow-[0_10px_20px_rgba(0,0,0,0.45)]"
              style={{
                left: `${left}%`, top: `${top}%`, width, height: width / 2,
                background: "linear-gradient(135deg, #2fae66, #14663c 55%, #1f8a4f)",
                ...billStyle(dx, dy, r0, r1, dur, delay),
              }}>
              {billFace}
            </span>
          ))}
          {coins.map(([left, top, dx, dy, dur, delay, size], i) => (
            <span key={`coin-${i}`} className="bill-flow absolute z-30 flex items-center justify-center rounded-full border border-[#a9822f] font-black text-[#7a5a18] shadow-[0_8px_16px_rgba(0,0,0,0.45)]"
              style={{
                left: `${left}%`, top: `${top}%`, width: size, height: size,
                fontSize: size * 0.42,
                background: "radial-gradient(circle at 35% 30%, #fff3c4, #f0c94e 55%, #b8860b)",
                ...billStyle(dx, dy, -20, 160, dur, delay),
              }}>
              $
            </span>
          ))}
          {/* Rush layer for the fly-through */}
          {rush.map(([dx, dy, r1, rd], i) => (
            <span key={`rush-${i}`} className="rush-bill absolute left-1/2 top-[46%] z-40 flex h-8 w-16 items-center justify-center rounded-[3px] border border-emerald-200/60 shadow-[0_14px_28px_rgba(0,0,0,0.5)]"
              style={{
                background: "linear-gradient(135deg, #2fae66, #14663c 55%, #1f8a4f)",
                "--dx": `${dx}px`, "--dy": `${dy}px`, "--r1": `${r1}deg`, "--rd": `${rd}s`,
                translate: "-50% -50%",
              } as CSSProperties}>
              {billFace}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function HomePage({
  board, loading, onBrowseProps, onShowCourt, onNavigate, refreshing, onRefresh,
}: {
  board: Board | undefined; loading: boolean; onBrowseProps: () => void;
  onShowCourt: (abbr: string) => void; onNavigate: (page: Page) => void;
  refreshing: boolean; onRefresh: () => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [formError, setFormError] = useState("");
  const [signedUp, setSignedUp] = useState(false);
  const signUp = useMutation({
    mutationFn: () => api.signUp({ name: name.trim(), email: email.trim() }),
    onSuccess: () => { setSignedUp(true); setFormError(""); },
    onError: (error) => setFormError(error.message),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) { setFormError("Enter your name."); return; }
    if (!email.trim()) { setFormError("Enter your email address."); return; }
    signUp.mutate();
  };
  const today = board?.days.find((d) => d.day === "today");
  const tomorrow = board?.days.find((d) => d.day === "tomorrow");

  // "Browse today's props" opens the vault: wheel spins, bolts retract, the
  // door swings wide and the camera flies through into the Props page
  // (~2.15s, matching the CSS timeline). The opening always plays on click —
  // it is the animation the user asked for, so it is not short-circuited by
  // a device reduced-motion setting (ambient motion still respects it; see
  // theme.css). Skippable by a later click or key press, but the click that
  // starts it can never double as the skip: skips are ignored for the first
  // 600ms, and the skip overlay is not auto-focused (a carried-over
  // Space/Enter activation would otherwise click it instantly).
  const [vaultOpening, setVaultOpening] = useState(false);
  const vaultTimer = useRef<number | null>(null);
  const vaultStartedAt = useRef(0);
  const finishVaultOpen = () => {
    if (vaultTimer.current !== null) window.clearTimeout(vaultTimer.current);
    vaultTimer.current = null;
    onBrowseProps();
  };
  const skipVaultOpen = () => {
    if (performance.now() - vaultStartedAt.current < 600) return;
    finishVaultOpen();
  };
  const startVaultOpen = () => {
    if (vaultOpening) return;
    vaultStartedAt.current = performance.now();
    setVaultOpening(true);
    vaultTimer.current = window.setTimeout(finishVaultOpen, 2150);
  };
  useEffect(() => {
    if (!vaultOpening) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat) return;
      skipVaultOpen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // finishVaultOpen is re-created each render; the listener only needs the
    // one from when the vault started opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vaultOpening]);
  useEffect(
    () => () => {
      if (vaultTimer.current !== null) window.clearTimeout(vaultTimer.current);
    },
    [],
  );

  return (
    <div>
      {/* Cinematic hero, after the user's reference: dark blue scene, drifting
          debris, teal particles, metallic gold headline — with a bank vault
          (money flowing out) where the credit card used to float. */}
      <section
        aria-label="LockedIn — welcome to the future of props"
        className={`relative left-1/2 mt-0 flex min-h-[calc(100dvh-4.75rem)] w-[100dvw] max-w-[100dvw] -translate-x-1/2 flex-col overflow-hidden border-y border-white/25 shadow-[0_30px_80px_rgba(0,0,0,0.55)]${vaultOpening ? " vault-opening" : ""}`}
        style={{
          background:
            "radial-gradient(ellipse 90% 55% at 50% -10%, rgba(96,150,220,0.55) 0%, transparent 55%), radial-gradient(ellipse 70% 50% at 85% 90%, rgba(20,90,120,0.5) 0%, transparent 60%), radial-gradient(ellipse 60% 45% at 10% 85%, rgba(30,60,140,0.55) 0%, transparent 60%), linear-gradient(180deg, #16294d 0%, #0b1a36 38%, #060f22 72%, #040a18 100%)",
        }}
      >
        {/* Slow-drifting light glows (parallax layer) */}
        <div aria-hidden="true" className="hero-glow pointer-events-none absolute -left-32 top-0 h-96 w-96 rounded-full blur-3xl"
          style={{ background: "radial-gradient(circle, rgba(120,180,255,0.35), transparent 65%)" }} />
        <div aria-hidden="true" className="hero-glow pointer-events-none absolute -right-24 bottom-0 h-[28rem] w-[28rem] rounded-full blur-3xl"
          style={{ background: "radial-gradient(circle, rgba(45,212,191,0.22), transparent 65%)", animationDelay: "-8s" }} />
        {/* Rocky silhouette floor, like the reference */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-44 opacity-80"
          style={{
            background: "linear-gradient(180deg, transparent, rgba(2,6,16,0.92) 70%)",
            clipPath: "polygon(0 62%, 8% 48%, 16% 66%, 26% 40%, 38% 60%, 50% 44%, 62% 64%, 74% 42%, 86% 60%, 94% 46%, 100% 58%, 100% 100%, 0 100%)",
          }} />
        {/* Floating debris shards */}
        {[
          [12, 30, 34, -18, 13], [22, 58, 20, 24, 10], [78, 26, 42, 14, 15],
          [88, 52, 24, -30, 11], [64, 70, 16, 40, 9], [34, 76, 26, -12, 12],
          [8, 72, 18, 30, 10], [92, 78, 30, 18, 14], [52, 16, 14, -24, 9],
          [70, 44, 12, 52, 8],
        ].map(([left = 0, top = 0, size = 16, rot = 0, dur = 10], i) => (
          <span key={i} aria-hidden="true" className="hero-debris pointer-events-none absolute"
            style={{
              left: `${left}%`, top: `${top}%`, width: size, height: size * 0.72,
              background: "linear-gradient(135deg, rgba(160,195,240,0.5), rgba(20,40,80,0.85))",
              clipPath: "polygon(50% 0, 100% 78%, 62% 100%, 0 72%)",
              filter: "drop-shadow(0 8px 14px rgba(0,0,0,0.55))",
              "--rot": `${rot}deg`, "--dur": `${dur}s`, "--delay": `${-i * 1.3}s`,
              "--dx": `${i % 2 ? -18 : 16}px`, "--dy": `${-16 - (i % 3) * 8}px`,
            } as CSSProperties} />
        ))}
        {/* Glowing teal particle specks */}
        {Array.from({ length: 42 }, (_, i) => {
          const left = (i * 37.7 + 6) % 96;
          const top = (i * 23.3 + 8) % 88;
          const size = 2 + (i % 3);
          return (
            <span key={i} aria-hidden="true" className="hero-particle pointer-events-none absolute rounded-full"
              style={{
                left: `${left}%`, top: `${top}%`, width: size, height: size,
                background: i % 4 === 0 ? "#f5d98b" : "#5eead4",
                boxShadow: `0 0 ${6 + size * 2}px ${i % 4 === 0 ? "rgba(245,217,139,0.9)" : "rgba(94,234,212,0.9)"}`,
                "--dur": `${6 + (i % 5) * 1.7}s`, "--delay": `${-(i % 7)}s`,
                "--dx": `${(i % 5 - 2) * 7}px`, "--dy": `${-18 - (i % 4) * 9}px`,
                "--o": 0.45 + (i % 4) * 0.15,
              } as CSSProperties} />
          );
        })}

        {/* Top bar: logo mark, pill nav, circular icons + JOIN NOW */}
        <div className="hero-fade relative z-10 flex flex-wrap items-center gap-2 px-4 pt-4 sm:px-6 sm:pt-5">
          <span aria-hidden="true" className="glass flex h-9 w-9 items-center justify-center rounded-lg text-sm font-black text-[var(--accent)]">L</span>
          <nav aria-label="Hero" className="glass mx-auto flex items-center gap-1 rounded-full p-1 sm:mx-0 sm:ml-4">
            <button type="button" aria-current="page"
              className="rounded-full bg-white/85 px-4 py-1.5 text-xs font-bold text-[#0b1a36]">
              Home
            </button>
            <button type="button" onClick={() => onNavigate("props")}
              className="rounded-full px-4 py-1.5 text-xs font-bold text-white/90">
              Props
            </button>
            <button type="button" onClick={() => onNavigate("players")}
              className="rounded-full px-4 py-1.5 text-xs font-bold text-white/90">
              Players
            </button>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {["◐", "◎"].map((glyph) => (
              <span key={glyph} aria-hidden="true"
                className="glass hidden h-8 w-8 items-center justify-center rounded-full text-xs text-white/90 min-[480px]:flex">
                {glyph}
              </span>
            ))}
            <button type="button" onClick={onRefresh} disabled={refreshing || loading}
              aria-label="Refresh live NBA board"
              className="glass flex h-8 w-8 items-center justify-center rounded-full text-sm text-white/90 disabled:opacity-50">
              {refreshing ? "…" : "↻"}
            </button>
            <a href="#signup"
              className="rounded-full bg-white px-5 py-2 text-xs font-black tracking-wide text-[#0b1a36] shadow-[0_8px_24px_rgba(0,0,0,0.45)]">
              JOIN NOW
            </a>
          </div>
        </div>

        {/* The vault, behind the headline — money flowing out. Clicking
            "Browse today's props" opens it and flies through to Props. */}
        <VaultHero />
        {/* Gold flash as the camera passes through the doorway */}
        <div aria-hidden="true" className="vault-flash pointer-events-none absolute inset-0 z-30"
          style={{ background: "radial-gradient(circle at 50% 42%, #fffbe8 0%, #f7e08b 42%, rgba(201,162,75,0.85) 78%, rgba(122,90,24,0.9) 100%)" }} />
        {vaultOpening && (
          <button type="button" onClick={skipVaultOpen}
            aria-label="Skip vault opening animation"
            className="absolute inset-0 z-40 cursor-pointer">
            <span role="status" className="sr-only">Opening the vault…</span>
            <span aria-hidden="true" className="glass absolute bottom-5 right-5 rounded-full px-4 py-1.5 text-xs font-bold text-white">
              Skip ›
            </span>
          </button>
        )}

        {/* Headline block */}
        <div className="hero-fade relative z-10 flex flex-1 flex-col items-center justify-center px-5 py-16 text-center">
          <p className="text-[0.65rem] font-bold uppercase tracking-[0.45em] text-teal-200/90 sm:text-xs">
            Probability Engineering · NBA Only
          </p>
          <h1 className="hero-gold-text mt-4 max-w-4xl text-[clamp(2.4rem,9vw,5.2rem)] font-black uppercase leading-[1.02] tracking-tight">
            Welcome to the future of props
          </h1>
          <p className="mt-5 max-w-xl text-sm leading-6 text-[#d7e4f7] [text-shadow:0_2px_12px_rgba(0,0,0,0.8)] sm:text-base">
            Become the house with LockedIn — live NBA props, last-10 graphs and
            Next Man Up splits, in the palm of your hand.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <a href="#signup" className="rounded-full bg-[var(--accent)] px-7 py-3 font-extrabold text-[var(--on-accent)] shadow-[0_14px_34px_rgba(201,162,75,0.4)]">
              Sign Up Now!
            </a>
            <button type="button" onClick={startVaultOpen}
              className="glass rounded-full px-7 py-3 font-bold text-white">
              Browse today’s props
            </button>
          </div>
        </div>

        {/* Thin line accent + bottom bar */}
        <div aria-hidden="true" className="hero-fade relative z-10 mx-5 h-px bg-gradient-to-r from-transparent via-white/45 to-transparent sm:mx-8" />
        <div className="hero-fade relative z-10 flex flex-wrap items-end gap-3 px-4 py-4 sm:px-6 sm:py-5">
          <p className="glass max-w-[15rem] rounded-full px-4 py-2 text-[0.65rem] leading-4 text-white/85">
            {loading
              ? "Loading the live NBA slate from ESPN…"
              : today
                ? `Live: ${today.games.length} NBA ${today.games.length === 1 ? "game" : "games"} today (${today.dateLabel}) · ${tomorrow?.games.length ?? 0} tomorrow`
                : "Live NBA slate from ESPN."}
          </p>
          <div className="mx-auto flex items-center gap-2">
            <a href="#disclaimer" className="glass rounded-full px-4 py-1.5 text-[0.65rem] font-bold tracking-widest text-white/90">
              PRIVACY
            </a>
            <a href="#disclaimer" className="glass rounded-full px-4 py-1.5 text-[0.65rem] font-bold tracking-widest text-white/90">
              TERMS
            </a>
          </div>
          <div className="glass-strong ml-auto w-40 rounded-2xl p-3 text-left">
            <p className="text-[0.6rem] font-bold uppercase tracking-widest text-white/70">On the board</p>
            <p className="mt-1 text-2xl font-black text-white">
              {board ? board.days.reduce((s, d) => s + d.props.length, 0) : "—"}
              <span className="ml-1 text-xs font-bold text-teal-200">props</span>
            </p>
            <p className="text-[0.65rem] leading-4 text-white/75">
              {board
                ? `${board.days.reduce((s, d) => s + d.games.length, 0)} games today + tomorrow · click a card for graphs`
                : "Fetching today’s and tomorrow’s slate…"}
            </p>
          </div>
        </div>
      </section>

      {/* The LockedIn pitch, below the hero */}
      <section aria-label="Become the house" className="glass-strong mx-auto mt-8 max-w-3xl rounded-3xl p-6 text-center sm:p-8">
        <h2 className="text-2xl font-extrabold text-[var(--accent)]">Become the house</h2>
        <p className="mt-1 font-semibold">with LockedIn</p>
        <p className="mt-4 text-sm leading-6 text-[var(--dim)] sm:text-base sm:leading-7">
          Casinos built empires on a mere 1% edge because they treat betting as a marathon, not a race,
          knowing that a consistent statistical advantage is a mathematical certainty. LockedIn flips the
          script, turning you into the house by exploiting the massive “Value Gap” between a sportsbook’s
          price and real-world data. While a betting app might price a parlay at a 12% implied probability,
          our engine identifies “Next Man Up” scenarios with live injury scans and 100% hit-rate props where
          the True Probability is actually 52% or higher. If a casino never loses with 1%, they simply cannot
          compete with a system that secures a 40% mathematical head-start on every slate. This is Probability
          Engineering: we transform the sportsbook’s inefficiencies into your automated revenue stream.
        </p>
      </section>

      <section aria-labelledby="today-heading" className="mt-12">
        <h2 id="today-heading" className="text-2xl font-extrabold">
          Today&apos;s NBA games{today ? ` · ${today.dateLabel}` : ""}
        </h2>
        <GamesStrip boardDay={today} loading={loading} onShowCourt={onShowCourt} />
        {tomorrow && tomorrow.games.length > 0 && (
          <p className="mt-4 text-sm text-[var(--dim)]">
            Tomorrow ({tomorrow.dateLabel}): {tomorrow.games.map((g) => `${g.away.abbr} at ${g.home.abbr}`).join(" · ")}
          </p>
        )}
      </section>

      <section aria-labelledby="how-heading" className="mt-12">
        <h2 id="how-heading" className="text-2xl font-extrabold">How the board is built</h2>
        <ol className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["1 · Scan the slate", "Today’s and tomorrow’s NBA games and injury reports are pulled live from ESPN, so usage shifts are spotted before lines move."],
            ["2 · Next Man Up", "When a major player is Out or Doubtful, his teammates get flagged. Click any prop card to see that player’s games without the star and who soaks up the minutes. Players ruled out get no prop."],
            ["3 · Last-10 hit rates", "Each team’s points, rebounds and assists leaders are tested against their real last 10 games. The LockedIn line is the highest .5 line cleared in at least 80% of them. Click a card for the game-by-game graph, including last 10 vs that opponent with his current team only — games vs them on a previous team don’t count."],
            ["4 · Build & save", "Stack legs into a parlay, watch the combined probability update live, and save it to Your Parlays."],
          ].map(([title, body]) => (
            <li key={title} className="glass-card p-5">
              <h3 className="font-bold text-[var(--accent)]">{title}</h3>
              <p className="mt-2 text-sm leading-6 text-[var(--dim)]">{body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="reviews-heading" className="mt-14">
        <h2 id="reviews-heading" className="text-center text-2xl font-extrabold">Customer Reviews</h2>
        <p className="mt-2 text-center text-sm text-[var(--dim)]">
          4.7 rating of 2000 reviews <span aria-hidden="true">·</span>{" "}
          <span className="italic">sample reviews shown until launch</span>
        </p>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["This Random Guy", "The injury-scan props are the whole game. Caught two Next Man Up spots the books priced like nothing changed.", 5],
            ["This Random Guy", "I only take the 90% and 100% legs now. Smaller parlays, way less stress, combined probability right there before I save.", 5],
            ["This Random Guy", "Filters make it stupid simple — points only, 90% threshold, done. The board does the last-10 digging for me.", 4],
            ["This Random Guy", "Saved parlays keep me honest. I can see exactly what I picked and what the hit rate was, win or lose.", 5],
          ].map(([author, body, stars]) => (
            <article key={body as string} className="glass-card p-5" style={{ background: "linear-gradient(135deg, rgba(255,255,255,0.1), rgba(255,255,255,0.04) 55%, rgba(10,18,36,0.18))" }}>
              <div className="flex items-center gap-3">
                <span aria-hidden="true" className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface2)] font-bold text-[var(--accent)]">
                  {(author as string).split(" ").map((w) => w[0]).join("")}
                </span>
                <p className="font-semibold">{author}</p>
              </div>
              <p className="mt-3 text-sm leading-6 text-[var(--dim)]">{body}</p>
              <p aria-label={`${stars} out of 5 stars`} className="mt-3 text-[var(--accent)]">
                {"★".repeat(stars as number)}
                <span className="text-[var(--dim)]">{"★".repeat(5 - (stars as number))}</span>
              </p>
            </article>
          ))}
        </div>
      </section>

      <section id="signup" aria-labelledby="signup-heading" className="glass-strong mx-auto mt-14 max-w-xl rounded-3xl p-6 sm:p-8">
        <h2 id="signup-heading" className="text-center text-2xl font-extrabold">Sign Up Now!</h2>
        <p className="mt-2 text-center text-sm text-[var(--dim)]">
          Accounts and payments aren’t live yet — leave your details and we’ll save your spot for launch.
        </p>
        {signedUp ? (
          <p role="status" className="mt-6 rounded-[var(--radius)] bg-[var(--surface2)] px-4 py-4 text-center font-semibold text-[var(--green)]">
            You’re on the list, {name.trim()}. Watch {email.trim()} for launch news.
          </p>
        ) : (
          <form onSubmit={submit} className="mt-6 space-y-4">
            <div>
              <label htmlFor="signup-name" className="text-sm font-semibold">Name</label>
              <input id="signup-name" {...FIELDS.signUp.name} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name"
                className="glass mt-1 w-full rounded-[var(--radius)] px-4 py-3 text-[var(--text)] placeholder:text-[var(--dim)]" />
            </div>
            <div>
              <label htmlFor="signup-email" className="text-sm font-semibold">Email</label>
              <input id="signup-email" {...FIELDS.signUp.email} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email"
                className="glass mt-1 w-full rounded-[var(--radius)] px-4 py-3 text-[var(--text)] placeholder:text-[var(--dim)]" />
            </div>
            {formError && <p role="alert" className="text-sm font-semibold text-[var(--orange)]">{formError}</p>}
            <button type="submit" disabled={signUp.isPending} className="w-full rounded-full bg-[var(--accent)] py-3 font-extrabold text-[var(--on-accent)] disabled:opacity-60">
              {signUp.isPending ? "Saving…" : "Sign Up Now!"}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}

function PropsPage({
  board, loading, slipIds, onToggle, onAddMany, onShowCourt, expandedPropId, onToggleExpand,
}: {
  board: Board | undefined; loading: boolean; slipIds: string[];
  onToggle: (prop: Prop) => void; onAddMany: (ids: string[]) => void;
  onShowCourt: (abbr: string) => void;
  expandedPropId: string | null; onToggleExpand: (prop: Prop) => void;
}) {
  const [day, setDay] = useState<Day>("today");
  const [categories, setCategories] = useState<Category[]>([]);
  const [parlaysMode, setParlaysMode] = useState(false);
  const [threshold, setThreshold] = useState(80);
  const [teamAbbr, setTeamAbbr] = useState<string | null>(null);

  const boardDay = board?.days.find((d) => d.day === day);
  // Only teams actually scheduled on the selected day appear in the filter;
  // a selection from the other day simply stops applying.
  const scheduledTeams = (boardDay?.games ?? []).flatMap((g) => [g.away.abbr, g.home.abbr]);
  const activeTeam = teamAbbr && scheduledTeams.includes(teamAbbr) ? teamAbbr : null;
  const pickTeam = (abbr: string | null) => {
    setTeamAbbr(abbr);
    if (abbr) onShowCourt(abbr);
  };
  const toggleCategory = (category: Category) =>
    setCategories((prev) => (prev.includes(category) ? prev.filter((c) => c !== category) : [...prev, category]));

  const visible = (boardDay?.props ?? []).filter(
    (p) => p.hitRate >= threshold
      && (categories.length === 0 || categories.includes(p.category))
      && (!activeTeam || p.teamAbbr === activeTeam),
  );

  const bundles = useMemo(() => {
    const pool = (boardDay?.props ?? []).filter(
      (p) => p.hitRate >= Math.max(threshold, 80) && (!activeTeam || p.teamAbbr === activeTeam),
    );
    const result: Prop[][] = [];
    for (let start = 0; start < pool.length && result.length < 3; start++) {
      const bundle: Prop[] = [];
      const usedPlayers = new Set<string>();
      for (let i = start; i < pool.length && bundle.length < 3; i++) {
        const prop = pool[i];
        if (!prop || usedPlayers.has(prop.playerId)) continue;
        usedPlayers.add(prop.playerId);
        bundle.push(prop);
      }
      if (bundle.length === 3) result.push(bundle);
    }
    return result;
  }, [boardDay, threshold, activeTeam]);

  return (
    <div className="mt-6 lg:flex lg:gap-6">
      <aside aria-label="Filters" className="lg:w-52 lg:shrink-0">
        <div className="glass-strong rounded-[var(--radius)] p-4">
          <h2 className="font-extrabold">Filters:</h2>
          <div className="mt-3 flex flex-wrap gap-2 lg:flex-col lg:items-stretch">
            {(Object.keys(CATEGORY_LABEL) as Category[]).map((category) => (
              <button
                key={category} type="button" aria-pressed={categories.includes(category)}
                onClick={() => toggleCategory(category)}
                className={`rounded-full px-4 py-2 text-sm font-semibold lg:text-left ${
                  categories.includes(category) ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "glass"
                }`}
              >
                {category === "rebounds" ? "Rebound" : CATEGORY_LABEL[category]}
              </button>
            ))}
            <button
              type="button" aria-pressed={parlaysMode} onClick={() => setParlaysMode((v) => !v)}
              className={`rounded-full px-4 py-2 text-sm font-semibold lg:text-left ${
                parlaysMode ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "glass"
              }`}
            >
              Parlays
            </button>
          </div>
          <div className="mt-5">
            <p className="text-sm font-semibold" id="team-filter-label">
              Team{boardDay ? ` · ${day} ${boardDay.dateLabel}` : ""}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-labelledby="team-filter-label">
              <button type="button" aria-pressed={activeTeam === null}
                onClick={() => pickTeam(null)}
                className={`rounded-full px-3 py-1.5 text-xs font-bold ${
                  activeTeam === null ? "bg-[var(--accent)] text-[var(--on-accent)]" : "glass"
                }`}>
                All teams
              </button>
              {(boardDay?.games ?? []).map((game) => (
                <span key={game.id} className="flex items-center gap-1">
                  {[game.away, game.home].map((team, i) => (
                    <span key={team.abbr} className="flex items-center gap-1">
                      {i === 1 && <span aria-hidden="true" className="text-[0.6rem] font-bold text-[var(--dim)]">@</span>}
                      <button type="button" aria-pressed={activeTeam === team.abbr}
                        aria-label={`Filter props to ${team.name}`}
                        onClick={() => pickTeam(activeTeam === team.abbr ? null : team.abbr)}
                        className={`rounded-full px-3 py-1.5 text-xs font-bold ${
                          activeTeam === team.abbr ? "bg-[var(--accent)] text-[var(--on-accent)]" : "glass"
                        }`}
                        style={activeTeam === team.abbr ? undefined : {
                          background: `linear-gradient(135deg, ${hexToRgba(courtForAbbr(team.abbr).primary, 0.45)}, rgba(255,255,255,0.1))`,
                        }}>
                        {team.abbr}
                      </button>
                    </span>
                  ))}
                </span>
              ))}
              {boardDay && boardDay.games.length === 0 && (
                <p className="text-xs text-[var(--dim)]">No games {day}, so no teams to filter by.</p>
              )}
            </div>
            {activeTeam && (
              <p className="mt-2 text-xs text-[var(--dim)]">
                Showing {courtForAbbr(activeTeam).name} props only — court switched to {activeTeam}.
              </p>
            )}
          </div>
          <div className="mt-5">
            <label htmlFor="confidence" className="text-sm font-semibold">
              Confidence Threshold: <span className="text-[var(--green)]">{threshold}%</span>
            </label>
            <input id="confidence" type="range" min={50} max={100} step={10} value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))} className="mt-2 w-full accent-[var(--green)]" />
            <div className="flex justify-between text-xs text-[var(--dim)]">
              <span>50%</span><span>80%</span><span>100%</span>
            </div>
          </div>
          {(categories.length > 0 || parlaysMode || threshold !== 80 || activeTeam) && (
            <button type="button"
              onClick={() => { setCategories([]); setParlaysMode(false); setThreshold(80); setTeamAbbr(null); }}
              className="mt-4 text-sm font-semibold text-[var(--accent)] underline">
              Clear filters
            </button>
          )}
        </div>
      </aside>

      <section className="mt-6 flex-1 lg:mt-0" aria-label="Props board">
        <div className="flex flex-wrap items-center gap-2">
          {(["today", "tomorrow"] as Day[]).map((d) => {
            const bd = board?.days.find((x) => x.day === d);
            return (
              <button
                key={d} type="button" aria-pressed={day === d} onClick={() => setDay(d)}
                className={`rounded-full px-5 py-2 font-bold capitalize ${
                  day === d ? "bg-[var(--text)] text-[var(--bg)]"
                    : "border border-[var(--border)] bg-[var(--surface)]"
                }`}
              >
                {d}{bd ? ` · ${bd.dateLabel}` : ""}
              </button>
            );
          })}
          <p className="ml-auto text-sm text-[var(--dim)]">
            {loading ? "Loading…" : parlaysMode ? `${bundles.length} suggested parlays` : `${visible.length} props`}
          </p>
        </div>

        <h2 className="mt-6 text-lg font-extrabold">
          {day === "today" ? "Today's" : "Tomorrow's"} NBA games
          {boardDay ? ` · ${boardDay.dateLabel}` : ""}
        </h2>
        <GamesStrip boardDay={boardDay} loading={loading} onShowCourt={onShowCourt} />

        <h2 className="mt-8 text-lg font-extrabold">
          {parlaysMode ? "Suggested parlays" : "LockedIn props"}
        </h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Team leaders only. Line = highest .5 line cleared in at least 80% of the player&apos;s
          real last 10 games (ESPN game logs) — not a sportsbook line. Click a card and it
          expands in place with graphs of their last 10 games, last 10 vs this opponent
          with their current team only (however far back they go; previous-team games
          don’t count), and any Next Man Up split — and the page becomes that
          player&apos;s team court, showing through the glass. Click again to collapse.
        </p>

        {loading ? (
          <p className="mt-5 text-sm text-[var(--dim)]">Building props from last-10 game logs…</p>
        ) : boardDay && boardDay.games.length === 0 ? (
          <EmptyState text={`No NBA games ${day} (${boardDay.dateLabel}), so no props. Try the other tab.`} />
        ) : parlaysMode ? (
          bundles.length === 0 ? (
            <EmptyState text={activeTeam ? `No suggested parlays for ${activeTeam} at this threshold. Lower the confidence threshold or pick All teams.` : "No suggested parlays at this threshold. Lower the confidence threshold."} />
          ) : (
            <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {bundles.map((bundle, index) => (
                <article key={bundle.map((p) => p.id).join("-")} className="glass-card cursor-pointer p-5"
                  style={{ background: "linear-gradient(135deg, rgba(255,255,255,0.1), rgba(255,255,255,0.04) 55%, rgba(10,18,36,0.18))" }}
                  onClick={() => { const first = bundle[0]; if (first) onShowCourt(first.teamAbbr); }}>
                  <p className="text-sm text-[var(--dim)]">Suggested parlay {index + 1}</p>
                  <p className="mt-1 font-extrabold">
                    Combined Probability:{" "}
                    <span className="text-[var(--green)]">{combinedProbability(bundle).toFixed(1)}%</span>
                  </p>
                  <ul className="mt-3 space-y-2 text-sm">
                    {bundle.map((leg) => (
                      <li key={leg.id} className="flex justify-between gap-2">
                        <span>{leg.player} OVER {leg.line} {CATEGORY_LABEL[leg.category]}</span>
                        <span className="font-bold text-[var(--green)]">{leg.hitRate}%</span>
                      </li>
                    ))}
                  </ul>
                  <button type="button" onClick={(e) => { e.stopPropagation(); onAddMany(bundle.map((p) => p.id)); }}
                    aria-label={`Add suggested parlay ${index + 1} legs to slip`}
                    className="mt-4 w-full rounded-full bg-[var(--green)] py-2 font-bold text-[#04150a]">
                    Add all legs to slip
                  </button>
                </article>
              ))}
            </div>
          )
        ) : visible.length === 0 ? (
          <EmptyState text={activeTeam ? `No ${activeTeam} props match those filters. Lower the confidence threshold or pick All teams.` : "No props match those filters. Lower the confidence threshold or clear a filter."} />
        ) : (
          <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {visible.map((prop) => (
              <PropCard key={prop.id} prop={prop} inSlip={slipIds.includes(prop.id)} onToggle={onToggle}
                expanded={expandedPropId === prop.id} onToggleExpand={onToggleExpand} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function majorWatchText(majors: MajorAbsence[]): string {
  return majors.map((m) => `${m.player} (${m.status}, ${m.avgMinutes} mpg)`).join(" · ");
}

function PropCard({ prop, inSlip, onToggle, expanded, onToggleExpand }: {
  prop: Prop; inSlip: boolean; onToggle: (prop: Prop) => void;
  expanded: boolean; onToggleExpand: (prop: Prop) => void;
}) {
  const team = courtForAbbr(prop.teamAbbr);
  // Keep the detail mounted through the collapse animation, then unmount.
  const [detailMounted, setDetailMounted] = useState(false);
  useEffect(() => { if (expanded) setDetailMounted(true); }, [expanded]);
  const detailId = `prop-detail-${prop.id}`;
  return (
    <article
      className={`glass-card flex cursor-pointer flex-col p-4 ${expanded ? "sm:col-span-full" : ""}`}
      style={{
        background: `linear-gradient(135deg, ${hexToRgba(team.primary, 0.22)}, rgba(255,255,255,0.08) 52%, ${hexToRgba(team.secondary, 0.17)})`,
      }}
      onClick={() => onToggleExpand(prop)}
      title={expanded
        ? `Click to collapse ${prop.player} graphs`
        : `Click to expand ${prop.player} graphs — the page becomes the ${team.name} court`}
    >
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-extrabold text-white shadow-inner"
          style={{ background: `linear-gradient(135deg, ${hexToRgba(team.primary, 0.85)}, ${hexToRgba(team.secondary, 0.85)})`, border: "1px solid rgba(255,255,255,0.5)" }}>
          {initials(prop.player)}
        </span>
        <div className="min-w-0">
          <h3 className="font-bold leading-tight">{prop.player}</h3>
          <p className="text-xs text-[var(--dim)]">
            {prop.teamAbbr} vs {prop.opponentAbbr} · {prop.day} · {tipTime(prop.tipoff)}
            {prop.position ? ` · ${prop.position}` : ""}
          </p>
        </div>
        <span className="glass ml-auto rounded-full px-2.5 py-1 text-sm font-extrabold text-[var(--green)]">
          {prop.hitRate}%
        </span>
      </div>
      <p className="mt-3 text-lg font-extrabold tracking-tight">
        OVER {prop.line} {CATEGORY_LABEL[prop.category].toUpperCase()}
      </p>
      <p className="text-sm text-[var(--dim)]">
        Cleared in {prop.hits} of last {prop.gamesSampled} · season avg {prop.seasonAvg}{" "}
        {CATEGORY_LABEL[prop.category].toLowerCase()}
        {prop.vsOpponentGames > 0
          ? ` · vs ${prop.opponentAbbr} with ${prop.teamAbbr} this season: ${prop.vsOpponentAvg} avg in ${prop.vsOpponentGames}`
          : ""}
      </p>
      <p className="mt-2 text-xs text-[var(--dim)]">
        Last {prop.gamesSampled}: {prop.last10.join(", ")}
      </p>
      {prop.majorAbsences.length > 0 && (
        <p className="mt-3 rounded-lg bg-[var(--orange)] px-3 py-2 text-xs font-bold text-[#1a0d02]">
          Next Man Up watch: {majorWatchText(prop.majorAbsences)} — click card for the
          without-them split &amp; who soaks up the minutes.
        </p>
      )}
      {prop.injuryNote && (
        <p className="mt-3 rounded-lg bg-[var(--orange)] px-3 py-2 text-xs font-bold text-[#1a0d02]">
          Injuries: {prop.injuryNote}
        </p>
      )}
      <div className="mt-4 flex gap-2">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={detailId}
          aria-label={`${expanded ? "Hide" : "View"} ${prop.player} last 10 games graphs`}
          onClick={(e) => { e.stopPropagation(); onToggleExpand(prop); }}
          className="glass flex-1 rounded-full py-2 font-bold"
        >
          📊 {expanded ? "Hide graphs" : "Graphs"}
        </button>
        <button
          type="button" aria-pressed={inSlip}
          aria-label={`${inSlip ? "Remove" : "Add"} ${prop.player} over ${prop.line} ${CATEGORY_LABEL[prop.category]} ${inSlip ? "from" : "to"} parlay slip`}
          onClick={(e) => { e.stopPropagation(); onToggle(prop); }}
          className={`flex-1 rounded-full py-2 font-bold ${
            inSlip ? "border border-[var(--green)] text-[var(--green)]" : "bg-[var(--green)] text-[#04150a]"
          }`}
        >
          {inSlip ? "✓ In slip" : "Add Prop"}
        </button>
      </div>
      {/* Inline expansion: the card itself grows to reveal the graphs.
          Grid-rows 0fr→1fr animates height smoothly; clicks inside the
          detail don't collapse the card. */}
      <div
        className="prop-expand grid"
        style={{ gridTemplateRows: expanded ? "1fr" : "0fr" }}
        onTransitionEnd={() => { if (!expanded) setDetailMounted(false); }}
      >
        <div className="min-h-0 overflow-hidden">
          {detailMounted && (
            <div id={detailId} onClick={(e) => e.stopPropagation()} className="cursor-default">
              <PropDetailBody prop={prop} onClose={() => onToggleExpand(prop)} />
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

function PlayersPage({
  board, loading, slipIds, onToggle, onShowCourt, expandedPropId, onToggleExpand,
}: {
  board: Board | undefined; loading: boolean; slipIds: string[]; onToggle: (prop: Prop) => void;
  onShowCourt: (abbr: string) => void;
  expandedPropId: string | null; onToggleExpand: (prop: Prop) => void;
}) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);

  const players = useMemo(() => {
    const map = new Map<string, Prop[]>();
    for (const prop of board?.days.flatMap((d) => d.props) ?? []) {
      map.set(prop.playerId, [...(map.get(prop.playerId) ?? []), prop]);
    }
    return Array.from(map.entries())
      .map(([playerId, props]) => ({
        playerId, name: props[0]?.player ?? "", props,
        best: Math.max(...props.map((p) => p.hitRate)),
      }))
      .sort((a, b) => b.best - a.best || a.name.localeCompare(b.name));
  }, [board]);

  const visible = players.filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase()));
  const selectedPlayer = players.find((p) => p.playerId === selected);

  return (
    <section className="mt-6" aria-label="Players">
      <h2 className="text-2xl font-extrabold">Players</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Team points/rebounds/assists leaders from today&apos;s and tomorrow&apos;s real NBA games.
        Tap a player to see every LockedIn prop on them.
      </p>
      <div className="mt-4 max-w-md">
        <label htmlFor="player-search" className="text-sm font-semibold">Search players</label>
        <input id="player-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder="e.g. Siakam"
          className="glass mt-1 w-full rounded-[var(--radius)] px-4 py-3 text-[var(--text)] placeholder:text-[var(--dim)]" />
      </div>

      {selectedPlayer && (
        <div className="glass-strong mt-6 rounded-3xl p-5" style={{ borderColor: "rgba(201,162,75,0.65)" }}>
          <div className="flex flex-wrap items-center gap-3">
            <span aria-hidden="true" className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--surface2)] font-extrabold text-[var(--accent)]">
              {initials(selectedPlayer.name)}
            </span>
            <div>
              <h3 className="text-xl font-extrabold">{selectedPlayer.name}</h3>
              <p className="text-sm text-[var(--dim)]">
                {selectedPlayer.props[0]?.team} · best last-10 hit rate {selectedPlayer.best}%
              </p>
            </div>
            <button type="button" onClick={() => setSelected(null)}
              aria-label={`Close ${selectedPlayer.name} details`}
              className="ml-auto rounded-full border border-[var(--border)] px-4 py-2 text-sm font-semibold">
              Close
            </button>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {selectedPlayer.props.map((prop) => (
              <PropCard key={prop.id} prop={prop} inSlip={slipIds.includes(prop.id)} onToggle={onToggle}
                expanded={expandedPropId === prop.id} onToggleExpand={onToggleExpand} />
            ))}
          </div>
        </div>
      )}

      {loading ? (
        <p className="mt-6 text-sm text-[var(--dim)]">Loading players from the live slate…</p>
      ) : visible.length === 0 ? (
        <EmptyState text={search ? `No players match “${search}” on today’s or tomorrow’s slate.` : "No NBA games today or tomorrow, so no players on the board."} />
      ) : (
        <ul className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {visible.map((player) => (
            <li key={player.playerId}>
              <button type="button"
                onClick={() => { setSelected(player.playerId); const first = player.props[0]; if (first) onShowCourt(first.teamAbbr); }}
                aria-label={`View ${player.name} props`}
                className="glass-card flex w-full items-center gap-3 p-4 text-left"
                style={{ background: "linear-gradient(135deg, rgba(255,255,255,0.09), rgba(255,255,255,0.04) 55%, rgba(10,18,36,0.18))" }}>
                <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface2)] font-extrabold text-[var(--accent)]">
                  {initials(player.name)}
                </span>
                <span className="min-w-0">
                  <span className="block font-bold">{player.name}</span>
                  <span className="block text-xs text-[var(--dim)]">
                    {player.props[0]?.teamAbbr} vs {player.props[0]?.opponentAbbr} · {player.props[0]?.day} ·{" "}
                    {player.props.length} {player.props.length === 1 ? "prop" : "props"} on the board
                  </span>
                </span>
                <span className="ml-auto font-extrabold text-[var(--green)]">{player.best}%</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ParlaysPage({
  parlays, loading, error, onDelete, deleting, onBrowseProps, onShowCourt,
}: {
  parlays: SavedParlay[]; loading: boolean; error: string | null;
  onDelete: (id: number) => void; deleting: boolean; onBrowseProps: () => void;
  onShowCourt: (abbr: string) => void;
}) {
  const [confirmId, setConfirmId] = useState<number | null>(null);
  return (
    <section className="mt-6" aria-label="Saved parlays">
      <h2 className="text-center text-2xl font-extrabold">Saved Parlays</h2>
      {loading ? (
        <p className="mt-8 text-center text-[var(--dim)]">Loading your parlays…</p>
      ) : error ? (
        <p role="alert" className="mt-8 text-center font-semibold text-[var(--orange)]">
          Couldn’t load saved parlays: {error}
        </p>
      ) : parlays.length === 0 ? (
        <div className="glass-strong mx-auto mt-8 max-w-md rounded-3xl p-8 text-center">
          <p className="font-bold">No saved parlays yet.</p>
          <p className="mt-2 text-sm text-[var(--dim)]">
            Add props from the live board, check the combined probability, and hit Save Parlay — it’ll live here.
          </p>
          <button type="button" onClick={onBrowseProps}
            className="mt-5 rounded-full bg-[var(--accent)] px-6 py-3 font-extrabold text-[var(--on-accent)]">
            Browse props
          </button>
        </div>
      ) : (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {parlays.map((parlay) => (
            <article key={parlay.id} className="glass-card flex cursor-pointer flex-col p-5"
              style={{ background: "linear-gradient(135deg, rgba(255,255,255,0.1), rgba(255,255,255,0.04) 55%, rgba(10,18,36,0.18))" }}
              onClick={() => { const first = parlay.legs[0]; if (first) onShowCourt(courtForName(first.team).abbr); }}>
              <p className="text-sm text-[var(--dim)]">
                Combined Probability:{" "}
                <span className="text-base font-extrabold text-[var(--green)]">
                  {parlay.combinedProbability.toFixed(1)}%
                </span>
              </p>
              <p className="text-xs text-[var(--dim)]">
                Saved {new Date(parlay.createdAt).toLocaleString()} · {parlay.legs.length}{" "}
                {parlay.legs.length === 1 ? "leg" : "legs"}
              </p>
              <ul className="mt-3 flex-1 space-y-2 text-sm">
                {parlay.legs.map((leg) => (
                  <li key={leg.propId} className="flex items-baseline justify-between gap-2">
                    <span>
                      <span aria-hidden="true" className="mr-1 text-[var(--dim)]">✕</span>
                      {leg.player} OVER {leg.line} {CATEGORY_LABEL[leg.category]}
                      <span className="block text-xs text-[var(--dim)]">
                        {leg.team} vs {leg.opponent} · {leg.day}
                      </span>
                    </span>
                    <span className="font-bold text-[var(--green)]">{leg.hitRate}%</span>
                  </li>
                ))}
              </ul>
              {confirmId === parlay.id ? (
                <div className="mt-4 flex gap-2" onClick={(e) => e.stopPropagation()}>
                  <button type="button" disabled={deleting}
                    onClick={() => { onDelete(parlay.id); setConfirmId(null); }}
                    aria-label={`Confirm delete parlay saved ${new Date(parlay.createdAt).toLocaleString()}`}
                    className="flex-1 rounded-full bg-[var(--orange)] py-2 font-bold text-[#1a0d02] disabled:opacity-60">
                    Yes, delete
                  </button>
                  <button type="button" onClick={() => setConfirmId(null)}
                    className="flex-1 rounded-full border border-[var(--border)] py-2 font-semibold">
                    Keep it
                  </button>
                </div>
              ) : (
                <button type="button" onClick={(e) => { e.stopPropagation(); setConfirmId(parlay.id); }}
                  aria-label={`Delete parlay saved ${new Date(parlay.createdAt).toLocaleString()}`}
                  className="glass mt-4 w-full rounded-full py-2 font-semibold">
                  Delete Parlay
                </button>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

interface ChartDatum {
  label: string; value: number; minutes: number; hit: boolean;
  opponentAbbr: string; date: string;
}

function shortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  // Year included: vs-opponent history can span several seasons.
  return `${d.getMonth() + 1}/${d.getDate()}/${String(d.getFullYear()).slice(2)}`;
}
function fullDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", year: "numeric",
  }).format(d);
}

function ChartTooltip({ active, payload, category }: {
  active?: boolean;
  payload?: Array<{ payload: ChartDatum }>;
  category: Category;
}) {
  const datum = payload?.[0]?.payload;
  if (!active || !datum) return null;
  return (
    <div className="glass-strong rounded-xl px-3 py-2 text-xs">
      <p className="font-bold">vs {datum.opponentAbbr} · {fullDate(datum.date)}</p>
      <p>{datum.value} {CATEGORY_LABEL[category].toLowerCase()} in {datum.minutes} min — {datum.hit ? "cleared the line ✓" : "missed the line ✕"}</p>
    </div>
  );
}

function HitRateChart({ title, subtitle, entries, line, category, emptyText }: {
  title: string; subtitle: string; entries: GameEntry[];
  line: number; category: Category; emptyText: string;
}) {
  const hits = entries.filter((e) => e.value > line).length;
  const average = entries.length
    ? Math.round((entries.reduce((s, e) => s + e.value, 0) / entries.length) * 10) / 10
    : null;
  const data: ChartDatum[] = entries.map((e) => ({
    label: `${e.opponentAbbr} ${shortDate(e.date)}`,
    value: e.value, minutes: e.minutes, hit: e.value > line,
    opponentAbbr: e.opponentAbbr, date: e.date,
  }));
  const max = Math.ceil(Math.max(line, ...entries.map((e) => e.value), 1) * 1.18);
  return (
    <section aria-label={title} className="glass mt-4 rounded-3xl p-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="font-extrabold">{title}</h3>
        {entries.length > 0 && (
          <p className="text-sm text-[var(--dim)]">
            Cleared {line} in{" "}
            <span className="font-extrabold text-[var(--green)]">
              {hits}/{entries.length} ({Math.round((hits / entries.length) * 100)}%)
            </span>
            {average !== null ? ` · avg ${average}` : ""}
          </p>
        )}
      </div>
      <p className="mt-1 text-xs leading-5 text-[var(--dim)]">{subtitle}</p>
      {entries.length === 0 ? (
        <p className="mt-3 rounded-[var(--radius)] bg-[var(--surface2)] px-4 py-5 text-center text-sm text-[var(--dim)]">
          {emptyText}
        </p>
      ) : (
        <>
          <div className="mt-2 h-56 w-full" role="img"
            aria-label={`${title}: ${entries.map((e) => `${e.value} vs ${e.opponentAbbr}`).join(", ")}. Line ${line}.`}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 18, right: 8, bottom: 4, left: 0 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.14)" vertical={false} />
                <XAxis dataKey="label" interval={0} angle={-30} textAnchor="end" height={46}
                  tick={{ fill: "#ccd7ec", fontSize: 10 }} axisLine={{ stroke: "rgba(255,255,255,0.3)" }} />
                <YAxis domain={[0, max]} width={30} allowDecimals={false}
                  tick={{ fill: "#ccd7ec", fontSize: 11 }} axisLine={false} />
                <Tooltip content={<ChartTooltip category={category} />} cursor={{ fill: "rgba(255,255,255,0.08)" }} />
                <ReferenceLine y={line} stroke="#c9a24b" strokeWidth={2} strokeDasharray="6 4"
                  label={{ value: `Line ${line}`, fill: "#c9a24b", fontSize: 11, fontWeight: 700, position: "insideTopRight" }} />
                <Bar dataKey="value" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                  {data.map((datum, i) => (
                    <Cell key={i} fill={datum.hit ? "#2ee06f" : "#fb8c3c"} fillOpacity={0.88} />
                  ))}
                  <LabelList dataKey="value" position="top" fill="#f4f7fd" fontSize={11} fontWeight={700} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="text-xs text-[var(--dim)]">
            <span className="font-bold text-[var(--green)]">■</span> cleared the line ·{" "}
            <span className="font-bold text-[var(--orange)]">■</span> missed ·{" "}
            <span className="font-bold text-[var(--accent)]">- -</span> LockedIn line {line} ·
            oldest → newest, tap a bar for minutes
          </p>
        </>
      )}
    </section>
  );
}

function signed(n: number | null): string {
  if (n === null) return "—";
  return `${n > 0 ? "+" : ""}${n}`;
}

// Detail graphs rendered inside the expanded prop card (no modal): last 10,
// last 10 vs this opponent with his current team only (deep history),
// and the Next Man Up check.
function PropDetailBody({ prop, onClose }: {
  prop: Prop; onClose: () => void;
}) {
  const detailQuery = useQuery({
    queryKey: ["propDetail", prop.id],
    queryFn: () => api.getPropDetail({
      playerId: prop.playerId, teamId: prop.teamId, opponentId: prop.opponentId,
      gameId: prop.gameId, category: prop.category, line: prop.line,
    }),
    staleTime: 10 * 60 * 1000,
  });
  const detail: PropDetail | undefined = detailQuery.data;

  return (
    <div
      role="region"
      aria-label={`${prop.player} over ${prop.line} ${CATEGORY_LABEL[prop.category]} graphs`}
      className="mt-4 border-t border-white/25 pt-4"
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-extrabold leading-tight">
            {prop.player} — OVER {prop.line} {CATEGORY_LABEL[prop.category].toUpperCase()}{" "}
            <span className="text-[var(--green)]">{prop.hitRate}%</span>
          </h3>
          <p className="text-sm text-[var(--dim)]">
            {prop.hits}/{prop.gamesSampled} last games · season avg {prop.seasonAvg}{" "}
            {CATEGORY_LABEL[prop.category].toLowerCase()}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label={`Collapse ${prop.player} graphs`}
          className="glass ml-auto shrink-0 rounded-full px-4 py-2 font-bold">
          ✕ Collapse
        </button>
      </div>

        <HitRateChart
          title={`Last ${prop.last10Games.length} games — ${CATEGORY_LABEL[prop.category].toLowerCase()}`}
          subtitle="Real ESPN game log, most recent games. The line is the LockedIn line, not a sportsbook line."
          entries={prop.last10Games} line={prop.line} category={prop.category}
          emptyText="No recent games in the ESPN game log for this player."
        />
        {(() => {
          const deep = detail?.vsOpponent ?? null;
          if (deep) {
            const range = deep.firstDate && deep.lastDate
              ? ` ${fullDate(deep.firstDate)} → ${fullDate(deep.lastDate)}.` : "";
            return (
              <HitRateChart
                title={`Last ${deep.games.length} vs ${prop.opponentAbbr} with ${prop.teamAbbr} — ${CATEGORY_LABEL[prop.category].toLowerCase()}`}
                subtitle={deep.games.length >= 10
                  ? `His actual 10 most recent regular-season games against ${prop.opponent} playing for ${prop.team} — current team only, so games vs them on a previous team don't count — however far back they go${deep.earliestSeasonLabel ? ` (searched back to ${deep.earliestSeasonLabel})` : ""}.${range}`
                  : `Only ${deep.totalFound} game${deep.totalFound === 1 ? "" : "s"} vs ${prop.opponent} with ${prop.team} found in his ESPN history${deep.complete && deep.earliestSeasonLabel ? ` — every season back to ${deep.earliestSeasonLabel} searched` : ""}. Games vs them on a previous team are excluded, so this isn't backfilled.${range} Thin sample, read it as a hint, not a pattern.`}
                entries={deep.games} line={prop.line} category={prop.category}
                emptyText={`No games vs ${prop.opponent} with ${prop.team} yet — games vs them on a previous team don't count, so there's no current-team matchup pattern to read.`}
              />
            );
          }
          return (
            <HitRateChart
              title={`Last ${prop.vsOpponentLast10.length} vs ${prop.opponentAbbr} with ${prop.teamAbbr} — ${CATEGORY_LABEL[prop.category].toLowerCase()}`}
              subtitle={detailQuery.isPending
                ? `Loading his full history vs ${prop.opponent} with ${prop.team} — walking back through past seasons, current team only. Showing this season's ${prop.vsOpponentGames} game${prop.vsOpponentGames === 1 ? "" : "s"} meanwhile.`
                : `Couldn't load his deeper history vs ${prop.opponent} with ${prop.team} just now — showing this season's ${prop.vsOpponentGames} game${prop.vsOpponentGames === 1 ? "" : "s"} only.`}
              entries={prop.vsOpponentLast10} line={prop.line} category={prop.category}
              emptyText={detailQuery.isPending
                ? `No games vs ${prop.opponent} with ${prop.team} this season — checking past seasons…`
                : `No games vs ${prop.opponent} with ${prop.team} this season, and the deeper history couldn't be loaded.`}
            />
          );
        })()}

        <section aria-label="Next Man Up" className="mt-6">
          <h3 className="text-lg font-extrabold">Next Man Up check</h3>
          {detailQuery.isPending ? (
            <p className="glass mt-3 rounded-[var(--radius)] px-4 py-5 text-sm text-[var(--dim)]">
              Scanning the {prop.teamAbbr} injury report, {prop.player}&apos;s games without any
              injured star, and who soaks up those minutes…
            </p>
          ) : detailQuery.isError ? (
            <div className="glass mt-3 rounded-[var(--radius)] px-4 py-5 text-sm">
              <p role="alert" className="font-semibold text-[var(--orange)]">
                Couldn&apos;t run the Next Man Up check: {detailQuery.error.message}
              </p>
              <button type="button" onClick={() => detailQuery.refetch()}
                className="mt-3 rounded-full border border-[var(--border)] px-4 py-2 font-semibold">
                Retry Next Man Up check
              </button>
            </div>
          ) : detail && detail.majorAbsences.length === 0 ? (
            <p className="glass mt-3 rounded-[var(--radius)] px-4 py-5 text-sm leading-6 text-[var(--dim)]">
              No major absence on {prop.team} for this game — nobody averaging 27+ minutes,
              16+ points, 9+ rebounds or 6+ assists this season is Out, Doubtful, Day-To-Day
              or Questionable, so there&apos;s no without-the-star split to chase here.
            </p>
          ) : detail ? (
            <>
              <p className="mt-3 rounded-[var(--radius)] bg-[var(--orange)] px-4 py-3 text-sm font-bold text-[#1a0d02]">
                ⚠ Major absence{detail.majorAbsences.length > 1 ? "s" : ""} on {prop.teamAbbr}:{" "}
                {detail.majorAbsences.map((m) =>
                  `${m.player} — ${m.status} (${m.avgMinutes} mpg, ${m.avgPoints} ppg, ${m.avgRebounds} rpg, ${m.avgAssists} apg in ${m.gamesPlayed} games)`,
                ).join(" · ")}
              </p>

              {detail.splits.map((split) => (
                <div key={split.starPlayerId}>
                  <p className="glass mt-4 rounded-[var(--radius)] px-4 py-3 text-sm leading-6">
                    <span className="font-extrabold">{prop.player} without {split.starPlayer}:</span>{" "}
                    {split.gamesWithoutTotal === 0
                      ? `no same-team games without him in the log yet (${split.gamesWithTotal} with him), so there's no split to read.`
                      : <>
                          {split.avgWithout} {CATEGORY_LABEL[prop.category].toLowerCase()} in{" "}
                          {split.avgMinutesWithout} mpg over {split.gamesWithoutTotal} game
                          {split.gamesWithoutTotal === 1 ? "" : "s"} without him
                          {split.avgWith !== null
                            ? `, vs ${split.avgWith} in ${split.avgMinutesWith} mpg over ${split.gamesWithTotal} with him`
                            : ""}
                          {split.hitRateWithout !== null
                            ? `. Cleared ${prop.line} in ${split.hitsWithout}/${split.withoutGames.length} of the most recent without-him games (${split.hitRateWithout}%).`
                            : "."}
                          {split.gamesWithoutTotal < 5
                            ? " Small sample — treat as a hint, not a pattern."
                            : ""}
                        </>}
                  </p>
                  {split.withoutGames.length > 0 && (
                    <HitRateChart
                      title={`Last ${split.withoutGames.length} without ${split.starPlayer} — ${CATEGORY_LABEL[prop.category].toLowerCase()}`}
                      subtitle={`Same-team games ${split.starPlayer} didn't appear in (matched by ESPN game ID), most recent first in the log, graphed oldest → newest.`}
                      entries={split.withoutGames} line={prop.line} category={prop.category}
                      emptyText={`No games without ${split.starPlayer} in the log.`}
                    />
                  )}
                  <HitRateChart
                    title={`Vs ${prop.opponentAbbr} with ${prop.teamAbbr}, without ${split.starPlayer} — ${CATEGORY_LABEL[prop.category].toLowerCase()}`}
                    subtitle={split.vsOpponentWithoutTotal > 0
                      ? `${split.vsOpponentWithoutTotal} game${split.vsOpponentWithoutTotal === 1 ? "" : "s"} vs ${prop.opponent} with ${prop.team} and ${split.starPlayer} out in the history searched${split.vsOpponentWithoutTotal > split.vsOpponentWithoutGames.length ? ` — last ${split.vsOpponentWithoutGames.length} graphed` : ""}. Current team only; previous-team games don't count. ${split.vsOpponentWithoutTotal < 5 ? "Very thin sample." : "Check the dates before trusting it."}`
                      : `The exact spot to look for a pattern — but the data has no such current-team game yet.`}
                    entries={split.vsOpponentWithoutGames} line={prop.line} category={prop.category}
                    emptyText={`No games vs ${prop.opponent} with ${prop.team} and without ${split.starPlayer} in the ESPN history searched — no pattern there yet, so lean on the overall without-him split and the minutes below.`}
                  />
                </div>
              ))}

              {detail.nextManUp && (
                <div className="glass mt-4 rounded-3xl p-4">
                  <h4 className="font-extrabold">
                    Who soaks up the minutes without {detail.nextManUp.starPlayer} ({detail.nextManUp.starStatus})?
                  </h4>
                  <p className="mt-1 text-xs leading-5 text-[var(--dim)]">
                    Healthy {prop.teamAbbr} teammates ranked by minutes bump in games{" "}
                    {detail.nextManUp.starPlayer} missed (weighted down for thin samples),
                    with their {CATEGORY_LABEL[prop.category].toLowerCase()} trend. Sample sizes
                    are shown — a big bump in 2 games is not the same as one in 12.
                  </p>
                  {detail.nextManUp.note && (
                    <p className="mt-3 text-sm text-[var(--dim)]">{detail.nextManUp.note}</p>
                  )}
                  <ol className="mt-3 space-y-3">
                    {detail.nextManUp.candidates.map((candidate, index) => {
                      const maxMin = Math.max(...candidate.last10Minutes, 1);
                      return (
                        <li key={candidate.playerId} className="rounded-[var(--radius)] bg-[var(--surface2)] px-4 py-3">
                          <p className="font-bold">
                            #{index + 1} {candidate.player}
                            {candidate.position ? <span className="text-[var(--dim)]"> · {candidate.position}</span> : ""}
                            {candidate.playerId === prop.playerId
                              ? <span className="ml-2 rounded-full bg-[var(--accent)] px-2 py-0.5 text-xs font-extrabold text-[var(--on-accent)]">this prop</span>
                              : ""}
                            {candidate.status
                              ? <span className="ml-2 rounded-full bg-[var(--orange)] px-2 py-0.5 text-xs font-extrabold text-[#1a0d02]">{candidate.status}</span>
                              : ""}
                          </p>
                          <p className="mt-1 text-sm leading-6 text-[var(--dim)]">
                            Last 10: {candidate.avgMinutesLast10} mpg · {candidate.avgStatLast10}{" "}
                            {CATEGORY_LABEL[prop.category].toLowerCase()}
                            <br />
                            Without {detail.nextManUp?.starPlayer}:{" "}
                            {candidate.gamesWithout === 0
                              ? "no games without him yet"
                              : <>
                                  <span className="font-bold text-[var(--text)]">
                                    {candidate.avgMinutesWithout} mpg ({signed(candidate.minutesDelta)})
                                  </span>{" "}
                                  · {candidate.avgStatWithout} {CATEGORY_LABEL[prop.category].toLowerCase()}{" "}
                                  ({signed(candidate.statDelta)}) in {candidate.gamesWithout} game
                                  {candidate.gamesWithout === 1 ? "" : "s"}
                                  {candidate.gamesWithout < 3 ? " — thin sample" : ""}
                                </>}
                            <br />
                            Vs {prop.opponentAbbr} with {prop.teamAbbr}, without him:{" "}
                            {candidate.vsOpponentWithoutGames === 0
                              ? "no games in the log"
                              : `${candidate.vsOpponentWithoutAvg} ${CATEGORY_LABEL[prop.category].toLowerCase()} avg in ${candidate.vsOpponentWithoutGames} game${candidate.vsOpponentWithoutGames === 1 ? "" : "s"}`}
                          </p>
                          <div className="mt-2 flex items-end gap-1" aria-hidden="true"
                            title={`${candidate.player} minutes, last ${candidate.last10Minutes.length} games: ${candidate.last10Minutes.join(", ")}`}>
                            {candidate.last10Minutes.map((minutes, i) => (
                              <span key={i} className="w-3 rounded-t bg-[var(--accent)]/80"
                                style={{ height: `${Math.max(4, (minutes / maxMin) * 34)}px` }} />
                            ))}
                            <span className="ml-2 text-xs text-[var(--dim)]">
                              minutes, last {candidate.last10Minutes.length}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              )}
              <p className="mt-3 text-xs leading-5 text-[var(--dim)]">
                Method: “without” = same-team regular-season games the star didn&apos;t appear
                in, matched by ESPN game ID. Vs-opponent history walks back through past
                seasons until 10 current-team games are found (or the seasons run out) —
                games vs that opponent on a previous team never count or backfill the
                sample; the without-him
                vs-opponent split checks the star&apos;s logs for those same seasons. It
                can&apos;t see in-game injuries, garbage time or lineup changes, and
                Day-To-Day stars may still play — confirm the final injury report before tip.
              </p>
            </>
          ) : null}
        </section>
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <p className="glass mt-5 rounded-[var(--radius)] px-5 py-8 text-center text-sm text-[var(--dim)]" style={{ borderStyle: "dashed" }}>
      {text}
    </p>
  );
}
