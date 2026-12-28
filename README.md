# Golf

A phone app for tracking golf shots at Nanaimo Golf Club: how far each club goes, putts, OB, mulligans and wind. Open it in Safari and add it to your Home Screen.

All rounds and positions stay on your phone. Setup > Save a backup file makes a copy.

- Plain HTML and JavaScript, no build step. GitHub Pages serves the main branch from the root.
- Bump `VERSION` in `sw.js` with every change, or phones keep the old copy.
- Tests: `node --test test/logic.test.mjs`
- `map.js` holds greens, bunkers and water from OpenStreetMap (© OpenStreetMap contributors, ODbL).
