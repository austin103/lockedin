import { useEffect, useRef, useState } from "react";

// Stylized team courts, drawn procedurally in each NBA team's colors —
// wood floor, painted sidelines/apron, paint, center-court mark with the
// team abbreviation. No court photos are hotlinked or copied.

export interface TeamCourt {
  abbr: string;
  name: string;
  primary: string;
  secondary: string;
  accent: string;
  wood: string;
}

const WOOD = "#dcb87f";
const WOOD_DARK = "#cda76a";

export const NEUTRAL_COURT: TeamCourt = {
  abbr: "LI", name: "LockedIn", primary: "#0b1c3a", secondary: "#c9a24b",
  accent: "#22c55e", wood: WOOD,
};

// Keyed by ESPN team abbreviation.
export const TEAM_COURTS: Record<string, TeamCourt> = {
  ATL: { abbr: "ATL", name: "Atlanta Hawks", primary: "#c8102e", secondary: "#fdb927", accent: "#000000", wood: WOOD },
  BOS: { abbr: "BOS", name: "Boston Celtics", primary: "#007a33", secondary: "#ba9653", accent: "#ffffff", wood: WOOD_DARK },
  BKN: { abbr: "BKN", name: "Brooklyn Nets", primary: "#111111", secondary: "#8a8d8f", accent: "#ffffff", wood: "#d8c49a" },
  CHA: { abbr: "CHA", name: "Charlotte Hornets", primary: "#1d1160", secondary: "#00788c", accent: "#a1a1a4", wood: WOOD },
  CHI: { abbr: "CHI", name: "Chicago Bulls", primary: "#ce1148", secondary: "#111111", accent: "#ffffff", wood: WOOD },
  CLE: { abbr: "CLE", name: "Cleveland Cavaliers", primary: "#860038", secondary: "#fdbb30", accent: "#041e42", wood: WOOD_DARK },
  DAL: { abbr: "DAL", name: "Dallas Mavericks", primary: "#00538c", secondary: "#002b5e", accent: "#b8c4ca", wood: WOOD },
  DEN: { abbr: "DEN", name: "Denver Nuggets", primary: "#0e2240", secondary: "#fec524", accent: "#8b2131", wood: WOOD },
  DET: { abbr: "DET", name: "Detroit Pistons", primary: "#1d42ba", secondary: "#c8102e", accent: "#bec0c2", wood: WOOD },
  GS: { abbr: "GS", name: "Golden State Warriors", primary: "#1d428a", secondary: "#ffc72c", accent: "#26282a", wood: WOOD },
  HOU: { abbr: "HOU", name: "Houston Rockets", primary: "#ce1148", secondary: "#111111", accent: "#c4ced4", wood: WOOD },
  IND: { abbr: "IND", name: "Indiana Pacers", primary: "#002d62", secondary: "#fdbb30", accent: "#bec0c2", wood: WOOD_DARK },
  LAC: { abbr: "LAC", name: "LA Clippers", primary: "#c8102e", secondary: "#1d428a", accent: "#bec0c2", wood: WOOD },
  LAL: { abbr: "LAL", name: "Los Angeles Lakers", primary: "#552583", secondary: "#fdb927", accent: "#111111", wood: WOOD },
  MEM: { abbr: "MEM", name: "Memphis Grizzlies", primary: "#12173f", secondary: "#5d76a9", accent: "#f5b112", wood: WOOD },
  MIA: { abbr: "MIA", name: "Miami Heat", primary: "#98002e", secondary: "#f9a01b", accent: "#111111", wood: WOOD },
  MIL: { abbr: "MIL", name: "Milwaukee Bucks", primary: "#00471b", secondary: "#eee1c6", accent: "#0077c0", wood: WOOD_DARK },
  MIN: { abbr: "MIN", name: "Minnesota Timberwolves", primary: "#0c2340", secondary: "#236192", accent: "#78be20", wood: WOOD },
  NO: { abbr: "NO", name: "New Orleans Pelicans", primary: "#0c2340", secondary: "#c8102e", accent: "#85714d", wood: WOOD },
  NY: { abbr: "NY", name: "New York Knicks", primary: "#006bb6", secondary: "#f58426", accent: "#bec0c2", wood: WOOD },
  OKC: { abbr: "OKC", name: "Oklahoma City Thunder", primary: "#007ac1", secondary: "#ef3b24", accent: "#fdbb30", wood: WOOD },
  ORL: { abbr: "ORL", name: "Orlando Magic", primary: "#0077c0", secondary: "#111111", accent: "#c4ced4", wood: WOOD },
  PHI: { abbr: "PHI", name: "Philadelphia 76ers", primary: "#006bb6", secondary: "#ed174c", accent: "#002b5c", wood: WOOD },
  PHX: { abbr: "PHX", name: "Phoenix Suns", primary: "#1d1160", secondary: "#e56020", accent: "#f9a01b", wood: "#e6c98f" },
  POR: { abbr: "POR", name: "Portland Trail Blazers", primary: "#111111", secondary: "#e03a3e", accent: "#ffffff", wood: WOOD },
  SAC: { abbr: "SAC", name: "Sacramento Kings", primary: "#5a2d81", secondary: "#63727a", accent: "#111111", wood: WOOD },
  SA: { abbr: "SA", name: "San Antonio Spurs", primary: "#111111", secondary: "#c4ced4", accent: "#8a8d8f", wood: "#d8c49a" },
  TOR: { abbr: "TOR", name: "Toronto Raptors", primary: "#ce1148", secondary: "#111111", accent: "#b4975a", wood: WOOD },
  UTAH: { abbr: "UTAH", name: "Utah Jazz", primary: "#002b5c", secondary: "#f9a01b", accent: "#00471b", wood: WOOD },
  WSH: { abbr: "WSH", name: "Washington Wizards", primary: "#002b5c", secondary: "#e31837", accent: "#c4ced4", wood: WOOD },
};

