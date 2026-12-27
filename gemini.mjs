// Google Gemini's free models. The bigger ones allow about 20 requests a day each and are often overloaded;
// the "lite" ones allow about 500 and answer quickly. They are tried in this order.
const MODELS = 'gemini-3.8-flash,gemini-3.5-flash-lite,gemini-3.6-flash,gemini-3.1-flash-lite,gemini-4-hydrogen,gemini-helium';

export class GeminiError extends Error { constructor(code, detail = '') { super(`${code} ${detail}`); this.name = 'GeminiError'; this.code = code; } }

// Google's daily limits start again at midnight Pacific time
export const untilReset = (now = new Date()) => {
  const [h, m] = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(now).filter((p) => p.type !== 'literal').map((p) => +p.value);
  return (24 * 60 - h * 60 - m) * 60_000;
};

// Forgive the usual copying slips: spaces, line breaks, quotes, or the name pasted in front
export const tidyKey = (k) => String(k).replace(/^\s*GEMINI_API_KEY\s*=/, '').replace(/[\s"'`\u200b-\u200d\ufeff]/g, '');

// Says what sort of value was given, for the owner's log. Shows at most the last 4 characters, as Google's own page does.
export const describeKey = (k) => /gen-lang-client/.test(k) ? 'a project ID, not a key'
  : /https?:|\.com\b/.test(k) ? 'a web address, not a key'
  : k.length < 30 ? `only ${k.length} characters, too short for a key`
  : `${k.length} characters, ending in ${k.slice(-4)}`;

export function makeGemini({ key, models, base, firstWait = 25_000, gapWait = 30_000, headStart = 7_000 }) {
  const list = (models || MODELS).split(',').map((m) => m.trim()).filter(Boolean);
  const root = base || 'https://generativelanguage.googleapis.com';
  const rest = new Map(); // model -> { until, daily }

  async function* events(body) {
    let buf = '';
    for await (const part of body.pipeThrough(new TextDecoderStream())) {
      const lines = (buf + part).split(/\r?\n/); buf = lines.pop();
      for (const l of lines) if (l.startsWith('data:')) yield JSON.parse(l.slice(5));
    }
    if (buf.startsWith('data:')) yield JSON.parse(buf.slice(5));
  }

  // A busy free model can hang for a minute or more, so give up on it and use the next one
  const within = (promise, ms) => { let t; return Promise.race([promise, new Promise((_, no) => { t = setTimeout(() => no(new GeminiError('stalled')), ms); })]).finally(() => clearTimeout(t)); };
  const REST_BUSY = 600_000;

  // One model's answer. emit() returns false once another model has started answering.
  // Resolves to 'answered', 'refused', 'busy' or 'used up'.
  async function attempt(model, body, emit, ctl) {
    let any = false, end = '', blocked = false;
    const start = Date.now(), log = (...a) => console.error(new Date().toISOString(), model, ...a);
    try {
      const res = await within(fetch(`${root}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body }), firstWait);
      if (!res.ok) {
        const why = (await within(res.text(), 5000)).slice(0, 4000);
        if (res.status === 401 || res.status === 403 || /API_KEY_INVALID|API key not valid/i.test(why)) throw new GeminiError('not_set_up', why.slice(0, 300));
        log(res.status, why.replace(/\s+/g, ' ').slice(0, 300));
        if (res.status === 429) {
          const daily = /PerDay|per day|limit: 0\b/i.test(why), wait = Number(why.match(/"retryDelay":\s*"([\d.]+)s"/)?.[1]) || 60;
          rest.set(model, { daily, until: Date.now() + (daily ? untilReset() : wait * 1000) });
          return daily ? 'used up' : 'busy';
        }
        if (res.status === 404) { rest.set(model, { daily: true, until: Date.now() + 86_400_000 }); return 'used up'; } // not offered to this key
        if (res.status >= 500) rest.set(model, { until: Date.now() + REST_BUSY });
        return 'busy';
      }
      const it = events(res.body);
      for (let first = true; ; first = false) {
        const { value: e, done } = await within(it.next(), first ? Math.max(1000, firstWait - (Date.now() - start)) : gapWait);
        if (done) break;
        if (e.error) throw new GeminiError('stalled', JSON.stringify(e.error).slice(0, 300));
        if (e.promptFeedback?.blockReason) blocked = true;
        const c = e.candidates?.[0];
        for (const p of c?.content?.parts ?? []) if (p.text) { // a thought is a sign of life, but is not shown
          if (!emit(p.thought ? '' : p.text)) return 'busy';
          if (!p.thought) any = true;
        }
        if (c?.finishReason) end = c.finishReason;
      }
    } catch (e) {
      if (e.code === 'not_set_up') throw e;
      if (ctl.signal.aborted) return 'busy'; // another model won, or the visitor pressed Stop
      log('gave up:', e.message);
      rest.set(model, { until: Date.now() + REST_BUSY });
      return any ? 'cut short' : 'busy';
    }
    if (any) return end === 'STOP' ? 'answered' : 'cut short';
    if (blocked || /SAFETY|PROHIBITED|BLOCKLIST|SPII|RECITATION/.test(end)) return 'refused';
    log('no text,', end || 'no finish reason');
    return 'busy';
  }

  // Ask the first model. If it shows no sign of life after a short head start, ask the next one too,
  // and use whichever starts first. level: how long the model thinks.
  async function ask(content, line, signal, level = 'LOW') {
    const parts = typeof content === 'string' ? [{ text: content }]
      : content.map((c) => (c.type === 'image' ? { inlineData: { mimeType: c.source.media_type, data: c.source.data } } : { text: c.text }));
    const body = JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { maxOutputTokens: 60000, thinkingConfig: { thinkingLevel: level, includeThoughts: true } } });
    const free = (m) => !(rest.get(m)?.until > Date.now()), queue = list.filter(free), running = new Map();
    let busy = list.some((m) => !free(m) && !rest.get(m).daily), winner = null;
    const stopAll = (but) => { for (const [m, r] of running) if (m !== but) r.ctl.abort(); };
    const onStop = () => stopAll();
    signal?.addEventListener('abort', onStop);
    try {
      while (!signal?.aborted && (queue.length || running.size)) {
        if (!winner && queue.length) {
          const model = queue.shift(), ctl = new AbortController();
          const emit = (t) => {
            winner ??= model;
            if (winner !== model) return false;
            stopAll(model);
            if (t) line({ t });
            return true;
          };
          running.set(model, { ctl, done: attempt(model, body, emit, ctl).then((how) => ({ model, how }), (error) => ({ model, error })) });
        }
        let t;
        const next = await Promise.race([...[...running.values()].map((r) => r.done), ...(!winner && queue.length ? [new Promise((r) => { t = setTimeout(r, headStart); })] : [])]);
        clearTimeout(t);
        if (!next) continue; // head start is over: bring in the next model
        running.delete(next.model);
        if (next.error) throw next.error;
        if (next.how === 'answered' || next.how === 'cut short') return line({ done: 1, truncated: next.how === 'cut short' });
        if (next.how === 'refused') return line({ error: 'refused' });
        if (next.how === 'busy') busy = true;
        if (winner === next.model) winner = null; // it only got as far as thinking
      }
      throw new GeminiError(busy ? 'rate_limited' : 'day_limit');
    } finally { signal?.removeEventListener('abort', onStop); stopAll(); }
  }
  return { ask, models: list };
}
