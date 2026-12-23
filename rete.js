/* Versione per il sito: traduce con Gemini (Firebase AI Logic, stesso progetto del Tavolo e del Diario), legge le scansioni con Tesseract e salva i file. */
window.SITO = true;
{
  // dati pubblici per natura: identificano il progetto, non sono password
  const CONF = { apiKey: 'AIzaSyCvLT1urM5S8Q78ifllzFRJ37DST02wQOs', authDomain: 'tavolo-del-master.firebaseapp.com', projectId: 'tavolo-del-master', storageBucket: 'tavolo-del-master.firebasestorage.app', messagingSenderId: '969908519696', appId: '1:969908519696:web:04c771a8d4867bd84f9b95' };
  const RECAPTCHA = '6Le1RUsuAAAAAEJEnpdBEXzEcwGajc0LNmt8dgpT';
  const MODELLI = ['gemini-3.8-flash', 'gemini-3.5-flash-lite'];
  let base = null, mi = 0, M = null;
  const modello = async () => {
    if (M) return M;
    base ||= (async () => {
      const [F, A] = await Promise.all([import('./lib/fb15.js'), import('./lib/ai15.js')]), app = F.initializeApp(CONF, 'traduttore');
      A.initializeAppCheck(app, { provider: new A.ReCaptchaEnterpriseProvider(RECAPTCHA), isTokenAutoRefreshEnabled: true });
      return { A, ai: A.getAI(app, { backend: new A.GoogleAIBackend() }) };
    })().catch(e => { base = null; throw e; });
    const { A, ai } = await base;
    return M = A.getGenerativeModel(ai, { model: MODELLI[mi], generationConfig: { temperature: .2, maxOutputTokens: 32000, responseMimeType: 'application/json' } });
  };
  const fermo = s => new Promise((_, no) => { const f = () => no({ code: 'cancelled' }); if (s?.aborted) f(); else s?.addEventListener('abort', f, { once: true }); });
  const attesa = ms => new Promise(r => setTimeout(r, ms));
  const err = (code, testo) => ({ code, testo });
  function spiega(e) {
    const m = String(e?.message || e) + ' ' + (e?.code || '') + ' ' + JSON.stringify(e?.customErrorData || '');
    if (navigator.onLine === false || /failed to fetch|networkerror|load failed/i.test(m)) return err('rete', 'Manca la rete. Le pagine già tradotte sono salvate: riprendi quando sei in linea.');
    if (/429|quota|RESOURCE_EXHAUSTED/i.test(m)) return err('rate_limited', 'Il limite gratuito di Gemini è finito per ora. Le pagine già tradotte sono salvate: riprendi più tardi o domani, da dove eri rimasto.');
    if (/app.?check|attestation|recaptcha/i.test(m)) return err('blocco', 'Google non ha verificato questa pagina (App Check). Ricaricala; se succede ancora, controlla che herdomina-ita.github.io sia tra i domini reCAPTCHA.');
    if (/api-not-enabled|SERVICE_DISABLED|has not been used/i.test(m)) return err('blocco', 'In Firebase non è attivo «AI Logic» per il progetto del Tavolo.');
    if (/SAFETY|blocked|RECITATION/i.test(m)) return err('refused');
    return err('upstream_error');
  }
  async function json(testo, { signal } = {}) {
    const stop = fermo(signal); stop.catch(() => { });
    for (let giro = 0; ;) {
      let t;
      try {
        const m = await Promise.race([modello(), stop]), r = await Promise.race([m.generateContent(testo), stop]);
        t = r.response.text();
      } catch (e) {
        if (e?.code === 'cancelled') throw e;
        const m = String(e?.message);
        if (mi < MODELLI.length - 1 && /not.?found|404|is not supported|unknown model|no longer available/i.test(m)) { mi++; M = null; continue; }
        const s = spiega(e);
        // limite al minuto: aspetta e riprova; se non basta è quello giornaliero e passa al modello di scorta
        if (s.code === 'rate_limited') {
          if (giro++ < 2) { await Promise.race([attesa(35000), stop]); continue; }
          if (mi < MODELLI.length - 1) { mi++; M = null; giro = 1; continue; }
        }
        console.error(e); throw s;
      }
      try { return JSON.parse(t); } catch { try { return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); } catch { throw err('invalid_json'); } }
    }
  }
  const save = async ({ filename, data }) => { const a = document.createElement('a'); a.href = URL.createObjectURL(data); a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
  window.claude = { use: async n => n === 'sample' ? { json: (...a) => (window.PROVA_JSON || json)(...a) } : n === 'downloads' ? { save } : null };

  /* ---------- scansioni ---------- */
  let W = null;
  window.OCR = async page => {
    const dir = new URL('ocr/', document.baseURI).href;
    W ||= (async () => {
      const T = await import('./ocr/tesseract.js'), crea = (T.default || T).createWorker || T.createWorker;
      const w = await crea('eng', 1, { workerPath: dir + 'worker.min.js', corePath: dir.replace(/\/$/, ''), langPath: dir.replace(/\/$/, ''), workerBlobURL: false, gzip: true, cacheMethod: 'none' });
      await w.setParameters({ tessedit_pageseg_mode: '3' }); return w;
    })().catch(e => { W = null; throw e; });
    const w = await W, v = page.getViewport({ scale: 1 }), sc = Math.min(3.2, 2100 / v.width), vp = page.getViewport({ scale: sc }), c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height; await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    const { data } = await w.recognize(c, {}, { blocks: true, text: false }), R = []; c.width = 0;
    for (const b of data.blocks || []) for (const q of b.paragraphs) for (const l of q.lines) {
      const h = l.rowAttributes?.rowHeight || l.bbox.y1 - l.bbox.y0; let g = null; const G = [];
      for (const p of l.words || []) {
        if (!p.text.trim() || p.confidence < 45) continue;
        if (g && p.bbox.x0 - g.x1 < h * 1.5) { g.t += ' ' + p.text; g.x1 = p.bbox.x1; g.c.push(p.confidence); } else G.push(g = { t: p.text, x0: p.bbox.x0, x1: p.bbox.x1, c: [p.confidence] });
      }
      for (const g of G) if (g.c.reduce((a, x) => a + x, 0) / g.c.length > 55 && /[a-z]{2}|\d/i.test(g.t)) R.push([g.t, g.x0 / sc, (l.baseline ? (l.baseline.y0 + l.baseline.y1) / 2 - h * .78 : l.bbox.y0) / sc, (g.x1 - g.x0) / sc, h / sc].map(x => typeof x === 'number' ? Math.round(x * 10) / 10 : x));
    }
    return R;
  };
  if ('serviceWorker' in navigator && location.hostname !== 'localhost') navigator.serviceWorker.register('sw.js').catch(() => { });
}
