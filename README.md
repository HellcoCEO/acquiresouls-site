# acquiresouls.com

The website for **Souls & Acquisitions**, a Hell Co. management game.

- `pages/` holds each page's body; `build.py` wraps them in the shared head, header and footer and writes `public/`.
- `public/` is the site Cloudflare Pages serves (CSS, JS, fonts, images and the built pages). It is committed, so no build step is needed on Cloudflare.

## Edit and publish
1. Change a page in `pages/` (or `build.py` for the header and footer, `public/css/site.css` for the look).
2. Run `python3 build.py`.
3. Commit and push to `main`. Cloudflare Pages deploys it in about a minute.

## The challenge server
- `worker/index.js` serves `/api`; everything else comes straight from `public/`. `worker/server`, `worker/web` and `worker/data` are copies made by `hellco-godot/server/to_site.py`: change them in the game repository.
- `wrangler.jsonc` holds its settings (`CHALLENGES_OPEN`), database and nightly job. Details: `hellco-godot/server/README.md`.
- `pages/board.html` and `public/js/board.js`: the board page. The same script fills "This week" on the home page.

## Cloudflare Pages settings
- Framework preset: None
- Build command: (empty)
- Build output directory: `public`
- Custom domains: `acquiresouls.com`, `www.acquiresouls.com`

Fonts are open-licence (SIL OFL): Big Shoulders Stencil Display, Public Sans, Courier Prime, Caveat.