const ALIASES: Record<string, string> = {
  GSW: "GS", NOP: "NO", NYK: "NY", SAS: "SA", UTA: "UTAH", WAS: "WSH", PHO: "PHX",
};

export const ALL_TEAMS: TeamCourt[] = Object.values(TEAM_COURTS)
  .sort((a, b) => a.name.localeCompare(b.name));

export function courtForAbbr(abbr: string | null | undefined): TeamCourt {
  if (!abbr) return NEUTRAL_COURT;
  const key = abbr.toUpperCase();
  return TEAM_COURTS[key] ?? TEAM_COURTS[ALIASES[key] ?? ""] ?? NEUTRAL_COURT;
}

export function courtForName(name: string | null | undefined): TeamCourt {
  if (!name) return NEUTRAL_COURT;
  const found = ALL_TEAMS.find((t) => t.name.toLowerCase() === name.trim().toLowerCase());
  return found ?? NEUTRAL_COURT;
}

export function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function CourtSvg({ team, uid }: { team: TeamCourt; uid: string }) {
  const { primary, secondary, accent, wood } = team;
  const line = "rgba(255,255,255,0.92)";
  return (
    <svg
      viewBox="0 0 1200 800"
      preserveAspectRatio="xMidYMid slice"
      className="h-full w-full"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <pattern id={`planks-${uid}`} width="1200" height="26" patternUnits="userSpaceOnUse">
          <rect width="1200" height="26" fill={wood} />
          <rect y="25" width="1200" height="1.5" fill="rgba(120,72,20,0.28)" />
          <rect x="300" width="1.5" height="26" fill="rgba(120,72,20,0.16)" />
          <rect x="760" width="1.5" height="26" fill="rgba(120,72,20,0.16)" />
        </pattern>
        <radialGradient id={`sheen-${uid}`} cx="50%" cy="38%" r="75%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.35" />
          <stop offset="55%" stopColor="#ffffff" stopOpacity="0.05" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.28" />
        </radialGradient>
      </defs>

      {/* Apron / sidelines in team primary */}
      <rect width="1200" height="800" fill={primary} />
      <rect x="18" y="18" width="1164" height="764" fill="none" stroke={secondary} strokeWidth="3" opacity="0.8" />
      <text x="600" y="52" textAnchor="middle" fontSize="30" fontWeight="800" letterSpacing="10"
        fill={line} opacity="0.95" fontFamily="'Avenir Next','Segoe UI',system-ui,sans-serif">
        {team.name.toUpperCase()}
      </text>
      <text x="600" y="768" textAnchor="middle" fontSize="30" fontWeight="800" letterSpacing="10"
        fill={line} opacity="0.95" fontFamily="'Avenir Next','Segoe UI',system-ui,sans-serif">
        {team.name.toUpperCase()}
      </text>

      {/* Wood floor */}
      <rect x="70" y="80" width="1060" height="640" fill={`url(#planks-${uid})`} />
      <rect x="70" y="80" width="1060" height="640" fill={`url(#sheen-${uid})`} />
      <rect x="70" y="80" width="1060" height="640" fill="none" stroke={line} strokeWidth="5" />

      {/* Paint + free-throw circles */}
      <rect x="70" y="290" width="230" height="220" fill={primary} opacity="0.94" stroke={line} strokeWidth="4" />
      <rect x="900" y="290" width="230" height="220" fill={primary} opacity="0.94" stroke={line} strokeWidth="4" />
      <circle cx="300" cy="400" r="72" fill={secondary} opacity="0.88" stroke={line} strokeWidth="4" />
      <circle cx="900" cy="400" r="72" fill={secondary} opacity="0.88" stroke={line} strokeWidth="4" />

      {/* Three-point arcs */}
      <path d="M70 120 L235 120 A 292 292 0 0 1 235 680 L70 680" fill="none" stroke={primary} strokeWidth="6" opacity="0.9" />
      <path d="M1130 120 L965 120 A 292 292 0 0 0 965 680 L1130 680" fill="none" stroke={primary} strokeWidth="6" opacity="0.9" />
      {/* Restricted arcs */}
      <path d="M145 345 A 55 55 0 0 1 145 455" fill="none" stroke={line} strokeWidth="4" />
      <path d="M1055 345 A 55 55 0 0 0 1055 455" fill="none" stroke={line} strokeWidth="4" />

      {/* Half-court line + center-court mark */}
      <line x1="600" y1="80" x2="600" y2="720" stroke={line} strokeWidth="5" />
      <circle cx="600" cy="400" r="118" fill={secondary} opacity="0.92" stroke={line} strokeWidth="5" />
      <circle cx="600" cy="400" r="92" fill={primary} opacity="0.96" stroke={line} strokeWidth="3" />
      {/* Basketball seams behind the abbreviation */}
      <g stroke={line} strokeWidth="3" opacity="0.35" fill="none">
        <circle cx="600" cy="400" r="70" />
        <line x1="530" y1="400" x2="670" y2="400" />
        <path d="M565 335 Q600 400 565 465" />
        <path d="M635 335 Q600 400 635 465" />
      </g>
      <text x="600" y="400" textAnchor="middle" dominantBaseline="central"
        fontSize={team.abbr.length > 3 ? 64 : 84} fontWeight="900" letterSpacing="2"
        fill="#ffffff" stroke="rgba(0,0,0,0.35)" strokeWidth="1.5"
        fontFamily="'Avenir Next','Segoe UI',system-ui,sans-serif">
        {team.abbr}
      </text>

      {/* Backboards + rims */}
      <line x1="125" y1="360" x2="125" y2="440" stroke={line} strokeWidth="6" />
      <line x1="1075" y1="360" x2="1075" y2="440" stroke={line} strokeWidth="6" />
      <circle cx="148" cy="400" r="15" fill="none" stroke="#e56020" strokeWidth="5" />
      <circle cx="1052" cy="400" r="15" fill="none" stroke="#e56020" strokeWidth="5" />

      {/* Accent ticks on the apron, like arena LED boards */}
      <g fill={accent} opacity="0.85">
        {Array.from({ length: 12 }, (_, i) => (
          <rect key={i} x={90 + i * 92} y="64" width="46" height="6" rx="3" />
        ))}
        {Array.from({ length: 12 }, (_, i) => (
          <rect key={i} x={90 + i * 92} y="730" width="46" height="6" rx="3" />
        ))}
      </g>
    </svg>
  );
}

