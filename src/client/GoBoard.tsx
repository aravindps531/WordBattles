import { useRef } from "preact/hooks";
import { groupAt, starPoints, type GoColor, type GoSize } from "../shared/go";

const PAD = 0.9; // board margin in grid units (room for coordinates)
const LETTERS = "ABCDEFGHJKLMNOPQRST";

/** Points belonging to groups of `color` that have exactly one liberty. */
export function groupsInAtari(board: string, size: number, color: GoColor): Set<number> {
  const out = new Set<number>();
  const seen = new Set<number>();
  for (let p = 0; p < board.length; p++) {
    if (board[p] !== color || seen.has(p)) continue;
    const g = groupAt(board, size, p);
    g.stones.forEach((s) => seen.add(s));
    if (g.liberties.size === 1) g.stones.forEach((s) => out.add(s));
  }
  return out;
}

export interface GoBoardProps {
  size: GoSize;
  board: string;
  lastPoint: number | null;
  pending?: number | null;
  dead?: Set<number>;
  territory?: Map<number, GoColor>;
  danger?: Set<number>;
  chances?: Set<number>;
  /** Called with the point tapped (only taps close to an intersection count). */
  onPoint?: (p: number) => void;
  class?: string;
}

const EMPTY = new Set<number>();

/** The Go board drawn as SVG: grid, stones, last move, dead stones, territory and hint rings. */
export function GoBoard({ size: n, board, lastPoint, pending = null, dead = EMPTY, territory, danger = EMPTY, chances = EMPTY, onPoint, class: cls }: GoBoardProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const units = n - 1 + PAD * 2;
  const stars = starPoints(n);

  const onClick = (e: MouseEvent) => {
    if (!onPoint || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * units - PAD;
    const y = ((e.clientY - rect.top) / rect.height) * units - PAD;
    const c = Math.round(x), r = Math.round(y);
    if (c < 0 || r < 0 || c >= n || r >= n) return;
    if (Math.hypot(x - c, y - r) > 0.55) return;
    onPoint(r * n + c);
  };

  return (
    <svg ref={svgRef} class={`goboard ${cls ?? ""}`} viewBox={`0 0 ${units} ${units}`} onClick={onClick} role="img"
      aria-label={`Go board, ${n} by ${n}`}>
      <rect x="0" y="0" width={units} height={units} rx="0.25" fill="#dcb35c" />
      {Array.from({ length: n }, (_, i) => (
        <g key={i}>
          <line x1={PAD} y1={PAD + i} x2={PAD + n - 1} y2={PAD + i} stroke="#3b2a14" stroke-width="0.04" />
          <line x1={PAD + i} y1={PAD} x2={PAD + i} y2={PAD + n - 1} stroke="#3b2a14" stroke-width="0.04" />
          <text x={PAD + i} y={PAD - 0.55} class="gcoord">{LETTERS[i]}</text>
          <text x={PAD - 0.6} y={PAD + i + 0.12} class="gcoord">{n - i}</text>
        </g>
      ))}
      {stars.map((p) => <circle key={`s${p}`} cx={PAD + (p % n)} cy={PAD + Math.floor(p / n)} r="0.1" fill="#3b2a14" />)}
      {territory && [...territory].map(([p, c]) => (
        <rect key={`t${p}`} x={PAD + (p % n) - 0.11} y={PAD + Math.floor(p / n) - 0.11} width="0.22" height="0.22"
          fill={c === "b" ? "#111" : "#fff"} opacity="0.75" stroke="#555" stroke-width="0.015" />
      ))}
      {[...board].map((ch, p) => {
        if (ch === ".") return null;
        const cx = PAD + (p % n), cy = PAD + Math.floor(p / n);
        const isDead = dead.has(p);
        return (
          <g key={p} opacity={isDead ? 0.4 : 1} data-stone={ch} data-point={p}>
            <circle cx={cx} cy={cy} r="0.47" fill={ch === "b" ? "url(#gb)" : "url(#gw)"} stroke={ch === "w" ? "#888" : "none"} stroke-width="0.03" />
            {isDead && <path d={`M${cx - 0.2} ${cy - 0.2}L${cx + 0.2} ${cy + 0.2}M${cx + 0.2} ${cy - 0.2}L${cx - 0.2} ${cy + 0.2}`} stroke="#c0392b" stroke-width="0.08" />}
            {p === lastPoint && !isDead && <circle cx={cx} cy={cy} r="0.2" fill="none" stroke={ch === "b" ? "#fff" : "#111"} stroke-width="0.07" />}
            {danger.has(p) && <circle cx={cx} cy={cy} r="0.5" fill="none" stroke="#e74c3c" stroke-width="0.08" />}
            {chances.has(p) && <circle cx={cx} cy={cy} r="0.5" fill="none" stroke="#27ae60" stroke-width="0.08" stroke-dasharray="0.15 0.1" />}
          </g>
        );
      })}
      {pending !== null && (
        <circle cx={PAD + (pending % n)} cy={PAD + Math.floor(pending / n)} r="0.5" fill="none" stroke="#7a2e1f" stroke-width="0.07" />
      )}
      <defs>
        <radialGradient id="gb" cx="0.35" cy="0.35" r="0.7"><stop offset="0" stop-color="#666" /><stop offset="1" stop-color="#0a0a0a" /></radialGradient>
        <radialGradient id="gw" cx="0.35" cy="0.35" r="0.75"><stop offset="0" stop-color="#fff" /><stop offset="1" stop-color="#d6d6d6" /></radialGradient>
      </defs>
    </svg>
  );
}
