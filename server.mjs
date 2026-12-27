// Serves the page and asks the AI on the visitor's behalf, using the owner's key.
// With GEMINI_API_KEY it uses Google's free models. With ANTHROPIC_API_KEY it uses Claude, which is paid.
// The browser sends settings and study text, never a finished prompt, so this
// address cannot be used as a free general-purpose chatbot.
import http from 'node:http';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { createHash, timingSafeEqual } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { makeGemini, tidyKey, describeKey } from './gemini.mjs';
const Engine = createRequire(import.meta.url)('./engine.js');

const env = process.env;
const setting = (name, d) => { const n = Number(env[name] || d); if (!(n > 0)) throw new Error(`${name} must be a number above 0`); return n; };
const PORT = setting('PORT', 3000);
const DAILY_USD = setting('DAILY_USD', 3);              // Claude only: stop for the day once this much is spent
const FREE = !!env.GEMINI_API_KEY;
const VISITOR_CALLS = setting('VISITOR_CALLS', FREE ? 24 : 60); // AI requests per visitor per day; 10 questions take 2 or 3
const MODEL = env.MODEL || 'claude-opus-5-6';
const CODE = env.ACCESS_CODE || '';                     // optional: only people with this code can create questions
const HOLD = 0.4;                                       // set aside per call until its real cost is known
const MAX_RUNNING = 6;
// US dollars per million tokens: input, output. Rounded up, so the limit errs on the safe side
const PRICE = /haiku/.test(MODEL) ? [0.5, 2.5] : /sonnet/.test(MODEL) ? [3, 15] : /fable|mythos/.test(MODEL) ? [10, 50] : [5, 25];

const client = !FREE && (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN) ? new Anthropic({ maxRetries: 2 }) : null;
const gemini = FREE ? makeGemini({ key: tidyKey(env.GEMINI_API_KEY), models: env.GEMINI_MODELS, base: env.GEMINI_BASE_URL, firstWait: Number(env.GEMINI_WAIT_MS) || undefined, headStart: Number(env.GEMINI_HEAD_START_MS) || undefined }) : null;
const hasKey = !!(client || gemini);

// ---------- Limits. Kept in memory, so a restart clears them: also set a monthly limit in the Claude Console. ----------
let day = '', spent = 0, running = 0, visitors = new Map();
const today = () => { const d = new Date().toISOString().slice(0, 10); if (d !== day) { day = d; spent = 0; visitors = new Map(); } };
// The forwarded address can be faked, so it only shares capacity fairly. DAILY_USD is the real ceiling.
const visitor = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim().slice(0, 60) || req.socket.remoteAddress;
const hash = (s) => createHash('sha256').update(String(s)).digest();
const codeOk = (req) => !CODE || timingSafeEqual(hash(req.headers['x-access-code'] || ''), hash(encodeURIComponent(CODE)));
const wrongCodes = new Map();

class Stop extends Error { constructor(code, status) { super(code); this.code = code; this.status = status; } }

// ---------- Turning a request into a prompt ----------
const oneOf = (v, list) => { if (!list.includes(v)) throw new Stop('invalid_request', 400); return v; };
const text = (v, max) => { if (typeof v !== 'string' || Buffer.byteLength(v) > max) throw new Stop('prompt_too_large', 400); return v; };
const MATERIAL = 200_000;

function prompt(b) {
  if (b?.kind === 'write') {
    const c = b.cfg ?? {};
    oneOf(c.exam, Object.keys(Engine.EXAMS)); oneOf(c.paper, ['p1', 'p2']);
    if (!Array.isArray(c.types) || !c.types.length || !Array.isArray(c.avoid)) throw new Stop('invalid_request', 400);
    return Engine.writePrompt({
      exam: c.exam, paper: c.paper, count: oneOf(c.count, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
      types: [...new Set(c.types)].map((t) => oneOf(t, Object.keys(Engine.TYPES))),
      level: oneOf(c.level, ['mixed', 'moderate', 'hard']), language: oneOf(c.language, ['en', 'hi']), options: oneOf(c.options, [4, 5]),
      subject: oneOf(c.subject, ['', ...Engine.EXAMS[c.exam][c.paper].subjects]), focus: text(c.focus, 2000),
      avoid: c.avoid.slice(-60).map((s) => String(s).slice(0, 140)), text: text(c.text, MATERIAL),
    });
  }
  if (b?.kind === 'check') {
    if (!Array.isArray(b.qs) || !b.qs.length || b.qs.length > 10) throw new Stop('invalid_request', 400);
    const s = (v) => String(v ?? ''), list = (v) => (Array.isArray(v) ? v.slice(0, 6).map(s) : []);
    const qs = b.qs.map((q) => ({ passage: s(q?.passage), stem: s(q?.stem), ask: s(q?.ask), lines: list(q?.lines), options: list(q?.options).slice(0, 5) }));
    text(JSON.stringify(qs), 80_000);
    return Engine.checkPrompt(qs, text(b.text, MATERIAL));
  }
  if (b?.kind === 'read') {
    if (!Array.isArray(b.images) || !b.images.length || b.images.length > 4) throw new Stop('invalid_request', 400);
    return [...b.images.map((data) => {
      if (typeof data !== 'string' || data.length > 2_500_000 || !/^[A-Za-z0-9+/]+=*$/.test(data)) throw new Stop('image_rejected', 400);
      return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } };
    }), { type: 'text', text: Engine.readPrompt(b.images.length) }];
  }
  throw new Stop('invalid_request', 400);
}

