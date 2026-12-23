// Woodpecker mode: one fixed set of easier puzzles, solved again and again in
// faster cycles. Everything is kept on the device.
import type { Puzzle } from './puzzles';

export interface Result {
  ms: number;
  /** Solved first try with no hint. */
  ok: boolean;
}

export interface Cycle {
  startedAt: number;
  finishedAt?: number;
  /** Positions in the set, shuffled fresh each cycle. */
  order: number[];
  /** One entry per finished puzzle, in `order`. */
  results: Result[];
  /** The puzzle on the board, so closing the app loses nothing. */
  cur?: { missed: boolean; hinted: boolean; ms: number };
}

export interface WoodSet {
  createdAt: number;
  target: number;
  ids: string[];
  cycles: Cycle[];
}

export const SIZES = [300, 400, 500];
export const DEFAULT_SIZE = 400;
/** Below the player's rating, about 85% expected success under Elo. */
export const BELOW = 300;
/** Rated puzzles before the app rating is trusted for the default target. */
export const SETTLED_AFTER = 20;
export const FALLBACK_RATING = 1500;
/** Up to three of your own moves, so a cycle stays about speed. */
const MAX_PLIES = 6;

const KEY = 'chess-puzzles:woodpecker';

export function loadSet(): WoodSet | undefined {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return s && Array.isArray(s.ids) && Array.isArray(s.cycles) ? s : undefined;
  } catch {
    return undefined;
  }
}

export function saveSet(s: WoodSet | undefined): void {
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch {
    // Private windows can refuse storage; the session still works.
  }
}

/** Motif groups, checked in order; a puzzle joins the first one it matches. */
export const GROUPS: { name: string; tags: string[] }[] = [
  { name: 'Mate in 1', tags: ['mateIn1'] },
  { name: 'Mate in 2', tags: ['mateIn2'] },
  { name: 'Longer mates', tags: ['mateIn3', 'mateIn4', 'mateIn5', 'mate'] },
  { name: 'Forks', tags: ['fork'] },
  { name: 'Discovered attacks', tags: ['discoveredAttack', 'discoveredCheck', 'doubleCheck'] },
  { name: 'Pins and skewers', tags: ['pin', 'skewer', 'xRayAttack'] },
  { name: 'Removing defenders', tags: ['deflection', 'attraction', 'capturingDefender', 'clearance', 'interference', 'intermezzo'] },
  { name: 'Loose pieces', tags: ['hangingPiece', 'trappedPiece'] },
  { name: 'Pawn races', tags: ['advancedPawn', 'promotion', 'underPromotion'] },
  { name: 'Quiet moves', tags: ['quietMove', 'defensiveMove', 'zugzwang'] },
  { name: 'Other tactics', tags: [] },
];

export function groupOf(p: Puzzle): number {
  const i = GROUPS.findIndex(g => g.tags.some(t => p.themes.includes(t)));
  return i < 0 ? GROUPS.length - 1 : i;
}

export function defaultTarget(rating: number, ratedPlayed: number): number {
  const base = ratedPlayed >= SETTLED_AFTER ? rating : FALLBACK_RATING;
  return clampTarget(Math.round((base - BELOW) / 50) * 50);
}

export const clampTarget = (t: number) => Math.min(2400, Math.max(600, t));

function shuffle<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Picks the set: short puzzles within 100 points of the target (widened if
 * there are too few), drawn in turn from each motif group so no one motif
 * takes over. Small groups run out and the rest fill the gap.
 */
export function buildSet(all: Puzzle[], target: number, size: number): WoodSet {
  const short = all.filter(p => p.moves.length <= MAX_PLIES && !p.themes.includes('veryLong'));
  let near: Puzzle[] = [];
  for (let range = 100; range <= 1600; range += 50) {
    near = short.filter(p => Math.abs(p.rating - target) <= range);
    if (near.length >= size * 3) break;
  }
  const buckets: Puzzle[][] = GROUPS.map(() => []);
  for (const p of shuffle(near)) buckets[groupOf(p)].push(p);
  const picked: Puzzle[] = [];
  while (picked.length < size && buckets.some(b => b.length)) {
    for (const b of buckets) {
      const p = b.pop();
      if (p && picked.length < size) picked.push(p);
    }
  }
  return { createdAt: Date.now(), target, ids: picked.map(p => p.id), cycles: [] };
}

export function newCycle(size: number): Cycle {
  return { startedAt: Date.now(), order: shuffle([...Array(size).keys()]), results: [] };
}

export const lastCycle = (s: WoodSet): Cycle | undefined => s.cycles[s.cycles.length - 1];
export const isOpen = (c?: Cycle): c is Cycle => !!c && !c.finishedAt;

export function totals(c: Cycle): { done: number; ok: number; ms: number } {
  let ok = 0;
  let ms = 0;
  for (const r of c.results) {
    ms += r.ms;
    if (r.ok) ok++;
  }
  return { done: c.results.length, ok, ms };
}

/** 1:05:09, 12:40 or 0:42. */
export function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export const percent = (ok: number, done: number) => (done ? `${Math.round((100 * ok) / done)}%` : '–');
