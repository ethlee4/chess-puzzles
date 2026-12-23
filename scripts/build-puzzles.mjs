// Builds public/puzzles.txt from a Lichess-format CSV
// (PuzzleId,FEN,Moves,Rating,...,Themes). Drops malformed or illegal puzzles.
// Usage: node scripts/build-puzzles.mjs path/to/lichess.csv
import { readFileSync, writeFileSync } from 'node:fs';
import { replay } from './replay.mjs';

const [header, ...rows] = readFileSync(process.argv[2], 'utf8').trim().split(/\r?\n/);
const col = Object.fromEntries(header.split(',').map((h, i) => [h, i]));
const seen = new Set();
const out = [];
let dropped = 0;
for (const row of rows) {
  const c = row.split(',');
  const p = { id: c[col.PuzzleId], fen: c[col.FEN], moves: c[col.Moves], rating: c[col.Rating], themes: c[col.Themes] };
  if (seen.has(p.id) || !replay(p.fen, p.moves.split(' '))) { dropped++; continue; }
  seen.add(p.id);
  out.push([p.id, p.fen, p.moves, p.rating, p.themes].join(','));
}
writeFileSync(new URL('../public/puzzles.txt', import.meta.url), out.join('\n') + '\n');
console.log(`${out.length} puzzles written, ${dropped} dropped`);
