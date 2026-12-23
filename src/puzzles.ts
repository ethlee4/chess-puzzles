export interface Puzzle {
  id: string;
  fen: string;
  /** UCI moves. The first is the opponent's; the solver plays the second. */
  moves: string[];
  rating: number;
  themes: string[];
}

export async function loadPuzzles(): Promise<Puzzle[]> {
  const res = await fetch('./puzzles.txt');
  if (!res.ok) throw new Error(`Puzzle file returned ${res.status}`);
  return (await res.text()).trim().split('\n').map(line => {
    const [id, fen, moves, rating, themes] = line.split(',');
    return { id, fen, moves: moves.split(' '), rating: Number(rating), themes: themes.split(' ') };
  });
}

/** Random unseen puzzle near the player's rating, widening the net as needed. */
export function pickPuzzle(all: Puzzle[], rating: number, seen: Set<string>): Puzzle {
  const unseen = all.filter(p => !seen.has(p.id));
  const pool = unseen.length ? unseen : all;
  for (let range = 100; range <= 3200; range *= 2) {
    const near = pool.filter(p => Math.abs(p.rating - rating) <= range);
    if (near.length >= 20) return near[Math.floor(Math.random() * near.length)];
  }
  return pool[Math.floor(Math.random() * pool.length)];
}
