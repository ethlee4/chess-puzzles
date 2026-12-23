import { Chessground } from '@lichess-org/chessground';
import type { Key } from '@lichess-org/chessground/types';
import { Chess, type Square } from 'chess.js';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import './style.css';
import { loadPuzzles, pickPuzzle, type Puzzle } from './puzzles';
import { loadProgress, ratingChange, saveProgress } from './progress';
import { watchOffline } from './offline';
import {
  BELOW, DEFAULT_SIZE, FALLBACK_RATING, GROUPS, SETTLED_AFTER, SIZES,
  buildSet, clampTarget, clock, defaultTarget, groupOf, isOpen, lastCycle, loadSet, newCycle, percent, saveSet, totals,
  type WoodSet,
} from './woodpecker';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const statusEl = $('status');
const titleEl = $('status-title');
const detailEl = $('status-detail');
const metaEl = $('meta');
const hintBtn = $<HTMLButtonElement>('hint');
const solutionBtn = $<HTMLButtonElement>('solution');
const nextBtn = $<HTMLButtonElement>('next');
const promoEl = $('promotion');
const shadeEl = $('promotion-shade');
const appEl = $('app');
const pauseBtn = $<HTMLButtonElement>('pause');
const scoreEl = $('score');

type Tone = 'idle' | 'good' | 'bad';
type Color = 'white' | 'black';
type Mode = 'rated' | 'wood';

const MODE_KEY = 'chess-puzzles:mode';
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const progress = loadProgress();
let puzzles: Puzzle[] = [];
let puzzle: Puzzle;
let chess = new Chess();
let ply = 0;
let solver: Color = 'white';
let missed = false;
let hinted = false;
let done = false;
/** Bumped on every new puzzle so timers from the last one do nothing. */
let run = 0;

let mode: Mode = readMode();
let wood: WoodSet | undefined = loadSet();
/** Lined up with wood.ids; undefined if a puzzle left the file. */
let woodPool: (Puzzle | undefined)[] = [];
let byId = new Map<string, Puzzle>();
let target = 1200;
let size = DEFAULT_SIZE;
/** A Woodpecker puzzle is on the board and not finished. */
let woodLive = false;

// Solve time for the Woodpecker puzzle on the board. It only runs while the
// app is in view, so closing or switching away stops the clock.
let clockMs = 0;
let clockFrom: number | null = null;
let timing = false;
const clockNow = () => clockMs + (clockFrom === null ? 0 : performance.now() - clockFrom);
function clockRun(): void {
  if (timing && clockFrom === null && !document.hidden) clockFrom = performance.now();
}
function clockStop(): void {
  if (clockFrom !== null) clockMs += performance.now() - clockFrom;
  clockFrom = null;
}

function readMode(): Mode {
  try {
    return localStorage.getItem(MODE_KEY) === 'wood' ? 'wood' : 'rated';
  } catch {
    return 'rated';
  }
}

const ground = Chessground($('board'), {
  coordinates: true,
  animation: { enabled: !matchMedia('(prefers-reduced-motion: reduce)').matches, duration: 220 },
  movable: { free: false, showDests: true, events: { after: onUserMove } },
  premovable: { enabled: false },
  drawable: { enabled: true },
});

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const turn = (): Color => (chess.turn() === 'w' ? 'white' : 'black');
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

function say(tone: Tone, title: string, detail: string): void {
  statusEl.dataset.tone = tone;
  titleEl.textContent = title;
  detailEl.textContent = detail;
}

function showBoard(interactive: boolean, lastMove?: string): void {
  const dests = new Map<Key, Key[]>();
  if (interactive) {
    for (const m of chess.moves({ verbose: true })) {
      const from = m.from as Key;
      dests.set(from, [...(dests.get(from) ?? []), m.to as Key]);
    }
  }
  ground.set({
    fen: chess.fen(),
    turnColor: turn(),
    check: chess.isCheck(),
    lastMove: lastMove ? [lastMove.slice(0, 2) as Key, lastMove.slice(2, 4) as Key] : undefined,
    movable: { color: interactive ? solver : undefined, dests },
  });
}

