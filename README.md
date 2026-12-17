# Sawt

A static website. No packages to install; building needs Node.js 20 or newer.

| To change | Edit |
| --- | --- |
| Text of a page | `content/LANGUAGE/PAGE.md` (or `.html`) |
| Add a page | A new file there; `nav: 3` in its settings puts it third in the menu |
| Add a post or entry | A new file in the collection's folder, or a new block in `data/*.json` |
| Name, colour, footer, collections | `site.config.json` |
| Look | `public/style.css` |
| Pictures | `public/images/`, used as `/images/name.jpg` |

Every page starts with a settings block:

```
---
title: About us
description: One sentence for Google and link previews.
nav: 2
---
```

Links inside the site start with `/`, such as `/about/`. `draft: true` hides a page.

Build: `node scripts/build.mjs` writes `dist/`. Pushing to `main` publishes the site.

## The voice API

`worker/` is a small Cloudflare Worker that keeps the Groq key secret. GitHub Pages cannot: everything in it is public. From the `worker` folder:

1. `npx wrangler login`
2. `npx wrangler deploy` prints the address. Put it in `apiUrl` in `site.config.json`.
3. `npx wrangler secret put GROQ_API_KEY`, then paste the key when asked.

To change the key, repeat step 3. To see errors, run `npx wrangler tail`. The voice lists are in `worker/index.js` and `content/*/index.html`; samples are in `public/samples/`.
