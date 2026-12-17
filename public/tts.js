const MAX_TOTAL = 400;
const MAX_PART = 200; // Groq accepts 200 characters at a time; longer text is sent in parts and joined
const T = {
  en: {
    left: (n) => `${n} characters left`, over: (n) => `${n} characters too many`,
    working: (i, n) => (n > 1 ? `Recording part ${i} of ${n}…` : 'Recording…'), ready: (v) => `Read by ${v}.`,
    switched: { en: 'Switched to the English voices.', ar: 'Switched to the Arabic voices.' },
    empty: 'Write or paste some text first.',
    slow_down: (s) => `Too many recordings at once. Try again in ${s} seconds.`,
    day_limit: 'The free recordings in this language are used up for now. Try again in a few hours. The voice samples still play.',
    network: 'Could not reach the voice service. Check your connection and try again.',
    other: 'The voice service did not answer properly. Try again in a moment.',
    offline: 'Recording is not connected yet. You can still play the voice samples.',
    play: (v) => `Hear ${v}`, stop: (v) => `Stop ${v}`,
  },
  ar: {
    left: (n) => `الأحرف المتبقية: ${n}`, over: (n) => `الأحرف الزائدة عن الحد: ${n}`,
    working: (i, n) => (n > 1 ? `جارٍ تسجيل الجزء ${i} من ${n}…` : 'جارٍ التسجيل…'), ready: (v) => `بصوت ${v}.`,
    switched: { en: 'تم التبديل إلى الأصوات الإنجليزية.', ar: 'تم التبديل إلى الأصوات العربية.' },
    empty: 'اكتب نصًا أو الصقه أولًا.',
    slow_down: (s) => `طلبات كثيرة في وقت واحد. حاول مجددًا بعد ${s} ثانية.`,
    day_limit: 'انتهت التسجيلات المجانية لهذه اللغة حاليًا. حاول بعد بضع ساعات. ما زالت عينات الأصوات تعمل.',
    network: 'تعذّر الوصول إلى خدمة الصوت. تحقق من اتصالك وحاول مجددًا.',
    other: 'لم تستجب خدمة الصوت كما ينبغي. حاول مجددًا بعد قليل.',
    offline: 'التسجيل غير موصول بعد. يمكنك الاستماع إلى عينات الأصوات.',
    play: (v) => `استمع إلى ${v}`, stop: (v) => `أوقف ${v}`,
  },
}[document.documentElement.lang];

const $ = (s) => document.querySelector(s);
const form = $('#studio');
const api = form.dataset.api;
const text = $('#text'), count = $('#count'), status = $('#status'), button = $('#record');
const take = $('#take'), audio = $('#audio'), download = $('#download'), marked = $('#marked');
const directions = $('#directions');
const lang = () => form.elements.lang.value;
const chosen = () => $(`input[name="voice-${lang()}"]:checked`);
const say = (msg, bad = false) => { status.textContent = msg; status.classList.toggle('bad', bad); };

// ---------- script ----------
function showLang() {
  for (const g of document.querySelectorAll('.cast')) g.hidden = g.dataset.lang !== lang();
  directions.hidden = lang() !== 'en';
  stopSample();
}
function updateCount() {
  const left = MAX_TOTAL - text.value.trim().length;
  count.textContent = left < 0 ? T.over(-left) : T.left(left);
  count.classList.toggle('bad', left < 0);
}
text.addEventListener('input', () => {
  updateCount();
  const ar = /\p{Script=Arabic}/u.test(text.value), en = /[a-z]/i.test(text.value.replace(/\[[^\]]*\]/g, ''));
  if (ar !== en && lang() !== (ar ? 'ar' : 'en')) {
    form.elements.lang.value = ar ? 'ar' : 'en';
    showLang();
    say(T.switched[lang()]);
  }
});
for (const r of form.elements.lang) r.addEventListener('change', showLang);
directions.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  text.setRangeText(`${b.textContent} `, text.selectionStart, text.selectionStart, 'end');
  text.focus();
  updateCount();
});

// ---------- voice samples ----------
const sample = new Audio();
let sampleButton = null;
function stopSample() {
  sample.pause();
  if (sampleButton) {
    sampleButton.classList.remove('on');
    sampleButton.setAttribute('aria-label', T.play(sampleButton.dataset.name));
  }
  sampleButton = null;
}
sample.addEventListener('ended', stopSample);
for (const b of document.querySelectorAll('.hear')) {
  b.setAttribute('aria-label', T.play(b.dataset.name));
  b.addEventListener('click', () => {
    const again = sampleButton === b;
    stopSample();
    if (again) return;
    audio.pause();
    sampleButton = b;
    b.classList.add('on');
    b.setAttribute('aria-label', T.stop(b.dataset.name));
    sample.src = new URL(`samples/${b.dataset.voice}.mp3`, import.meta.url);
    sample.play().catch((err) => { if (err.name !== 'AbortError' && sampleButton === b) stopSample(); });
  });
}