function play(uci: string): void {
  chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
}

function updateRating(delta?: number): void {
  $('rating').textContent = String(progress.rating);
  const el = $('delta');
  el.textContent = delta ? `${delta > 0 ? '+' : '−'}${Math.abs(delta)}` : '';
  el.dataset.tone = delta && delta > 0 ? 'good' : 'bad';
  if (mode === 'rated') scoreEl.textContent = `${progress.solved} solved, ${progress.failed} missed`;
}

function remember(): void {
  if (mode === 'wood') {
    const c = wood && lastCycle(wood);
    if (!isOpen(c)) return;
    c.cur = { missed, hinted, ms: Math.round(clockNow()) };
    saveSet(wood);
    return;
  }
  progress.current = { id: puzzle.id, missed, hinted };
  saveProgress(progress);
}


async function start(p: Puzzle, resume?: { missed: boolean; hinted: boolean; ms?: number }): Promise<void> {
  const mine = ++run;
  puzzle = p;
  timing = false;
  clockFrom = null;
  clockMs = resume?.ms ?? 0;
  woodLive = mode === 'wood';
  chess = new Chess(p.fen);
  solver = chess.turn() === 'w' ? 'black' : 'white';
  ply = 0;
  missed = resume?.missed ?? false;
  hinted = resume?.hinted ?? false;
  done = false;
  closePromotion();
  metaEl.textContent = '';
  nextBtn.hidden = true;
  hintBtn.hidden = solutionBtn.hidden = false;
  hintBtn.disabled = solutionBtn.disabled = true;
  ground.set({ orientation: solver });
  ground.setAutoShapes([]);
  ground.setShapes([]);
  showBoard(false);
  say('idle', 'Your turn', `Find the best move for ${solver}.`);
  updateRating();
  updateWoodHead();
  remember();

  await wait(600);
  if (mine !== run) return;
  play(p.moves[ply++]);
  showBoard(true, p.moves[0]);
  hintBtn.disabled = solutionBtn.disabled = false;
  timing = mode === 'wood';
  clockRun();
}

function onUserMove(from: Key, to: Key): void {
  const piece = chess.get(from as Square);
  const lastRank = to[1] === '8' || to[1] === '1';
  if (piece?.type === 'p' && lastRank) askPromotion(from, to);
  else void judge(from + to);
}

function askPromotion(from: Key, to: Key): void {
  const file = to.charCodeAt(0) - 97;
  promoEl.style.left = `${(solver === 'white' ? file : 7 - file) * 12.5}%`;
  promoEl.replaceChildren(
    ...(['queen', 'knight', 'rook', 'bishop'] as const).map(role => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-label', `Promote to ${role}`);
      const piece = document.createElement('piece');
      piece.className = `${role} ${solver}`;
      b.append(piece);
      b.onclick = () => {
        closePromotion();
        void judge(from + to + (role === 'knight' ? 'n' : role[0]));
      };
      return b;
    }),
  );
  promoEl.hidden = shadeEl.hidden = false;
}

function closePromotion(): void {
  promoEl.hidden = shadeEl.hidden = true;
}

/** Tapping away puts the pawn back without counting as a try. */
shadeEl.onclick = () => {
  closePromotion();
  showBoard(true, puzzle.moves[ply - 1]);
};

async function judge(uci: string): Promise<void> {
  const mine = run;
  ground.setAutoShapes([]);
  play(uci);
  // Like Lichess: any checkmate is right, even if it isn't the stored move.
  const right = uci === puzzle.moves[ply] || chess.isCheckmate();
  showBoard(false, uci);

  if (!right) {
    miss();
    say('bad', "That's not the move", 'Try something else.');
    hintBtn.disabled = solutionBtn.disabled = true;
    await wait(700);
    if (mine !== run) return;
    chess.undo();
    showBoard(true, puzzle.moves[ply - 1]);
    hintBtn.disabled = solutionBtn.disabled = false;
    return;
  }

  ply++;
  if (ply >= puzzle.moves.length || chess.isCheckmate()) return finish();

  say('good', 'Best move', 'Keep going.');
  hintBtn.disabled = solutionBtn.disabled = true;
  await wait(500);
  if (mine !== run) return;
  const reply = puzzle.moves[ply++];
  play(reply);
  showBoard(true, reply);
  hintBtn.disabled = solutionBtn.disabled = false;
}

