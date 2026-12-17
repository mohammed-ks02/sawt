// Builds content/ + site.config.json into dist/. No dependencies. See README.md for the file layout.
import { mkdir, writeFile, readFile, rm, readdir, cp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { esc, safeUrl, fmtDate, fieldsHtml, cardsHtml, localise } from '../src/render.mjs';
import { markdown, slugify } from '../src/markdown.mjs';
import { UI, RTL } from '../src/ui.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist');
const cfg = JSON.parse(await readFile(join(ROOT, 'site.config.json'), 'utf8'));
// Throwing, rather than process.exit(), lets open connections close; on Windows an abrupt exit crashes Node.
class BuildError extends Error {}
const die = (m) => { throw new BuildError(m); };
process.on('uncaughtException', (e) => { console.error(e instanceof BuildError ? `Build failed: ${e.message}` : e); process.exitCode = 1; });

// ---------- address: SITE_URL, then the config, then the GitHub Pages address of this repository ----------
function pagesUrl() {
  const [owner, repo] = (process.env.GITHUB_REPOSITORY || '').split('/');
  if (!owner) return '';
  const host = `${owner.toLowerCase()}.github.io`;
  return repo.toLowerCase() === host ? `https://${host}` : `https://${host}/${repo}`;
}
const SITE = (process.env.SITE_URL || cfg.url || pagesUrl() || 'http://localhost:4173').replace(/\/$/, '');
const BASE = new URL(`${SITE}/`).pathname.replace(/\/$/, '');
const API = (process.env.API_URL || cfg.apiUrl || '').replace(/\/$/, '');
if (process.env.GITHUB_ACTIONS && !API) die('no address for the voice API. Set apiUrl in site.config.json (see README.md).');
const NOW = new Date();
const VERSION = NOW.getTime().toString(36);
const LANGS = cfg.languages;
const MAIN = LANGS[0];
for (const l of LANGS) if (!UI[l]) die(`no interface words for "${l}"; add them to src/ui.mjs`);

const t = (v, lang) => (v && typeof v === 'object' ? v[lang] ?? v[MAIN] ?? '' : v ?? '');
const inLang = (lang, p) => (lang === MAIN ? p : `/${lang}${p}`);
const abs = (p) => SITE + p;
const isArticle = (def) => /Posting|Article/.test(def.schema ?? '');

