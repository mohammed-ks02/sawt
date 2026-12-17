// Shared by the build (Node) and live pages (browser), so both produce the same markup. No Node imports.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Only web, mail, phone and site-relative addresses; anything else (javascript:, data:) becomes ''. */
export const safeUrl = (u) => (/^(https?:\/\/|mailto:|tel:|\/(?!\/)|#)/i.test(String(u ?? '')) ? String(u) : '');

export function fmtDate(value, lang, opts) {
  const d = new Date(value);
  if (Number.isNaN(+d)) return String(value ?? '');
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value); // a plain date is the same day everywhere
  const o = opts ?? { day: 'numeric', month: 'long', year: 'numeric', ...(dateOnly ? {} : { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }) };
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-u-nu-latn' : lang, { ...o, ...(dateOnly ? { timeZone: 'UTC' } : {}) }).format(d);
}

export function fieldsHtml(fields) {
  const list = Object.entries(fields ?? {}).filter(([, v]) => v !== '' && v != null);
  return list.length ? `<dl class="fields">${list.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : '';
}

// base = site prefix such as "/repo" (empty in the build, which adds it to every page at the end).
const at = (u, base) => (u.startsWith('/') ? base + u : u);

export function cardHtml(item, { lang, base = '', level = 3 }) {
  const href = at(safeUrl(item.href || item.url), base);
  const out = /^https?:/i.test(href);
  const img = at(safeUrl(item.image), base);
  const title = href ? `<a href="${esc(href)}"${out ? ' target="_blank" rel="noopener"' : ''}>${esc(item.title)}</a>` : esc(item.title);
  return `<article class="card" data-cat="${esc(item.category)}">
${img ? `<img src="${esc(img)}" alt="${esc(item.imageAlt)}" loading="lazy" decoding="async">` : ''}
<div class="card-body">
${item.category || item.date ? `<p class="card-meta">${item.category ? `<span class="tag">${esc(item.category)}</span>` : ''}${item.date ? `<time datetime="${esc(item.date)}">${esc(fmtDate(item.date, lang))}</time>` : ''}</p>` : ''}
<h${level}>${title}</h${level}>
${item.description ? `<p>${esc(item.description)}</p>` : ''}
${fieldsHtml(item.fields)}
</div></article>`;
}

export const cardsHtml = (items, ctx) => (items.length ? items.map((i) => cardHtml(i, ctx)).join('\n') : `<p class="empty">${esc(ctx.ui.empty)}</p>`);

/** Turn a source's item into plain text for one language. Values may be a string or { en: ..., ar: ... }. */
export function localise(item, lang, fallback) {
  const pick = (v) => (v && typeof v === 'object' ? v[lang] ?? v[fallback] ?? '' : v);
  const out = { ...item };
  for (const k of ['title', 'description', 'category', 'imageAlt', 'body']) out[k] = pick(item[k]);
  if (item.fields && typeof item.fields[lang] === 'object') out.fields = item.fields[lang];
  return out;
}