/** Count the first mistake only. */
function miss(): void {
  if (missed) return;
  missed = true;
  if (mode === 'wood') return remember();
  progress.failed++;
  const delta = hinted ? 0 : ratingChange(progress.rating, puzzle.rating, false);
  progress.rating += delta;
  updateRating(delta);
  remember();
}

function finish(showedSolution = false): void {
  done = true;
  if (mode === 'wood') return finishWood(showedSolution);
  progress.seen.push(puzzle.id);
  progress.current = undefined;
  if (!missed) {
    progress.solved++;
    const delta = hinted ? 0 : ratingChange(progress.rating, puzzle.rating, true);
    progress.rating += delta;
    updateRating(delta);
  }
  saveProgress(progress);
  if (showedSolution) say('idle', 'Solution', 'That was the full line.');
  else if (missed) say('good', 'Puzzle complete', 'It counts as a miss because of the earlier mistake.');
  else say('good', 'Success!', hinted ? 'Unrated because you used a hint.' : 'Solved on the first try.');
  metaEl.textContent = `Puzzle rating ${puzzle.rating}. ${describe(puzzle.themes)}`;
  hintBtn.hidden = solutionBtn.hidden = true;
  nextBtn.textContent = 'Next puzzle';
  nextBtn.hidden = false;
}

function finishWood(showedSolution: boolean): void {
  const mine = run;
  timing = false;
  clockStop();
  woodLive = false;
  const c = wood && lastCycle(wood);
  if (!isOpen(c)) return;
  const ok = !missed && !hinted;
  c.results.push({ ms: Math.round(clockMs), ok });
  c.cur = undefined;
  const last = c.results.length >= c.order.length;
  if (last) c.finishedAt = Date.now();
  saveSet(wood);
  updateWoodHead();
  const time = `Solved in ${clock(clockMs)}.`;
  if (showedSolution) say('idle', 'Solution', 'That was the full line. It counts as a miss.');
  else if (missed) say('good', 'Puzzle complete', `${time} It counts as a miss because of the earlier mistake.`);
  else if (hinted) say('good', 'Puzzle complete', `${time} It counts as a miss because you used a hint.`);
  else say('good', 'Success!', time);
  metaEl.textContent = `Puzzle rating ${puzzle.rating}. ${describe(puzzle.themes)}`;
  hintBtn.hidden = solutionBtn.hidden = true;
  nextBtn.textContent = last ? 'See cycle results' : 'Next puzzle';
  nextBtn.hidden = false;
  // Clean solves move straight on, to keep the pace up.
  if (ok && !last) {
    void wait(700).then(() => {
      if (mine === run && done) nextWood();
    });
  }
}

function updateWoodHead(): void {
  if (mode !== 'wood') return;
  const c = wood && lastCycle(wood);
  if (!wood || !c || !woodPool.length || appEl.classList.contains('home')) {
    $('wood-count').textContent = '';
    $('wood-clock').textContent = '';
    scoreEl.textContent = '';
    return;
  }
  const t = totals(c);
  const n = Math.min(t.done + (woodLive ? 1 : 0), c.order.length);
  $('wood-count').textContent = `Cycle ${wood.cycles.length} · ${n}/${c.order.length}`;
  $('wood-clock').textContent = clock(t.ms + (woodLive ? clockNow() : 0));
  scoreEl.textContent = t.done ? `${percent(t.ok, t.done)} solved first try` : '';
}