// ---------- content ----------
async function contentFiles(dir) {
  const all = await readdir(dir, { recursive: true, withFileTypes: true });
  return all.filter((e) => e.isFile() && /\.(md|html)$/.test(e.name)).map((e) => join(e.parentPath ?? e.path, e.name)).sort();
}
function parse(raw, file) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!m) die(`${file} must start with a --- settings block`);
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    if (!line.trim()) continue;
    const i = line.indexOf(':');
    if (i < 1) die(`${file}: cannot read the settings line "${line}"`);
    const key = line.slice(0, i).trim();
    const v = line.slice(i + 1).trim();
    meta[key] = v;
    if (/^(["[{]|true$|false$|\d+$)/.test(v)) try { meta[key] = JSON.parse(v); } catch { /* keep the text */ }
  }
  if (!meta.title) die(`${file} needs a title`);
  return { meta, body: file.endsWith('.md') ? markdown(m[2]) : m[2] };
}

const routes = []; // { kind: page | list | item, lang, path (without language prefix), meta, body, col?, item? }
const cols = Object.entries(cfg.collections ?? {}).map(([name, def]) => ({ name, def, items: {} }));

for (const lang of LANGS) {
  const dir = join(ROOT, 'content', lang);
  if (!existsSync(dir)) die(`content/${lang}/ is missing`);
  for (const col of cols) col.items[lang] = [];
  for (const file of await contentFiles(dir)) {
    const rel = relative(dir, file).split(sep).join('/');
    const { meta, body } = parse(await readFile(file, 'utf8'), `content/${lang}/${rel}`);
    if (meta.draft === true) continue;
    const id = rel.replace(/\.(md|html)$/, '');
    const col = cols.find((c) => id.startsWith(`${c.name}/`));
    if (col) col.items[lang].push({ ...meta, body, slug: id.slice(col.name.length + 1).replaceAll('/', '-') });
    else routes.push({ kind: 'page', lang, path: id === 'index' ? '/' : `/${id.replace(/\/index$/, '')}/`, meta, body });
  }
  for (const col of cols) {
    const { def } = col;
    if (def.source) {
      const file = join(ROOT, def.source);
      try {
        const raw = def.source.endsWith('.json') ? JSON.parse(await readFile(file, 'utf8')) : await (await import(pathToFileURL(file))).load({ lang });
        if (!Array.isArray(raw)) throw new Error('it did not return a list');
        for (const r of raw) {
          const it = localise(r, lang, MAIN);
          it.slug = r.slug || slugify(t(r.title, MAIN));
          it.body = markdown(it.body ?? '');
          col.items[lang].push(it);
        }
      } catch (err) {
        // Publishing an empty list would say "nothing here". Stop instead; the last good version stays online.
        die(`could not load "${col.name}" from ${def.source}: ${err.message}`);
      }
    }
    const list = col.items[lang];
    if (def.sort === 'date') list.sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')));
    if (def.sort === 'title') list.sort((a, b) => a.title.localeCompare(b.title, lang));
    for (const it of list) {
      if (!it.title) die(`an item in "${col.name}" has no title`);
      if (def.pages === false) continue;
      if (!it.slug) die(`"${it.title}" in "${col.name}" needs a slug`);
      const path = `/${def.path}/${it.slug}/`;
      it.href = inLang(lang, path);
      routes.push({ kind: 'item', lang, path, meta: it, body: it.body, col, item: it });
    }
    if (!routes.some((r) => r.lang === lang && r.path === `/${def.path}/`)) {
      // An empty list stays out of the menu and out of Google until it has something in it.
      routes.push({ kind: 'list', lang, path: `/${def.path}/`, col, meta: { title: t(def.title, lang), description: t(def.description, lang), ...(list.length || def.live ? { nav: def.nav } : { noindex: true }) }, body: `<!-- collection:${col.name} tools -->` });
    }
  }
}
const byPath = new Map();
for (const r of routes) {
  const key = `${r.lang} ${r.path}`;
  if (byPath.has(key)) die(`two pages share the address ${inLang(r.lang, r.path)} ("${byPath.get(key).meta.title}" and "${r.meta.title}")`);
  byPath.set(key, r);
}
for (const l of LANGS) if (!byPath.has(`${l} /`)) die(`content/${l}/index.md or index.html is missing`);

// <!-- collection:NAME limit=3 tools --> inside any page shows that collection.
let usesLive = false;
function expand(html, lang) {
  return html.replace(/<!--\s*collection:([\w-]+)([^>]*?)-->/g, (_, name, opts) => {
    const col = cols.find((c) => c.name === name);
    if (!col) die(`unknown collection "${name}"`);
    const { def } = col;
    const ui = UI[lang];
    const limit = Number(/limit=(\d+)/.exec(opts)?.[1] ?? 0);
    const all = col.items[lang];
    const items = limit ? all.slice(0, limit) : all;
    const cats = [...new Set(items.map((i) => i.category).filter(Boolean))];
    const tools = /\btools\b/.test(opts) && items.length > 6;
    let live = '';
    if (def.live) {
      usesLive = true;
      live = JSON.stringify({ source: `${BASE}/assets/${def.source}`, api: API && `${API}/api/${name}`, every: def.live, lang, main: MAIN, limit, base: BASE, ui: { empty: ui.empty, live: ui.live, updated: ui.updated } });
    }
    return `<div class="collection"${live && ` data-live="${esc(live)}"`}>
${tools ? `<form class="tools" role="search" onsubmit="return false"><label class="sr" for="q-${esc(name)}">${ui.search}</label><input id="q-${esc(name)}" type="search" placeholder="${ui.search}">${cats.length > 1 ? `<select aria-label="${ui.all}"><option value="">${ui.all}</option>${cats.map((c) => `<option>${esc(c)}</option>`).join('')}</select>` : ''}<output aria-live="polite" data-label="${ui.count}"></output></form>` : ''}
${live && `<p class="status"><span class="dot"></span><span class="status-text">${ui.updated} ${esc(fmtDate(NOW.toISOString(), lang))}</span></p>`}
<div class="cards">${cardsHtml(items, { lang, ui })}</div>
<p class="empty no-match" hidden>${ui.none}</p>
${limit && all.length > limit ? `<p class="more"><a href="${inLang(lang, `/${def.path}/`)}">${ui.more}</a></p>` : ''}
</div>`;
  });
}

// ---------- structured data ----------
function jsonld(r, url) {
  const { lang } = r;
  const site = { '@type': 'WebSite', '@id': `${SITE}/#website`, url: `${SITE}/`, name: t(cfg.name, lang), inLanguage: LANGS };
  const g = [site];
  // cfg.organization holds only facts the owner supplied: @type, address, telephone, openingHours...
  const org = cfg.organization && { '@id': `${SITE}/#organization`, url: `${SITE}/`, name: t(cfg.name, lang), ...cfg.organization };
  if (org) g.push(org);
  if (r.kind === 'item' && r.col.def.schema) {
    const it = r.item;
    const e = { '@type': r.col.def.schema, [isArticle(r.col.def) ? 'headline' : 'name']: it.title, description: it.description || undefined, url, inLanguage: lang };
    if (safeUrl(it.image)) e.image = it.image.startsWith('/') ? abs(it.image) : it.image;
    if (isArticle(r.col.def)) Object.assign(e, { datePublished: it.date, dateModified: it.updated || it.date, author: it.author ? { '@type': 'Person', name: it.author } : org && { '@id': org['@id'] } });
    if (r.col.def.schema === 'Event') Object.assign(e, { startDate: it.date, endDate: it.endDate, location: it.location && { '@type': 'Place', name: it.location, address: it.address || it.location } });
    g.push(Object.assign(e, it.jsonld));
  } else {
    g.push({ '@type': r.kind === 'list' ? 'CollectionPage' : 'WebPage', url, name: r.meta.title, inLanguage: lang, isPartOf: { '@id': site['@id'] } });
  }
  if (r.path === '/') g.push({ '@type': 'WebApplication', '@id': `${url}#app`, url, name: t(cfg.name, lang), description: r.meta.description, applicationCategory: 'MultimediaApplication', operatingSystem: 'Any', browserRequirements: 'Requires JavaScript', isAccessibleForFree: true, inLanguage: lang, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' } });
  if (r.path !== '/') {
    const crumbs = [[UI[lang].home, '/'], ...(r.kind === 'item' ? [[t(r.col.def.title, lang), `/${r.col.def.path}/`]] : []), [r.meta.title, r.path]];
    g.push({ '@type': 'BreadcrumbList', itemListElement: crumbs.map(([name, p], i) => ({ '@type': 'ListItem', position: i + 1, name, item: abs(inLang(lang, p)) })) });
  }
  return { '@context': 'https://schema.org', '@graph': g };
}

// ---------- page shell ----------
function itemHtml(r) {
  const { item: it, lang, col } = r;
  const link = safeUrl(it.url);
  const meta = [it.category && `<span class="tag">${esc(it.category)}</span>`, it.date && `<time datetime="${esc(it.date)}">${esc(fmtDate(it.date, lang))}</time>`, it.author && `<span>${esc(it.author)}</span>`].filter(Boolean);
  return `<article class="prose">
<nav class="crumbs"><a href="${inLang(lang, `/${col.def.path}/`)}">${esc(t(col.def.title, lang))}</a></nav>
<h1>${esc(it.title)}</h1>
${meta.length ? `<p class="card-meta">${meta.join(' ')}</p>` : ''}
${it.description ? `<p class="standfirst">${esc(it.description)}</p>` : ''}
${safeUrl(it.image) ? `<img class="lead" src="${esc(it.image)}" alt="${esc(it.imageAlt)}">` : ''}
${fieldsHtml(it.fields)}
${expand(r.body, lang)}
${link ? `<p><a class="button" href="${esc(link)}"${/^http/i.test(link) ? ' target="_blank" rel="noopener"' : ''}>${UI[lang].visit}</a></p>` : ''}
</article>`;
}

function mainHtml(r) {
  if (r.kind === 'item') return itemHtml(r);
  const body = expand(r.body, r.lang);
  const h1 = /<h1[\s>]/.test(body) ? '' : `<h1>${esc(r.meta.title)}</h1>\n`;
  if (r.kind === 'list') return `${h1}${r.meta.description ? `<p class="standfirst">${esc(r.meta.description)}</p>` : ''}\n${body}`;
  return r.meta.layout === 'full' ? h1 + body : `${h1}<div class="prose">${body}</div>`;
}

function shell(r) {
  const { lang, meta } = r;
  const ui = UI[lang];
  const name = t(cfg.name, lang);
  const tagline = t(cfg.tagline, lang);
  const url = abs(inLang(lang, r.path));
  const alts = LANGS.filter((l) => byPath.has(`${l} ${r.path}`));
  const isHome = r.path === '/';
  const title = meta.seoTitle || (isHome ? [name, tagline].filter(Boolean).join(' – ') : `${meta.title} | ${name}`);
  const image = safeUrl(meta.image || cfg.image);
  const main = mainHtml(r);
  const nav = routes.filter((x) => x.lang === lang && x.kind !== 'item' && x.meta.nav).sort((a, b) => a.meta.nav - b.meta.nav);
  const langs = LANGS.filter((l) => l !== lang);
  const head = [
    `<title>${esc(title)}</title>`,
    meta.description && `<meta name="description" content="${esc(meta.description)}">`,
    meta.noindex === true ? '<meta name="robots" content="noindex, follow">' : `<link rel="canonical" href="${esc(url)}">`,
    ...(alts.length > 1 ? alts.map((l) => `<link rel="alternate" hreflang="${l}" href="${esc(abs(inLang(l, r.path)))}">`) : []),
    alts.length > 1 && alts.includes(MAIN) && `<link rel="alternate" hreflang="x-default" href="${esc(abs(r.path))}">`,
    (process.env.GOOGLE_SITE_VERIFICATION || cfg.googleSiteVerification) && `<meta name="google-site-verification" content="${esc(process.env.GOOGLE_SITE_VERIFICATION || cfg.googleSiteVerification)}">`,
    `<meta property="og:type" content="${r.kind === 'item' && isArticle(r.col.def) ? 'article' : 'website'}">`,
    `<meta property="og:site_name" content="${esc(name)}">`,
    `<meta property="og:title" content="${esc(meta.title)}">`,
    meta.description && `<meta property="og:description" content="${esc(meta.description)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    image && `<meta property="og:image" content="${esc(image.startsWith('/') ? abs(image) : image)}">`,
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">`,
    `<meta name="theme-color" content="${esc(cfg.color)}">`,
    '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
    `<link rel="stylesheet" href="/style.css?v=${VERSION}">`,
    `<script type="application/ld+json">${JSON.stringify(jsonld(r, url)).replace(/</g, '\\u003c')}</script>`,
  ].filter(Boolean).join('\n');
  const html = `<!doctype html>
<html lang="${lang}" dir="${RTL.has(lang) ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${head}
</head>
<body class="${isHome ? 'home' : r.kind}">
<a class="skip" href="#main">${ui.skip}</a>
<header class="site-header"><div class="wrap">
<a class="brand" href="${inLang(lang, '/')}">${cfg.icon ? `<span aria-hidden="true">${esc(cfg.icon)}</span> ` : ''}${esc(name)}</a>
${nav.length ? `<nav aria-label="${ui.menu}">${nav.map((n) => `<a href="${inLang(lang, n.path)}"${n.path === r.path ? ' aria-current="page"' : ''}>${esc(n.meta.navTitle || n.meta.title)}</a>`).join('')}</nav>` : ''}
${langs.length ? `<nav class="langs" aria-label="${ui.languages}">${langs.map((l) => `<a href="${inLang(l, alts.includes(l) ? r.path : '/')}" lang="${l}" hreflang="${l}">${esc(new Intl.DisplayNames([l], { type: 'language' }).of(l))}</a>`).join('')}</nav>` : ''}
</div></header>
<main id="main"${meta.layout === 'full' ? '' : ' class="wrap"'}>
${main}
</main>
<footer class="site-footer"><div class="wrap">
${t(cfg.footer, lang) ? `<p>${t(cfg.footer, lang)}</p>` : ''}
<p>© ${NOW.getUTCFullYear()} ${esc(name)}</p>
</div></footer>
${main.includes('class="collection"') ? `<script type="module" src="/app.js?v=${VERSION}"></script>` : ''}
</body>
</html>`;
  // Content is written with addresses from the site root; the /repo prefix is added here and nowhere else.
  return html.replace(/(\s(?:href|src|poster|action)=")\/(?!\/)/g, `$1${BASE}/`)
    .replaceAll('%API_URL%', esc(API)).replaceAll('%VERSION%', VERSION);
}

// ---------- write (everything is rendered first, so a failure leaves the old dist/ alone) ----------
const pages = routes.map((r) => [inLang(r.lang, r.path), shell(r)]);
pages.push(['/404.html', shell({ kind: 'page', lang: MAIN, path: '/404.html', meta: { title: UI[MAIN].notFound, noindex: true }, body: `<p><a href="/">${UI[MAIN].back}</a></p>` })]);

await rm(OUT, { recursive: true, force: true });
await cp(join(ROOT, 'public'), OUT, { recursive: true });
for (const [path, html] of pages) {
  const file = join(OUT, path.endsWith('/') ? `${path}index.html` : path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, html);
}
// A live page without an API runs src/ in the browser, so src/ must never contain a secret.
if (usesLive) await cp(join(ROOT, 'src'), join(OUT, 'assets', 'src'), { recursive: true });

// lastmod only where a real date exists: a date that changes on every build teaches Google to ignore it.
const lastmod = (r) => r.meta.updated || (r.kind === 'item' && isArticle(r.col.def) && r.meta.date);
await writeFile(join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${routes.filter((r) => r.meta.noindex !== true).map((r) => `<url><loc>${esc(encodeURI(abs(inLang(r.lang, r.path))))}</loc>${lastmod(r) ? `<lastmod>${esc(lastmod(r))}</lastmod>` : ''}</url>`).join('\n')}
</urlset>
`);
await writeFile(join(OUT, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${abs('/sitemap.xml')}\n`);
await writeFile(join(OUT, '.nojekyll'), '');
console.log(`Built ${routes.length} pages for ${SITE}/`);