async function body(req) {
  const parts = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > 11_000_000) throw new Stop('prompt_too_large', 413); parts.push(c); }
  try { return JSON.parse(Buffer.concat(parts)); } catch { throw new Stop('invalid_request', 400); }
}

const reason = (e) => {
  if (e instanceof Stop || e?.name === 'GeminiError') return e.code;
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return 'not_set_up';
  if (e instanceof Anthropic.RateLimitError) return 'rate_limited';
  return 'upstream_error';
};

async function askClaude(content, line, signal) {
  const stream = client.beta.messages.stream({
    model: MODEL, max_tokens: 32000, output_config: { effort: 'medium' },
    // If a safety filter wrongly stops a request, the API retries it on another model.
    ...(/haiku/.test(MODEL) ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
    messages: [{ role: 'user', content }],
  }, { signal });
  stream.on('text', (t) => line({ t }));
  let cost = HOLD; // a cancelled call still costs something, so count the held amount
  try {
    const m = await stream.finalMessage(), u = m.usage;
    cost = ((u.input_tokens + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0)) * PRICE[0] + u.output_tokens * PRICE[1]) / 1e6;
    line(m.stop_reason === 'refusal' ? { error: 'refused' } : { done: 1, truncated: m.stop_reason === 'max_tokens' });
  } catch (e) {
    if (e instanceof Anthropic.APIError && e.status >= 400) cost = 0; // turned away before any work was done
    throw e;
  } finally { spent += cost; }
}

// The answer goes back as one JSON object per line: {t} new text, {ping} still working, then {done} or {error}.
async function ask(req, res) {
  let sent = false, held = 0;
  try {
    if (!hasKey) throw new Stop('not_set_up', 503);
    if (!/^application\/json/.test(req.headers['content-type'] || '')) throw new Stop('invalid_request', 415);
    const who = visitor(req); today();
    if (!codeOk(req)) {
      const n = (wrongCodes.get(who) || 0) + 1; wrongCodes.set(who, n); setTimeout(() => wrongCodes.delete(who), 600_000).unref();
      throw new Stop(n > 20 ? 'rate_limited' : 'bad_code', 403);
    }
    if ((visitors.get(who) || 0) >= VISITOR_CALLS) throw new Stop('visitor_limit', 429);
    if (client && spent + (running + 1) * HOLD > DAILY_USD) throw new Stop(running ? 'rate_limited' : 'day_limit', 429);
    if (running >= MAX_RUNNING) throw new Stop('rate_limited', 429);
    held = 1; running++; visitors.set(who, (visitors.get(who) || 0) + 1);

    const b = await body(req), content = prompt(b);
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    sent = true;
    const line = (o) => { if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(o) + '\n'); };
    line({ ping: 1 });
    const beat = setInterval(() => line({ ping: 1 }), 10_000), ctl = new AbortController();
    res.on('close', () => { if (!res.writableEnded) ctl.abort(); });
    try { await (gemini ? gemini.ask(content, line, ctl.signal, b.kind === 'check' ? 'MEDIUM' : 'LOW') : askClaude(content, line, ctl.signal)); }
    finally { clearInterval(beat); }
    res.end();
  } catch (e) {
    const error = reason(e);
    if (!(e instanceof Stop) && !(e instanceof Anthropic.APIUserAbortError) && e?.name !== 'AbortError') console.error(new Date().toISOString(), error, e?.status ?? '', e?.message ?? e);
    if (sent) res.end(JSON.stringify({ error }) + '\n');
    else res.writeHead(e.status >= 400 && e instanceof Stop ? e.status : 502, { 'content-type': 'application/json' }).end(JSON.stringify({ error }));
  } finally { if (held) running--; }
}

const FILES = { '/': 'index.html', '/index.html': 'index.html', '/styles.css': 'styles.css', '/engine.js': 'engine.js', '/sample-notes.js': 'sample-notes.js', '/files.js': 'files.js', '/ai.js': 'ai.js', '/app.js': 'app.js' };
const MIME = { html: 'text/html', css: 'text/css', js: 'text/javascript' };
const HEAD = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; script-src 'self' https://cdnjs.cloudflare.com; worker-src 'self' blob: https://cdnjs.cloudflare.com; connect-src 'self' https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

http.createServer((req, res) => {
  for (const [k, v] of Object.entries(HEAD)) res.setHeader(k, v);
  const path = req.url.split('?')[0];
  if (path === '/api/ask' && req.method === 'POST') return ask(req, res);
  if (path === '/api/status') return res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ app: 'mcq', ready: hasKey, code: !!CODE, free: FREE }));
  const f = Object.hasOwn(FILES, path) && FILES[path];
  if (!f || !['GET', 'HEAD'].includes(req.method)) return res.writeHead(404).end('Not found');
  res.writeHead(200, { 'content-type': `${MIME[f.split('.').pop()]}; charset=utf-8`, 'cache-control': 'no-cache' });
  res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(new URL(f, import.meta.url)));
}).listen(PORT, () => {
  console.log(`AI MCQ Generator is running at http://localhost:${PORT}`);
  console.log(!hasKey ? 'No API key yet. Add GEMINI_API_KEY to the .env file and start again.' : `${gemini ? `Gemini, free models: ${gemini.models.join(', ')}. GEMINI_API_KEY is ${describeKey(tidyKey(env.GEMINI_API_KEY))}` : `Claude, ${MODEL}, up to $${DAILY_USD} a day`}${CODE ? '. Access code on' : ''}`);
});
