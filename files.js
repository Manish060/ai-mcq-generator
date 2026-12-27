// Reads study material in the browser: PDF, Word, PowerPoint, text and pictures.
const Files = (() => {
  const CDN = 'https://cdnjs.cloudflare.com/ajax/libs/';
  const LIB = {
    pdfjsLib: CDN + 'pdf.js/3.11.174/pdf.min.js',
    mammoth: CDN + 'mammoth/1.8.0/mammoth.browser.min.js',
    JSZip: CDN + 'jszip/3.10.1/jszip.min.js',
  };
  const lib = (name) => window[name] ? Promise.resolve(window[name]) : new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = LIB[name];
    s.onload = () => {
      if (name === 'pdfjsLib') window.pdfjsLib.GlobalWorkerOptions.workerSrc = CDN + 'pdf.js/3.11.174/pdf.worker.min.js';
      ok(window[name]);
    };
    s.onerror = () => { s.remove(); no(new Error('The file reader did not load. Check your connection and add the file again.')); };
    document.head.append(s);
  });
  const isScan = (p) => p.t.replace(/\s/g, '').length < 25;
  const openPdf = async (file) => (await lib('pdfjsLib')).getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;

  async function read(file, progress) {
    const name = file.name, ext = name.split('.').pop().toLowerCase();
    const m = { id: Date.now() + '-' + Math.random().toString(36).slice(2, 7), name, paged: false, unit: 'page', pages: [], from: 1, to: 1, file };
    if (file.size > 60e6) throw new Error('This file is over 60 MB. Split it into smaller files.');
    if (ext === 'pdf') {
      let pdf;
      try { pdf = await openPdf(file); } catch (e) {
        if (e.name === 'PasswordException') throw new Error('This PDF has a password. Save a copy without one and add that.');
        if (/did not load/.test(e.message)) throw e;
        throw new Error('This PDF could not be opened. It may be damaged.');
      }
      m.paged = true;
      for (let n = 1; n <= pdf.numPages; n++) {
        progress(`Reading page ${n} of ${pdf.numPages}`);
        const c = await (await pdf.getPage(n)).getTextContent();
        m.pages.push({ n, t: c.items.map((i) => (i.str ?? '') + (i.hasEOL ? '\n' : '')).join('') });
      }
      pdf.destroy();
      m.scan = m.pages.some(isScan);
    } else if (ext === 'docx') {
      const r = await (await lib('mammoth')).extractRawText({ arrayBuffer: await file.arrayBuffer() });
      m.pages.push({ n: 1, t: r.value });
    } else if (ext === 'pptx') {
      const zip = await (await lib('JSZip')).loadAsync(file);
      const names = Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f)).sort((a, b) => a.match(/\d+/)[0] - b.match(/\d+/)[0]);
      m.paged = true; m.unit = 'slide';
      for (const [i, f] of names.entries()) {
        const xml = new DOMParser().parseFromString(await zip.file(f).async('text'), 'text/xml');
        m.pages.push({ n: i + 1, t: [...xml.getElementsByTagName('a:p')].map((p) => [...p.getElementsByTagName('a:t')].map((t) => t.textContent).join('')).join('\n') });
      }
    } else if (/^image\/(jpeg|png|webp)$/.test(file.type)) {
      m.pages.push({ n: 1, t: '' }); m.scan = m.image = true;
    } else if (['txt', 'md'].includes(ext)) {
      m.pages.push({ n: 1, t: await file.text() });
    } else throw new Error('This type of file is not supported. Use PDF, .docx, .pptx, .txt, or a JPG, PNG or WebP picture.');
    m.to = m.pages.length;
    if (!m.scan && !m.pages.some((p) => p.t.trim())) throw new Error('No text was found in this file.');
    return m;
  }

  const scans = (m) => (m.scan ? m.pages.filter((p) => p.n >= m.from && p.n <= m.to && isScan(p) && !p.seen) : []);

  // Pictures of the given pages, for Claude to transcribe
  async function pictures(m, pages) {
    if (m.image) return [m.file];
    const pdf = await openPdf(m.file), out = [];
    for (const p of pages) {
      const page = await pdf.getPage(p.n), v1 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: Math.min(3, 1500 / Math.max(v1.width, v1.height)) });
      const c = Object.assign(document.createElement('canvas'), { width: vp.width, height: vp.height });
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      out.push(await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85)));
    }
    pdf.destroy();
    return out;
  }

  // Keep the added material in this browser between visits
  const db = () => new Promise((ok, no) => {
    const r = indexedDB.open('mcq-material', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('m');
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  const run = async (mode, fn) => {
    try { const d = await db(); return await new Promise((ok, no) => { const q = fn(d.transaction('m', mode).objectStore('m')); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }); }
    catch { return null; }
  };
  const slim = (m) => ({ ...m, pages: m.pages.map(({ n, t, seen }) => ({ n, t, seen })) });
  return { read, scans, pictures, save: (ms) => run('readwrite', (s) => s.put(ms.map(slim), 'all')), load: () => run('readonly', (s) => s.get('all')) };
})();
