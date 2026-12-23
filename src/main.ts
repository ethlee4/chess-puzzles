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

type Tone = 'idle' | 'good' | 'bad';
type Color = 'white' | 'black';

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
  $('score').textContent = `${progress.solved} solved, ${progress.failed} missed`;
}

function remember(): void {
  progress.current = { id: puzzle.id, missed, hinted };
  saveProgress(progress);
}


async function start(p: Puzzle, resume?: { missed: boolean; hinted: boolean }): Promise<void> {
  const mine = ++run;
  puzzle = p;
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
  remember();

  await wait(600);
  if (mine !== run) return;
  play(p.moves[ply++]);
  showBoard(true, p.moves[0]);
  hintBtn.disabled = solutionBtn.disabled = false;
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
  progress.failed++;
  const delta = hinted ? 0 : ratingChange(progress.rating, puzzle.rating, false);
  progress.rating += delta;
  updateRating(delta);
  remember();
}

function finish(showedSolution = false): void {
  done = true;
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
  nextBtn.hidden = false;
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
  if (done) void start(pickPuzzle(puzzles, progress.rating, new Set(progress.seen)));
};

async function boot(): Promise<void> {
  updateRating();
  try {
    puzzles = await loadPuzzles();
  } catch {
    say('bad', "Puzzles didn't load", 'Connect to the internet once, then reopen the app.');
    return;
  }
  const saved = progress.current;
  const resumed = saved && puzzles.find(p => p.id === saved.id);
  if (resumed) void start(resumed, saved);
  else void start(pickPuzzle(puzzles, progress.rating, new Set(progress.seen)));
  watchOffline($('offline'), puzzles.length);
}

void boot();
