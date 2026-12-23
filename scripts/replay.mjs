import { Chess } from 'chess.js';

/** True if every move is legal and the line ends on the solver's move. */
export function replay(fen, moves) {
  if (moves.length < 2 || moves.length % 2) return false;
  try {
    const chess = new Chess(fen);
    for (const m of moves) chess.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
    return true;
  } catch {
    return false;
  }
}