/**
 * Fixed full-page court background. Crossfades between teams so hovering a
 * prop card smoothly repaints the site in that player's team colors, and
 * the glass cards above let the court show through.
 */
export function CourtBackground({ team }: { team: TeamCourt }) {
  const [previous, setPrevious] = useState<TeamCourt | null>(null);
  const currentRef = useRef(team);

  useEffect(() => {
    if (currentRef.current.abbr === team.abbr) return;
    setPrevious(currentRef.current);
    currentRef.current = team;
    const timer = window.setTimeout(() => setPrevious(null), 900);
    return () => window.clearTimeout(timer);
  }, [team]);

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#050b18]" aria-hidden="true">
      {previous && (
        <div key={`prev-${previous.abbr}`} className="absolute inset-0">
          <CourtSvg team={previous} uid={`prev-${previous.abbr}`} />
        </div>
      )}
      <div key={team.abbr} className="court-enter absolute inset-0">
        <CourtSvg team={team} uid={team.abbr} />
      </div>
      {/* Soft glow orbs in team colors, like the glassmorphism reference */}
      <div
        className="absolute -left-24 top-1/4 h-80 w-80 rounded-full blur-3xl transition-colors duration-700"
        style={{ background: hexToRgba(team.secondary, 0.4) }}
      />
      <div
        className="absolute -right-24 bottom-1/4 h-96 w-96 rounded-full blur-3xl transition-colors duration-700"
        style={{ background: hexToRgba(team.primary, 0.45) }}
      />
      {/* Readability overlay: darkens the wood without hiding the court */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg, rgba(4,8,18,0.42) 0%, rgba(4,8,18,0.2) 38%, rgba(4,8,18,0.28) 68%, rgba(4,8,18,0.5) 100%), radial-gradient(ellipse 90% 70% at 50% 42%, transparent 55%, rgba(4,8,18,0.38) 100%)",
        }}
      />
    </div>
  );
}
