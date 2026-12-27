// How the page reaches the AI: through this site's own server, or, when the page
// is opened as a Claude artifact, through the visitor's Claude account.
const AI = (() => {
  const code = { get: () => { try { return localStorage.getItem('mcq-code') || ''; } catch { return ''; } }, set: (v) => { try { localStorage.setItem('mcq-code', v); } catch { /* asked again next time */ } } };

  async function call(payload, { signal, onText } = {}) {
    let text = '', res;
    try {
      res = await fetch('/api/ask', { method: 'POST', signal, headers: { 'content-type': 'application/json', 'x-access-code': encodeURIComponent(code.get()) }, body: JSON.stringify(payload) });
      if (!res.ok) throw { code: (await res.json().catch(() => ({}))).error || 'upstream_error' };
      const r = res.body.pipeThrough(new TextDecoderStream()).getReader(); let rest = '', end = null;
      for (;;) {
        const { value, done } = await r.read(); if (done) break;
        const lines = (rest + value).split('\n'); rest = lines.pop();
        for (const l of lines) {
          if (!l) continue; const o = JSON.parse(l);
          if (o.t) { text += o.t; onText?.({ text }); }
          if (o.error) throw { code: o.error, text };
          if (o.done) end = o;
        }
      }
      if (!end) throw { code: 'upstream_error', text };
      return { text, truncated: end.truncated };
    } catch (e) { throw signal?.aborted ? { code: 'cancelled', text } : e?.code && typeof e.code === 'string' ? e : { code: 'upstream_error', text }; }
  }

  const jpeg = async (blob) => {
    const img = await createImageBitmap(blob).catch(() => { throw { code: 'image_rejected' }; });
    const k = Math.min(1, 1568 / Math.max(img.width, img.height)), c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85).split(',')[1];
  };
  const parse = (t) => JSON.parse(t.slice(t.indexOf('['), t.lastIndexOf(']') + 1));

  async function connect() {
    const s = await fetch('/api/status').then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (s?.app === 'mcq') return !s.ready ? null : {
      needsCode: s.code, free: s.free, code, maxImages: 4,
      write: (cfg, o) => call({ kind: 'write', cfg }, o),
      check: async (qs, text, o) => parse((await call({ kind: 'check', qs, text }, o)).text),
      read: async (images) => call({ kind: 'read', images: await Promise.all(images.map(jpeg)) }),
    };
    const sample = await window.claude?.use('sample').catch(() => null);
    if (!sample) return null;
    const limits = await sample.limits().catch(() => null);
    return {
      maxImages: Math.min(4, limits?.images?.maxCount || 0),
      write: (cfg, o) => sample(Engine.writePrompt(cfg), { cache: false, ...o }),
      check: (qs, text, o) => sample.json(Engine.checkPrompt(qs, text), { cache: false, ...o }),
      read: (images) => sample(Engine.readPrompt(images.length), { images }),
    };
  }
  return { connect };
})();
