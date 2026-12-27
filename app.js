{
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const { EXAMS, TYPES, L } = Engine;
  const num = (n) => String(Math.round(n * 100) / 100);
  const many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const get = (k, d) => { try { return JSON.parse(localStorage.getItem('mcq-' + k)) ?? d; } catch { return d; } };
  const put = (k, v) => { try { localStorage.setItem('mcq-' + k, JSON.stringify(v)); return true; } catch { return false; } };
  let toastT;
  const toast = (m) => { $('toast').textContent = m; $('toast').hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { $('toast').hidden = true; }, 4500); };

  let mats = [], sets = get('sets', []), cur = get('cur', null), ai = null, downloads = null, busy = null, lastResult = null, filter = 'all';
  const saveSets = () => { if (!put('sets', sets)) toast('This browser has no room to save more tests. Delete some from Saved tests.'); };
  const saveCur = () => put('cur', cur);

  // ---------- Set-up form ----------
  $('exam').innerHTML = Object.entries(EXAMS).map(([k, e]) => `<label><input type="radio" name="exam" value="${k}"><i></i>${e.name}</label>`).join('');
  $('types').innerHTML = Object.entries(TYPES).map(([k, t]) => `<label><input type="checkbox" name="types" value="${k}"><i></i>${t[0]}</label>`).join('');
  const pick = (n) => document.querySelector(`input[name=${n}]:checked`)?.value;
  const setPick = (n, v) => { const e = document.querySelector(`input[name=${n}][value="${CSS.escape(String(v))}"]`); if (e) e.checked = true; };
  const FIELDS = ['subject', 'language', 'focus', 'marks', 'penalty', 'secs', 'options', 'paste'];

  function patternDefaults() {
    const p = EXAMS[pick('exam')][pick('paper')], was = $('subject').value;
    $('subject').innerHTML = '<option value="">Decide from the material</option>' + p.subjects.map((s) => `<option>${esc(s)}</option>`).join('');
    $('subject').value = p.subjects.includes(was) ? was : '';
    $('marks').value = p.marks; $('penalty').value = '0.25'; $('secs').value = Math.round((p.min * 60) / p.q);
  }
  function describe() {
    const pen = { 0: 'no penalty', 0.25: 'minus ¼ for a wrong answer', 0.3333333: 'minus ⅓ for a wrong answer' }[$('penalty').value];
    $('rules').textContent = `Marking and time: ${num(+$('marks').value)} marks each, ${pen}, ${mmss(+$('secs').value * +pick('count'))} minutes`;
  }
  function saveForm() {
    const f = { exam: pick('exam'), paper: pick('paper'), count: pick('count'), level: pick('level'), types: [...document.querySelectorAll('[name=types]:checked')].map((e) => e.value), check: $('check').checked };
    FIELDS.forEach((k) => { f[k] = $(k).value; });
    put('form', f); describe();
  }
  {
    const f = { exam: 'sebi', paper: 'p2', count: '10', level: 'mixed', types: Object.keys(TYPES), check: true, ...get('form', {}) };
    for (const k of ['exam', 'paper', 'count', 'level']) setPick(k, f[k]);
    f.types.forEach((t) => setPick('types', t)); $('check').checked = f.check;
    patternDefaults(); FIELDS.forEach((k) => { if (f[k] != null) $(k).value = f[k]; });
    describe();
  }
  $('setup').addEventListener('input', (e) => { if (e.target.name === 'exam' || e.target.name === 'paper') patternDefaults(); if (!e.target.closest('#mats') && e.target.id !== 'files') saveForm(); });

  // ---------- Material ----------
  function drawMats() {
    $('mats').innerHTML = mats.map((m) => {
      const s = Files.scans(m).length, words = m.pages.reduce((a, p) => a + (p.n >= m.from && p.n <= m.to ? p.t.split(/\s+/).filter(Boolean).length : 0), 0);
      let scan = '';
      if (s) scan = !ai?.maxImages ? `<p class="small">${m.image ? 'This picture' : many(s, 'scanned page')} cannot be read in this view. Use a file with selectable text.</p>`
        : !m.file ? '<p class="small">Some pages are scans. Add the file again to read them.</p>'
        : `<p class="small">${m.image ? 'The AI needs to read this picture first.' : `${many(s, 'page')} ${s === 1 ? 'is a scan' : 'are scans'} with no text yet.`}</p><button type="button" data-scan="${m.id}">${m.image ? 'Read picture' : `Read ${many(s, 'scanned page')}`}</button>`;
      return `<li><div class="line"><span class="name">${esc(m.name)}</span><span class="small">${words.toLocaleString('en-IN')} words</span><button type="button" class="text" data-del="${m.id}" aria-label="Remove ${esc(m.name)}">Remove</button></div>
        ${m.paged && m.pages.length > 1 ? `<div class="line small">Use ${m.unit}s <input type="number" id="from-${m.id}" data-from="${m.id}" aria-label="First ${m.unit}" min="1" max="${m.pages.length}" value="${m.from}"> to <input type="number" id="to-${m.id}" data-to="${m.id}" aria-label="Last ${m.unit}" min="1" max="${m.pages.length}" value="${m.to}"> of ${m.pages.length}</div>` : ''}${scan}</li>`;
    }).join('');
  }
  const keepMats = () => { drawMats(); Files.save(mats); };
  const formError = (t) => { $('form-error').textContent = t || ''; $('form-error').hidden = !t; };

  async function addFiles(list) {
    formError('');
    for (const f of [...list]) {
      const li = document.createElement('li'); $('mats').append(li);
      const say = (t) => { li.textContent = `${f.name}: ${t}`; };
      say('Reading');
      try { mats.push(await Files.read(f, say)); drawMats(); }
      catch (e) { drawMats(); formError(`${f.name}: ${e.message || 'This file could not be read.'}`); }
    }
    Files.save(mats);
  }
  $('files').onchange = (e) => { const l = [...e.target.files]; e.target.value = ''; addFiles(l); };
  for (const t of ['dragenter', 'dragover', 'dragleave', 'drop']) $('drop').addEventListener(t, (e) => {
    e.preventDefault(); $('drop').classList.toggle('over', t === 'dragenter' || t === 'dragover');
    if (t === 'drop') addFiles(e.dataTransfer.files);
  });
  $('sample').onclick = () => { $('paste').value = SAMPLE_NOTES; saveForm(); toast('Sample notes added'); };
  $('mats').addEventListener('change', (e) => {
    const id = e.target.dataset.from || e.target.dataset.to, m = mats.find((x) => x.id === id); if (!m) return;
    const v = Math.min(m.pages.length, Math.max(1, Math.round(+e.target.value) || 1));
    if (e.target.dataset.from) { m.from = v; m.to = Math.max(m.to, v); } else { m.to = v; m.from = Math.min(m.from, v); }
    keepMats();
  });
  $('mats').addEventListener('click', async (e) => {
    const { del, scan } = e.target.dataset;
    if (del) { mats = mats.filter((m) => m.id !== del); keepMats(); }
    if (!scan || !ai) return;
    const m = mats.find((x) => x.id === scan), todo = Files.scans(m), step = ai.maxImages, all = todo.length;
    document.querySelectorAll('[data-scan]').forEach((b) => { b.disabled = true; });
    formError('');
    try {
      for (let i = 0; i < all; i += step) {
        e.target.textContent = m.image ? 'Reading' : `Reading ${i + 1} of ${all}`;
        const part = todo.slice(i, i + step), images = await Files.pictures(m, part);
        const { text } = await ai.read(images);
        const secs = text.split(/^=== PAGE (\d+) ===\s*$/m);
        for (let k = 1; k < secs.length; k += 2) { const p = part[+secs[k] - 1]; if (p) { p.t = secs[k + 1].trim(); p.k = undefined; } }
        if (secs.length === 1 && part.length === 1) part[0].t = text.trim();
        part.forEach((p) => { p.seen = true; });
        Files.save(mats);
      }
      if (!todo.some((p) => p.t)) formError('No readable text was found. Try a sharper, straight-on photo.');
    } catch (x) { formError(errorText(x)); }
    drawMats();
  });

  // ---------- Creating questions ----------
  const OFFLINE = 'Creating questions is not available right now. Tests already saved in this browser still work.';
  function errorText(e) {
    return ({
      not_granted: 'Claude was not allowed for this page. Reload the page and choose Allow to create questions.',
      sampling_disabled: 'Claude is not available on this account.',
      rate_limited: e?.reason === 'usage_limit' ? 'You have reached your Claude usage limit. Try again after it resets.' : 'Too many requests at once. Wait a minute and try again.',
      day_limit: 'Today\'s free limit for this site has been used up. Your saved tests still work, and you can create more tomorrow.',
      visitor_limit: 'You have reached today\'s limit for creating questions. Your saved tests still work, and you can create more tomorrow.',
      bad_code: 'That access code is not right. Check it and try again.',
      not_set_up: 'Creating questions is not available right now. The site owner needs to check its set-up.',
      session_expired: 'Your Claude sign-in has ended. Sign in again and reload.',
      prompt_too_large: 'That is too much text at once. Choose fewer pages.',
      refused: 'The AI declined to work from this material. Try a different section.',
      image_rejected: 'A picture could not be used. Try a JPG or PNG under 20 MB.',
      images_unavailable: 'Pictures cannot be read in this view. Use a file with selectable text.',
    })[e?.code] || 'The AI did not finish. Check your connection and try again.';
  }

  $('setup').onsubmit = (e) => { e.preventDefault(); create(); };
  async function create(extra = {}) {
    if (busy) return;
    formError('');
    const types = [...document.querySelectorAll('[name=types]:checked')].map((x) => x.value), pasted = $('paste').value.trim();
    const from = [...mats, ...(pasted ? [{ name: 'Pasted text', from: 1, to: 1, pages: [{ n: 1, t: pasted }] }] : [])];
    const chunks = Engine.chunk(from), size = chunks.reduce((a, c) => a + c.length, 0);
    const cfg = { exam: pick('exam'), paper: pick('paper'), level: pick('level'), types, language: $('language').value, options: +$('options').value, focus: $('focus').value.trim(), subject: $('subject').value, ...extra };
    const target = +pick('count'), rules = { marks: +$('marks').value, penalty: +$('penalty').value, secs: +$('secs').value };
    if (!ai) return formError(OFFLINE);
    if (ai.needsCode) { ai.code.set($('code').value.trim()); if (!ai.code.get()) return formError('Enter the access code you were given.'); }
    if (size < 300) return formError(mats.some((m) => Files.scans(m).length) ? 'Read the scanned pages first, using the button beside the file.' : 'Add a file or paste at least a few paragraphs of study material.');
    if (!types.length) return formError('Choose at least one question format.');
    if (!(rules.marks > 0) || !(rules.secs >= 10)) return formError('Enter the marks and at least 10 seconds per question.');

    const plan = Engine.plan(chunks, target), check = $('check').checked, subjects = EXAMS[cfg.exam][cfg.paper].subjects;
    const kept = [], stems = [], checks = []; let dropped = 0, failed = null, unchecked = 0;
    const ctl = new AbortController(); busy = ctl;
    $('setup').hidden = true; $('working').hidden = false; $('w-list').innerHTML = ''; $('stop').disabled = false;
    scrollTo(0, 0);
    const show = (t) => {
      $('w-title').textContent = t || `Writing question ${Math.min(target, stems.length + 1)} of ${target}`;
      $('w-dots').innerHTML = Array.from({ length: target }, (_, i) => `<i class="${i < (check ? kept.length : stems.length) ? 'on' : ''}"></i>`).join('');
      $('w-detail').textContent = check ? `${kept.length} checked and ready${dropped ? `, ${dropped} removed as doubtful` : ''}. Larger papers take several minutes.` : 'Larger papers take several minutes.';
    };
    const batch = async (b) => {
      const read = Engine.reader(), got = [];
      const eat = (text) => {
        for (const r of read(text)) {
          const q = Engine.clean(r, { options: cfg.options, types, subjects });
          if (!q || got.length >= b.n || stems.includes(q.stem + q.lines)) continue;
          q.src = Engine.locate(q.quote, from);
          got.push(Engine.shuffle(q)); stems.push(q.stem + q.lines);
          const li = document.createElement('li'); li.textContent = q.topic; $('w-list').append(li);
          show();
        }
      };
      let err;
      try { const r = await ai.write({ ...cfg, count: b.n, avoid: stems.slice(-60), text: b.text }, { signal: ctl.signal, onText: ({ text }) => eat(text) }); eat(r.text); }
      catch (e) { err = e; }
      if (!got.length) { if (err) throw err; return; }
      if (!check || ctl.signal.aborted) { if (check) unchecked += got.length; kept.push(...got); }
      else checks.push(ai.check(got, b.text, { signal: ctl.signal })
        .then((v) => { const good = Engine.agree(got, v); dropped += got.length - good.length; kept.push(...good); },
          () => { unchecked += got.length; kept.push(...got); }).then(() => { if (busy === ctl) show(checks.done ? 'Checking the answers' : ''); }));
      show();
      if (err) throw err;
    };
    show('Reading your material');
    try {
      for (const b of plan.batches) await batch(b);
      checks.done = true; show('Checking the answers');
      await Promise.all(checks);
      const short = target - kept.length;
      if (short > 0) {
        checks.done = false; show(`Replacing ${many(short, 'question')}`);
        await batch({ n: Math.min(10, short), text: plan.batches[plan.batches.length - 1].text });
      }
    } catch (e) { failed = e; }
    checks.done = true; if (checks.length) show('Checking the answers');
    await Promise.all(checks);
    busy = null; $('working').hidden = true; $('setup').hidden = false;
    if (!kept.length) return failed?.code === 'cancelled' ? null : formError(failed ? errorText(failed) : 'No usable questions came back. Add more material or allow more question formats.');

    const names = from.map((m) => m.name), topic = kept[0].subject === 'Other' ? '' : kept[0].subject;
    const set = { id: 's' + Date.now(), at: Date.now(), name: extra.name || (names.length > 1 ? `${names[0]} and ${names.length - 1} more` : names[0] === 'Pasted text' && topic ? topic + ' notes' : names[0]), exam: cfg.exam, paper: cfg.paper, rules, options: cfg.options, qs: kept.slice(0, target), attempts: [] };
    const notes = [];
    if (failed && failed.code !== 'cancelled') notes.push(errorText(failed) + ' The questions finished so far are here.');
    else if (set.qs.length < target) notes.push(`You asked for ${target}, and ${set.qs.length} are ready.`);
    if (dropped) notes.push(`${many(dropped, 'question')} removed because a second solution did not agree with the answer.`);
    if (unchecked) notes.push(`${many(unchecked, 'question')} could not be given the second check.`);
    if (plan.used < plan.total) notes.push(`This material is long, so the questions come from about ${Math.round((plan.used / plan.total) * 100)}% of it, spread evenly. Choose a page range to cover one part fully.`);
    sets.unshift(set); saveSets(); ready(set, notes);
  }
  $('stop').onclick = () => { $('stop').disabled = true; busy?.abort(); };

  // ---------- Views ----------
  const VIEWS = ['create', 'ready', 'test', 'result', 'saved'];
  function view(v) {
    VIEWS.forEach((k) => { $('v-' + k).hidden = k !== v; });
    document.querySelectorAll('[data-nav]').forEach((a) => (a.dataset.nav === v ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
    $('nav-test').hidden = !cur;
    if (location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
  }
  function route() {
    const h = location.hash.slice(1);
    if (h === 'test' && cur) drawTest(); else if (h === 'saved') drawSaved(); else if (h === 'result' && lastResult) drawResult(); else view('create');
  }
  addEventListener('hashchange', route);

  function ready(set, notes) {
    const mix = {}; set.qs.forEach((q) => { mix[q.type] = (mix[q.type] || 0) + 1; });
    $('v-ready').innerHTML = `<h1>${many(set.qs.length, 'question')} ready</h1><p class="lede">${esc(set.name)}, for ${EXAMS[set.exam].name}. ${Object.entries(mix).map(([k, n]) => `${n} ${TYPES[k][0].toLowerCase()}`).join(', ')}.</p>
      ${notes.map((n) => `<p class="note">${esc(n)}</p>`).join('')}
      <div class="actions"><button class="primary" data-start="${set.id}" data-mode="test">Start timed test</button><button data-start="${set.id}" data-mode="practice">Practise with explanations</button></div>
      <p class="small">The timed test gives you ${mmss(set.qs.length * set.rules.secs)} minutes and shows answers at the end. Practice has no clock and explains each answer as you go. Both are kept in Saved tests in this browser.</p>`;
    view('ready'); scrollTo(0, 0);
  }

  // ---------- Taking a test ----------
  function start(set, mode, idx) {
    const map = idx || set.qs.map((_, i) => i);
    cur = { setId: set.id, name: set.name, exam: set.exam, paper: set.paper, rules: set.rules, qs: map.map((i) => set.qs[i]), full: !idx, mode, i: 0, ans: map.map(() => null), mark: {}, used: 0 };
    saveCur(); drawTest(); scrollTo(0, 0);
  }
  const body = (q) => {
    let lines = '';
    if (q.type === 'match') {
      const rows = q.lines.map((l) => l.split('|'));
      lines = `<table class="pairs"><tbody>${rows.map((r) => `<tr><td>${esc(r[0].trim())}</td><td>${esc((r[1] || '').trim())}</td></tr>`).join('')}</tbody></table>`;
    } else if (q.type === 'assertion') lines = q.lines.map((l) => `<p class="stem">${esc(l)}</p>`).join('');
    else if (q.lines.length) lines = `<ol class="lines">${q.lines.map((l) => `<li>${esc(l.replace(/^\d+[.)]\s*/, ''))}</li>`).join('')}</ol>`;
    return `${q.passage ? `<p class="passage">${esc(q.passage)}</p>` : ''}<p class="stem">${esc(q.stem)}</p>${lines}${q.ask ? `<p class="stem">${esc(q.ask)}</p>` : ''}`;
  };
  const optRows = (q, a, open, live) => `<div class="opts">${q.options.map((o, k) => {
    const cls = open ? (k === q.a ? ' right' : k === a ? ' wrong' : '') : '';
    const inner = `<span class="b${a === k ? ' on' : ''}">${L[k]}</span><span>${esc(o)}</span>${cls ? `<span class="tag">${k === q.a ? (a === k ? 'Correct, your answer' : 'Correct answer') : 'Your answer'}</span>` : ''}`;
    return live ? `<button type="button" class="opt${cls}" data-opt="${k}" aria-pressed="${a === k}" ${open ? 'disabled' : ''}>${inner}</button>` : `<div class="opt${cls}">${inner}</div>`;
  }).join('')}</div>`;
  const why = (q) => `<div class="why"><p>${esc(q.why)}</p>${q.trap ? `<p><strong>Common mistake:</strong> ${esc(q.trap)}</p>` : ''}${q.src
    ? `<blockquote>${esc(q.quote)}</blockquote><p class="small">From ${esc(q.src.name)}${q.src.page ? `, page ${q.src.page}` : ''}</p>`
    : '<p class="small">The supporting line could not be found word for word in your material, so check this one against it.</p>'}</div>`;

  function drawTest() {
    const { qs, i, ans, mode, mark } = cur, q = qs[i], open = mode === 'practice' && ans[i] != null, n = ans.filter((a) => a != null).length;
    $('v-test').innerHTML = `<div class="exam"><div>
      <div class="bar"><h2>Question ${i + 1} of ${qs.length}</h2>${mode === 'test' ? '<span class="clock" id="clock" aria-label="Time left"></span>' : '<span>Practice</span>'}</div>
      <p class="small">${esc(q.subject === 'Other' ? TYPES[q.type][0] : q.subject)}, ${num(cur.rules.marks)} marks</p>
      ${body(q)}${optRows(q, ans[i], open, true)}<div aria-live="polite">${open ? why(q) : ''}</div>
      <div class="actions"><button data-go="-1" ${i ? '' : 'disabled'}>Previous</button><button data-go="1" ${i < qs.length - 1 ? '' : 'disabled'}>Next</button>
      <button data-mark aria-pressed="${!!mark[i]}">${mark[i] ? 'Remove mark' : 'Mark for review'}</button>${mode === 'test' && ans[i] != null ? '<button data-clear>Clear answer</button>' : ''}</div></div>
      <aside class="sheet omr" aria-label="Answer sheet"><h3>Answer sheet</h3><p class="small">${n} of ${qs.length} answered</p>
      <div class="grid">${qs.map((x, k) => `<button class="q" data-jump="${k}" ${k === i ? 'aria-current="true"' : ''} aria-label="Question ${k + 1}, ${ans[k] == null ? 'not answered' : 'answered ' + L[ans[k]]}${mark[k] ? ', marked' : ''}"><b>${k + 1}</b>${x.options.map((_, o) => `<span class="b${ans[k] === o ? ' on' : ''}">${L[o]}</span>`).join('')}${mark[k] ? '<em>Marked</em>' : ''}</button>`).join('')}</div>
      <div class="actions" id="finish"><button class="primary" data-finish>${mode === 'test' ? 'Submit test' : 'Finish practice'}</button></div></aside></div>`;
    view('test'); tick();
    const g = document.querySelector('.omr .grid'), c = g.querySelector('[aria-current]');
    if (g.scrollHeight > g.clientHeight) g.scrollTop = c.offsetTop - g.offsetTop - g.clientHeight / 2;
  }
  const total = () => cur.qs.length * cur.rules.secs;
  function tick() {
    const c = $('clock'); if (!cur || cur.mode !== 'test' || !c) return;
    const left = Math.max(0, total() - cur.used);
    c.textContent = mmss(left); c.classList.toggle('low', left < 60);
  }
  let last = Date.now();
  setInterval(() => {
    const now = Date.now(), d = (now - last) / 1000; last = now;
    if (!cur || $('v-test').hidden) return;
    cur.used += d;
    if (Math.floor(cur.used / 3) !== Math.floor((cur.used - d) / 3)) saveCur();
    tick();
    if (cur.mode === 'test' && cur.used >= total()) { toast('Time is up. Your test was submitted.'); finish(); }
  }, 500);

  function answer(k) {
    if (cur.mode === 'practice' && cur.ans[cur.i] != null) return;
    cur.ans[cur.i] = k; saveCur(); drawTest();
    document.querySelector(cur.mode === 'practice' ? '[data-go="1"]:not(:disabled), [data-finish]' : `[data-opt="${k}"]`)?.focus({ preventScroll: true });
  }
  function go(i, focus) { if (i < 0 || i >= cur.qs.length) return; cur.i = i; saveCur(); drawTest(); if (focus) document.querySelector(focus + ':not(:disabled)')?.focus({ preventScroll: true }); if ($('v-test').getBoundingClientRect().top < 0) $('v-test').scrollIntoView(); }
  function finish() {
    const s = Engine.score(cur.qs, cur.ans, cur.rules), set = sets.find((x) => x.id === cur.setId);
    lastResult = { ...cur, at: Date.now(), used: Math.min(cur.used, cur.mode === 'test' ? total() : Infinity) };
    if (set) {
      if (cur.full) set.attempts = [...set.attempts, { at: Date.now(), mode: cur.mode, ans: cur.ans, marks: s.marks, max: s.max, pct: s.pct }].slice(-10);
    }
    // The mistakes list holds each missed question until it is answered correctly.
    const miss = new Map(get('miss', []).map((q) => [q.stem + q.lines, q]));
    cur.qs.forEach((q, i) => { if (cur.ans[i] === q.a) miss.delete(q.stem + q.lines); else if (cur.ans[i] != null) miss.set(q.stem + q.lines, { ...q, exam: cur.exam, paper: cur.paper }); });
    put('miss', [...miss.values()].slice(-200));
    saveSets(); cur = null; saveCur(); filter = 'all'; drawResult(); scrollTo(0, 0);
  }

  // ---------- Results ----------
  function drawResult() {
    const r = lastResult, s = Engine.score(r.qs, r.ans, r.rules), cut = EXAMS[r.exam][r.paper].cut;
    const weak = Object.entries(s.topics).filter(([, v]) => v.wrong || v.blank).sort((a, b) => b[1].wrong + b[1].blank - a[1].wrong - a[1].blank).slice(0, 5);
    const list = r.qs.map((q, i) => [q, i]).filter(([q, i]) => filter === 'all' || (filter === 'wrong' ? r.ans[i] != null && r.ans[i] !== q.a : r.ans[i] == null));
    const missed = r.qs.some((q, i) => r.ans[i] !== q.a);
    $('v-result').innerHTML = `<h1>${r.mode === 'test' ? 'Test result' : 'Practice result'}</h1><p class="lede">${esc(r.name)}, ${EXAMS[r.exam].name}</p>
      <div class="score"><div class="big">${num(s.marks)}<small> / ${num(s.max)}</small></div><div>
        <p>${s.right} right, ${s.wrong} wrong, ${s.blank} left blank. ${s.lost ? `Wrong answers cost you ${num(s.lost)} marks.` : 'No marks lost to wrong answers.'}</p>
        <p>${Math.round(s.acc)}% of the questions you answered were right, in ${mmss(r.used)} minutes.</p>
        <p>${cut ? `You scored ${s.pct.toFixed(1)}%. The minimum reported for this paper is ${cut}%, and shortlisting usually needs more.` : `You scored ${s.pct.toFixed(1)}%. PFRDA sets its cut-off after the exam, so there is no fixed minimum to compare with.`}</p></div></div>
      <div class="cols"><div><h2>By subject</h2>${Object.entries(s.subjects).map(([k, v]) => { const t = v.right + v.wrong + v.blank; return `<div class="sub"><div><span>${esc(k)}</span><span>${v.right} of ${t}</span></div><span class="track"><i style="width:${(v.right / t) * 100}%"></i></span></div>`; }).join('')}</div>
      <div><h2>Topics to revise</h2>${weak.length ? `<ul>${weak.map(([k, v]) => `<li>${esc(k)}: ${v.right} of ${v.right + v.wrong + v.blank} right</li>`).join('')}</ul>${mats.length || $('paste').value.trim() ? '<button data-weak>Create more on these topics</button>' : ''}` : '<p>Nothing missed in this paper.</p>'}</div></div>
      <div class="actions">${missed ? '<button class="primary" data-again>Practise what you missed</button>' : ''}<a href="#create">Create another paper</a></div>
      <h2>Review answers</h2><div class="bubbles">${[['all', 'All'], ['wrong', 'Wrong'], ['blank', 'Left blank']].map(([k, t]) => `<label><input type="radio" name="filter" value="${k}" ${filter === k ? 'checked' : ''}><i></i>${t}</label>`).join('')}</div>
      ${list.map(([q, i]) => `<article class="review"><h3>Question ${i + 1}</h3>${body(q)}${optRows(q, r.ans[i], true, false)}${why(q)}</article>`).join('') || '<p>No questions here.</p>'}`;
    $('v-result').querySelector('[data-weak]')?.addEventListener('click', () => {
      $('focus').value = weak.map(([k]) => k).join(', ').slice(0, 300); setPick('exam', r.exam); setPick('paper', r.paper); patternDefaults(); saveForm(); view('create'); create();
    });
    $('v-result').querySelector('[data-again]')?.addEventListener('click', () => {
      const qs = r.qs.filter((q, i) => r.ans[i] !== q.a);
      start({ id: '', name: r.name, exam: r.exam, paper: r.paper, rules: r.rules, qs }, 'practice');
    });
    view('result');
  }
  $('v-result').addEventListener('change', (e) => { if (e.target.name === 'filter') { filter = e.target.value; drawResult(); $('v-result').querySelector('[name=filter]:checked').focus(); } });

  // ---------- Saved tests ----------
  const asText = (s) => s.qs.map((q, i) => `${i + 1}. ${q.passage ? q.passage + '\n' : ''}${q.stem}\n${q.lines.map((l, k) => (q.type === 'statements' ? `${k + 1}. ${l}\n` : l + '\n')).join('')}${q.ask ? q.ask + '\n' : ''}${q.options.map((o, k) => `(${L[k]}) ${o}`).join('\n')}`).join('\n\n')
    + '\n\nAnswers\n' + s.qs.map((q, i) => `${i + 1}. (${L[q.a]}) ${q.why}`).join('\n');
  const cell = (v) => { v = String(v ?? ''); if (/^[=+\-@\t]/.test(v)) v = "'" + v; return `"${v.replace(/"/g, '""')}"`; };
  const asCsv = (s) => '\ufeff' + [['No.', 'Subject', 'Topic', 'Format', 'Difficulty', 'Question', ...[...L].slice(0, s.options), 'Answer', 'Explanation', 'Source line'],
    ...s.qs.map((q, i) => [i + 1, q.subject, q.topic, TYPES[q.type][0], q.difficulty, [q.passage, q.stem, ...q.lines, q.ask].filter(Boolean).join('\n'), ...q.options, L[q.a], q.why, q.quote])].map((r) => r.map(cell).join(',')).join('\r\n');

  function drawSaved() {
    const miss = get('miss', []);
    $('v-saved').innerHTML = `<h1>Saved tests</h1><p class="lede">Kept in this browser only. Clearing its data removes them.</p>
      ${miss.length ? `<div class="score"><div class="big">${miss.length}</div><div><h2>Mistakes to clear</h2><p>Questions you got wrong stay here until you answer them correctly.</p><button class="primary" data-miss>Practise ${Math.min(miss.length, 20)}</button></div></div>` : ''}
      ${sets.map((s) => { const a = s.attempts[s.attempts.length - 1]; return `<div class="item"><div><h3>${esc(s.name)}</h3><p class="small">${EXAMS[s.exam].name}, ${many(s.qs.length, 'question')}, ${new Date(s.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}. ${a ? `Last score ${num(a.marks)} of ${num(a.max)}, after ${many(s.attempts.length, 'attempt')}.` : 'Not attempted yet.'}</p></div>
        <div class="actions"><button data-start="${s.id}" data-mode="test">Timed test</button><button data-start="${s.id}" data-mode="practice">Practise</button><button class="text" data-copy="${s.id}">Copy</button>${downloads ? `<button class="text" data-csv="${s.id}">Download CSV</button>` : ''}<button class="text" data-remove="${s.id}">Delete</button></div></div>`; }).join('')
      || '<p>No tests yet. <a href="#create">Create your first paper</a> and it will be kept here.</p>'}`;
    view('saved');
  }

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset, find = (id) => sets.find((s) => s.id === id);
    if (d.start) {
      if (cur && cur.ans.some((a) => a != null) && !b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Discard current test and start'; return; }
      start(find(d.start), d.mode);
    } else if (d.opt) answer(+d.opt);
    else if (d.go) go(cur.i + +d.go, `[data-go="${d.go}"]`);
    else if (d.jump) go(+d.jump, `[data-jump="${d.jump}"]`);
    else if ('mark' in d) { cur.mark[cur.i] = !cur.mark[cur.i]; saveCur(); drawTest(); document.querySelector('[data-mark]').focus(); }
    else if ('clear' in d) { cur.ans[cur.i] = null; saveCur(); drawTest(); }
    else if ('finish' in d) {
      const left = cur.ans.filter((a) => a == null).length;
      if (!left || d.sure) finish(); else { d.sure = 1; b.textContent = `Finish with ${left} unanswered`; }
    } else if ('miss' in d) {
      const m = get('miss', []).slice(0, 20), p = EXAMS[m[0].exam][m[0].paper];
      start({ id: '', name: 'Your mistakes', exam: m[0].exam, paper: m[0].paper, rules: { marks: p.marks, penalty: 0.25, secs: 60 }, qs: m }, 'practice');
    } else if (d.copy) { try { await navigator.clipboard.writeText(asText(find(d.copy))); toast('Questions and answers copied'); } catch { toast('Copying was blocked by the browser'); } }
    else if (d.csv) { const s = find(d.csv); try { await downloads.save({ filename: s.name.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) + ' MCQs.csv', data: new Blob([asCsv(s)], { type: 'text/csv' }) }); } catch { toast('The file was not saved'); } }
    else if (d.remove) { if (!d.sure) { d.sure = 1; b.textContent = 'Delete for good?'; return; } sets = sets.filter((s) => s.id !== d.remove); saveSets(); drawSaved(); }
  });
  addEventListener('keydown', (e) => {
    if ($('v-test').hidden || !cur || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase(), o = 'abcde'.indexOf(k) >= 0 ? 'abcde'.indexOf(k) : '12345'.indexOf(k);
    if (o >= 0 && k.length === 1 && o < cur.qs[cur.i].options.length) answer(o);
    else if (k === 'arrowright') go(cur.i + 1); else if (k === 'arrowleft') go(cur.i - 1);
  });

  // ---------- Start ----------
  route();
  Files.load().then((m) => { if (m?.length) { mats = [...m, ...mats]; drawMats(); } });
  (async () => {
    const use = async (n) => { try { return (await window.claude?.use(n)) ?? null; } catch { return null; } };
    use('downloads').then((d) => { downloads = d; if (d && !$('v-saved').hidden) drawSaved(); });
    ai = await AI.connect();
    $('offline').textContent = OFFLINE; $('offline').hidden = !!ai;
    $('free-note').hidden = !ai?.free;
    if (ai?.needsCode) { $('code-box').hidden = false; $('code').value = ai.code.get(); }
    drawMats();
  })();
}
