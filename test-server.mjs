// Runs the real server against a stand-in for the Claude API. Costs nothing.
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
const sleep = (t) => new Promise((r) => setTimeout(r, t));
let seen = [], mode = 'ok', closed = 0;
const api = http.createServer(async (q, r) => {
  let b = ''; for await (const c of q) b += c; seen.push({ key: q.headers['x-api-key'] || q.headers.authorization, beta: q.headers['anthropic-beta'], ...JSON.parse(b) });
  if (mode === 'denied') return r.writeHead(401, { 'content-type': 'application/json' }).end('{"type":"error","error":{"type":"authentication_error","message":"bad"}}');
  r.on('close', () => { if (!r.writableEnded) closed++; });
  r.writeHead(200, { 'content-type': 'text/event-stream' });
  const ev = (type, o) => r.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`);
  ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, usage: { input_tokens: 1000, output_tokens: 1 } } });
  ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
  for (const t of ['{"a":"₹', '1"}\n', 'end']) { ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: t } }); await sleep(mode === 'slow' ? 400 : 5); }
  ev('content_block_stop', { index: 0 });
  ev('message_delta', { delta: { stop_reason: mode === 'refuse' ? 'refusal' : 'end_turn' }, usage: { output_tokens: mode === 'costly' ? 100000 : 50 } });
  ev('message_stop', {}); r.end();
}).listen(0);
await sleep(50);
const up = async (port, extra = {}) => {
  const p = spawn('node', ['server.mjs'], { cwd: import.meta.dirname, env: { PATH: process.env.PATH, PORT: port, ANTHROPIC_API_KEY: 'test-key', ANTHROPIC_BASE_URL: `http://127.0.0.1:${api.address().port}`, ...extra }, stdio: ['ignore', 'pipe', 'ignore'] });
  await new Promise((ok) => p.stdout.once('data', ok)); return p;
};
const cfg = { exam: 'sebi', paper: 'p2', count: 5, types: ['concept'], level: 'mixed', language: 'en', options: 4, subject: '', focus: '', avoid: [], text: 'notes' };
const post = (port, b, h = {}) => fetch(`http://127.0.0.1:${port}/api/ask`, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(b) });
const err = async (r) => JSON.parse((await r.text()).trim().split('\n').pop()).error;
const procs = [];
try {
  procs.push(await up(4701));
  let r = await post(4701, { kind: 'write', cfg }), lines = (await r.text()).trim().split('\n').map(JSON.parse);
  assert.equal(lines.map((l) => l.t || '').join(''), '{"a":"₹1"}\nend'); assert.ok(lines.at(-1).done);
  assert.match(seen[0].key, /test-key/); assert.equal(seen[0].model, 'claude-opus-5-6'); assert.equal(seen[0].fallbacks, 'default'); assert.match(seen[0].beta, /server-side-fallback/);
  // Only the app's own requests get through
  const n = seen.length;
  for (const b of [{ prompt: 'hi' }, { kind: 'write', cfg: { ...cfg, count: 500 } }, { kind: 'write', cfg: { ...cfg, types: ['x'] } }, { kind: 'write', cfg: { ...cfg, text: 'x'.repeat(300000) } }, { kind: 'check', qs: [], text: '' }, { kind: 'read', images: ['<x>'] }, null]) assert.equal((await post(4701, b)).status, 400);
  assert.equal(seen.length, n);
  // Private files are never served
  for (const f of ['server.mjs', '.env', 'package.json', '..%2f.env', '__proto__']) assert.equal((await fetch(`http://127.0.0.1:4701/${f}`)).status, 404);
  for (const f of ['', 'ai.js', 'app.js']) assert.equal((await fetch(`http://127.0.0.1:4701/${f}`)).status, 200);
  assert.equal(await err(await post(4701, { kind: 'check', qs: [{ stem: 's', options: ['a'] }], text: 't' })), undefined);
  r = await post(4701, { kind: 'read', images: ['aGk='] }); assert.equal(await err(r), undefined); assert.equal(seen.at(-1).messages[0].content[0].type, 'image');
  mode = 'refuse'; assert.equal(await err(await post(4701, { kind: 'write', cfg })), 'refused');
  mode = 'denied'; assert.equal(await err(await post(4701, { kind: 'write', cfg })), 'not_set_up');
  // Stopping in the browser stops the paid call
  mode = 'slow'; const c = new AbortController(); r = await fetch('http://127.0.0.1:4701/api/ask', { method: 'POST', signal: c.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'write', cfg }) });
  await sleep(200); const calls = seen.length, before = closed; c.abort(); await sleep(900); assert.equal(closed, before + 1); assert.equal(seen.length, calls);
  // Limits
  mode = 'costly'; procs.push(await up(4702, { DAILY_USD: '1' }));
  await (await post(4702, { kind: 'write', cfg })).text(); assert.equal(await err(await post(4702, { kind: 'write', cfg })), 'day_limit');
  mode = 'ok'; procs.push(await up(4703, { VISITOR_CALLS: '1', ACCESS_CODE: 'café 1' }));
  assert.equal(await err(await post(4703, { kind: 'write', cfg })), 'bad_code');
  const h = { 'x-access-code': encodeURIComponent('café 1') };
  assert.equal((await post(4703, { kind: 'write', cfg }, h)).status, 200); assert.equal(await err(await post(4703, { kind: 'write', cfg }, h)), 'visitor_limit');
  procs.push(await up(4704, { ANTHROPIC_API_KEY: '' })); assert.equal(await err(await post(4704, { kind: 'write', cfg })), 'not_set_up');
  console.log('Server checks passed');
} finally { procs.forEach((p) => p.kill()); api.close(); api.closeAllConnections(); }