/** Next puzzle in the open cycle, or the results when it's over. */
function nextWood(): void {
  const c = wood && lastCycle(wood);
  if (!wood || !isOpen(c)) return showHome();
  while (c.results.length < c.order.length) {
    const p = woodPool[c.order[c.results.length]];
    if (p) return void start(p, c.cur);
    // The puzzle is gone from the file; skip it rather than stall the cycle.
    c.results.push({ ms: 0, ok: false });
    c.cur = undefined;
  }
  c.finishedAt = Date.now();
  saveSet(wood);
  showHome();
}

/** Save the clock if a Woodpecker puzzle is left halfway. */
function leaveWood(): void {
  if (mode !== 'wood' || !woodLive) return;
  clockStop();
  timing = false;
  remember();
  woodLive = false;
}

function showHome(): void {
  ++run;
  leaveWood();
  closePromotion();
  appEl.classList.add('home');
  pauseBtn.hidden = true;
  ground.set({
    fen: START_FEN, orientation: 'white', lastMove: undefined, check: false,
    movable: { color: undefined, dests: new Map() },
  });
  ground.setAutoShapes([]);
  ground.setShapes([]);
  renderHome();
  updateWoodHead();
}

function renderHome(): void {
  $('wood-setup').hidden = !!wood;
  $('wood-summary').hidden = !wood;
  if (!wood) {
    $('target').textContent = String(target);
    const played = progress.solved + progress.failed;
    $('target-note').textContent = played >= SETTLED_AFTER
      ? `That's ${BELOW} below your app rating of ${progress.rating}, so most should feel solvable.`
      : `Your app rating isn't settled yet (${played} of ${SETTLED_AFTER} rated puzzles), so this starts ${BELOW} below ${FALLBACK_RATING}. Change it if that feels off.`;
    const choice = $('size-choice');
    choice.replaceChildren(...SIZES.map(n => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = String(n);
      b.setAttribute('aria-pressed', String(n === size));
      b.onclick = () => {
        size = n;
        renderHome();
      };
      return b;
    }));
    return;
  }

  const built = new Date(wood.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  $('set-desc').textContent = `${wood.ids.length} puzzles rated about ${wood.target}, built ${built}. Each cycle shows them in a new order.`;
  const counts = GROUPS.map(() => 0);
  for (const p of woodPool) if (p) counts[groupOf(p)]++;
  $('set-mix').textContent = GROUPS.map((g, i) => [g.name, counts[i]] as const)
    .filter(([, n]) => n)
    .sort((a, b) => b[1] - a[1])
    .map(([name, n]) => `${name} ${n}`)
    .join(' · ');

  const rows = wood.cycles.map((c, i) => {
    const t = totals(c);
    const ms = t.ms + (isOpen(c) ? (c.cur?.ms ?? 0) : 0);
    const tr = document.createElement('tr');
    for (const text of [String(i + 1), `${t.done}/${c.order.length}`, percent(t.ok, t.done), clock(ms)]) {
      const td = document.createElement('td');
      td.textContent = text;
      tr.append(td);
    }
    return tr;
  });
  $('cycles').hidden = !rows.length;
  $('cycles').querySelector('tbody')!.replaceChildren(...rows);

  const c = lastCycle(wood);
  const goBtn = $('wood-go');
  if (isOpen(c)) {
    goBtn.textContent = `Continue cycle ${wood.cycles.length}`;
    $('wood-advice').textContent = 'The clock only runs while a puzzle is on screen.';
  } else if (c) {
    const t = totals(c);
    goBtn.textContent = `Start cycle ${wood.cycles.length + 1}`;
    $('wood-advice').textContent = `Cycle ${wood.cycles.length} took ${clock(t.ms)} with ${percent(t.ok, t.done)} solved first try. Aim to beat that time while staying around 85% or better.`;
  } else {
    goBtn.textContent = 'Start cycle 1';
    $('wood-advice').textContent = "Take the first cycle slowly and spread it over as many sessions as you like. The clock only runs while a puzzle is on screen.";
  }
}

