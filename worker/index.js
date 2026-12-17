// Stands between the public page and Groq, so the Groq key never reaches a browser.
// POST /speech { lang, voice, text } -> audio/wav. Errors are { error: CODE }.
const MODELS = {
  en: { model: 'canopylabs/orpheus-v1-english', voices: ['autumn', 'diana', 'hannah', 'austin', 'daniel', 'troy'] },
  ar: { model: 'canopylabs/orpheus-arabic-saudi', voices: ['abdullah', 'fahad', 'sultan', 'aisha', 'lulwa', 'noura'] },
};
const MAX = 200; // Groq's limit for one request

export default {
  async fetch(req, env) {
    const origin = req.headers.get('origin') ?? '';
    const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean).includes(origin);
    const cors = allowed ? { 'access-control-allow-origin': origin, 'access-control-expose-headers': 'retry-after', vary: 'origin' } : { vary: 'origin' };
    const fail = (status, error, extra = {}) => Response.json({ error }, { status, headers: { ...cors, ...extra } });

    const { pathname } = new URL(req.url);
    if (pathname === '/health') return Response.json({ ok: true, key: Boolean(env.GROQ_API_KEY) });
    if (pathname !== '/speech') return fail(404, 'not_found');
    if (!allowed) return fail(403, 'origin');
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' } });
    if (req.method !== 'POST') return fail(405, 'method');

    const body = await req.json().catch(() => null);
    const set = Object.hasOwn(MODELS, body?.lang) ? MODELS[body.lang] : null;
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!set || !set.voices.includes(body.voice) || !text) return fail(400, 'bad_request');
    if (text.length > MAX) return fail(400, 'too_long');

    const { success } = await env.LIMITER.limit({ key: req.headers.get('cf-connecting-ip') ?? 'unknown' });
    if (!success) return fail(429, 'slow_down', { 'retry-after': '60' });

    let res;
    try {
      res = await fetch('https://api.groq.com/openai/v1/audio/speech', {
        method: 'POST',
        headers: { authorization: `Bearer ${env.GROQ_API_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model: set.model, voice: body.voice, input: text, response_format: 'wav' }),
        signal: AbortSignal.timeout(45_000),
      });
    } catch (err) {
      console.error('groq unreachable', err.message);
      return fail(502, 'upstream');
    }
    if (res.status === 429) {
      const wait = res.headers.get('retry-after') ?? '60';
      return fail(429, Number(wait) > 120 ? 'day_limit' : 'slow_down', { 'retry-after': wait });
    }
    if (!res.ok) {
      console.error('groq', res.status, (await res.text()).slice(0, 300)); // seen with: npx wrangler tail
      return fail(502, 'upstream');
    }
    return new Response(res.body, { headers: { ...cors, 'content-type': 'audio/wav', 'cache-control': 'no-store' } });
  },
};
