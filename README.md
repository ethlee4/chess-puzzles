# Chess puzzles

A web app for solving chess puzzles with no connection. 27,778 Lichess puzzles are saved on the device the first time it opens.

## Use it on a flight

1. On wifi, open the site in Safari and add it to the home screen.
2. Open it **from the home screen icon** while still on wifi. The icon can have its own storage, separate from Safari's.
3. Wait for "Ready offline with 27,778 puzzles".
4. Turn on airplane mode, close the app and open it again to check.

Rating and history stay on that device.

## Develop

    npm install
    npm run dev
    npm run build          # type-check and build to dist/
    npm run check:puzzles  # replay every puzzle and confirm the moves are legal

Vercel detects Vite and needs no settings.

`public/puzzles.txt` has one puzzle per line: `id,fen,moves,rating,themes`. To swap in a different set, download the Lichess CSV from https://database.lichess.org/#puzzles, cut it down, and run `node scripts/build-puzzles.mjs file.csv`. The full database is far too large to preload.

## Credits

- Puzzles: [Lichess open database](https://database.lichess.org/#puzzles), CC0. This subset came from [chess-tutor-harness](https://github.com/UtsavMurarka/chess-tutor-harness).
- Board: [chessground](https://github.com/lichess-org/chessground), GPL-3.0-or-later. The built app includes it, so the app as a whole is distributed under the GPL (see `COPYING`). `LICENSE` (Apache-2.0) covers this repo's own code.
- Rules: [chess.js](https://github.com/jhlywa/chess.js), BSD-2-Clause.
- Pieces (and the icon): Colin M.L. Burnett, via chessground.
