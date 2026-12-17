// Small Markdown reader for content the site owner writes: headings, paragraphs, lists, quotes, tables,
// code, links, images, bold, italic. Raw HTML blocks pass through, so never feed it untrusted text.
import { esc } from './render.mjs';

function inline(s) {
  const held = [];
  const hold = (h) => `\u0001${held.push(h) - 1}\u0002`;
  s = s.replace(/`([^`]+)`/g, (_, c) => hold(`<code>${esc(c)}</code>`))
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, a, u) => hold(`<img src="${esc(u)}" alt="${esc(a)}" loading="lazy">`))
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => `${hold(`<a href="${esc(u)}">`)}${t}${hold('</a>')}`)
    .replace(/<\/?[a-z][^>]*>/gi, (t) => hold(t))
    .replace(/&(?!#?\w+;)/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*(?!\s)(.+?)\*/g, '$1<em>$2</em>');
  return s.replace(/\u0001(\d+)\u0002/g, (_, i) => held[i]);
}

export const slugify = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

export function markdown(src) {
  const lines = String(src).replace(/\r/g, '').split('\n');
  const out = [];
  const row = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));
  const special = /^(#{1,6} |[-*] |\d+\. |> |```|\||<[a-z/!])/i;
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    let m;
    if (!l.trim()) {
      i++;
    } else if (l.startsWith('```')) {
      const code = [];
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) code.push(lines[i]);
      i++;
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
    } else if ((m = /^(#{1,6}) (.+)/.exec(l))) {
      out.push(`<h${m[1].length} id="${esc(slugify(m[2]))}">${inline(m[2])}</h${m[1].length}>`);
      i++;
    } else if (/^<[a-z/!]/i.test(l)) {
      const html = [];
      for (; i < lines.length && lines[i].trim(); i++) html.push(lines[i]);
      out.push(html.join('\n'));
    } else if (/^([-*]|\d+\.) /.test(l)) {
      const tag = /^\d/.test(l) ? 'ol' : 'ul';
      const li = [];
      for (; i < lines.length && /^([-*]|\d+\.) /.test(lines[i]); i++) li.push(`<li>${inline(lines[i].replace(/^([-*]|\d+\.) /, ''))}</li>`);
      out.push(`<${tag}>${li.join('')}</${tag}>`);
    } else if (/^> ?/.test(l)) {
      const q = [];
      for (; i < lines.length && lines[i].startsWith('>'); i++) q.push(lines[i].replace(/^> ?/, ''));
      out.push(`<blockquote>${markdown(q.join('\n'))}</blockquote>`);
    } else if (l.startsWith('|') && /^\|[\s:|-]+$/.test(lines[i + 1] ?? '')) {
      const head = row(l);
      const body = [];
      for (i += 2; i < lines.length && lines[i].startsWith('|'); i++) body.push(row(lines[i]));
      out.push(`<div class="tablewrap"><table><thead><tr>${head.map((c) => `<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    } else {
      const p = [l];
      for (i++; i < lines.length && lines[i].trim() && !special.test(lines[i]); i++) p.push(lines[i]);
      out.push(`<p>${inline(p.join(' '))}</p>`);
    }
  }
  return out.join('\n');
}