// ---------- recording ----------
/** Cut at sentence ends where possible, then at commas or spaces, so no part is over the limit. */
function split(s) {
  const parts = [];
  let rest = s.replace(/\s+/g, ' ').trim();
  while (rest.length > MAX_PART) {
    const head = rest.slice(0, MAX_PART);
    const ends = [/^.*[.!?؟…](?=\s)/, /^.*[,،;؛:](?=\s)/, /^.*(?=\s)/].map((re) => re.exec(head)?.[0].length ?? 0);
    const at = ends.find((n) => n > 40) ?? MAX_PART;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}
/** Groq streams its WAV files without a real length, so find the samples here and write a correct header later. */
function readWav(buf) {
  const v = new DataView(buf);
  let rate = 24000;
  for (let i = 12; i + 8 <= buf.byteLength;) {
    const id = v.getUint32(i), size = v.getUint32(i + 4, true);
    if (id === 0x666d7420) rate = v.getUint32(i + 12, true); // "fmt "
    if (id === 0x64617461) { // "data"
      const len = Math.min(size, buf.byteLength - i - 8);
      if (len > 1) return { rate, pcm: new Uint8Array(buf, i + 8, len - (len % 2)) };
    }
    i += 8 + size + (size % 2);
  }
  throw new Error(T.other);
}
function joinWav(parts) {
  const { rate } = parts[0];
  const gap = new Uint8Array(Math.round(rate * 0.18) * 2);
  const pcm = parts.flatMap((p, i) => (i ? [gap, p.pcm] : [p.pcm]));
  const size = pcm.reduce((n, p) => n + p.length, 0);
  const v = new DataView(new ArrayBuffer(44)); // 16-bit mono
  for (const [o, x] of [[0, 0x52494646], [8, 0x57415645], [12, 0x666d7420], [36, 0x64617461]]) v.setUint32(o, x);
  for (const [o, x] of [[4, 36 + size], [16, 16], [24, rate], [28, rate * 2], [40, size]]) v.setUint32(o, x, true);
  for (const [o, x] of [[20, 1], [22, 1], [32, 2], [34, 16]]) v.setUint16(o, x, true);
  return new Blob([v, ...pcm], { type: 'audio/wav' });
}
async function record(part) {
  let res, wav;
  try {
    res = await fetch(`${api}/speech`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(part), signal: AbortSignal.timeout(60_000) });
    if (res.ok) wav = await res.arrayBuffer();
  } catch { throw new Error(T.network); }
  if (wav) return readWav(wav);
  const { error } = await res.json().catch(() => ({}));
  if (error === 'slow_down') throw new Error(T.slow_down(Math.ceil(Number(res.headers.get('retry-after')) || 60)));
  throw new Error(error === 'day_limit' ? T.day_limit : T.other);
}

let url = '';
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const script = text.value.trim();
  if (!script || script.length > MAX_TOTAL) {
    say(script ? T.over(script.length - MAX_TOTAL) : T.empty, true);
    text.focus();
    return;
  }
  if (!api) { say(T.offline, true); return; }
  stopSample();
  audio.pause();
  button.disabled = true;
  const job = { lang: lang(), voice: chosen().value }, { name } = chosen().dataset;
  try {
    const parts = split(script), done = [];
    for (const [i, p] of parts.entries()) {
      say(T.working(i + 1, parts.length));
      done.push(await record({ ...job, text: p }));
    }
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(joinWav(done));
    audio.src = url;
    download.href = url;
    download.download = `sawt-${job.voice}.wav`;
    showScript(script, job.lang);
    take.hidden = false;
    say(T.ready(name));
    take.scrollIntoView({ block: 'nearest' });
    audio.play().catch(() => { /* the browser wants a click first; the player is there */ });
  } catch (err) {
    say(err.message, true);
  } finally {
    button.disabled = false;
  }
});

// ---------- the marker follows the voice (estimated from word length, as Groq sends no timings) ----------
let words = [], total = 1;
function showScript(script, l) {
  marked.lang = l;
  marked.dir = l === 'ar' ? 'rtl' : 'ltr';
  let at = 0;
  words = script.replace(/\[[^\]]*\]/g, ' ').trim().split(/\s+/).filter(Boolean).map((w) => {
    const el = document.createElement('span');
    el.textContent = `${w} `;
    const start = at;
    at += w.length + 1 + (/[.!?؟…,،]$/.test(w) ? 4 : 0); // punctuation is a pause
    return { el, start };
  });
  total = at || 1;
  marked.replaceChildren(...words.map((w) => w.el));
}
function mark() {
  const pos = audio.duration ? (audio.currentTime / audio.duration) * total : 0;
  for (const w of words) w.el.classList.toggle('said', audio.currentTime > 0 && w.start <= pos);
  if (!audio.paused && !audio.ended) requestAnimationFrame(mark);
}
for (const ev of ['play', 'seeked', 'ended']) audio.addEventListener(ev, mark);
audio.addEventListener('play', stopSample);

showLang();
updateCount();
