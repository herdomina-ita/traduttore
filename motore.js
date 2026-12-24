// Motore: legge il testo di una pagina PDF con posizioni, font e colori, lo toglie dalla pagina e reimpagina la traduzione.
const Motore = (() => {
  const OPS = pdfjsLib.OPS, T = pdfjsLib.Util.transform;
  const fonts = new Map(); // font del documento: glifi visti finora
  const FONT_WEB = ['EB Garamond', 'Source Sans 3', 'Barlow Condensed'];
  const mctx = document.createElement('canvas').getContext('2d');
  const reset = () => fonts.clear();
  const pronto = () => Promise.all(FONT_WEB.flatMap(f => ['', 'bold ', 'italic ', 'italic bold '].map(s => document.fonts.load(`${s}20px "${f}"`).catch(() => 0))));

  function listaOp(page) {
    let r = null;
    for (const s of page._intentStates.values()) if (s.operatorList?.lastChunk && s.displayReadyCapability) r = s.operatorList;
    return r;
  }

  function infoFont(page, name) {
    let f = fonts.get(name);
    if (f) return f;
    let o; try { o = page.commonObjs.get(name); } catch { return null; }
    if (!o) return null;
    const n = (o.name || '') + '';
    const sans = /sans|arial|helv|gill|frutiger|myriad|futura|univers|calibri|verdana|tahoma|grotes|gothic|\bdin|lato|roboto|scala.?s/i.test(n) || (o.fallbackName === 'sans-serif' && !/serif|times|garamond|roman|mrs|book|caslon|crimson|minion|bembo|goudy|palat|jenson|sabon|baskerv|antiqua|centur|bodoni|cambria|georgia|didot|cardo|text/i.test(n));
    const cond = /cond|narrow|compress/i.test(n);
    const bold = /bold|black|heavy|demi/i.test(n) || !!o.bold, ital = /ital|obli/i.test(n) || !!o.italic;
    f = { o, name, g: new Map(), fm: (o.fontMatrix || [0.001])[0], t3: !!o.isType3Font, incorporato: !o.missingFile && !o.isType3Font && !!o.loadedName, bold, ital,
      css: `${ital ? 'italic ' : ''}${bold ? 'bold ' : ''}`, fam: `"${cond ? FONT_WEB[2] : sans ? FONT_WEB[1] : FONT_WEB[0]}", ${sans || cond ? 'sans-serif' : 'serif'}` };
    f.natCss = `${o.italic ? 'italic ' : ''}${o.black ? '900 ' : o.bold ? 'bold ' : ''}`;
    fonts.set(name, f);
    return f;
  }

  // Percorre le istruzioni di disegno e ricava ogni lettera con la sua posizione sulla pagina (punti, y verso il basso)
  const PITTURA = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.stroke, OPS.closeStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const IMMAGINI = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintSolidColorImageMask]);
  const interseca = (a, b) => !b ? a : [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  function riquadro(m, b) { const X = [], Y = []; for (const x of [b[0], b[2]]) for (const y of [b[1], b[3]]) { X.push(m[0] * x + m[2] * y + m[4]); Y.push(m[1] * x + m[3] * y + m[5]); } return [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)]; }
  function misura(ops, c) { // ingombro di un tracciato, curve comprese
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, j = 0; const p = (x, y) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
    for (const o of ops) {
      if (o === OPS.rectangle) { p(c[j], c[j + 1]); p(c[j] + c[j + 2], c[j + 1] + c[j + 3]); j += 4; continue; }
      let n = o === OPS.moveTo || o === OPS.lineTo ? 1 : o === OPS.curveTo ? 3 : o === OPS.curveTo2 || o === OPS.curveTo3 ? 2 : 0;
      for (; n--; j += 2) p(c[j], c[j + 1]);
    }
    return x1 >= x0 ? [x0, y0, x1, y1] : null;
  }
  function lettere(page, op) {
    const out = [], stack = [], figure = out.figure = []; let via = null, masc = 0; const gruppi = [];
    const figura = (b, k, tipo) => { b = interseca(b, s.clip); const w = b[2] - b[0], h = b[3] - b[1]; if (!masc && w > 0 && h > 0 && w < 90 && h < 60) figure.push({ b, k, tipo }); };
    let s = { m: page.getViewport({ scale: 1 }).transform, f: null, fs: 0, lead: 0, cs: 0, ws: 0, hs: 1, rise: 0, mode: 0, c: '#000000', tm: [1, 0, 0, 1, 0, 0], x: 0, y: 0, lx: 0, ly: 0 };
    const push = () => stack.push({ ...s }), pop = () => { if (stack.length) s = stack.pop(); };
    const move = (x, y) => { s.x = s.lx += x; s.y = s.ly += y; };
    const font = (n, z) => { s.f = infoFont(page, n); s.fs = z; };
    op.fnArray.forEach((fn, k) => {
      const a = op.argsArray[k];
      switch (fn) {
        case OPS.save: push(); break;
        case OPS.beginGroup: push(); gruppi.push(!!a[0]?.smask); if (a[0]?.smask) masc++; break;
        case OPS.endGroup: pop(); if (gruppi.pop()) masc--; break;
        case OPS.restore: case OPS.paintFormXObjectEnd: case OPS.endAnnotation: pop(); break;
        case OPS.constructPath: { const z = misura(a[0], a[1]); if (z) { const b = riquadro(s.m, z); via = via ? [Math.min(via[0], b[0]), Math.min(via[1], b[1]), Math.max(via[2], b[2]), Math.max(via[3], b[3])] : b; } break; }
        case OPS.clip: case OPS.eoClip: if (via) s.clip = interseca(via, s.clip); break;
        case OPS.endPath: via = null; break;
        case OPS.shadingFill: if (s.clip) figura(s.clip, k, 'sfum'); break;
        case OPS.transform: s.m = T(s.m, a); break;
        case OPS.paintFormXObjectBegin: push(); if (Array.isArray(a[0]) && a[0].length === 6) s.m = T(s.m, a[0]); if (a[1]) s.clip = interseca(riquadro(s.m, a[1]), s.clip); break;
        case OPS.beginAnnotation: push(); s.m = T(T(page.getViewport({ scale: 1 }).transform, a[2] || [1, 0, 0, 1, 0, 0]), a[3] || [1, 0, 0, 1, 0, 0]); break;
        case OPS.beginText: s.tm = [1, 0, 0, 1, 0, 0]; s.x = s.y = s.lx = s.ly = 0; break;
        case OPS.setTextMatrix: s.tm = Array.from(a); s.x = s.y = s.lx = s.ly = 0; break;
        case OPS.moveText: move(a[0], a[1]); break;
        case OPS.setLeading: s.lead = -a[0]; break;
        case OPS.setLeadingMoveText: s.lead = a[1]; move(a[0], a[1]); break;
        case OPS.nextLine: move(0, s.lead); break;
        case OPS.setFont: font(a[0], a[1]); break;
        case OPS.setGState: for (const [q, v] of a[0] || []) if (q === 'Font') font(v[0], v[1]); break;
        case OPS.setCharSpacing: s.cs = a[0]; break;
        case OPS.setWordSpacing: s.ws = a[0]; break;
        case OPS.setHScale: s.hs = a[0] / 100; break;
        case OPS.setTextRise: s.rise = a[0]; break;
        case OPS.setTextRenderingMode: s.mode = a[0]; break;
        case OPS.setFillRGBColor: s.c = pdfjsLib.Util.makeHexColor(a[0], a[1], a[2]); break;
        case OPS.setFillColorN: s.c = null; break;
        case OPS.showText: {
          if (s.f?.t3 && s.fs) { // caratteri disegnati (tipo 3): spesso sono icone
            const M = T(s.m, s.tm), fs = Math.abs(s.fs); let x = 0;
            a[0].forEach((g, i) => { if (typeof g === 'number') { x -= g * fs / 1000; return; } const w = g.width * fs * s.f.fm; if (w > 0) figura(riquadro(M, [s.x + x * s.hs, s.y + s.rise - .2 * fs, s.x + (x + w) * s.hs, s.y + s.rise + .85 * fs]), k, i); x += w + s.cs + (g.isSpace ? s.ws : 0); });
            s.x += x * s.hs; break;
          }
          if (!s.f || !s.fs) break;
          const dir = s.fs < 0 ? -1 : 1, fs = Math.abs(s.fs), M = T(s.m, s.tm), hs = s.hs * dir;
          const sy = Math.abs(M[3]), E = fs * sy, kx = M[0] * hs;
          const dritto = kx > 0 && M[3] * dir < 0 && Math.abs(M[1]) < .03 * Math.abs(M[0]);
          let x = 0;
          a[0].forEach((g, i) => {
            if (typeof g === 'number') { x -= g * fs / 1000; return; }
            const w = g.width * fs * s.f.fm, adv = w + ((g.isSpace ? s.ws : 0) + s.cs) * dir;
            const u = (g.unicode || '').normalize('NFKC');
            const px = s.x + x * hs, py = s.y + s.rise;
            x += adv;
            if (!dritto) return;
            if ([...u].length === 1 && !g.accent && !s.f.g.has(u)) s.f.g.set(u, { ch: g.fontChar, w: g.width * s.f.fm, ok: !!g.isInFont });
            out.push({ u: u || ' ', x: M[0] * px + M[2] * py + M[4], y: M[1] * px + M[3] * py + M[5], w: w * kx, adv: adv * kx, fs: E, f: s.f, c: s.c, k: kx / sy,
              sk: Math.abs(M[2]) > .08 * sy ? -M[2] / M[3] : 0, ls: s.cs * dir * kx / E, inv: s.mode === 3 || s.mode === 7, a: a[0], i, n: out.length });
          });
          s.x += x * hs;
        }
        break;
        default:
          if (IMMAGINI.has(fn)) figura(riquadro(s.m, [0, 0, 1, 1]), k, 'img');
          else if (PITTURA.has(fn)) { if (via) figura(via, k, 'via'); via = null; }
      }
    });
    return out;
  }

  // righe lette dall'OCR [testo, x, y, largo, alto] trasformate in lettere «invisibili» sopra l'immagine
  let scansioni = {}; const usaScansioni = o => { scansioni = o || {}; };
  function daScansione(R) {
    if (!R.length) return [];
    const med = mediana(R.map(r => r[4])), out = [];
    const F = { o: {}, name: 'ocr', g: new Map(), incorporato: false, bold: false, ital: false, css: '', fam: '"EB Garamond", serif' }, B = { ...F, name: 'ocrT', g: new Map(), bold: true, css: 'bold ' };
    for (const [t, x, y, w, h] of R) {
      const z = Math.abs(h / med - 1) < .42 ? med : h, lt = t.replace(/\P{L}/gu, ''), f = z > med || lt.length > 3 && lt === lt.toUpperCase() ? B : F, q = [...t], a = w / q.length;
      q.forEach((u, i) => out.push({ u, x: x + a * i, y: y + h * .78, w: a, adv: a, fs: z * .92, f, c: '#1d1a18', k: 1, sk: 0, ls: 0, inv: true, a: [{}], i: 0, n: out.length }));
    }
    return out;
  }

  const bianco = u => !u.trim();
  const unione = L => { L.x0 = Math.min(...L.g.map(g => g.x)); L.x1 = Math.max(...L.g.map(g => g.x + g.w)); return L; };
  function mediana(v) { v = [...v].sort((a, b) => a - b); return v[v.length >> 1]; }

  function righe(gl) {
    // 1. sequenze continue
    const runs = []; let r = null, fine = 0, sp = 0;
    const visti = new Map();
    for (const g of gl) {
      if (bianco(g.u)) { if (r && Math.abs(g.y - r.y) < .3 * g.fs) { fine = Math.max(fine, g.x + g.adv); sp += g.adv; g.sp = 1; r.sp.push(g); } continue; }
      const q = g.u + '|' + Math.round(g.x / g.fs * 4) + '|' + Math.round(g.y / g.fs * 4), v = visti.get(q);
      if (v) { (v.dup ||= []).push(g); continue; } // ombre: stessa lettera disegnata due volte
      visti.set(q, g);
      const gap = g.x - fine;
      if (r && Math.abs(g.y - r.y) < .15 * g.fs && gap > -.6 * g.fs && gap < .9 * g.fs && sp < 2.5 * g.fs) { g.pre = sp > .02 * g.fs || gap > .18 * g.fs; r.g.push(g); }
      else runs.push(r = { g: [g], y: g.y, sp: [] });
      fine = g.x + g.adv; sp = 0;
    }
    // 2. puntini di guida degli indici: restano dove sono
    const pezzi = [];
    for (const q of runs) {
      let cur = [], i = 0;
      const out = d => { if (cur.length) pezzi.push({ g: cur, y: q.y, guida: d }); cur = []; };
      while (i < q.g.length) {
        let j = i; while (j < q.g.length && /[.·…_]/.test(q.g[j].u)) j++;
        if (j - i >= 5) { out(0); cur = q.g.slice(i, j); out(1); i = j; } else cur.push(q.g[i++]);
      }
      out(0);
    }
    // 3. sequenze sulla stessa linea di base
    const L = [];
    for (const q of pezzi) { unione(q); q.fs = mediana(q.g.map(g => g.fs)); }
    const ico = icone(pezzi, gl.figure); pezzi.push(...ico);
    pezzi.sort((a, b) => a.x0 - b.x0);
    for (const q of pezzi) {
      const l = !q.guida && L.find(l => !l.guida && Math.abs(l.y - q.y) < .2 * q.fs && q.x0 - l.x1 > -.3 * q.fs && q.x0 - l.x1 < .85 * q.fs && q.fs / l.fs < 2 && l.fs / q.fs < 2);
      if (l) { q.g[0].pre = q.x0 - l.x1 > .15 * q.fs; l.g.push(...q.g); unione(l); if (q.g.length > l.g.length / 2) l.fs = q.fs; } else L.push(q);
    }
    for (let i = L.length; i--;) if (L[i].g.every(g => g.ic)) L.splice(i, 1);
    L.push(...(ico.ferme || []));
    for (const l of L) if (l.g.some(g => g.ic)) l.fs = mediana(l.g.filter(g => !g.ic).map(g => g.fs));
    // 4. capilettera
    for (const d of [...L]) {
      if (d.guida || d.g.length > 2 || !/^\p{L}+$/u.test(d.g.map(g => g.u).join(''))) continue;
      const c = L.filter(l => l !== d && l.fs * 1.8 < d.fs && l.x0 - d.x1 > -.3 * d.fs && l.x0 - d.x1 < .6 * d.fs && l.y <= d.y + 1 && l.y > d.y - d.fs).sort((a, b) => a.y - b.y)[0];
      if (!c) continue;
      const s = c.g[0];
      c.g.unshift(...d.g.map(g => ({ ...g, f: s.f, c: s.c, fs: s.fs, orig: g })));
      s.pre = false; c.rientroCap = c.x0 - d.x0; c.x0 = d.x0; L.splice(L.indexOf(d), 1);
    }
    return L;
  }

  // Icone dentro le frasi: gruppi di piccoli disegni accanto al testo, alti come una riga
  function icone(pezzi, fig) {
    const T0 = pezzi.filter(q => !q.guida); if (!T0.length || !fig?.length || fig.length > 6000) return [];
    const S = [...fig].sort((a, b) => a.b[0] - b.b[0]), G = []; let vivi = [];
    for (const f of S) {
      vivi = vivi.filter(g => g.b[2] > f.b[0] - 2.2);
      const t = vivi.filter(g => g.b[0] < f.b[2] + 2.2 && g.b[1] < f.b[3] + 1.6 && g.b[3] > f.b[1] - 1.6), n = { b: [...f.b], f: [f] };
      for (const g of t) { n.f.push(...g.f); n.b = [Math.min(n.b[0], g.b[0]), Math.min(n.b[1], g.b[1]), Math.max(n.b[2], g.b[2]), Math.max(n.b[3], g.b[3])]; G.splice(G.indexOf(g), 1); }
      vivi = vivi.filter(g => !t.includes(g)); vivi.push(n); G.push(n);
    }
    const R = [];
    let cand = G.filter(g => g.b[3] - g.b[1] > 3 && !T0.some(q => q.y > g.b[1] && q.y - q.fs < g.b[3] && q.x1 > g.b[0] && q.x0 < g.b[2] && q.g.some(l => { const x = l.x + l.w / 2, y = l.y - .3 * l.fs; return x > g.b[0] && x < g.b[2] && y > g.b[1] && y < g.b[3]; })));
    const lettera = (g, q, v) => ({ u: '\ue000', x: g.b[0], y: q.y, w: g.b[2] - g.b[0], adv: g.b[2] - g.b[0], fs: q.fs, f: v.f, c: v.c, k: 1, sk: 0, ls: 0, n: v.n, a: [{}], i: 0, ic: { b: g.b, ly: q.y, f: g.f } });
    // icona in mezzo a una sequenza già unita: entra fra le due lettere che la circondano
    cand = cand.filter(g => {
      const [x0, y0, x1, y1] = g.b, h = y1 - y0, w = x1 - x0, cy = (y0 + y1) / 2;
      for (const q of T0) {
        if (x0 < q.x0 || x1 > q.x1 || h < .5 * q.fs || h > 2 * q.fs || w < .3 * q.fs || w > 3.4 * q.fs || cy < q.y - .95 * q.fs || cy > q.y + .25 * q.fs) continue;
        const i = q.g.findIndex(l => l.x + l.w / 2 > (x0 + x1) / 2); if (i < 1) continue;
        const a = q.g[i - 1], b = q.g[i], L = lettera(g, q, a); L.pre = x0 - a.x - a.w > .15 * q.fs; b.pre = b.x - x1 > .15 * q.fs; q.g.splice(i, 0, L); return false;
      }
      return true;
    });
    for (let giro = 0; giro < 3 && cand.length; giro++) { // più icone di fila si agganciano una all'altra
      const presi = [];
      for (const g of cand) {
        const [x0, y0, x1, y1] = g.b, h = y1 - y0, w = x1 - x0, cy = (y0 + y1) / 2;
        const q = [...T0, ...R].filter(q => h > .5 * q.fs && h < 2 * q.fs && w > .3 * q.fs && w < 3.4 * q.fs && cy > q.y - .95 * q.fs && cy < q.y + .25 * q.fs && (x0 - q.x1 > -.35 * q.fs && x0 - q.x1 < .85 * q.fs || q.x0 - x1 > -.35 * q.fs && q.x0 - x1 < .85 * q.fs)).sort((a, b) => Math.abs(a.y - cy) - Math.abs(b.y - cy))[0];
        if (!q) continue;
        presi.push(g); const v = q.g[0];
        R.push({ y: q.y, fs: q.fs, x0, x1, ic: 1, g: [lettera(g, q, v)] });
      }
      if (!presi.length) break; cand = cand.filter(g => !presi.includes(g));
    }
    // le altre icone vicine a una riga restano ferme, ma il testo non deve finirci sopra
    R.ferme = cand.flatMap(g => { const [x0, y0, x1, y1] = g.b, h = y1 - y0, cy = (y0 + y1) / 2, q = T0.find(q => h > .5 * q.fs && h < 2.4 * q.fs && x1 - x0 < 4 * q.fs && cy > q.y - q.fs && cy < q.y + .3 * q.fs && (x0 >= q.x1 ? x0 - q.x1 : q.x0 - x1) >= 0 && Math.max(x0 - q.x1, q.x0 - x1) < 8 * q.fs); return q ? [{ g: [], y: q.y, fs: q.fs, x0, x1, guida: 1 }] : []; });
    return R;
  }

  const testo = l => l.g.map((g, i) => (i && g.pre ? ' ' : '') + g.u).join('');
  const PUNTO = /^([•●▪■◆◦‣–—*►▶❖✦]|\(?\d{1,2}[.)]|[a-z][.)])\s?/;

  function blocchi(L) {
    L.sort((a, b) => a.y - b.y || a.x0 - b.x0);
    const testuali = L.filter(l => !l.guida);
    for (const l of testuali) {
      l.t = testo(l); l.ff = new Set(l.g.filter(g => !g.ic).map(g => g.f.name + g.c));
      l.col = Math.max(...testuali.filter(q => Math.abs(q.y - l.y) < 14 * l.fs && Math.abs(q.x0 - l.x0) < 2.2 * l.fs && Math.abs(q.fs / l.fs - 1) < .1).map(q => q.x1));
    }
    const P = [];
    for (const l of testuali) {
      let best = null, bo = 0;
      for (const b of P) {
        if (b.chiuso) continue;
        const p = b.l.at(-1), gap = l.y - p.y, ov = Math.min(l.x1, b.x1) - Math.max(l.x0, b.x0);
        if (gap < .5 * l.fs || gap > 2.4 * l.fs || Math.abs(l.fs / b.fs - 1) > .13 || ov < .45 * Math.min(l.x1 - l.x0, b.x1 - b.x0)) continue;
        if (l.x0 < b.x0 - 3 * l.fs && Math.abs((l.x0 + l.x1) - (p.x0 + p.x1)) > l.fs) continue;
        if (ov - gap * 9 > bo || !best) { best = b; bo = ov - gap * 9; }
      }
      const nuovo = f => { const b = { l: [l], x0: l.x0, x1: l.x1, fs: l.fs, frame: f, gap: 0 }; f.p.push(b); P.push(b); };
      if (!best) { nuovo({ p: [] }); continue; }
      const p = best.l.at(-1), gap = l.y - p.y, puntato = PUNTO.test(best.l[0].t);
      const centrati = Math.abs((l.x0 + l.x1) - (p.x0 + p.x1)) < .7 * l.fs && Math.abs(l.x0 - p.x0) > .22 * l.fs;
      const diversi = ![...l.ff].some(f => p.ff.has(f));
      let w1 = l.g.findIndex((g, i) => i && g.pre); w1 = w1 < 0 ? l.x1 - l.x0 : l.g[w1 - 1].x + l.g[w1 - 1].w - l.x0;
      const forzato = p.x1 + .25 * l.fs + w1 < Math.max(p.col, best.x1) - .6 * l.fs;
      const rientro = l.x0 - p.x0 > .7 * l.fs && !p.rientroCap && !(puntato && best.l.length === 1);
      const spazio = best.lead ? gap > best.lead * 1.13 : gap > 1.62 * l.fs;
      if (diversi && (spazio || forzato || centrati || best.l.length === 1)) { best.chiuso = 1; nuovo({ p: [] }); continue; }
      if (spazio || PUNTO.test(l.t) && (forzato || puntato || /[.:;]$/.test(p.t)) || (!centrati && (forzato || rientro))) {
        best.chiuso = 1; nuovo(spazio && best.l.length === 1 && gap > 1.5 * l.fs && !puntato ? { p: [] } : best.frame); P.at(-1).gap = gap; continue;
      }
      best.l.push(l); best.lead = best.lead ? Math.max(best.lead, gap) : gap; best.x0 = Math.min(best.x0, l.x0); best.x1 = Math.max(best.x1, l.x1);
    }
    const F = [...new Set(P.map(b => b.frame))];
    return F.sort((a, b) => a.p[0].l[0].g[0].n - b.p[0].l[0].g[0].n);
  }

  // Analisi completa della pagina: cornici con paragrafi, marcature di stile, geometria
  function analizza(page) {
    const op = listaOp(page); if (!op) return { cornici: [], par: [] };
    let gl = lettere(page, op); const sc = scansioni[page.pageNumber];
    if (sc && gl.filter(g => !bianco(g.u)).length < 20) gl = daScansione(sc);
    const L = righe(gl);
    const F = blocchi(L), vp = page.getViewport({ scale: 1 });
    const tx = L.filter(l => !l.guida);
    const pl = Math.min(...tx.map(l => l.x0)), pr = Math.max(...tx.map(l => l.x1));
    const par = [];
    for (const f of F) {
      f.x0 = Math.min(...f.p.map(p => p.x0)); f.x1 = Math.max(...f.p.map(p => p.x1)); f.fs = f.p[0].fs;
      const ls = f.p.flatMap(p => p.l), ult = ls.at(-1), singola = f.p.every(p => p.l.length === 1);
      f.lead = mediana(f.p.filter(p => p.lead).map(p => p.lead)) || 1.2 * f.fs;
      f.y0 = ls[0].y; f.y1 = ult.y;
      const altri = L.filter(l => !ls.includes(l));
      // allineamento
      const n = ls.length, mezzo = l => (l.x0 + l.x1) / 2;
      const varia = (v) => Math.max(...v) - Math.min(...v);
      f.al = 'left';
      const sotto = altri.filter(l => l.y > f.y1 && l.y < f.y1 + 5 * f.fs && Math.min(l.x1, f.x1) - Math.max(l.x0, f.x0) > .4 * (f.x1 - f.x0) && l.x1 - l.x0 > f.x1 - f.x0).sort((a, b) => a.y - b.y)[0];
      if (n > 1 && !ls.some(l => l.rientroCap) && varia(ls.map(l => l.x0)) > .8 * f.fs) {
        if (varia(ls.map(mezzo)) < .5 * f.fs) f.al = 'center'; else if (varia(ls.map(l => l.x1)) < .3 * f.fs) f.al = 'right';
      } else if (n > 1 && !ls.some(l => l.rientroCap) && Math.min(varia(ls.map(l => l.x0)), varia(ls.map(l => l.x1))) > .3 * f.fs && varia(ls.map(mezzo)) < .2 * f.fs) f.al = 'center';
      else if (n === 1 && !altri.some(l => Math.abs(l.y - f.y0) < .5 * f.fs)) {
        if (sotto && Math.abs(mezzo(sotto) - mezzo(ls[0])) < .5 * f.fs && f.x0 > sotto.x0 + 1.2 * f.fs) f.al = 'center';
        else if (Math.abs(mezzo(ls[0]) - vp.width / 2) < .4 * f.fs && f.x0 > pl + 2 * f.fs) f.al = 'center';
      }
      if (f.al === 'left') { const pieni = f.p.flatMap(p => p.l.slice(0, -1)); if (pieni.length > 2 && pieni.filter(l => f.x1 - l.x1 < .35 * f.fs).length > .8 * pieni.length) f.al = 'justify'; }
      // spazio disponibile
      const alto = f.y0 - .8 * f.fs, basso = f.y1 + .25 * f.fs, banda = altri.filter(l => l.y > alto && l.y - .7 * l.fs < basso);
      const dx = Math.min(...banda.filter(l => l.x0 >= f.x1 - 1).map(l => l.x0), 1e9) - .7 * f.fs, sx = Math.max(...banda.filter(l => l.x1 <= f.x0 + 1).map(l => l.x1), -1e9) + .7 * f.fs;
      const w = f.x1 - f.x0; let X0 = f.x0, X1 = f.x1;
      if (singola) {
        const col = Math.max(sotto ? sotto.x1 : 0, ...ls.map(l => l.col));
        if (f.al === 'center') { const m = mezzo(ls[0]), h = Math.max(w / 2, Math.min(dx - m, m - sx, sotto ? Math.max(w / 2, (sotto.x1 - sotto.x0) / 2) : w * .75, vp.width / 2 - 20)); X0 = m - h; X1 = m + h; }
        else X1 = Math.max(X1, Math.min(dx, Math.max(col, dx < 1e8 && dx - f.x1 < 1.5 * w + 4 * f.fs ? dx : Math.min(pr, f.x1 + Math.max(.35 * w, 3 * f.fs)))));
      } else if (f.al === 'left') X1 = Math.max(X1, Math.min(dx, Math.max(...ls.map(l => l.col))));
      else if (f.al === 'center') { const h = Math.min(.06 * w, dx - X1, X0 - sx); if (h > 0) { X0 -= h; X1 += h; } }
      f.X0 = X0; f.X1 = X1; f.singola = singola;
      const ost = Math.min(...altri.filter(l => l.y > f.y1 + .3 * f.fs && l.x0 < X1 && l.x1 > X0).map(l => l.y - 1.35 * l.fs), vp.height - 14) - .25 * f.fs;
      f.fondo = Math.max(f.y1, Math.min(ost, f.y1 + .4 * f.lead));
      for (const p of f.p) {
        p.n = par.length; p.frame = f; par.push(p);
        const p0 = p.l[0], resto = p.l.slice(1), base = resto.length ? Math.min(...resto.map(l => l.x0)) : p0.x0;
        p.rientro = f.al === 'left' || f.al === 'justify' ? p0.x0 - f.x0 : 0;
        p.sporge = f.al === 'left' || f.al === 'justify' ? (resto.length ? base - f.x0 : PUNTO.test(p0.t) ? (f.p.find(q => q.sporge > q.rientro)?.sporge ?? p.rientro) : Math.min(p.rientro, 0)) : 0;
        marca(p);
      }
    }
    return { cornici: F, par, ocr: gl.length > 0 && gl.filter(g => g.inv).length > gl.length * .6, vuota: gl.filter(g => !bianco(g.u)).length < 20 };
  }

  function marca(p) {
    const st = new Map(), seq = []; p.icone = [];
    p.l.forEach((l, li) => {
      l.g.forEach((g, i) => {
        if (g.ic) { p.icone.push(g.ic); seq.push({ u: `{${p.icone.length}}`, ic: 1, pre: i ? g.pre : li > 0 }); return; }
        const k = g.f.name + '|' + g.c + '|' + (g.sk ? 1 : 0);
        let s = st.get(k); if (!s) st.set(k, s = { f: g.f, c: g.c, sk: g.sk, n: 0, z: 0, ls: 0, k: 0 });
        s.n++; s.z += g.fs; s.ls += g.ls; s.k += g.k;
        let pre = i ? g.pre : li > 0;
        if (!i && li && seq.length > 1 && !seq.at(-1).ic && /[-‐\u00ad]/.test(seq.at(-1).u) && /\p{Ll}/u.test(g.u) && /\p{L}/u.test(seq.at(-2).u)) { seq.pop(); pre = false; }
        seq.push({ u: g.u, s, pre, li: !i && li > 0 && /[.:;!?\d)]$/.test(p.l[li - 1].t) });
      });
    });
    const S = [...st.values()].sort((a, b) => b.n - a.n);
    S.forEach((s, i) => { s.i = i; s.z = s.z / s.n; s.ls /= s.n; s.k /= s.n; });
    let src = '', cur = 0;
    for (const q of seq) {
      if (q.ic) { if (q.pre) src += ' '; src += q.u; continue; }
      const k = /[\p{L}\p{N}]/u.test(q.u) || q.u >= '\ue000' && q.u <= '\uf8ff' ? q.s.i : (q.s.i === cur ? cur : /[^\x00-\u024f\u2010-\u2026]/.test(q.u) ? q.s.i : cur && q.pre ? 0 : cur);
      if (k !== cur && cur) { src += `</${cur}>`; }
      if (q.pre) src += ' ';
      if (k !== cur && k) src += (q.li ? '\u0001' : '') + `<${k}>`;
      cur = k; src += q.u;
    }
    if (cur) src += `</${cur}>`;
    p.stili = S; const grezzo = src.replace(/<\/(\d+)>( ?)<\1>/g, '$2'); p.src = grezzo.replace(/\u0001/g, '');
    p.acapo = (grezzo.match(/\u0001?<\d+>/g) || []).map(x => x[0] === '\u0001');
    p.src0 = p.icone.length ? p.src.replace(/\{\d+\}/g, ' ').replace(/ +/g, ' ').trim() : p.src; // com'era il testo prima di riconoscere le icone
    p.puro = p.src.replace(/<\/?\d+>|\{\d+\}/g, '').trim();
    const let_ = p.puro.replace(/[^\p{L}]/gu, '');
    p.maiusc = let_.length > 3 && let_ === let_.toUpperCase();
    p.serve = /\p{L}{2}/u.test(p.puro) && !/^[\d\s+\-–—×x/%.,()]*d\d[\d\s+\-–—d()]*$/.test(p.puro);
  }

  /* ---------- impaginazione ---------- */
  const COMPOSTI = { à: 'à', è: 'è', é: 'é', ò: 'ò', ó: 'ó', ù: 'ù', À: 'À', È: 'È', É: 'É', Ì: 'Ì', Ò: 'Ò', Ù: 'Ù' };
  const SIMILI = { '’': "'", "'": '’', '“': '"', '”': '"', '–': '-', '—': '–', '‘': '’' };
  // font che disegna le minuscole come maiuscole: l'italiano va scritto tutto in maiuscolo
  function capitali(f) {
    if (!f.incorporato || !f.g.size) return false; if (f.nc === f.g.size) return f.cap; f.nc = f.g.size;
    mctx.font = `${f.natCss}100px "${f.o.loadedName}"`;
    const h = t => [...t].filter(c => f.g.get(c)?.ok).map(c => mctx.measureText(f.g.get(c).ch).actualBoundingBoxAscent).filter(x => x > 5);
    const b = h('acemnorsuvwxz'), a = h('bdfhklBDEFHIKLMNPRT');
    return f.cap = b.length > 2 && a.length > 1 && mediana(b) > .93 * mediana(a);
  }
  function nativo(f, ch) {
    const g = f.g.get(ch); if (g?.ok) return { ch: g.ch, w: g.w };
    if (f.cap) { const q = f.g.get(ch.toLowerCase()); if (q?.ok) return { ch: q.ch, w: q.w }; const b = COMPOSTI[ch] && f.g.get(ch.normalize('NFD')[0].toLowerCase()); if (b?.ok) return { ch: b.ch, w: b.w, acc: /[ÉÓ]/.test(ch) ? 1 : -1 }; }
    if (SIMILI[ch] && f.g.get(SIMILI[ch])?.ok) { const q = f.g.get(SIMILI[ch]); return { ch: q.ch, w: q.w }; }
    if (COMPOSTI[ch]) { const b = f.g.get(ch.normalize('NFD')[0]); if (b?.ok) return { ch: b.ch, w: b.w, acc: /[éóÉ]/.test(ch) ? 1 : -1 }; }
    return null;
  }
  function riserva(f) { // carattere sostitutivo, adattato alla larghezza dell'originale
    if (f.ris) return f.ris;
    mctx.font = `${f.css}100px ${f.fam}`; let a = 0, b = 0;
    for (const [u, g] of f.g) if (/[a-zA-Z]/.test(u)) { a += g.w * 100; b += mctx.measureText(u).width; }
    f.nris = f.g.size; return f.ris = { k: b ? Math.min(1.15, Math.max(.78, a / b)) : 1, m: new Map() };
  }
  function metrica(f, ch, usaNativo) {
    if (usaNativo) { const n = nativo(f, ch); if (n) return n; }
    const r = riserva(f); let w = r.m.get(ch);
    if (w === undefined) { mctx.font = `${f.css}100px ${f.fam}`; r.m.set(ch, w = mctx.measureText(ch).width / 100 * r.k); }
    return { ch, w, r: r.k };
  }
  function fontNativi(par, tm) { // quali font originali hanno abbastanza lettere per l'italiano
    const serve = new Map();
    for (const p of par) { const t = tm(p); if (t == null) continue; for (const q of segmenti(p, t)) { let s = serve.get(q.s.f); if (!s) serve.set(q.s.f, s = new Map()); for (const c of q.t) if (/[\p{L}\p{N}]/u.test(c)) s.set(c, (s.get(c) || 0) + 1); } }
    const ok = new Map();
    for (const [f, s] of serve) { if (f.ris && f.nris !== f.g.size) f.ris = null; { let m = 0, t = 0; for (const [c, k] of s) { t += k; if (!nativo(f, c)) m += k; } ok.set(f, f.incorporato && m <= t * .025); } }
    return ok;
  }
  function segmenti(p, t) {
    if (p.acapo.includes(true) && (t.match(/<\d+>/g) || []).length === p.acapo.length) { let i = 0; t = t.replace(/ ?<\d+>/g, m => p.acapo[i++] ? '\n' + m.trim() : m); }
    if (p.maiusc) t = t.toUpperCase();
    const out = []; let cur = 0;
    for (const q of t.split(/(<\/?\d+>|\{\d+\})/)) {
      const j = q.match(/^\{(\d+)\}$/); if (j && p.icone[j[1] - 1]) { out.push({ s: p.stili[cur], t: '', ic: p.icone[j[1] - 1] }); continue; }
      const m = q.match(/^<(\/?)(\d+)>$/);
      if (m) cur = m[1] ? 0 : p.stili[+m[2]] ? +m[2] : 0; else if (q) out.push({ s: p.stili[cur], t: capitali(p.stili[cur].f) ? q.toUpperCase() : q });
    }
    return out;
  }
  // sillabazione italiana essenziale
  function sillabe(w) {
    const m = w.toLowerCase(), V = /[aeiouàèéìòù]/, r = [];
    if (!/^\p{L}+[.,;:!?)»”]*$/u.test(w) || m.replace(/\P{L}/gu, '').length < 6) return r;
    for (let i = 2; i < m.length - 1; i++) {
      if (!V.test(m[i - 1])) continue;
      let j = i; while (j < m.length && /\p{L}/u.test(m[j]) && !V.test(m[j])) j++;
      const c = m.slice(i, j); if (!c || j >= m.length || !V.test(m[j])) continue;
      const k = c.length === 1 ? i : c[0] === c[1] || c.startsWith('cq') ? i + 1 : /^(s[^s]|[bcdfgptv][lr]|gn|gl|ch|gh)/.test(c) ? i : i + 1;
      if (k >= 2 && m.slice(k).replace(/\P{L}/gu, '').length >= 3) r.push(k);
    }
    return r;
  }

  function parole(p, t, ok) {
    const W = []; let w = null;
    for (const q of segmenti(p, t)) {
      const N = ok.get(q.s.f), z = q.s.z / p.fs;
      if (q.ic) { if (!w) W.push(w = { c: [], w: 0, t: '', sp: (N && q.s.f.g.get(' ')?.w || .25) * z }); const e = (q.ic.b[2] - q.ic.b[0]) / p.fs; w.c.push({ ic: q.ic, s: q.s, z, e, m: { w: 0, ch: '' } }); w.w += e; w.t += '\ue000'; continue; }
      for (const ch of q.t) {
        if (/\s/.test(ch)) { if (ch === '\n' && W.length) W.at(-1).nl = 1; w = null; continue; }
        if (!w) W.push(w = { c: [], w: 0, t: '', sp: (N && q.s.f.g.get(' ')?.w || .25) * z });
        const m = metrica(q.s.f, ch, N), e = (m.w * (q.s.k || 1) + q.s.ls) * z;
        w.c.push({ m, s: q.s, z, e }); w.w += e; w.t += ch;
      }
    }
    if (W.length > 1 && p.sporge > p.rientro && PUNTO.test(W[0].t + ' ')) W[0].w = Math.max(W[0].w, (p.sporge - p.rientro) / p.fs - W[1].sp);
    return W;
  }
  // tutte le misure in "em" del paragrafo: basta moltiplicare per il corpo
  function componi(f, P, s) {
    const R = []; let y = f.y0, max = 0;
    P.forEach(({ p, W }, pi) => {
      const fs = p.fs * s, lead = f.lead * s;
      if (pi) y += Math.max(lead, p.gap - f.lead + lead);
      let coda = [...W], prima = true;
      while (coda.length) {
        const x = f.X0 + (prima ? p.rientro : p.sporge), larg = f.X1 - x, riga = []; let u = 0;
        while (coda.length) {
          const w = coda[0], a = (riga.length ? w.sp * fs : 0) + w.w * fs;
          if (u + a <= larg + .02 * fs) { riga.push(w); u += a; coda.shift(); if (w.nl) break; continue; }
          if (f.al !== 'center' && larg - u > 2.2 * fs && (P.length > 1 || p.l.length > 2)) {
            let bk = null; const base = u + (riga.length ? w.sp * fs : 0);
            for (const k of sillabe(w.t)) { const ww = w.c.slice(0, k).reduce((q, c) => q + c.e, 0) + w.c[0].e * .6; if (base + ww * fs <= larg) bk = k; }
            if (bk) {
              const d = w.c[bk - 1], m = metrica(d.s.f, '-', !d.m.r), tr = { m, s: d.s, z: d.z, e: m.w * d.z };
              const A = w.c.slice(0, bk).concat(tr), B = w.c.slice(bk), S = v => v.reduce((q, c) => q + c.e, 0);
              riga.push({ ...w, c: A, w: S(A), nl: 0 }); u = base + S(A) * fs; coda[0] = { ...w, c: B, w: S(B), t: w.t.slice(bk) };
            }
          }
          if (!riga.length) { riga.push(w); u = w.w * fs; coda.shift(); max = Math.max(max, u - larg); }
          break;
        }
        R.push({ riga, x, y, u, larg, fs, fine: !coda.length || !!riga.at(-1).nl }); prima = false;
        if (coda.length) y += lead;
      }
    });
    return { R, y, max };
  }

  function disegna(ctx, an, tm, S) {
    const ok = fontNativi(an.par, tm), aree = [];
    for (const f of an.cornici) {
      const P = f.p.filter(p => tm(p) != null || f.p.some(q => tm(q) != null)).map(p => ({ p, W: null }));
      if (!P.length) continue;
      for (const q of P) { const t = tm(q.p) ?? q.p.src; for (const st of q.p.stili) if (!ok.has(st.f)) ok.set(st.f, st.f.incorporato); 
        let okp = ok; if (f.singola) for (const st of q.p.stili) if (!ok.get(st.f) && st.f.incorporato) { const c = segmenti(q.p, t).filter(g => g.s === st).map(g => g.t).join('').replace(/[^\p{L}\p{N}]/gu, ''); if (c && [...c].every(x => nativo(st.f, x))) (okp = new Map(okp)).set(st.f, true); }
        q.W = parole(q.p, t, okp); }
      let s = 1, c;
      for (; ; s -= .02) { c = componi(f, P, s); if (s <= .5 || (c.y <= f.fondo + .5 && c.max <= .5 && !(f.singola && s > .72 && c.R.length > P.length))) break; }
      f.scala = s;
      for (const r of c.R) {
        const spazi = r.riga.length - 1, resto = r.larg - r.u;
        let x = r.x + (f.al === 'center' ? resto / 2 : f.al === 'right' ? resto : 0);
        const extra = f.al === 'justify' && !r.fine && spazi && resto / spazi < .9 * r.fs ? resto / spazi : 0;
        r.riga.forEach((w, i) => {
          if (i) x += w.sp * r.fs + extra;
          const xw = x;
          for (const g of w.c) {
            if (g.ic) { if (g.ic.img) { const b = g.ic.b, q = r.fs * g.e / (b[2] - b[0]), o = g.ic.bordo; ctx.setTransform(S, 0, 0, S, 0, 0); ctx.drawImage(g.ic.img, x - o * q, r.y + (b[1] - g.ic.ly - o) * q, g.ic.img.width / g.ic.sc * q, g.ic.img.height / g.ic.sc * q); } x += g.e * r.fs; continue; }
            const z = r.fs * g.z, k = (g.m.r || 1) * (g.s.k || 1), F = g.s.f;
            ctx.setTransform(S * k, 0, S * (g.m.r ? 0 : g.s.sk), S, S * x, S * r.y);
            ctx.font = g.m.r ? `${F.css}${z}px ${F.fam}` : `${F.natCss}${z}px "${F.o.loadedName}", ${F.fam}`;
            ctx.fillStyle = g.s.col || g.s.c || '#1b1b1b';
            ctx.fillText(g.m.ch, 0, 0);
            if (g.m.acc) {
              const h = ctx.measureText(g.m.ch).actualBoundingBoxAscent, c0 = g.m.w * z / 2, a = g.m.acc, b = z * (F.bold ? .1 : .065);
              ctx.beginPath(); ctx.moveTo(c0 + a * .13 * z, -h - .19 * z); ctx.lineTo(c0 + a * .13 * z - a * b * 1.5, -h - .19 * z); ctx.lineTo(c0 - a * .08 * z, -h - .05 * z); ctx.lineTo(c0 - a * .08 * z + a * b * .7, -h - .05 * z); ctx.fill();
            }
            x += g.e * r.fs;
          }
          x = xw + w.w * r.fs;
        });
      }
      aree.push(...P.map(({ p }) => p));
      f.righe = c.R;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return aree;
  }

  function fontT3(page, op, k) { while (k-- > 0) if (op.fnArray[k] === OPS.setFont) return infoFont(page, op.argsArray[k][0]); }

  // Disegna la pagina originale su c1 e quella tradotta su c2. tm(p) dà la traduzione del paragrafo o null
  async function pagina(page, scala, tm, c1, c2) {
    const vp = page.getViewport({ scale: scala });
    const dis = async c => { c.width = Math.round(vp.width); c.height = Math.round(vp.height); const x = c.getContext('2d', { willReadFrequently: true }); await page.render({ canvasContext: x, viewport: vp }).promise; return x; };
    if (!listaOp(page) || c1) { const t = c1 || document.createElement('canvas'); await dis(t); if (!c1) t.width = 0; }
    const an = analizza(page);
    if (!c2) return an;
    const cambi = [], coperti = [];
    const via = g => { cambi.push([g.a, g.i, g.a[g.i]]); g.a[g.i] = { ...g.a[g.i], fontChar: '', isInFont: false, accent: null }; };
    for (const f of an.cornici) if (f.p.some(p => tm(p) != null)) for (const p of f.p) for (const l of p.l) {
      if (l.g.some(g => g.inv)) coperti.push([l, p]);
      for (const g of l.g) { const o = g.orig || g; via(o); (o.dup || []).forEach(via); }
    }
    // icone citate nella traduzione: si ritagliano dal fondo e si ridisegnano accanto alle loro parole
    const usate = [], tolte = [], opl = listaOp(page);
    for (const f of an.cornici) if (f.p.some(p => tm(p) != null)) for (const p of f.p) { const t = tm(p) ?? p.src; for (const [, i] of t.matchAll(/\{(\d+)\}/g)) if (p.icone[i - 1]) usate.push(p.icone[i - 1]); }
    let x; try {
      let con = null;
      if (usate.length) {
        con = document.createElement('canvas'); await dis(con);
        for (const ic of usate) for (const { k, tipo } of ic.f) {
          if (typeof tipo === 'number') { const A = opl.argsArray[k][0], g = A[tipo]; if (typeof g !== 'number') { cambi.push([A, tipo, g]); A[tipo] = -g.width * 1000 * (fontT3(page, opl, k)?.fm || .001); } continue; }
          tolte.push([k, opl.fnArray[k], opl.argsArray[k]]); opl.fnArray[k] = tipo === 'via' ? OPS.endPath : OPS.markPoint; opl.argsArray[k] = tipo === 'via' ? null : ['x'];
        }
      }
      x = await dis(c2);
      if (con) {
        const y = con.getContext('2d', { willReadFrequently: true });
        for (const ic of new Set(usate)) {
          const o = ic.bordo = 1, X = Math.max(0, Math.floor((ic.b[0] - o) * scala)), Y = Math.max(0, Math.floor((ic.b[1] - o) * scala)), w = Math.ceil((ic.b[2] - ic.b[0] + 2 * o) * scala), h = Math.ceil((ic.b[3] - ic.b[1] + 2 * o) * scala);
          const B = y.getImageData(X, Y, w, h), A = x.getImageData(X, Y, w, h).data, d = B.data;
          for (let i = 0; i < d.length; i += 4) d[i + 3] = Math.min(255, Math.max(Math.abs(d[i] - A[i]), Math.abs(d[i + 1] - A[i + 1]), Math.abs(d[i + 2] - A[i + 2])) * 5);
          const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').putImageData(B, 0, 0); ic.img = c; ic.sc = scala;
        }
        con.width = 0;
      }
    } finally { for (const [k, f, a] of tolte.reverse()) { opl.fnArray[k] = f; opl.argsArray[k] = a; } for (const [a, i, g] of cambi.reverse()) a[i] = g; }
    for (const [l, p] of coperti) { // scansioni con testo OCR: si copre la riga con il colore della carta
      const a = Math.max(0, (l.x0 - .15 * l.fs) * scala | 0), b = Math.max(0, (l.y - .95 * l.fs) * scala | 0), w = Math.max(2, (l.x1 - l.x0 + .3 * l.fs) * scala | 0), h = Math.max(2, 1.4 * l.fs * scala | 0);
      const d = x.getImageData(a, b, w, h).data, bordo = []; for (let i = 0; i < w; i += 2) for (const r of [0, h - 1]) { const o = (r * w + i) * 4; bordo.push([d[o], d[o + 1], d[o + 2]]); }
      const col = [0, 1, 2].map(k => mediana(bordo.map(q => q[k])));
      x.fillStyle = `rgb(${col})`; x.fillRect(a, b, w, h);
      if (l !== p.l[0]) continue; // colore delle lettere: i punti della prima riga più lontani dal fondo
      const punti = []; for (let i = 0; i < d.length; i += 4) punti.push([Math.abs(d[i] - col[0]) + Math.abs(d[i + 1] - col[1]) + Math.abs(d[i + 2] - col[2]), i]);
      punti.sort((u, v) => v[0] - u[0]); const top = punti.slice(0, Math.max(3, punti.length * .04 | 0)), c = [0, 1, 2].map(k => mediana(top.map(q => d[q[1] + k])));
      const stacco = c.reduce((q, v, k) => q + Math.abs(v - col[k]), 0) > 200;
      p.stili.forEach(s => s.col = stacco ? `rgb(${c})` : col[0] * .3 + col[1] * .6 + col[2] * .1 > 120 ? '#1d1a18' : '#f6f2ea');
    }
    an.aree = disegna(x, an, tm, scala);
    return an;
  }
  return { pagina, reset, pronto, usaScansioni };
})();
