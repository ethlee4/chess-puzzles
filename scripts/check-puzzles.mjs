import { readFileSync } from 'node:fs';
import { replay } from './replay.mjs';

const rows = readFileSync(new URL('../public/puzzles.txt', import.meta.url), 'utf8').trim().split('\n');
const bad = rows.filter(r => { const [, fen, moves] = r.split(','); return !replay(fen, moves.split(' ')); });
console.log(`${rows.length} puzzles, ${bad.length} invalid`);
process.exit(bad.length ? 1 : 0);
