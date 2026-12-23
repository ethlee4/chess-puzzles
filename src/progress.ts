// Everything the player has done, kept on the device.
export interface Progress {
  rating: number;
  solved: number;
  failed: number;
  seen: string[];
  /** Puzzle on the board, so closing the app doesn't lose it. */
  current?: { id: string; missed: boolean; hinted: boolean };
}

const KEY = 'chess-puzzles:progress';

export function loadProgress(): Progress {
  const fresh: Progress = { rating: 1500, solved: 0, failed: 0, seen: [] };
  try {
    return { ...fresh, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return fresh;
  }
}

export function saveProgress(p: Progress): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // Private windows can refuse storage; the session still works.
  }
}

/** Elo update against the puzzle's rating. Returns the change in points. */
export function ratingChange(player: number, puzzle: number, won: boolean): number {
  const expected = 1 / (1 + 10 ** ((puzzle - player) / 400));
  const delta = Math.round(32 * ((won ? 1 : 0) - expected));
  return won ? Math.max(1, delta) : Math.min(-1, delta);
}