function setMode(m: Mode): void {
  if (mode === 'wood' && m !== 'wood') leaveWood();
  mode = m;
  try {
    localStorage.setItem(MODE_KEY, m);
  } catch {
    // Storage refused; the mode just won't be remembered.
  }
  $('mode-rated').setAttribute('aria-pressed', String(m === 'rated'));
  $('mode-wood').setAttribute('aria-pressed', String(m === 'wood'));
  $('rated-head').hidden = m !== 'rated';
  $('wood-head').hidden = m !== 'wood';
  if (m === 'wood') return showHome();
  appEl.classList.remove('home');
  pauseBtn.hidden = true;
  const saved = progress.current;
  const resumed = saved && puzzles.find(p => p.id === saved.id);
  if (resumed) void start(resumed, saved);
  else void start(pickPuzzle(puzzles, progress.rating, new Set(progress.seen)));
}

function describe(themes: string[]): string {
  const skip = new Set(['short', 'long', 'veryLong', 'oneMove', 'master', 'masterVsMaster', 'superGM', 'crushing', 'advantage', 'mate']);
  const words = themes
    .filter(t => t && !skip.has(t))
    .map(t => t.replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase());
  return words.length ? `${capital(words.join(', '))}.` : '';
}

hintBtn.onclick = () => {
  hinted = true;
  remember();
  closePromotion();
  showBoard(true, puzzle.moves[ply - 1]);
  ground.setAutoShapes([{ orig: puzzle.moves[ply].slice(0, 2) as Key, brush: 'green' }]);
};

solutionBtn.onclick = async () => {
  const mine = run;
  closePromotion();
  ground.setAutoShapes([]);
  hintBtn.disabled = solutionBtn.disabled = true;
  miss();
  // Watching the line play out isn't solving time.
  timing = false;
  clockStop();
  say('idle', 'Solution', 'Playing the line.');
  while (ply < puzzle.moves.length) {
    const uci = puzzle.moves[ply++];
    play(uci);
    showBoard(false, uci);
    await wait(800);
    if (mine !== run) return;
  }
  finish(true);
};

nextBtn.onclick = () => {
  if (!done) return;
  if (mode === 'wood') nextWood();
  else void start(pickPuzzle(puzzles, progress.rating, new Set(progress.seen)));
};

$('mode-rated').onclick = () => {
  if (puzzles.length && mode !== 'rated') setMode('rated');
};
$('mode-wood').onclick = () => {
  if (puzzles.length && mode !== 'wood') setMode('wood');
};

$('target-down').onclick = () => {
  target = clampTarget(target - 50);
  renderHome();
};
$('target-up').onclick = () => {
  target = clampTarget(target + 50);
  renderHome();
};
$('build').onclick = () => {
  wood = buildSet(puzzles, target, size);
  woodPool = wood.ids.map(id => byId.get(id));
  saveSet(wood);
  renderHome();
};
$('rebuild').onclick = () => {
  if (!confirm('Build a new set? Your current set and its cycle times will be cleared.')) return;
  wood = undefined;
  woodPool = [];
  saveSet(undefined);
  renderHome();
};
$('wood-go').onclick = () => {
  if (!wood) return;
  if (!isOpen(lastCycle(wood))) {
    wood.cycles.push(newCycle(wood.ids.length));
    saveSet(wood);
  }
  appEl.classList.remove('home');
  pauseBtn.hidden = false;
  nextWood();
};
pauseBtn.onclick = () => showHome();

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clockStop();
    if (woodLive) remember();
  } else clockRun();
});
addEventListener('pagehide', () => {
  clockStop();
  if (woodLive) remember();
});
setInterval(() => {
  if (woodLive && timing) updateWoodHead();
}, 1000);

async function boot(): Promise<void> {
  updateRating();
  try {
    puzzles = await loadPuzzles();
  } catch {
    say('bad', "Puzzles didn't load", 'Connect to the internet once, then reopen the app.');
    return;
  }
  byId = new Map(puzzles.map(p => [p.id, p]));
  woodPool = wood ? wood.ids.map(id => byId.get(id)) : [];
  target = defaultTarget(progress.rating, progress.solved + progress.failed);
  setMode(mode);
  watchOffline($('offline'), puzzles.length);
}

void boot();
