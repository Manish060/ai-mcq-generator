// Runs the real server against a stand-in for Google's free models.
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { untilReset, tidyKey, describeKey } from './gemini.mjs';
assert.equal(untilReset(new Date('2026-12-27T07:30:00Z')), 30 * 60_000);
assert.equal(tidyKey(' GEMINI_API_KEY="abc\n" '), 'abc');
assert.match(describeKey('gen-lang-client-0123456789'), /project ID/); assert.match(describeKey('aistudio.google.com/apikey'), /web address/);
assert.equal(describeKey('x'.repeat(35) + 'wxyz'), '39 characters, ending in wxyz'); assert.doesNotMatch(describeKey('hunter2'), /hunter/);
const calls = []; let plan = {}, hungClosed = 0;
const api = http.createServer(async (q, r) => {
  let b = ''; for await (const c of q) b += c; const model = q.url.match(/models\/([^:]+):/)[1]; calls.push({ model, key: q.headers['x-goog-api-key'], body: JSON.parse(b) });
  const p = plan[model] || 'ok', bad = (s, o) => r.writeHead(s, { 'content-type': 'application/json' }).end(JSON.stringify({ error: o }));
  if (p === 'day') return bad(429, { status: 'RESOURCE_EXHAUSTED', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] });
  if (p === 'minute') return bad(429, { status: 'RESOURCE_EXHAUSTED', details: [{ retryDelay: '1s' }] });
  if (p === 'busy') return bad(503, { status: 'UNAVAILABLE' }); if (p === 'hang') { r.on('close', () => { hungClosed++; }); return; }
  if (p === 'gone') return bad(404, {}); if (p === 'key') return bad(400, { message: 'API key not valid.' });
  r.writeHead(200, { 'content-type': 'text/event-stream' });
  const ev = (o) => r.write(`data: ${JSON.stringify(o)}\r\n\r\n`);
  if (p === 'block') ev({ promptFeedback: { blockReason: 'SAFETY' } });
  else { ev({ candidates: [{ content: { parts: [{ text: 'thinking', thought: true }, { text: '₹' }] } }] }); ev({ candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] }); }
  r.end();
}).listen(0);
await new Promise((r) => setTimeout(r, 50));
const start = () => spawn('node', ['server.mjs'], { cwd: import.meta.dirname, stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: process.env.PATH, PORT: 4711, GEMINI_API_KEY: 'g-key', GEMINI_MODELS: 'a,b,c', GEMINI_WAIT_MS: 800, GEMINI_HEAD_START_MS: 150, GEMINI_BASE_URL: `http://127.0.0.1:${api.address().port}` } });
let p = start(); const up = () => new Promise((ok) => p.stdout.once('data', ok));
try {
  await up();
  const cfg = { exam: 'sebi', paper: 'p2', count: 5, types: ['concept'], level: 'mixed', language: 'en', options: 4, subject: '', focus: '', avoid: [], text: 'notes' };
  const post = async (b = { kind: 'write', cfg }) => { const l = (await (await fetch('http://127.0.0.1:4711/api/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).text()).trim().split('\n').map(JSON.parse); return { text: l.map((x) => x.t || '').join(''), end: l.at(-1) }; };
  const used = () => calls.splice(0).map((c) => c.model).join('');
  let r = await post(); assert.equal(r.text, '₹ok'); assert.equal(r.end.done, 1); assert.equal(calls[0].key, 'g-key'); assert.equal(used(), 'a');
  await post({ kind: 'read', images: ['aGk='] }); assert.equal(calls[0].body.contents[0].parts[0].inlineData.mimeType, 'image/jpeg'); used();
  plan = { a: 'block' }; assert.equal((await post()).end.error, 'refused'); used();
  plan = { a: 'key' }; assert.equal((await post()).end.error, 'not_set_up'); used();
  // Overloaded and hanging models are skipped, then rested
  plan = { a: 'hang', b: 'busy' }; let t = Date.now(); assert.equal((await post()).text, '₹ok'); assert.ok(Date.now() - t < 700); assert.equal(used(), 'abc');
  await new Promise((s) => setTimeout(s, 100)); assert.equal(hungClosed, 1); // the slow one is cancelled once another answers
  plan = {}; assert.equal((await post()).text, '₹ok'); used();
  assert.equal((await post()).end.done, 1); used(); p.kill(); await new Promise((s) => setTimeout(s, 200)); p = start(); await up();
  plan = { a: 'day', b: 'gone' }; assert.equal((await post()).text, '₹ok'); assert.equal(used(), 'abc');
  await post(); assert.equal(used(), 'c'); // used-up models are not asked again
  plan = { c: 'minute' }; assert.equal((await post()).end.error, 'rate_limited'); used();
  await new Promise((s) => setTimeout(s, 1100));
  plan = { c: 'day' }; assert.equal((await post()).end.error, 'day_limit');
  assert.equal((await (await fetch('http://127.0.0.1:4711/api/status')).json()).free, true);
  console.log('Gemini checks passed');
} finally { p.kill(); api.close(); api.closeAllConnections(); }
