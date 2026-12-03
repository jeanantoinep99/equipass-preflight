# Design files

Copied unchanged from the **Equipass design system** artifact (claude.ai, "Equipass", built 27 Oct 2026):

- `tokens.json` — the tokens. `npm run tokens` turns it into `src/generated/tokens.css` (CSS variables, light and dark).
- `bundle.css` — the `eq-*` component classes. The Google Fonts `@import` line is removed: Geist and Geist Mono
  are bundled from `@fontsource` so the page makes **no network request** after it loads.
- `equipass-logotype-deepblue.svg`, `equipass-logomark-deepblue.svg` — official logo files.

When the design system changes, copy the new files here and rebuild.
