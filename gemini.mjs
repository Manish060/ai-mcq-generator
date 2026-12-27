// Google Gemini's free models. Each has its own free limit, so when one is used up the next is tried.
const MODELS = 'gemini-3.8-flash,gemini-3.6-flash,gemini-4-hydrogen,gemini-helium,gemini-3.5-flash-lite,gemini-3.1-flash-lite';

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

export function makeGemini({ key, models, base }) {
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

  async function ask(content, line, signal) {
    const parts = typeof content === 'string' ? [{ text: content }]
      : content.map((c) => (c.type === 'image' ? { inlineData: { mimeType: c.source.media_type, data: c.source.data } } : { text: c.text }));
    const body = JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { maxOutputTokens: 60000 } });
    let busy = false;
    for (const model of list) {
      const r = rest.get(model);
      if (r && r.until > Date.now()) { busy ||= !r.daily; continue; }
      const res = await fetch(`${root}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, { method: 'POST', signal, headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body });
      if (!res.ok) {
        const why = (await res.text()).slice(0, 4000);
        if (res.status === 401 || res.status === 403 || /API_KEY_INVALID|API key not valid/i.test(why)) throw new GeminiError('not_set_up', why.slice(0, 300));
        console.error(new Date().toISOString(), model, res.status, why.replace(/\s+/g, ' ').slice(0, 300));
        if (res.status === 429) {
          const daily = /PerDay|per day|limit: 0\b/i.test(why), wait = Number(why.match(/"retryDelay":\s*"([\d.]+)s"/)?.[1]) || 60;
          rest.set(model, { daily, until: Date.now() + (daily ? untilReset() : wait * 1000) }); busy ||= !daily;
        } else if (res.status === 404) rest.set(model, { daily: true, until: Date.now() + 86_400_000 });
        else if (res.status >= 500) busy = true;
        else throw new GeminiError('upstream_error', `${res.status} ${why.slice(0, 300)}`);
        continue;
      }
      let any = false, end = '', blocked = false;
      for await (const e of events(res.body)) {
        if (e.error) throw new GeminiError('upstream_error', JSON.stringify(e.error).slice(0, 300));
        if (e.promptFeedback?.blockReason) blocked = true;
        const c = e.candidates?.[0];
        for (const p of c?.content?.parts ?? []) if (p.text && !p.thought) { any = true; line({ t: p.text }); }
        if (c?.finishReason) end = c.finishReason;
      }
      if (any) return line({ done: 1, truncated: end !== 'STOP' });
      if (blocked || /SAFETY|PROHIBITED|BLOCKLIST|SPII|RECITATION/.test(end)) return line({ error: 'refused' });
      throw new GeminiError('upstream_error', `no text, ${end || 'no finish reason'}`);
    }
    throw new GeminiError(busy ? 'rate_limited' : 'day_limit');
  }
  return { ask, models: list };
}
