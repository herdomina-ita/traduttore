// Motore: legge il testo di una pagina PDF con posizioni, font e colori, lo toglie dalla pagina e reimpagina la traduzione.
const Motore = (() => {
  const OPS = pdfjsLib.OPS, T = pdfjsLib.Util.transform;
  const fonts = new Map(); // font del documento: glifi visti finora
  const FONT_WEB = ['EB Garamond', 'Source Sans 3', 'Barlow Condensed', 'Cabin Condensed', 'Pirata One'];
  const carica = async (nome, url) => { try { const f = new FontFace(nome, typeof url === 'string' ? `url(${url})` : url); await f.load(); document.fonts.add(f); FONT_WEB.push(nome); return true; } catch { return false; } }; // carattere in più, disponibile solo dove è stato salvato
  const mctx = document.createElement('canvas').getContext('2d');
  const reset = () => fonts.clear();
  const pronto = () => Promise.all(FONT_WEB.flatMap(f => ['', 'bold ', 'italic ', 'italic bold '].map(s => document.fonts.load(`${s}20px "${f}"`).catch(() => 0))));

  function listaOp(page) {
    let r = null;
    for (const s of page._intentStates.values()) if (s.operatorList?.lastChunk && s.displayReadyCapability) r = s.operatorList;
    return r;
  }

  const chi = f => f.chi || f.name; // identità del carattere, uguale per le copie dello stesso font
  function infoFont(page, name) {
    let f = fonts.get(name);
    if (f) return f;
    let o; try { o = page.commonObjs.get(name); } catch { return null; }
    if (!o) return null;
    const n = (o.name || '') + '';
    const sans = /sans|arial|helv|gill|frutiger|myriad|futura|univers|calibri|verdana|tahoma|grotes|gothic|\bdin|lato|roboto|scala.?s/i.test(n) || (o.fallbackName === 'sans-serif' && !/serif|times|garamond|roman|mrs|book|caslon|crimson|minion|bembo|goudy|palat|jenson|sabon|baskerv|antiqua|centur|bodoni|cambria|georgia|didot|cardo|text/i.test(n));
    const cond = /cond|narrow|compress/i.test(n);
    const bold = /bold|black|heavy|demi/i.test(n) || !!o.bold, ital = /italic|obli|(^|[^a-z])ital(?![a-z])/i.test(n) || /Ital(?![a-z])/.test(n) || !!o.italic, vero = n.replace(/^[A-Z]{6}\+/, ''); // «Capitalist» non è un corsivo
    f = { o, name, noto: /sans|arial|helv|gill|frutiger|myriad|futura|univers|calibri|verdana|tahoma|grotes|\bdin|lato|roboto|serif|times|garamond|roman|book|caslon|crimson|minion|bembo|goudy|palat|jenson|sabon|baskerv|antiqua|centur|bodoni|cambria|georgia|didot|cardo/i.test(n), chi: vero && !/^(CIDFont|F\d+|TT\d+|T\d+_?\d*|C\d+_?\d*|Font\d*)$/i.test(vero) && !o.isType3Font ? vero + (bold ? 'b' : '') + (ital ? 'i' : '') : name, g: new Map(), fm: (o.fontMatrix || [0.001])[0], t3: !!o.isType3Font, incorporato: !o.missingFile && !o.isType3Font && !!o.loadedName, bold, ital,
      css: `${ital ? 'italic ' : ''}${bold ? 'bold ' : ''}`, anonimo: !n || /(^|\+)(CIDFont|F\d+|TT\d+|T\d+_?\d*|C\d+_?\d*|Font\d*)$/i.test(n),
      fam: `"${/cabin/i.test(n) ? FONT_WEB[3] : cond ? FONT_WEB[2] : sans ? FONT_WEB[1] : FONT_WEB[0]}", ${sans || cond ? 'sans-serif' : 'serif'}` };
    f.natCss = `${o.italic ? 'italic ' : ''}${o.black ? '900 ' : o.bold ? 'bold ' : ''}`;
    fonts.set(name, f);
    return f;
  }

  // Percorre le istruzioni di disegno e ricava ogni lettera con la sua posizione sulla pagina (punti, y verso il basso)
  const PITTURA = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.stroke, OPS.closeStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const TRATTI = new Set([OPS.fillStroke, OPS.eoFillStroke, OPS.stroke, OPS.closeStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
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
    const out = [], stack = [], figure = out.figure = [], grandi = out.grandi = []; const velate = out.velate = []; let via = null, masc = 0, velo = 0, geo = []; const gruppi = [];
    const figura = (b, k, tipo) => { b = interseca(b, s.clip); const w = b[2] - b[0], h = b[3] - b[1]; if (s.al < .4 || velo || masc) { if (w > 0 && h > 0 && w < 60 && h < 60) velate.push({ b, k, tipo }); return; } if (!masc && w > 0 && h > 0 && (w > 14 || h > 14 || tipo !== 'img')) grandi.push({ b, img: tipo === 'img' }); if (!masc && w > 0 && h > 0 && (tipo !== 'img' || w > 1.2 && h > 1.2) && (w < 90 || tipo === 'via') && h < 60) figure.push({ b, k, tipo, ...(w >= 90 ? { largo: 1 } : {}), ...(tipo === 'via' ? { geo: geo.length === 1 ? geo[0] : null, col: s.c, tr: TRATTI.has(op.fnArray[k]) ? { c: s.cs1 || '#000000', w: (s.lw ?? 1) * Math.sqrt(Math.abs(s.m[0] * s.m[3] - s.m[1] * s.m[2])) } : { c: s.c, pieno: 1 } } : {}) }); };
    let s = { m: page.getViewport({ scale: 1 }).transform, f: null, fs: 0, lead: 0, cs: 0, ws: 0, hs: 1, rise: 0, mode: 0, c: '#000000', al: 1, tm: [1, 0, 0, 1, 0, 0], x: 0, y: 0, lx: 0, ly: 0 };
    const push = () => stack.push({ ...s }), pop = () => { if (stack.length) s = stack.pop(); };
    const move = (x, y) => { s.x = s.lx += x; s.y = s.ly += y; };
    const font = (n, z) => { s.f = infoFont(page, n); s.fs = z; };
    op.fnArray.forEach((fn, k) => {
      const a = op.argsArray[k];
      switch (fn) {
        case OPS.save: push(); break;
        case OPS.beginGroup: { const v = !!a[0]?.smask || s.al < .4; const t = v && !a[0]?.smask ? 2 : v ? 1 : 0; gruppi.push(t); if (t === 2) velo++; else if (t) masc++; push(); break; }
        case OPS.endGroup: { pop(); const t = gruppi.pop(); if (t === 2) velo--; else if (t) masc--; break; }
        case OPS.restore: case OPS.paintFormXObjectEnd: case OPS.endAnnotation: pop(); break;
        case OPS.constructPath: { const z = misura(a[0], a[1]); if (z) { if (!via) geo = []; geo.push([a[0], a[1], s.m]); const b = riquadro(s.m, z); via = via ? [Math.min(via[0], b[0]), Math.min(via[1], b[1]), Math.max(via[2], b[2]), Math.max(via[3], b[3])] : b; } break; }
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
        case OPS.setGState: for (const [q, v] of a[0] || []) if (q === 'Font') font(v[0], v[1]); else if (q === 'ca') s.al = v; break; // filigrane quasi trasparenti: sono sfondo, non icone
        case OPS.setCharSpacing: s.cs = a[0]; break;
        case OPS.setWordSpacing: s.ws = a[0]; break;
        case OPS.setHScale: s.hs = a[0] / 100; break;
        case OPS.setTextRise: s.rise = a[0]; break;
        case OPS.setTextRenderingMode: s.mode = a[0]; break;
        case OPS.setFillRGBColor: s.c = pdfjsLib.Util.makeHexColor(a[0], a[1], a[2]); break;
        case OPS.setFillColorN: s.c = null; break;
        case OPS.setStrokeRGBColor: s.cs1 = pdfjsLib.Util.makeHexColor(a[0], a[1], a[2]); break;
        case OPS.setLineWidth: s.lw = a[0]; break;
        case OPS.showText: {
          if (s.f?.t3 && s.fs) { // caratteri disegnati (tipo 3): spesso sono icone
            const M = T(s.m, s.tm), fs = Math.abs(s.fs); let x = 0;
            a[0].forEach((g, i) => { if (typeof g === 'number') { x -= g * fs / 1000; return; } const w = g.width * fs * s.f.fm; if (w > 0) figura(riquadro(M, [s.x + x * s.hs, s.y + s.rise - .2 * fs, s.x + (x + w) * s.hs, s.y + s.rise + .85 * fs]), k, i); x += w + s.cs + (g.isSpace ? s.ws : 0); });
            s.x += x * s.hs; break;
          }
          if (!s.f || !s.fs) break;
          const dir = s.fs < 0 ? -1 : 1, fs = Math.abs(s.fs), M = T(s.m, s.tm), hs = s.hs * dir;
          const sy = Math.abs(M[3]), E = fs * sy, kx = M[0] * hs;
          const dritto = kx > 0 && M[3] * dir < 0 && Math.abs(M[1]) < .07 * Math.abs(M[0]);
          let x = 0;
          a[0].forEach((g, i) => {
            if (typeof g === 'number') { x -= g * fs / 1000; return; }
            const w = g.width * fs * s.f.fm, adv = w + ((g.isSpace ? s.ws : 0) + s.cs) * dir;
            const u = /^[ºª]$/.test(g.unicode) ? g.unicode : (g.unicode || '').normalize('NFKC');
            const px = s.x + x * hs, py = s.y + s.rise;
            x += adv;
            if (!dritto) return;
            if ([...u].length === 1 && !g.accent && !s.f.g.has(u)) s.f.g.set(u, { ch: g.fontChar, w: g.width * s.f.fm, ok: !!g.isInFont });
            out.push({ u: u || ' ', x: M[0] * px + M[2] * py + M[4], y: M[1] * px + M[3] * py + M[5], w: w * kx, adv: adv * kx, fs: E, f: s.f, c: s.c, k: kx / sy, rot: Math.abs(M[1]) > .012 * M[0] ? M[1] / M[0] : 0,
              sk: Math.abs(M[2]) > .08 * sy && Math.abs(M[2] / M[3] - M[1] / M[0]) > .05 && Math.abs(M[2] / M[3] + M[1] / M[0]) > .05 ? -M[2] / M[3] : 0, ls: s.cs * dir * kx / E, inv: s.mode === 3 || s.mode === 7, a: a[0], i, n: out.length });
          });
          s.x += x * hs;
        }
        break;
        default:
          if (IMMAGINI.has(fn)) figura(riquadro(s.m, [0, 0, 1, 1]), k, 'img');
          else if (PITTURA.has(fn)) { if (via && geo.length === 1 && via[3] - via[1] < 1.6 && via[2] - via[0] > 6 && !masc && !velo) (out.linee ||= []).push({ b: via, k, c: TRATTI.has(fn) ? s.cs1 || '#000000' : s.c, h: TRATTI.has(fn) ? (s.lw || 1) * Math.sqrt(Math.abs(s.m[0] * s.m[3] - s.m[1] * s.m[2])) : via[3] - via[1] }); if (via) figura(via, k, 'via'); via = null; }
      }
    });
    vettoriali(out);
    contorni(out);
    etichette(out);
    spaziature(out);
    return out;
  }
  // un'immagine con sopra la scritta è lo sfondo di un'etichetta, non un'icona
  function etichette(out) {
    const G = out.filter(g => !bianco(g.u)), fondi = [];
    out.figure = out.figure.filter(q => {
      if (q.tipo !== 'img') return true; const [x0, y0, x1, y1] = q.b, d = G.filter(g => { const x = g.x + g.w / 2, y = g.y - .3 * g.fs; return x > x0 && x < x1 && y > y0 && y < y1; }); if (!d.length) return true;
      const a = Math.min(...d.map(g => g.x)), b = Math.max(...d.map(g => g.x + g.w)), z = d[0].fs; const centro = Math.abs(d.reduce((t, g) => t + g.y - .3 * g.fs, 0) / d.length - (y0 + y1) / 2) < .34 * (y1 - y0), alto = y1 - y0 > 1.8 * z && centro; const larga = x1 - x0 > 1.5 * z && (centro || x1 - x0 > 4 * z); if (!alto && !(larga && (b - a > .5 * (x1 - x0) || a - x0 > .3 * z && x1 - b > .3 * z))) return true; fondi.push(q.b); return false;
    });
    // le altre fette della stessa etichetta: stessa larghezza sopra o sotto, stessa altezza a fianco
    const eq = (a, b) => Math.abs(a - b) < .5, tocca = (a, b) => eq(a[0], b[0]) && eq(a[2], b[2]) && (Math.abs(a[3] - b[1]) < .6 || Math.abs(b[3] - a[1]) < .6) || eq(a[1], b[1]) && eq(a[3], b[3]) && (Math.abs(a[2] - b[0]) < .6 || Math.abs(b[2] - a[0]) < .6);
    for (const b of fondi) out.figure = out.figure.filter(q => { if (q.tipo !== 'img' || !tocca(q.b, b)) return true; fondi.push(q.b); return false; });
  }
  // Loghi e figure che il testo aggira. Resta fuori ciò che sta sotto le scritte (sfondi, riquadri)
  function ostacoli(out, vp) {
    const G = out.filter(g => !bianco(g.u)); if (!G.length || !out.grandi?.length) return [];
    const z = mediana(G.map(g => g.fs)), W = vp.width, H = vp.height, piccola = b => b[2] - b[0] < .75 * W && b[3] - b[1] < .75 * H;
    let R = out.grandi.filter(q => q.img && piccola(q.b)).map(q => [...q.b]);
    const V = out.grandi.filter(q => !q.img && piccola(q.b)); // disegni fatti di tracciati: pezzi che si toccano formano una figura sola
    if (V.length < 2500) {
      let C = []; for (const { b } of V) { const n = [...b]; C = C.filter(c => { if (c[0] > n[2] + 1 || c[2] < n[0] - 1 || c[1] > n[3] + 1 || c[3] < n[1] - 1) return true; n[0] = Math.min(n[0], c[0]); n[1] = Math.min(n[1], c[1]); n[2] = Math.max(n[2], c[2]); n[3] = Math.max(n[3], c[3]); return false; }); C.push(n); }
      R.push(...C.filter(piccola));
    }
    R = R.filter(b => b[2] - b[0] > 2.2 * z && b[3] - b[1] > 1.6 * z);
    return R.filter(b => { // lettere nel cuore della figura: è uno sfondo
      const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, rx = (b[2] - b[0]) / 2, ry = (b[3] - b[1]) / 2; let n = 0;
      for (const g of G) { const x = (g.x + g.w / 2 - cx) / rx, y = (g.y - .3 * g.fs - cy) / ry; if (Math.abs(x) < .3 && Math.abs(y) < .9 && ++n > 5) return false; } return true;
    });
  }
  // riga di una colonna centrata, anche accanto a una figura: stesso centro delle vicine, inizi quasi tutti diversi
  function centrata(T, l) {
    const m = l.x0 + l.x1, C = T.filter(q => Math.abs(q.fs / l.fs - 1) < .1 && Math.abs(q.y - l.y) < 6 * l.fs && Math.abs(q.x0 + q.x1 - m) < .9 * l.fs).sort((a, b) => a.y - b.y), i = C.indexOf(l), V = [l];
    for (const d of [-1, 1]) for (let k = i + d, y = l.y; C[k] && Math.abs(C[k].y - y) < 1.6 * l.fs; k += d) { d < 0 ? V.unshift(C[k]) : V.push(C[k]); y = C[k].y; }
    if (V.length < 3) return false; const X = V.map(q => q.x0); let n = 0; for (let k = 1; k < X.length; k++) if (Math.abs(X[k] - X[k - 1]) > .1 * l.fs) n++;
    return n > 1 && n >= .7 * (X.length - 1) && Math.max(...X) - Math.min(...X) > .5 * l.fs;
  }
  // per ogni riga: quale figura la accorcia a destra (od) o la spinge a sinistra (os)
  function aggira(L, O) {
    const T = L.filter(l => !l.guida);
    for (const l of T) {
      const pari = q => Math.abs(q.fs / l.fs - 1) < .1 && Math.abs(q.y - l.y) < 16 * l.fs, m = (l.x0 + l.x1) / 2, V = O.filter(o => o[1] < l.y + .35 * l.fs && o[3] > l.y - .95 * l.fs); if (!V.length) continue;
      const D = Math.max(...T.filter(q => pari(q) && Math.abs(q.x0 - l.x0) < 2.2 * l.fs).map(q => q.x1)), S = Math.min(...T.filter(q => pari(q) && Math.abs(q.x1 - l.x1) < 2.2 * l.fs).map(q => q.x0));
      l.od = V.filter(o => (o[0] + o[2]) / 2 > l.x1 - .5 * l.fs && o[0] < D - .5 * l.fs && o[2] > l.x1).sort((a, b) => a[0] - b[0])[0]; l.os = V.filter(o => (o[0] + o[2]) / 2 < l.x0 + .5 * l.fs && o[2] > S + .5 * l.fs && o[0] < l.x0).sort((a, b) => b[2] - a[2])[0];
      const fila = x => T.filter(q => Math.abs(q.fs / l.fs - 1) < .1 && Math.abs(q.y - l.y) < 16 * l.fs && Math.abs(q.x0 - x) < .4 * l.fs).length; if (T.some(q => q !== l && Math.abs(q.y - l.y) < 1.8 * l.fs && Math.abs(q.x0 + q.x1 - 2 * m) < .6 * l.fs && Math.abs(q.x0 - l.x0) > .3 * l.fs)) l.od = l.os = null; if (centrata(T, l)) l.od = l.os = null; // solo nelle colonne di testo allineate a sinistra
      if (l.od && fila(l.x0) < 4) l.od = null; if (l.os && fila(S) < 4) l.os = null;
      if (l.os && l.x0 - S < .5 * l.fs) l.os = null; if (l.od && D - l.x1 < .5 * l.fs) l.od = null;
    }
    // figura stampata dentro lo sfondo: non si vede come oggetto, ma in una colonna allineata le righe si accorciano a metà frase
    for (const lato of ['od', 'os']) for (const a of T) {
      if (a[lato]) continue; const d = lato === 'od', fisso = l => d ? l.x0 : l.x1, mobile = l => d ? l.x1 : l.x0;
      const col = T.filter(q => Math.abs(q.fs / a.fs - 1) < .06 && Math.abs(q.y - a.y) < 45 * a.fs && Math.abs(fisso(q) - fisso(a)) < .4 * a.fs); if (col.length < 6) continue;
      const B = d ? Math.max(...col.map(mobile)) : Math.min(...col.map(mobile)), pieno = q => Math.abs(mobile(q) - B) < .4 * a.fs; if (pieno(a) || col.filter(pieno).length < .45 * col.length) continue;
      const corsa = [a]; for (const q of col.filter(q => q.y > a.y).sort((p, q) => p.y - q.y)) { if (q.y - corsa.at(-1).y > 1.7 * a.fs || pieno(q) || q[lato]) break; corsa.push(q); }
      const minuscole = corsa.slice(1).filter(q => /^\p{Ll}/u.test(testo(q))).length; if (corsa.length < 3 || minuscole < .6 * (corsa.length - 1) || corsa.some(q => PUNTO.test(testo(q)))) continue;
      if (!d && T.some(q => PALLINO.test(q.g[0].u) && q.g[1]?.pre && q.y < a.y && a.y - q.y < 16 * a.fs && Math.abs(q.g[1].x - a.x0) < .5 * a.fs)) continue; // seguito di una voce col pallino, non una figura
      const m = d ? Math.min(...corsa.map(mobile)) : Math.max(...corsa.map(mobile)); if (Math.abs(m - B) < 2 * a.fs) continue;
      const sotto = () => T.find(q => q !== corsa.at(-1) && q.y > corsa.at(-1).y && q.y - corsa.at(-1).y < 1.7 * a.fs && Math.abs(q.fs / a.fs - 1) < .06 && q.x0 < a.x1 && q.x1 > a.x0);
      let u = sotto(); if (!d && u && u.x0 > B + 2 * a.fs && Math.abs(u.x0 - corsa.at(-1).x0) < 2.5 * a.fs) { corsa.push(u); u = sotto(); } // l'ultima riga, più corta
      const fine = corsa.at(-1).y + (u ? 0 : 2.4 * a.fs), o = d ? [m + .2 * a.fs, a.y - .7 * a.fs, B, fine] : [B, a.y - .7 * a.fs, m - .2 * a.fs, fine]; O.push(o); corsa.forEach(q => { q[lato] = o; });
    }
  }
  // distanza vera fra una lettera e la successiva: tiene conto degli avvicinamenti fatti dal grafico (per esempio dopo la A)
  function spaziature(out) {
    for (let i = 1; i < out.length; i++) {
      const g = out[i - 1], h = out[i]; if (g.f !== h.f || bianco(g.u) || bianco(h.u) || g.vett || Math.abs(g.y - h.y) > .02 * g.fs || h.x <= g.x) continue;
      const d = (h.x - g.x) / g.fs / (g.k || 1), q = g.f.g.get(g.u); if (!q || d > q.w * 1.02) continue; (q.viste ||= []).length < 9 && q.viste.push(d);
    }
  }
  const largo = q => { if (!q.viste) return q.w; const m = mediana(q.viste); return m < q.w - .03 ? m : q.w; };

  // Titoli convertiti in disegno: ogni lettera è un tracciato. Si riconosce confrontandola con le lettere dei caratteri conosciuti
  const LATO = 24, sagome = new Map(), memoria = new Map();
  const tl = document.createElement('canvas'); tl.width = 200; tl.height = 200; const tx2 = tl.getContext('2d', { willReadFrequently: true });
  const pic = document.createElement('canvas'); pic.width = pic.height = LATO; const px2 = pic.getContext('2d', { willReadFrequently: true });
  function sagoma(dis, b) { // b = ingombro [x0,y0,x1,y1] in unità di chi disegna
    const w = b[2] - b[0], h = b[3] - b[1]; px2.setTransform(1, 0, 0, 1, 0, 0); px2.clearRect(0, 0, LATO, LATO); px2.setTransform(LATO / w, 0, 0, LATO / h, -b[0] * LATO / w, -b[1] * LATO / h); dis(px2);
    const d = px2.getImageData(0, 0, LATO, LATO).data, o = new Uint8Array(LATO * LATO); for (let i = 0; i < o.length; i++) o[i] = d[i * 4 + 3]; return o;
  }
  function modelli(f) {
    const n = f.g.size; let m = sagome.get(f); if (m && m.n === n) return m; m = []; m.n = n; sagome.set(f, m);
    for (const [u, g] of f.g) {
      if (!g.ok || !/[\p{L}\p{N}]/u.test(u)) continue; tx2.setTransform(1, 0, 0, 1, 0, 0); tx2.font = `${f.natCss}100px "${f.o.loadedName}"`; const t = tx2.measureText(g.ch), b = [-t.actualBoundingBoxLeft, -t.actualBoundingBoxAscent, t.actualBoundingBoxRight, t.actualBoundingBoxDescent];
      if (b[2] - b[0] < 3 || b[3] - b[1] < 10) continue;
      m.push({ u, w: g.w, b, s: sagoma(x => { x.font = `${f.natCss}100px "${f.o.loadedName}"`; x.fillText(g.ch, 0, 0); }, b) });
    }
    return m;
  }
  let gotico = null;
  function fontGotico() { // il carattere salvato a parte, visto come un carattere del manuale
    if (gotico || !FONT_WEB.includes('Gotico carte')) return gotico;
    const G = new Map(); mctx.font = '100px "Gotico carte"'; for (const u of 'ABCDEFGHIJKLMNOPRSTUVWYabcdefghiklmnoprstuvwxyz0123456789àèéìòùÈÀqQZ,.:!&’\'+-/ ') G.set(u, { ch: u, w: mctx.measureText(u).width / 100, ok: true });
    for (const [u, c] of [['tt', '\ue100'], ['Th', '\ue101'], ['fi', '\ue102'], ['ff', '\ue103']]) G.set(u, { ch: c, w: mctx.measureText(c).width / 100, ok: true }); // lettere legate
    return gotico = { o: { loadedName: 'Gotico carte', name: 'Gotico carte' }, name: 'gotico', g: G, fm: .001, incorporato: true, css: '', natCss: '', fam: '"Gotico carte"' };
  }
  function vettoriali(out) {
    const C = out.figure.filter(q => q.tipo === 'via' && q.geo && q.tr?.pieno && q.b[3] - q.b[1] > 3 && q.b[3] - q.b[1] < 34 && q.b[2] - q.b[0] < 40 && q.geo[1].length < 700 && q.geo[1].length > 7); if (C.length < 3 || C.length > 1500) return;
    const F = [fontGotico(), ...new Set(out.map(g => g.f))].filter(f => f?.incorporato && f.g.size > 6).slice(0, 6), T = F.flatMap(f => modelli(f).map(m => ({ ...m, f }))); if (!T.length) return;
    const trova = q => {
      const [ops, c, m] = q.geo; if (Math.abs(m[1]) > .01 * Math.abs(m[0]) || Math.abs(m[2]) > .01 * Math.abs(m[3])) return [];
      const k = c.map(v => v.toFixed(2)).join() + (m[3] < 0) + F.map(f => f.name + f.g.size); let v = memoria.get(k); if (v) return v;
      const s = sagoma(x => { // il tracciato, in punti della pagina
        x.beginPath(); let j = 0; const X = i => m[0] * c[i] + m[4], Y = i => m[3] * c[i] + m[5]; let ux = 0, uy = 0;
        for (const o of ops) {
          if (o === OPS.moveTo) { x.moveTo(ux = X(j), uy = Y(j + 1)); j += 2; } else if (o === OPS.lineTo) { x.lineTo(ux = X(j), uy = Y(j + 1)); j += 2; }
          else if (o === OPS.curveTo) { x.bezierCurveTo(X(j), Y(j + 1), X(j + 2), Y(j + 3), ux = X(j + 4), uy = Y(j + 5)); j += 6; }
          else if (o === OPS.curveTo2) { x.bezierCurveTo(ux, uy, X(j), Y(j + 1), ux = X(j + 2), uy = Y(j + 3)); j += 4; } else if (o === OPS.curveTo3) { x.bezierCurveTo(X(j), Y(j + 1), ux = X(j + 2), uy = Y(j + 3), ux, uy); j += 4; }
          else if (o === OPS.rectangle) j += 4; else x.closePath();
        }
        x.fill('evenodd');
      }, q.b), pr = (q.b[2] - q.b[0]) / (q.b[3] - q.b[1]);
      v = []; for (const t of T) {
        const r = pr / ((t.b[2] - t.b[0]) / (t.b[3] - t.b[1])); if (r < .8 || r > 1.25) continue;
        let d = 0; for (let i = 0; i < s.length; i++) d += Math.abs(s[i] - t.s[i]); d /= s.length; if (d < 46) v.push([d + 40 * Math.abs(Math.log(r)), t]);
      }
      v.sort((a, b) => a[0] - b[0]); v = v.slice(0, 5); memoria.set(k, v); return v;
    };
    const L = C.map(q => ({ q, v: trova(q).map(([d, t]) => { const z = (q.b[3] - q.b[1]) / (t.b[3] - t.b[1]) * 100; return { d, t, z, y: q.b[3] - t.b[3] * z / 100, x: q.b[0] - t.b[0] * z / 100 }; }) })).filter(l => l.v.length).sort((a, b) => a.q.b[0] - b.q.b[0]);
    const usati = new Set();
    for (const a of L) for (const h of a.v) { // stessa linea di base, stesso corpo, stesso carattere: almeno tre lettere di fila
      if (usati.has(a.q) || h.d > (/[lI1]/.test(h.t.u) ? 42 : 34) || h.t.u.length > 2) continue; const R = [[a, h]]; let fine = h.x + h.t.w * h.z;
      for (const b of L) {
        if (b === a || usati.has(b.q) || b.q.b[0] < R.at(-1)[0].q.b[0] + .05 * h.z || b.q.col !== a.q.col || b.q.b[0] > fine + .7 * h.z || b.q.b[1] > h.y || b.q.b[3] < h.y - h.z) continue;
        const e = b.v.find(e => e.t.f === h.t.f && Math.abs(e.y - h.y) < .07 * h.z && Math.abs(e.z / h.z - 1) < .1 && e.x > fine - .35 * h.z); if (e) { R.push([b, e]); fine = e.x + e.t.w * h.z; }
      }
      const parola = R.map(r => r[1].t.u).join(''), corto = /^[lI1VX]+$/.test(parola) && mediana(R.map(r => r[1].d)) < 40 && out.some(g => !g.vett && !bianco(g.u) && Math.abs(g.y - h.y) < .15 * h.z && g.x < R.at(-1)[0].q.b[2] + 1.3 * h.z && g.x + g.w > R[0][0].q.b[0] - 1.3 * h.z);
      if (!corto && (R.length < 3 || mediana(R.map(r => r[1].d)) > 26 || !/\p{L}{2}/u.test(parola))) continue;
      const z = mediana(R.map(r => r[1].z)), y = mediana(R.map(r => r[1].y));
      // punteggiatura e pezzetti fra le lettere
      const primo = out.length; const miei = new Set(R.map(r => r[0].q)), soli = [...R], X0 = R[0][0].q.b[0], X1 = R.at(-1)[0].q.b[2];
      if (!corto) for (const q of out.figure) {
        if (q.tipo !== 'via' || !q.tr?.pieno || q.col !== a.q.col || usati.has(q) || miei.has(q) || q.b[0] < X0 || q.b[2] > X1 + .35 * z || q.b[1] < y - z || q.b[3] > y + .3 * z) continue;
        const w = q.b[2] - q.b[0], hh = q.b[3] - q.b[1]; if (w > .35 * z || hh > .55 * z) continue;
        const cx = (q.b[0] + q.b[2]) / 2, sp = soli.find(([b]) => cx > b.q.b[0] && cx < b.q.b[2]); if (sp) { (sp[1].extra ||= []).push(q); continue; }
        const u = hh < .4 * z && q.b[3] < y - .3 * z ? '’' : w > 1.4 * hh ? '-' : hh > .25 * z ? ':' : '.'; R.push([{ q }, { t: { u, w: w / z, f: h.t.f }, x: q.b[0], punto: 1 }]);
      }
      R.sort((p, q) => p[1].x - q[1].x);
      let prima = null; for (const [b, e] of R) { usati.add(b.q); if (prima && /\p{Ll}$|’$/u.test(prima.t.u) && (/^\p{Lu}/u.test(e.t.u) || e.x - prima.x - prima.t.w * z > (prima.punto || e.punto ? .3 : .1) * z)) out.push({ u: ' ', x: prima.x + prima.t.w * z, y, w: .1 * z, adv: e.x - prima.x - prima.t.w * z, fs: z, f: h.t.f, c: b.q.col, k: 1, sk: 0, ls: 0, a: [{}], i: 0, n: out.length }); prima = e; out.push({ u: e.t.u, x: e.x, y, w: e.t.w * z, adv: e.t.w * z, fs: z, f: h.t.f, c: b.q.col, k: 1, sk: 0, ls: 0, a: [{}], i: 0, n: out.length, vett: 1, cont: [b.q, ...e.extra || []] }); (e.extra || []).forEach(q => usati.add(q)); }
      if (corto) { // numeri romani dentro una frase: vanno al loro posto fra le lettere
        const nuovi = out.splice(primo); for (const nu of nuovi) { let i = -1, dx = 1e9; out.forEach((g, j) => { const d = nu.x - g.x; if (Math.abs(g.y - y) < .15 * z && d > 0 && d < dx) { dx = d; i = j; } }); if (i >= 0) nu.y = out[i].y; out.splice(i < 0 ? out.length : i + 1, 0, nu); } out.forEach((g, j) => { g.n = j; });
      }
      break;
    }
    if (usati.size) out.figure = Object.assign(out.figure.filter(q => !usati.has(q)));
  }

  // Bordi e ombre delle lettere disegnati come tracciati a parte (tipico dei PDF «stampati su file»): appartengono alla lettera, non sono icone
  function contorni(out) {
    const righe = new Map(), P = 12, bordo = (g, t) => { if (!t.pieno) g.bordo = t; else if (t.c && t.c !== g.c) g.bordo = { c: t.c, w: .12 * g.fs }; };
    for (const g of out) if (!bianco(g.u)) for (let r = Math.floor((g.y - g.fs) / P); r <= Math.floor((g.y + .4 * g.fs) / P); r++) { let v = righe.get(r); if (!v) righe.set(r, v = []); v.push(g); }
    out.figure = out.figure.filter(q => {
      if (q.tipo !== 'via') return true;
      const [x0, y0, x1, y1] = q.b, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2; let m = null, md = 1e9;
      for (const g of righe.get(Math.floor(cy / P)) || []) {
        const t = .13 * g.fs + .3; if (x0 < g.x - t || x1 > g.x + g.w + t || y0 < g.y - .95 * g.fs || y1 > g.y + .38 * g.fs) continue;
        const d = Math.abs(cx - g.x - g.w / 2); if (d < md) { md = d; m = g; }
      }
      if (!m && y1 - y0 > .35 * ((righe.get(Math.floor(cy / P)) || [])[0]?.fs || 1e9)) { // un solo tracciato per più lettere o per una parola
        const v = (righe.get(Math.floor(cy / P)) || []).filter(g => y0 > g.y - .95 * g.fs && y1 < g.y + .38 * g.fs && y1 - y0 > .35 * g.fs && g.x + g.w > x0 + .1 * g.fs && g.x < x1 - .1 * g.fs).sort((a, b) => a.x - b.x);
        const t = v.length && .13 * v[0].fs + .3, u = v.at(-1);
        if (v.length > 1 && x0 > v[0].x - t && x1 < u.x + u.w + t && v.every((g, i) => !i || g.x - v[i - 1].x - v[i - 1].w < 1.2 * g.fs)) { for (const g of v) bordo(g, q.tr); m = v[0]; }
      }
      if (!m && y1 - y0 < 2.2 && x1 - x0 > 5) { // sottolineatura di una parola: segue la parola, non resta sotto la traduzione
        const v = [...(righe.get(Math.floor(cy / P)) || [])].filter(g => cy > g.y + .02 * g.fs && cy < g.y + .32 * g.fs && g.x + g.w / 2 > x0 && g.x + g.w / 2 < x1).sort((a, b) => a.x - b.x), t = v.length && .35 * v[0].fs;
        if (v.length > 1 && Math.abs(v[0].x - x0) < t && Math.abs(v.at(-1).x + v.at(-1).w - x1) < t && v.every((g, i) => !i || g.x - v[i - 1].x - v[i - 1].w < 1.2 * g.fs)) { (v[0].cont ||= []).push(q); return false; }
      }
      if (!m) return true;
      (m.cont ||= []).push(q); if (!m.bordo || !q.tr.pieno) bordo(m, q.tr); return false;
    }).filter(q => !q.largo);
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

  // Numeri dentro un disegno (gettoni, cerchi numerati): numero e disegno sono un'icona sola
  function incorpora(gl) {
    const F = gl.figure; if (!F?.length || F.length > 6000) return gl;
    const G = gl.filter(g => !bianco(g.u)), dentro = (g, b) => { const x = g.x + g.w / 2, y = g.y - .3 * g.fs; return x > b[0] && x < b[2] && y > b[1] && y < b[3]; }, C = [];
    for (const g of G) {
      if (!/^[\dX?!]$/.test(g.u) || C.some(c => c.g.includes(g))) continue;
      const V = F.filter(f => { const w = f.b[2] - f.b[0], h = f.b[3] - f.b[1]; return !f.largo && dentro(g, f.b) && w > 1.25 * g.w && w < 6 * g.fs && h > .85 * g.fs && h < 4 * g.fs; }); if (!V.length) continue;
      const b = [Math.min(...V.map(f => f.b[0])), Math.min(...V.map(f => f.b[1])), Math.max(...V.map(f => f.b[2])), Math.max(...V.map(f => f.b[3]))];
      if (b[2] - b[0] > 6 * g.fs || b[3] - b[1] > 4 * g.fs) continue;
      const m = .18 * (b[2] - b[0]), cifra = q => /^[\dX?!]$/.test(q.u), D = G.filter(q => dentro(q, cifra(q) ? b : [b[0] + m, b[1], b[2] - m, b[3]])); if (new Set(D.map(q => Math.round(q.x))).size > 2 || D.length > 6 || D.some(q => !/^[\dX?!]$/.test(q.u) || Math.abs(q.y - g.y) > .2 * g.fs)) continue;
      C.push({ b, g: D, V });
    }
    const presi = new Set(C.flatMap(c => c.g)), T = G.filter(g => !presi.has(g)), via = new Set(); gl.fissi = [];
    for (const c of C) {
      const cy = (c.b[1] + c.b[3]) / 2, R = T.filter(t => cy > t.y - .95 * t.fs && cy < t.y + .25 * t.fs && c.b[3] - c.b[1] < 3.2 * t.fs && c.b[2] - c.b[0] < 3.4 * t.fs), vicino = (a, b, z) => a - b > -.4 * z && a - b < 1.3 * z;
      const sx = R.find(t => vicino(c.b[0], t.x + t.w, t.fs)), dx = R.find(t => vicino(t.x, c.b[2], t.fs));
      if (!sx && !dx || sx && c.b[3] - c.b[1] > 2 * sx.fs) continue;
      const capo = !sx && T.some(t => Math.abs(t.x - c.b[0]) < .5 * t.fs && Math.abs(t.y - dx.y) > .8 * t.fs && Math.abs(t.y - dx.y) < 1.6 * t.fs && Math.abs(t.fs / dx.fs - 1) < .1 && !T.some(q => Math.abs(q.y - t.y) < .3 * t.fs && t.x - q.x - q.w > -.3 * t.fs && t.x > q.x && t.x - q.x - q.w < 1.3 * t.fs));
      c.g.forEach(g => via.add(g));
      if (sx || capo) F.push(...c.g.map(g => ({ b: [g.x, g.y - .72 * g.fs, g.x + g.w, g.y], k: -1, tipo: 'lett', lett: g })));
      else gl.fissi.push({ g: [], y: dx.y, fs: dx.fs, x0: c.b[0], x1: c.b[2], guida: 1, b: c.b }); // numero di un elenco: resta fermo davanti alla sua voce
    }
    if (!via.size) return gl; const out = gl.filter(g => !via.has(g)); out.velate = gl.velate; out.figure = F.filter(f => !gl.fissi.some(q => f.b[0] > q.b[0] - 1 && f.b[2] < q.b[2] + 1 && f.b[1] > q.b[1] - 1 && f.b[3] < q.b[3] + 1)); out.fissi = gl.fissi; return out;
  }

  function righe(gl) {
    gl = incorpora(gl);
    // 1. sequenze continue
    const runs = []; let r = null, fine = 0, sp = 0;
    const visti = new Map();
    for (const g of gl) {
      if (bianco(g.u)) { if (r && Math.abs(g.y - r.y) < .3 * g.fs) { fine = Math.max(fine, g.x + g.adv); sp += g.adv; g.sp = 1; r.sp.push(g); } continue; }
      const q = g.u + '|' + Math.round(g.x / g.fs * 4) + '|' + Math.round(g.y / g.fs * 4), v = visti.get(q);
      if (v && Math.abs(v.x - g.x) < Math.max(.13 * g.fs, .5 * g.w) ) { (v.dup ||= []).push(g); continue; } // ombre: stessa lettera disegnata due volte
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
    const ico = icone(pezzi, gl.figure, gl.velate); pezzi.push(...ico);
    pezzi.sort((a, b) => a.x0 - b.x0);
    for (const q of pezzi) {
      const pallino = z => z.g.length === 1 && /[•●▪■◆◦‣▶❖✦]/.test(z.g[0].u), cifre = z => /^[\d\s+]+$/.test(z.g.map(g => g.u).join('')), titolo = z => z.g[0].vett && !cifre(z);
      const l = !q.guida && L.find(l => !l.guida && !(q.fs > 12 && (titolo(l) && cifre(q) || titolo(q) && cifre(l))) && Math.abs(l.y - q.y) < .2 * q.fs && q.x0 - l.x1 > -.3 * q.fs && q.x0 - l.x1 < (pallino(l) ? 3 : q.g[0].vett || l.g[0].vett ? .45 : .85) * q.fs && q.fs / l.fs < 2 && l.fs / q.fs < 2);
      if (l) { q.g[0].pre = q.x0 - l.x1 > .15 * q.fs || !!l.g.at(-1).ic?.f.some(z => z.tipo === 'img') && q.x0 - l.x1 > -.05 * q.fs && /[\p{L}\p{N}(]/u.test(q.g[0].u); l.g.push(...q.g); unione(l); if (q.g.length > l.g.length / 2) l.fs = q.fs; } else L.push(q);
    }
    for (let i = L.length; i--;) if (L[i].g.every(g => g.ic)) L.splice(i, 1);
    L.push(...(ico.ferme || []), ...(gl.fissi || []));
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
  function icone(pezzi, fig, velate = []) {
    const T0 = pezzi.filter(q => !q.guida && !(q.g[0].vett && q.fs > 15)); if (!T0.length || !fig?.length || fig.length > 6000) return [];
    const S = [...fig].sort((a, b) => a.b[0] - b.b[0]), G = []; let vivi = [];
    // due immagini già grandi come icone, una sotto l'altra, stanno su due righe diverse: non vanno unite
    const alta = b => b[3] - b[1] >= 6 && b[2] - b[0] >= 5, sopraSotto = (g, f) => f.tipo === 'img' && g.f.every(q => q.tipo === 'img') && alta(g.b) && alta(f.b) && Math.min(g.b[3], f.b[3]) - Math.max(g.b[1], f.b[1]) < .3 * Math.min(g.b[3] - g.b[1], f.b[3] - f.b[1]);
    for (const f of S) {
      vivi = vivi.filter(g => g.b[2] > f.b[0] - 2.2);
      const t = vivi.filter(g => g.b[0] < f.b[2] + 2.2 && g.b[1] < f.b[3] + 1.6 && g.b[3] > f.b[1] - 1.6 && !sopraSotto(g, f)), n = { b: [...f.b], f: [f] };
      for (const g of t) { n.f.push(...g.f); n.b = [Math.min(n.b[0], g.b[0]), Math.min(n.b[1], g.b[1]), Math.max(n.b[2], g.b[2]), Math.max(n.b[3], g.b[3])]; G.splice(G.indexOf(g), 1); }
      vivi = vivi.filter(g => !t.includes(g)); vivi.push(n); G.push(n);
    }
    // icone spezzate in riquadri che si toccano (anche fra una riga e l'altra): si ritaglia, riga per riga, lo spazio lasciato libero dalle lettere
    for (const g of [...G]) {
      if (!g.f.every(f => f.tipo === 'img')) continue;
      const [gx0, gy0, gx1, gy1] = g.b, V = T0.filter(q => q.y - .33 * q.fs > gy0 && q.y - .33 * q.fs < gy1 && q.x1 > gx0 - 3 * q.fs && q.x0 < gx1 + 3 * q.fs); if (!V.length || g.f.length < 2 && gy1 - gy0 < 11) continue;
      const fs = mediana(V.map(q => q.fs)); if (gx1 - gx0 < 3.4 * fs && gy1 - gy0 < 1.7 * fs && !V.some(q => q.g.some(l => l.x + l.w / 2 > gx0 && l.x + l.w / 2 < gx1))) continue;
      const Y = []; for (const q of V.sort((a, b) => a.y - b.y)) if (!Y.length || q.y - Y.at(-1) > .4 * fs) Y.push(q.y);
      const G1 = g.f.find(f => (f.b[2] - f.b[0]) * (f.b[3] - f.b[1]) > .85 * (gx1 - gx0) * (gy1 - gy0)); if (G1 && gx1 - gx0 < 3.4 * fs && gy1 - gy0 < 2.1 * fs) { for (const q of V) if (q.g.some(l => l.x + l.w / 2 > gx0 && l.x + l.w / 2 < gx1)) { if (q.y < (gy0 + gy1) / 2) g.b[1] = Math.max(g.b[1], q.y + .15 * fs); else if (q.y - .6 * fs > (gy0 + gy1) / 2) g.b[3] = Math.min(g.b[3], q.y - .8 * fs); } continue; } if (g.f.length < 2) continue; // è un'icona sola, un po' più alta della riga
      const parti = [];
      Y.forEach((y, i) => {
        const c = y - .33 * fs, su = Math.max(gy0, i ? (c + Y[i - 1] - .33 * fs) / 2 : c - .8 * fs), giu = Math.min(gy1, i < Y.length - 1 ? (c + Y[i + 1] - .33 * fs) / 2 : c + .8 * fs);
        const occ = V.filter(q => Math.abs(q.y - y) < .4 * fs).flatMap(q => q.g).map(l => [l.x - .02 * fs, l.x + l.w + .02 * fs]).sort((a, b) => a[0] - b[0]);
        let I = []; for (const f of g.f.filter(f => f.b[1] < c + .2 * fs && f.b[3] > c - .2 * fs).sort((a, b) => a.b[0] - b.b[0])) { const u = I.at(-1); if (u && f.b[0] - u[1] < .6) u[1] = Math.max(u[1], f.b[2]); else I.push([f.b[0], f.b[2]]); }
        for (const [a, b] of occ) I = I.flatMap(([p, q]) => b <= p || a >= q ? [[p, q]] : [[p, a], [b, q]].filter(([u, v]) => v - u > .3 * fs));
        for (const [a, b] of I) if (b - a > .3 * fs) parti.push({ b: [a, su, b, giu], f: g.f, comp: g });
      });
      if (parti.length) { g.parti = parti; G.splice(G.indexOf(g), 1, ...parti); }
    }
    const R = [];
    let cand = G.filter(g => g.b[3] - g.b[1] > 3 && !T0.some(q => q.y > g.b[1] && q.y - q.fs < g.b[3] && q.x1 > g.b[0] && q.x0 < g.b[2] && q.g.some(l => { const x = l.x + l.w / 2, y = l.y - .3 * l.fs, m = .12 * (g.b[3] - g.b[1]), n = .18 * (g.b[2] - g.b[0]); return x > g.b[0] + n && x < g.b[2] - n && y > g.b[1] + m && y < g.b[3] - m; })));
    const lettera = (g, q, v) => ({ u: '\ue000', x: g.b[0], y: q.y, w: g.b[2] - g.b[0], adv: g.b[2] - g.b[0], fs: q.fs, f: v.f, c: v.c, k: 1, sk: 0, ls: 0, n: v.n, a: [{}], i: 0, ic: g.ic = { b: g.b, ly: q.y, f: g.comp ? g.f : g.f.concat(velate.filter(o => { const w = g.b[2] - g.b[0], h = g.b[3] - g.b[1], x = (o.b[0] + o.b[2]) / 2, y = (o.b[1] + o.b[3]) / 2; return o.b[2] - o.b[0] < 1.6 * w && o.b[3] - o.b[1] < 1.6 * h && x > g.b[0] && x < g.b[2] && y > g.b[1] && y < g.b[3]; })), comp: g.comp } });
    // icona in mezzo a una sequenza già unita: entra fra le due lettere che la circondano
    cand = cand.filter(g => {
      const [x0, y0, x1, y1] = g.b, h = y1 - y0, w = x1 - x0, cy = (y0 + y1) / 2;
      for (const q of T0) {
        if (x0 < q.x0 || x1 > q.x1 || h < .5 * q.fs || h > 3 * q.fs || w < .3 * q.fs || w > 3.4 * q.fs || cy < q.y - .95 * q.fs || cy > q.y + .25 * q.fs) continue;
        const i = q.g.findIndex(l => l.x + l.w / 2 > (x0 + x1) / 2); if (i < 1) continue;
        const a = q.g[i - 1], b = q.g[i]; if (h > 2 * q.fs && (b.x - a.x - a.w < .8 * w || Math.abs(cy - q.y + .33 * q.fs) > .5 * q.fs)) continue; const L = lettera(g, q, a); L.ic.v = [Math.max(x0, Math.min(a.x + a.w, x0 + .3 * w)), Math.min(x1, Math.max(b.x, x1 - .3 * w))]; L.pre = x0 - a.x - a.w > .15 * q.fs; b.pre = b.x - x1 > .15 * q.fs; q.g.splice(i, 0, L); return false;
      }
      return true;
    });
    for (let giro = 0; giro < 3 && cand.length; giro++) { // più icone di fila si agganciano una all'altra
      const presi = [];
      for (const g of cand) {
        const [x0, y0, x1, y1] = g.b, h = y1 - y0, w = x1 - x0, cy = (y0 + y1) / 2;
        const q = [...T0, ...R].filter(q => { const G = Math.min(.85 * q.fs, Math.max(6.5, .35 * q.fs)); const alta = h < 2 * q.fs || h < 3 * q.fs && Math.abs(cy - q.y + .33 * q.fs) < .5 * q.fs && T0.some(t => Math.abs(t.y - q.y) < .2 * q.fs && x0 - t.x1 > -.35 * q.fs && x0 - t.x1 < G) && T0.some(t => Math.abs(t.y - q.y) < .2 * q.fs && t.x0 - x1 > -.35 * q.fs && t.x0 - x1 < G); return h > .5 * q.fs && alta && w > .3 * q.fs && w < 3.4 * q.fs && cy > q.y - .95 * q.fs && cy < q.y + .25 * q.fs && (x0 - q.x1 > -.35 * q.fs && x0 - q.x1 < G || q.x0 - x1 > -.35 * q.fs && q.x0 - x1 < G); }).sort((a, b) => Math.abs(a.y - cy) - Math.abs(b.y - cy))[0];
        if (!q) continue;
        presi.push(g); const v = q.g[0];
        const V = T0.filter(t => Math.abs(t.y - q.y) < .2 * q.fs), a = Math.max(x0, ...V.map(t => t.x1).filter(x => x > x0 && x < x0 + .3 * w)), b = Math.min(x1, ...V.map(t => t.x0).filter(x => x < x1 && x > x1 - .35 * w)), L = lettera(g, q, v); // l'ombra può finire sotto le lettere vicine
        if (a > x0 || b < x1) { L.ic.v = [a, b]; L.x = a; L.w = L.adv = b - a; } R.push({ y: q.y, fs: q.fs, x0: a, x1: b, ic: 1, g: [L] });
      }
      if (!presi.length) break; cand = cand.filter(g => !presi.includes(g));
    }
    // le altre icone vicine a una riga restano ferme, ma il testo non deve finirci sopra
    R.ferme = cand.flatMap(g => { const [x0, y0, x1, y1] = g.b, h = y1 - y0, cy = (y0 + y1) / 2, q = T0.find(q => h > .5 * q.fs && h < 2.4 * q.fs && x1 - x0 < 4 * q.fs && cy > q.y - q.fs && cy < q.y + .3 * q.fs && (x0 >= q.x1 ? x0 - q.x1 : q.x0 - x1) >= 0 && Math.max(x0 - q.x1, q.x0 - x1) < 8 * q.fs); return q ? [{ g: [], y: q.y, fs: q.fs, x0, x1, guida: 1 }] : []; });
    return R;
  }

  const testo = l => l.g.map((g, i) => (i && g.pre ? ' ' : '') + g.u).join('');
  const PALLINO = /^[•●▪■◆◦‣▶❖✦]/;
  const PUNTO = /^([•●▪■◆◦‣–—*►▶❖✦]|\(?\d{1,2}[.)]|[a-z][.)])\s?/;

  function blocchi(L) {
    L.sort((a, b) => a.y - b.y || a.x0 - b.x0);
    const testuali = L.filter(l => !l.guida);
    for (const l of testuali) {
      l.t = testo(l); l.ff = new Set(l.g.filter(g => !g.ic).map(g => chi(g.f) + g.c));
      l.col = Math.max(...testuali.filter(q => Math.abs(q.y - l.y) < 14 * l.fs && (l.os ? Math.min(q.x1, l.x1) > Math.max(q.x0, l.x0) + .6 * (l.x1 - l.x0) && Math.abs(q.x1 - l.x1) < 6 * l.fs : Math.abs(q.x0 - l.x0) < 2.2 * l.fs) && Math.abs(q.fs / l.fs - 1) < .1).map(q => q.x1));
    }
    for (const l of testuali) l.centro = centrata(testuali, l);
    // voci di un indice: testo, puntini e numero di pagina. Ogni voce resta sulla sua riga
    for (const g of L) if (g.guida && g.g.length > 4) { const l = testuali.filter(l => Math.abs(l.y - g.y) < .3 * l.fs && g.x0 - l.x1 > -.6 * l.fs && g.x0 - l.x1 < 4 * l.fs && /\p{L}/u.test(l.t)).sort((a, b) => b.x1 - a.x1)[0]; if (l) l.punti = g; }
    const P = [];
    for (const l of testuali) {
      let best = null, bo = 0;
      for (const b of P) {
        if (b.chiuso || b.l.at(-1).punti) continue;
        const p = b.l.at(-1), gap = l.y - p.y, ov = Math.min(l.x1, b.x1) - Math.max(l.x0, b.x0);
        if (gap < .5 * l.fs || gap > 2.4 * l.fs || Math.abs(l.fs / b.fs - 1) > .13 || ov < .45 * Math.min(l.x1 - l.x0, b.x1 - b.x0)) continue;
        if (l.x0 < b.x0 - 3 * l.fs && !p.os && Math.abs((l.x0 + l.x1) - (p.x0 + p.x1)) > l.fs) continue;
        if (ov - gap * 9 > bo || !best) { best = b; bo = ov - gap * 9; }
      }
      const nuovo = f => { const b = { l: [l], x0: l.x0, x1: l.x1, fs: l.fs, frame: f, gap: 0 }; f.p.push(b); P.push(b); };
      if (l.g.some(g => g.ic) && !/\p{L}{2}/u.test(l.t.replace(/\ue000/g, ' '))) { nuovo({ p: [] }); P.at(-1).chiuso = 1; if (best) best.chiuso = 1; continue; } // riga di sole icone e numeri: sta per conto suo
      if (l.g[0].ic && testuali.some(q => q !== l && Math.abs(q.y - l.y) < .3 * l.fs && q.g[0].ic && Math.min(Math.abs(q.x0 - l.x1), Math.abs(l.x0 - q.x1)) < 8 * l.fs)) { nuovo({ p: [] }); P.at(-1).chiuso = 1; if (best) best.chiuso = 1; continue; } // voci affiancate, ognuna con la sua icona
      if (best && l.g[0].ic && (/^\ue000\s*:/.test(l.t.replace(/(\ue000\s*)+/, '\ue000')) || best.l.length === 1 && best.l[0].g[0].ic) && (Math.abs((l.x0 + l.x1) - (best.l.at(-1).x0 + best.l.at(-1).x1)) < 1.5 * l.fs || Math.abs(l.x0 - best.l.at(-1).x0) < .35 * l.fs)) { nuovo({ p: [] }); best.chiuso = 1; continue; } // elenco di casi: ogni icona apre la sua riga
      if (!best) { nuovo({ p: [] }); continue; }
      const p = best.l.at(-1), gap = l.y - p.y, puntato = PUNTO.test(best.l[0].t);
      const v0 = best.l[0], segue = PALLINO.test(v0.t) && v0.g[1]?.pre && !PALLINO.test(l.t) && Math.abs(l.x0 - v0.g[1].x) < .4 * l.fs && !/[.!?]$/.test(p.t) && gap < 1.4 * l.fs;
      if (segue) { best.l.push(l); best.lead = best.lead ? Math.max(best.lead, gap) : gap; best.x1 = Math.max(best.x1, l.x1); continue; }
      if (PALLINO.test(v0.t) && v0.g[1]?.pre && !l.os && !p.os && l.x0 < v0.g[1].x - .8 * l.fs && /[.:;!?)]$/.test(p.t)) { best.chiuso = 1; nuovo(best.frame); P.at(-1).gap = gap; continue; } // finito l'elenco, il testo riparte più a sinistra
      const centrati = l.centro && p.centro && Math.abs((l.x0 + l.x1) - (p.x0 + p.x1)) < .9 * l.fs || !l.os && !p.os && !l.od && !p.od && Math.abs((l.x0 + l.x1) - (p.x0 + p.x1)) < .7 * l.fs && Math.abs(l.x0 - p.x0) > .22 * l.fs;
      if (!!l.centro !== !!p.centro && (/[.:;!?)»”]$/.test(p.t) || /^[\p{Lu}\d•]/u.test(l.t)) && Math.abs((l.x0 + l.x1) - (p.x0 + p.x1)) > 1.5 * l.fs || /^\s*:/.test(l.t) && /[.!?]$/.test(p.t)) { best.chiuso = 1; nuovo({ p: [] }); continue; } // da un testo a un riquadro centrato, o due voci «: spiegazione» di fila
      const diversi = ![...l.ff].some(f => p.ff.has(f));
      let w1 = l.g.findIndex((g, i) => i && g.pre); w1 = w1 < 0 ? l.x1 - l.x0 : l.g[w1 - 1].x + l.g[w1 - 1].w - l.x0;
      const ug = p.g.at(-1), pg = l.g[0], voce = diversi || chi(ug.f) !== chi(pg.f) && !pg.ic && !ug.ic && /^\p{Lu}/u.test(l.t); // dopo un titolo o davanti a una nuova voce in grassetto vale la larghezza piena
      const titolo = diversi && !l.g.some(g => !g.ic && chi(g.f) === chi(p.g[0].f)) && Math.abs(l.fs / best.fs - 1) > .04;
      const lim = p.od && !voce ? Math.max(p.x1 > p.od[0] - 2.5 * l.fs ? p.x1 : p.od[0], -1e9) : Math.max(p.col, best.x1, titolo && !p.od ? l.x1 : -1e9, titolo && p.od && p.x1 < p.od[0] - 3 * l.fs ? Math.min(l.x1, p.od[0]) : -1e9);
      const continua = (l.os || p.os || p.od || l.od) && /^\p{Ll}/u.test(l.t) && /[\p{L},]$/u.test(p.t); // frase che prosegue accanto a una figura
      const forzato = !continua && p.x1 + .25 * l.fs + w1 < lim - (p.od && !voce ? 1.5 : .6) * l.fs;
      const rientro = !l.os && !p.os && l.x0 - p.x0 > .7 * l.fs && !p.rientroCap && !(puntato && best.l.length === 1);
      const spazio = best.lead ? gap > best.lead * 1.13 : gap > 1.62 * l.fs;
      if (centrati && best.l.length === 1 && p.g.at(-1).ic && gap > 1.4 * l.fs && /^\p{Lu}/u.test(l.t)) { best.chiuso = 1; nuovo({ p: [] }); continue; }
      if ((/[.!?)]$/.test(p.t) || best.l[0].g[0].f.bold && /^\p{Lu}[^.:]{1,40}:/u.test(best.l[0].t)) && !pg.ic && !ug.ic && chi(ug.f) !== chi(pg.f) && pg.f.bold && !ug.f.bold && /^\p{Lu}[^.:]{1,40}:/u.test(l.t) && !centrati) { best.chiuso = 1; nuovo(best.frame); P.at(-1).gap = gap; continue; } // «Armi:», «Regole speciali:»: ogni voce in grassetto apre la sua riga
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
    const vp = page.getViewport({ scale: 1 }); const O = ostacoli(gl, vp); aggira(L, O);
    const F = blocchi(L);
    const tx = L.filter(l => !l.guida);
    const pl = Math.min(...tx.map(l => l.x0)), pr = Math.max(...tx.map(l => l.x1));
    const par = [];
    for (const f of F) {
      f.x0 = Math.min(...f.p.map(p => p.x0)); f.x1 = Math.max(...f.p.map(p => p.x1)); f.fs = f.p[0].fs;
      const ls = f.p.flatMap(p => p.l), ult = ls.at(-1), singola = f.p.every(p => p.l.length === 1);
      f.lead = mediana(f.p.filter(p => p.lead).map(p => p.lead)) || 1.2 * f.fs;
      f.y0 = ls[0].y; f.y1 = ult.y; f.punti = ult.punti; { const v = ls.flatMap(l => l.g).map(g => g.rot || 0); f.rot = v.length ? mediana(v) : 0; }
      const altri = L.filter(l => !ls.includes(l));
      // allineamento
      const n = ls.length, mezzo = l => (l.x0 + l.x1) / 2;
      const varia = (v) => Math.max(...v) - Math.min(...v);
      f.al = 'left'; f.gira = ls.some(l => l.od || l.os);
      const sotto = altri.filter(l => l.y > f.y1 && l.y < f.y1 + 5 * f.fs && Math.min(l.x1, f.x1) - Math.max(l.x0, f.x0) > .4 * (f.x1 - f.x0) && l.x1 - l.x0 > f.x1 - f.x0).sort((a, b) => a.y - b.y)[0];
      if (f.gira) { }
      else if (n > 1 && !ls.some(l => l.rientroCap) && varia(ls.map(l => l.x0)) > .8 * f.fs) {
        if (varia(ls.map(mezzo)) < .5 * f.fs || n > 1 && varia(ls.map(l => l.x0)) > 1.6 * f.fs && varia(ls.map(l => l.x1)) > 1.6 * f.fs && varia(ls.map(mezzo)) < .95 * f.fs) f.al = 'center'; else if (varia(ls.map(l => l.x1)) < .3 * f.fs) f.al = 'right';
      } else if (n > 1 && !ls.some(l => l.rientroCap) && Math.min(varia(ls.map(l => l.x0)), varia(ls.map(l => l.x1))) > .3 * f.fs && varia(ls.map(mezzo)) < .2 * f.fs) f.al = 'center';
      else if (n === 1 && !altri.some(l => Math.abs(l.y - f.y0) < .5 * f.fs)) {
        if (sotto && Math.abs(mezzo(sotto) - mezzo(ls[0])) < .5 * f.fs && f.x0 > sotto.x0 + 1.2 * f.fs) f.al = 'center';
        else if (Math.abs(mezzo(ls[0]) - vp.width / 2) < .4 * f.fs && f.x0 > pl + 2 * f.fs) f.al = 'center';
      }
      if (f.al === 'left' && !f.gira && n > 1 && !ls.some(l => l.rientroCap) && varia(ls.map(mezzo)) < .2 * f.fs && altri.some(q => Math.abs(mezzo(q) - mezzo(ls[0])) < .2 * f.fs && Math.abs(q.x0 - ls[0].x0) > .8 * f.fs && Math.abs(q.y - f.y0) < 9 * f.fs)) f.al = 'center';
      if (f.al === 'left' && singola && !PUNTO.test(ls[0].t)) { // riga sola centrata rispetto a quella sopra o sotto
        const l = ls[0], v = altri.filter(q => Math.abs(q.y - l.y) > .8 * f.fs && Math.abs(q.y - l.y) < 5 * Math.max(f.fs, q.fs) && Math.abs(q.x0 - l.x0) > .8 * f.fs && Math.abs(mezzo(q) - mezzo(l)) < .3 * f.fs);
        const col = altri.filter(q => Math.abs(q.fs / f.fs - 1) < (f.fs > 12 ? .4 : .06) && Math.abs(q.y - l.y) > .8 * f.fs), pari = q => Math.abs(q.x0 - l.x0) < .15 * f.fs && Math.abs(q.fs / f.fs - 1) < .06 && Math.abs(q.y - l.y) < 15 * f.fs; // stessa posizione al centro in altre carte della pagina
        if (!l.g[0].ic && col.some(q => Math.abs(mezzo(q) - mezzo(l)) < .2 * f.fs && Math.abs(q.x0 - l.x0) > .7 * f.fs) && !col.some(pari)) f.al = 'center';
        else if (v.length && !altri.some(q => Math.abs(q.y - l.y) < 3 * f.fs && Math.abs(q.x0 - l.x0) < .25 * f.fs)) f.al = 'center';
        else if (!v.length && f.x1 - f.x0 > 8 * f.fs && !altri.some(q => Math.abs(q.y - l.y) < 15 * f.fs && /\p{L}{2}/u.test(q.t || '') && (Math.abs(q.x0 - l.x0) < .3 * f.fs || Math.abs(q.y - l.y) < 4 * f.fs && q.x0 < l.x1 && q.x1 > l.x0))) f.al = 'center'; // frase isolata, non allineata a niente
      }
      if (f.al === 'left') { let pieni = f.p.flatMap(p => p.l.slice(0, -1)); const lib = pieni.filter(l => !l.od), bordo = lib.length ? Math.max(...lib.map(l => l.x1)) : f.x1;
        if (f.gira) { pieni = lib.length > 1 ? lib : []; if (!pieni.length) { const v = L.filter(l => !l.guida && !ls.includes(l) && !l.od && Math.abs(l.fs / f.fs - 1) < .05 && Math.abs(l.x0 - f.x0) < f.fs && Math.abs(l.y - f.y0) < 40 * f.fs).map(l => l.x1); if (v.length > 4) { const m = Math.max(...v); if (v.filter(x => m - x < .35 * f.fs).length > .6 * v.length) f.al = 'justify'; } } }
        if (pieni.length > (f.gira ? 1 : 2) && pieni.filter(l => bordo - l.x1 < .35 * f.fs).length > .8 * pieni.length) f.al = 'justify'; }
      if (f.al === 'center' && singola && ls[0].g[0].ic && altri.some(q => q.g[0]?.ic && Math.abs(q.x0 - f.x0) < .35 * f.fs && Math.abs(q.y - f.y0) < 5 * f.fs)) f.al = 'left'; // elenco con le icone in colonna
      if (f.punti || f.al !== 'justify' && PALLINO.test(ls[0].t)) f.al = 'left';
      // spazio disponibile
      const alto = f.y0 - .8 * f.fs, basso = f.y1 + .25 * f.fs, banda = altri.filter(l => l.y > alto && l.y - .7 * l.fs < basso);
      const dx = Math.min(...banda.filter(l => l.x0 >= f.x1 - 1).map(l => l.x0), 1e9) - .7 * f.fs, sx = Math.max(...banda.filter(l => l.x1 <= f.x0 + 1).map(l => l.x1), -1e9) + .7 * f.fs;
      const w = f.x1 - f.x0; let X0 = f.x0, X1 = f.x1;
      if (singola) {
        const col = Math.max(sotto ? sotto.x1 : 0, ...ls.map(l => l.col));
        if (f.al === 'center') { const m = mezzo(ls[0]), h = Math.max(w / 2, Math.min(dx - m, m - sx, sotto ? Math.max(w / 2, (sotto.x1 - sotto.x0) / 2) : w > 14 * f.fs ? w * .53 : w * .75, vp.width / 2 - 20)); X0 = m - h; X1 = m + h; }
        else X1 = Math.max(X1, Math.min(dx, Math.max(col, dx < 1e8 && dx - f.x1 < 1.5 * w + 4 * f.fs ? dx : Math.min(pr, f.x1 + Math.max(.35 * w, 3 * f.fs)))));
      } else if (f.al === 'left') X1 = Math.max(X1, Math.min(dx, Math.max(...ls.map(l => l.col))));
      else if (f.al === 'center') { const h = Math.min(.06 * w, .3 * f.fs, dx - X1, X0 - sx); if (h > 0) { X0 -= h; X1 += h; } }
      if (f.gira) { X0 = Math.min(X0, ...ls.filter(l => !l.os).map(l => l.x0)); if (f.al === 'justify') X1 = Math.max(X1, Math.min(dx, Math.max(...ls.map(l => l.col)))); }
      if (singola && f.al === 'left' && sotto && Math.abs(sotto.x0 - f.x0) < 1.5 * f.fs && sotto.col > f.x1) X1 = f.tetto = Math.max(f.x1, Math.min(X1, sotto.col + .3 * f.fs)); // un titolo non esce dalla colonna o dal riquadro del suo testo
      if (f.punti) { X0 = f.x0; X1 = f.tetto = Math.max(f.x1, f.punti.x1 - 3 * f.fs); }
      f.X0 = X0; f.X1 = X1; f.righeO = f.gira || O.length ? ls : null; f.O = O; f.singola = singola; f.dx = dx; f.sx = sx;
      const ost = Math.min(...altri.filter(l => l.y > f.y1 + .3 * f.fs && l.x0 < X1 && l.x1 > X0).map(l => l.y - 1.35 * l.fs), vp.height - 14) - .25 * f.fs;
      f.fondo = Math.max(f.y1, Math.min(ost, f.y1 + .4 * f.lead));
      for (const p of f.p) {
        p.n = par.length; p.frame = f; par.push(p);
        const p0 = p.l[0], resto = p.l.slice(1), base = resto.some(l => !l.os) ? Math.min(...resto.filter(l => !l.os).map(l => l.x0)) : p0.os ? f.x0 : p0.x0;
        p.rientro = (f.al === 'left' || f.al === 'justify') && !p0.os ? p0.x0 - f.x0 : 0;
        p.sporge = f.al === 'left' || f.al === 'justify' ? (resto.length ? base - f.x0 : PALLINO.test(p0.t) && p0.g[1]?.pre ? p0.g[1].x - f.x0 : PUNTO.test(p0.t) ? (f.p.find(q => q.sporge > q.rientro)?.sporge ?? p.rientro) : Math.min(p.rientro, 0)) : 0;
        marca(p);
        for (const l of p.l) {
          for (const q of gl.linee || []) { // sottolineatura: segue le parole, non resta dov'era
            if (q.b[1] < l.y + .2 || q.b[1] > l.y + .35 * l.fs || q.b[0] < l.x0 - 1.5 || q.b[2] > l.x1 + 1.5) continue;
            const C = l.g.filter(g => !g.ic && g.x + g.w / 2 > q.b[0] && g.x + g.w / 2 < q.b[2]); if (C.length < 2 || Math.abs(C[0].x - q.b[0]) > .3 * l.fs || Math.abs(C.at(-1).x + C.at(-1).w - q.b[2]) > .4 * l.fs) continue;
            (p.sotto ||= []).push(q.k); for (const st of p.stili) { const n = C.filter(g => g.f === st.f || chi(g.f) === chi(st.f) && g.c === st.c && !!g.sk === !!st.sk).length; if (n > .8 * C.length) { st.nsot = (st.nsot || 0) + n; if (st.nsot >= .6 * st.n) st.sot = { c: q.c, h: Math.max(.4, q.h), d: (q.b[1] + q.b[3]) / 2 - l.y }; } }
          }
          for (const q of tx) if (q !== l && q.fs < .72 * l.fs && q.g.length < 4 && /^\p{Ll}+$/u.test(q.t || '') && q.x0 > l.x0 && q.x1 < l.x1 && q.y < l.y - .12 * l.fs && q.y > l.y - .7 * l.fs) (p.apici ||= []).push(...q.g); // «6e», «1st»: la letterina in alto non serve in italiano
        }
      }
    }
    return { cornici: F, par, ocr: gl.length > 0 && gl.filter(g => g.inv).length > gl.length * .6, vuota: gl.filter(g => !bianco(g.u)).length < 20 };
  }

  function marca(p) {
    const st = new Map(), seq = []; p.icone = [];
    p.l.forEach((l, li) => {
      l.g.forEach((g, i) => {
        if (g.ic) { p.icone.push(g.ic); seq.push({ u: `{${p.icone.length}}`, ic: 1, pre: i ? g.pre : li > 0 }); return; }
        const k = chi(g.f) + '|' + g.c + '|' + (g.sk ? 1 : 0);
        let s = st.get(k); if (!s) st.set(k, s = { f: g.f, c: g.c, sk: g.sk, n: 0, z: 0, ls: 0, k: 0, nb: 0 });
        const o = g.orig || g; if (o.bordo) { s.nb++; s.bordo = o.bordo; }
        s.n++; s.z += g.fs; s.ls += g.ls; s.k += g.k;
        let pre = i ? g.pre : li > 0;
        if (!i && li && seq.length > 1 && !seq.at(-1).ic && /[-‐\u00ad]/.test(seq.at(-1).u) && /\p{Ll}/u.test(g.u) && /\p{L}/u.test(seq.at(-2).u)) { seq.pop(); pre = false; }
        seq.push({ u: g.u, s, pre, li: !i && li > 0 && /[.:;!?\d)]$/.test(p.l[li - 1].t) });
      });
    });
    const S = [...st.values()].sort((a, b) => b.n - a.n);
    S.forEach((s, i) => { s.i = i; s.z = s.z / s.n; s.ls /= s.n; s.k /= s.n; if (s.nb < s.n * .4) s.bordo = null; });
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
    p.serve = !/^©/.test(p.puro) && /\p{L}{2}/u.test(p.puro) && !/^[\d\s+\-–—×x/%.,()]*d\d[\d\s+\-–—d()]*$/.test(p.puro);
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
    if (b.length > 2 && a.length < 2) { const g = [...'gjpqy'].filter(c => f.g.get(c)?.ok).map(c => mctx.measureText(f.g.get(c).ch).actualBoundingBoxDescent); if (g.length) return f.cap = Math.max(...g) < 6; return f.cap = [...fonts.values()].some(q => q !== f && q.chi === f.chi && q.cap); } // poche lettere alte: si guarda se la p e la j scendono sotto la riga
    return f.cap = b.length > 2 && a.length > 1 && mediana(b) > .93 * mediana(a);
  }
  // lo stesso carattere può essere incorporato più volte nel PDF, ogni volta con lettere diverse: valgono tutte
  function nativo(f, ch) {
    const n = proprio(f, ch); if (n || !f.chi) return n;
    if (f.gn !== fonts.size) { f.gn = fonts.size; f.gem = [...fonts.values()].filter(q => q !== f && q.chi === f.chi && q.incorporato); const fam = c => c.replace(/-.*/, ''), mezzo = /medium|semi|demi/i; f.cug = f.chi.includes('-') && mezzo.test(f.chi) ? [...fonts.values()].filter(q => q.incorporato && q.chi && fam(q.chi) === fam(f.chi) && q.bold && !!q.ital === !!f.ital) : []; }
    for (const q of f.gem) { const m = q.g.get(ch)?.ok && proprio(q, ch); if (m) return { ...m, F: q }; }
    if (/\p{L}/u.test(ch)) for (const q of f.cug) { const m = q.g.get(ch)?.ok && proprio(q, ch); if (m) return { ...m, F: q }; } // la lettera che manca al semigrassetto si prende dal grassetto
    return null;
  }
  function proprio(f, ch) {
    const g = f.g.get(ch); if (g?.ok) return { ch: g.ch, w: largo(g) };
    if (f.cap) { const q = f.g.get(ch.toLowerCase()); if (q?.ok) return { ch: q.ch, w: q.w }; const b = COMPOSTI[ch] && f.g.get(ch.normalize('NFD')[0].toLowerCase()); if (b?.ok) return { ch: b.ch, w: b.w, acc: /[ÉÓ]/.test(ch) ? 1 : -1 }; }
    if (SIMILI[ch] && f.g.get(SIMILI[ch])?.ok) { const q = f.g.get(SIMILI[ch]); return { ch: q.ch, w: q.w }; }
    if (COMPOSTI[ch]) { const b = f.g.get(ch.normalize('NFD')[0]); if (b?.ok) return { ch: b.ch, w: b.w, acc: /[éóÉ]/.test(ch) ? 1 : -1 }; }
    return null;
  }
  // PDF che non dicono il nome del carattere: si confrontano le lettere disegnate e si sceglie il carattere sostitutivo più simile
  function somiglia(f) {
    const L = [...f.g].filter(([u, g]) => /[a-zA-Z]/.test(u) && g.ok).slice(0, 16); if (f.sim || !f.incorporato || L.length < 3) return; f.sim = 1;
    const c = document.createElement('canvas'); c.width = 60; c.height = 64; const x = c.getContext('2d', { willReadFrequently: true });
    const foto = (css, ch, k) => { x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, 60, 64); x.setTransform(k, 0, 0, 1, 8, 46); x.font = css; x.fillText(ch, 0, 0); const d = x.getImageData(0, 0, 60, 64).data, o = new Uint8Array(3840); for (let i = 0; i < 3840; i++) o[i] = d[i * 4 + 3]; return o; };
    const veri = L.map(([, g]) => foto(`${f.natCss}40px "${f.o.loadedName}"`, g.ch, 1)); let meglio = 1e18;
    const alt = (css, i) => { x.setTransform(1, 0, 0, 1, 0, 0); x.font = css; return x.measureText(i).actualBoundingBoxAscent; }, H = L.reduce((q, [, g]) => q + alt(`${f.natCss}40px "${f.o.loadedName}"`, g.ch), 0);
    for (const w of FONT_WEB) for (const st of w === 'Pirata One' || w === 'Gotico carte' ? [''] : ['', 'bold ', 'italic ', 'italic bold ']) {
      const h = L.reduce((q, [u]) => q + alt(`${st}40px "${w}", serif`, u), 0), css = `${st}${(40 * H / h).toFixed(1)}px "${w}", serif`; let a = 0, b = 0, t = 0; x.font = css; for (const [u, g] of L) { a += g.w * 40; b += x.measureText(u).width; }
      const k = a / b; L.forEach(([u], i) => { const q = foto(css, u, k); for (let j = 0; j < 3840; j++) t += Math.abs(q[j] - veri[i][j]); }); t *= 1 + Math.abs(Math.log(k)) * .6;
      if (w === 'Pirata One') t *= .93; if (t < meglio) { meglio = t; f.css = st; f.fam = `"${w}", ${w === FONT_WEB[0] ? 'serif' : 'sans-serif'}`; f.bold = /bold/.test(st); }
    }
  }
  function riserva(f) { // carattere sostitutivo, adattato alla larghezza dell'originale
    if (f.ris) return f.ris; if (f.anonimo) somiglia(f);
    if (!f.anonimo && !f.bold && f.incorporato && !f.pesato) { // semigrassetti: si sceglie il sostituto che ha più o meno lo stesso inchiostro
      const Q = [...'enoaitrsl'].filter(c => f.g.get(c)?.ok).slice(0, 6);
      if (Q.length > 3) { f.pesato = 1; const nero = (css, c) => { tx2.setTransform(1, 0, 0, 1, 0, 0); tx2.clearRect(0, 0, 200, 200); tx2.font = css; tx2.fillStyle = '#000'; tx2.fillText(c, 20, 150); const d = tx2.getImageData(0, 0, 200, 200).data; let t = 0; for (let i = 3; i < d.length; i += 4) t += d[i]; return t; }, tot = (css, m) => Q.reduce((t, c) => t + nero(css, m ? f.g.get(c).ch : c), 0);
        const it = f.ital ? 'italic ' : '', v = tot(`${f.natCss}100px "${f.o.loadedName}"`, 1), a = tot(`${it}100px ${f.fam}`), b = tot(`${it}bold 100px ${f.fam}`); if (v > Math.sqrt(a * b) * 1.02 || /medium|semi|demi/i.test(f.o.name) && v > a * 1.03) f.css = `${it}bold `; }
    }
    mctx.font = `${f.css}100px ${f.fam}`; let a = 0, b = 0;
    for (const [u, g] of f.g) if (/[a-zA-Z]/.test(u)) { a += g.w * 100; b += mctx.measureText(u).width; }
    f.nris = f.g.size; return f.ris = { k: b ? Math.min(1.15, Math.max(.78, a / b)) : 1, m: new Map() };
  }
  // carattere da titoli, tutto maiuscole, a cui manca una lettera: si imita con un carattere pesante della stessa altezza
  function manca(f, ch) {
    if (!/\p{L}/u.test(ch) || f.noto || !capitali(f) && ![...f.g.keys()].every(c => !/\p{Ll}/u.test(c))) return null; const M = [...'HENIRTDABCOS'].filter(c => proprio(f, c)); if (M.length < 4) return null;
    const alt = c => { const m = mctx.measureText(c); return m.actualBoundingBoxAscent / 100; }; mctx.font = `${f.natCss}100px "${f.o.loadedName}"`; const h = mediana(M.map(c => alt(proprio(f, c).ch))), u = ch.toUpperCase(); if (!(h > .2)) return null;
    if (!f.peso) { // il sostituto ha lo stesso spessore: si confronta quanto inchiostro c'è nelle stesse lettere
      const nero = (css, c, k) => { tx2.setTransform(1, 0, 0, 1, 0, 0); tx2.clearRect(0, 0, 200, 200); tx2.setTransform(k, 0, 0, 1, 20, 150); tx2.font = css; tx2.fillStyle = '#000'; tx2.fillText(c, 0, 0); const d = tx2.getImageData(0, 0, 200, 200).data; let t = 0; for (let i = 3; i < d.length; i += 4) t += d[i]; tx2.setTransform(1, 0, 0, 1, 0, 0); return t; };
      const Q = M.slice(0, 6), v = Q.map(c => nero(`${f.natCss}100px "${f.o.loadedName}"`, proprio(f, c).ch, 1)); let meglio = 1e18;
      for (const st of ['', 'bold ']) {
        mctx.font = `${st}100px "Barlow Condensed", sans-serif`; const forte = h / alt('H'), w = c => mctx.measureText(c).width / 100 * forte, kk = Math.min(1.8, Math.max(.6, M.reduce((t, c) => t + proprio(f, c).w, 0) / M.reduce((t, c) => t + w(c), 0)));
        const n = Q.map(c => nero(`${st}${100 * forte}px "Barlow Condensed", sans-serif`, c, kk)), a = v.reduce((x, y) => x + y, 0), b = n.reduce((x, y) => x + y, 0), e = Math.abs(Math.log(a / b)); if (e < meglio) { meglio = e; f.peso = { st, forte, kk, tratto: st && a > 1.12 * b ? .035 : 0 }; }
      }
    }
    const { st, forte, kk, tratto } = f.peso; mctx.font = `${st}100px "Barlow Condensed", sans-serif`; const m = c => mctx.measureText(c).width / 100 * forte;
    return { ch: u, w: m(u) * kk, forte, kk, st, tratto };
  }
  function metrica(f, ch, usaNativo) {
    if (usaNativo) { const n = nativo(f, ch) || manca(f, ch); if (n) return n; }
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
      if (q.ic) { if (!w) W.push(w = { c: [], w: 0, t: '', sp: (N && q.s.f.g.get(' ')?.w || .25) * z }); const v = q.ic.v || [q.ic.b[0], q.ic.b[2]], e = (v[1] - v[0]) / p.fs; w.c.push({ ic: q.ic, s: q.s, z, e, m: { w: 0, ch: '' } }); w.w += e; w.t += '\ue000'; continue; }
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
  // dove può andare una riga alla quota y: il testo italiano aggira le figure come faceva quello inglese
  function campo(f, y, fs) {
    let a = f.X0, b = f.X1; if (!f.O?.length || f.al === 'center' || f.al === 'right') return [a, b];
    const su = y - .8 * fs, giu = y + .25 * fs;
    for (const o of f.O) {
      if (o[1] > giu || o[3] < su || o[2] < a + 1 || o[0] > b - 1) continue;
      const vic = f.righeO.filter(l => Math.abs(l.y - y) < .8 * f.lead), m = (o[0] + o[2]) / 2, aD = f.righeO.some(l => l.od === o), aS = f.righeO.some(l => l.os === o);
      if (!aD && !aS && vic.some(l => l.x0 < m && l.x1 > m || Math.min(l.x1, o[2]) - Math.max(l.x0, o[0]) > fs)) continue; // il testo originale ci passava sopra
      if (aS || !aD && m < (a + b) / 2) { const v = vic.filter(l => l.os === o).map(l => l.x0); const n = vic.map(l => l.x0).filter(x => x > o[0]); a = Math.max(a, v.length ? Math.max(...v) : n.length ? Math.min(Math.max(...n), o[2] + .5 * fs) : o[2] + .5 * fs); }
      else { const v = vic.filter(l => l.od === o && l.x1 > o[0] - 2.5 * fs).map(l => l.x1); b = Math.min(b, v.length ? (f.al === 'justify' ? Math.min(...v) : Math.max(...v)) + .05 * fs : o[0] - .5 * fs); }
    }
    return b - a > 3 * fs ? [a, b] : [f.X0, f.X1];
  }
  // tutte le misure in "em" del paragrafo: basta moltiplicare per il corpo
  function componi(f, P, s) {
    const R = []; let y = f.y0, max = 0;
    P.forEach(({ p, W }, pi) => {
      const fs = p.fs * s, lead = f.lead * s;
      if (pi) y += Math.max(lead, p.gap - f.lead + lead);
      let coda = [...W], prima = true;
      while (coda.length) {
        const [ca, cb] = campo(f, y, fs), ri = prima ? p.rientro : p.sporge, x = ca > f.X0 + 1 ? Math.max(ca, f.X0 + ri) : ca + ri, larg = cb - x, riga = []; let u = 0;
        while (coda.length) {
          const w = coda[0], a = (riga.length ? w.sp * fs : 0) + w.w * fs, ic = !w.nl && coda[1]?.t[0] === '\ue000' && coda[1].t.length < 3 && riga.length ? (coda[1].sp + coda[1].w) * fs : 0; // l'icona non si stacca dalla sua parola
          if (u + a + ic <= larg + .02 * fs) { riga.push(w); u += a; coda.shift(); if (w.nl) break; continue; }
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

  // Quanto spazio c'è davvero ai lati della scritta: si cammina sullo sfondo finché cambia colore (bordo di un'etichetta, figura, icona)
  function libero(x, f, S) {
    const W = x.canvas.width, H = x.canvas.height, y0 = Math.max(0, Math.round((f.y0 - .62 * f.fs) * S)), y1 = Math.min(H, Math.round((f.y1 + .06 * f.fs) * S)), pass = Math.max(1, Math.round((y1 - y0) / 14)), P = 260 * S;
    const a = Math.max(0, Math.round(f.x0 * S)), b = Math.min(W - 1, Math.round(f.x1 * S)), A = Math.max(0, Math.round(a - P)), B = Math.min(W, Math.round(b + P)); if (y1 - y0 < 3 || b - a < 3) return null;
    const d = x.getImageData(A, y0, B - A, y1 - y0).data, w = B - A, R = []; for (let r = 0; r < y1 - y0; r += pass) { const v = [[], [], []]; for (let c = a; c < b; c += Math.max(1, (b - a) / 40 | 0)) for (let k = 0; k < 3; k++) v[k].push(d[(r * w + c - A) * 4 + k]); R.push([r, v.map(mediana)]); }
    const dist = c => { let t = 0; for (const [r, m] of R) { const i = (r * w + c - A) * 4; t += Math.abs(d[i] - m[0]) + Math.abs(d[i + 1] - m[1]) + Math.abs(d[i + 2] - m[2]); } return t / R.length / 3; };
    let in_ = []; for (let c = a; c < b; c += Math.max(1, (b - a) / 60 | 0)) in_.push(dist(c)); in_.sort((p, q) => p - q); const T = Math.max(20, 1.5 * in_[in_.length * .9 | 0]); if (T > 60) return null; // fondo troppo mosso per capirlo
    let l = a, r = b; while (l > A && dist(l - 1) < T) l--; while (r < B - 1 && dist(r + 1) < T) r++;
    return [l / S, r / S];
  }
  function allarga(ctx, f, S) {
    const L = libero(ctx, f, S); if (!L) return; const mg = Math.max(1.2, .3 * f.fs), l = L[0] + mg, r = L[1] - mg, w = f.x1 - f.x0, m = (f.x0 + f.x1) / 2;
    if (f.al === 'center') { let h = Math.min(m - l, r - m, f.dx - m, m - f.sx); h = f.singola ? Math.min(h, Math.max(w * .72, 6 * f.fs)) : Math.min(h, w / 2 + Math.max(.3 * f.fs, .05 * w)); h = Math.max(h, w / 2); f.X0 = m - h; f.X1 = m + h; }
    else if (f.gira) return; else if (f.singola) f.X1 = Math.max(f.x1, Math.min(r, f.dx, f.tetto ?? 1e9, Math.max(f.X1, f.x0 + 1.8 * w))); else f.X1 = Math.max(f.x1, Math.min(f.X1, r));
  }
  function disegna(ctx, an, tm, S) {
    const ok = fontNativi(an.par, tm), aree = []; const misurati = an.cornici.filter(f => f.p.some(p => tm(p) != null)); misurati.forEach(f => { if (f.al !== 'justify' && !f.punti) allarga(ctx, f, S); });
    for (const f of an.cornici) {
      const sopra = []; // con il bordo, prima tutti i contorni e poi le lettere: così un bordo non copre la lettera accanto
      const P = f.p.filter(p => tm(p) != null || f.p.some(q => tm(q) != null)).map(p => ({ p, W: null }));
      if (!P.length) continue;
      for (const q of P) { const t = tm(q.p) ?? q.p.src; for (const st of q.p.stili) if (!ok.has(st.f)) ok.set(st.f, st.f.incorporato); 
        let okp = ok; if (f.singola) for (const st of q.p.stili) if (!ok.get(st.f) && st.f.incorporato) { const c = segmenti(q.p, t).filter(g => g.s === st).map(g => g.t).join('').replace(/[^\p{L}\p{N}]/gu, ''); if (c && (n => n <= .4 * c.length && c.length > 3 || !n)([...c].filter(x => !nativo(st.f, x)).length)) (okp = new Map(okp)).set(st.f, true); }
        q.W = parole(q.p, t, okp); }
      let s = 1, c;
      for (; ; s -= .02) { c = componi(f, P, s); if (s <= .5 || (c.y <= f.fondo + .5 && c.max <= .5 && !(f.singola && s > .6 && c.R.length > P.length))) break; }
      f.scala = s;
      if (f.punti) { // l'ultima riga sta davanti ai puntini, che ripartono da dove finisce il testo
        const u = c.R.at(-1), d = f.y1 - u.y; for (const q of c.R) q.y += d;
        const G = f.punti.g, a = G[0], z = G.at(-1), N = nativo(a.f, a.u), passo = G.length > 1 ? (z.x - a.x) / (G.length - 1) : a.w, da = u.x + u.u + .2 * f.fs, F = N?.F || a.f;
        if (G.tolti) { ctx.font = N ? `${F.natCss}${a.fs}px "${F.o.loadedName}", ${F.fam}` : `${F.css}${a.fs}px ${F.fam}`; ctx.fillStyle = a.c || '#1b1b1b'; for (let i = G.length + 999; i--;) { const x = z.x - passo * (G.length + 998 - i); if (x < da || passo < .3) break; ctx.setTransform(S * (a.k || 1), 0, 0, S, S * x, S * z.y); ctx.fillText(N ? N.ch : a.u, 0, 0); } }
      }
      for (const r of c.R) {
        const pal = r.riga.length > 1 && PALLINO.test(r.riga[0].t) && r.riga[0].t.length === 1 ? 1 : 0, spazi = r.riga.length - 1 - pal, resto = r.larg - r.u;
        let x = r.x + (f.al === 'center' ? resto / 2 : f.al === 'right' ? resto : 0);
        const extra = f.al === 'justify' && !r.fine && spazi && resto / spazi < .9 * r.fs ? resto / spazi : 0;
        r.riga.forEach((w, i) => {
          if (i) x += w.sp * r.fs + (i <= pal ? 0 : extra);
          const xw = x;
          w.c.forEach((g, j) => { if (!g.s.sot) return; const o = g.s.sot, prec = !j && i && r.riga[i - 1].c.at(-1)?.s === g.s ? w.sp * r.fs + (i <= pal ? 0 : extra) : 0, X = xw + w.c.slice(0, j).reduce((t, c) => t + c.e, 0) * r.fs; ctx.setTransform(S, 0, 0, S, 0, 0); ctx.fillStyle = o.c || g.s.c || '#1b1b1b'; ctx.fillRect(X - prec, r.y + o.d * f.scala - o.h / 2, g.e * r.fs + prec + .05, o.h); });
          for (const g of w.c) {
            if (g.ic) { if (g.ic.img) { const b = g.ic.b, v = g.ic.v || [b[0], b[2]], q = r.fs * g.e / (v[1] - v[0]), o = g.ic.bordo + v[0] - b[0], oy = g.ic.bordo; ctx.setTransform(S, 0, 0, S, 0, 0); ctx.drawImage(g.ic.img, x - o * q, r.y + (b[1] - g.ic.ly - oy) * q, g.ic.img.width / g.ic.sc * q, g.ic.img.height / g.ic.sc * q); } x += g.e * r.fs; continue; }
            const z = r.fs * g.z, k = (g.m.r || 1) * (g.s.k || 1), F = g.m.F || g.s.f;
            const Y = r.y + (x - f.x0) * f.rot;
            if (g.m.forte) { // lettera che nel carattere del titolo non c'è
              ctx.fillStyle = g.s.col || g.s.c || '#1b1b1b'; const q = g.m;
              ctx.font = `${q.st}${z * q.forte}px "Barlow Condensed", sans-serif`; ctx.setTransform(S * q.kk, 0, 0, S, S * x, S * Y); ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = q.tratto * z; ctx.lineJoin = 'miter'; ctx.fillText(q.ch, 0, 0); if (q.tratto) ctx.strokeText(q.ch, 0, 0);
              x += g.e * r.fs; continue;
            }
            ctx.setTransform(S * k, S * k * f.rot, S * (g.m.r && F.ital ? 0 : -g.s.sk), S, S * x, S * Y);
            ctx.font = g.m.r ? `${F.css}${z}px ${F.fam}` : `${F.natCss}${z}px "${F.o.loadedName}", ${F.fam}`;
            ctx.fillStyle = g.s.col || g.s.c || '#1b1b1b';
            if (g.s.bordo) { ctx.strokeStyle = g.s.bordo.c; ctx.lineWidth = g.s.bordo.w; ctx.lineJoin = 'round'; ctx.strokeText(g.m.ch, 0, 0); sopra.push([ctx.getTransform(), ctx.font, ctx.fillStyle, g.m.ch]); }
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
      for (const [t, z, c, ch] of sopra) { ctx.setTransform(t); ctx.font = z; ctx.fillStyle = c; ctx.fillText(ch, 0, 0); }
      aree.push(...P.map(({ p }) => p));
      f.righe = c.R;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return aree;
  }

  function fontT3(page, op, k) { while (k-- > 0) if (op.fnArray[k] === OPS.setFont) return infoFont(page, op.argsArray[k][0]); }

  // Tolta un'icona, sotto può restare un buco nel fondo: si riempie sfumando i colori dei bordi. Chiude anche le fessure fra i riquadri dello sfondo
  function rattoppa(x, B, S) {
    const W = x.canvas.width, H = x.canvas.height, I = x.getImageData(0, 0, W, H), d = I.data, op = new Uint8Array(W * H);
    for (let i = 0; i < op.length; i++) op[i] = d[i * 4 + 3] > 250 ? 1 : 0;
    for (let y = 2; y < H - 2; y++) for (let X = 2; X < W - 2; X++) { const i = y * W + X; if (!op[i] && d[i * 4 + 3] > 20 && (op[i - 2] && op[i + 2] || op[i - 2 * W] && op[i + 2 * W])) { d[i * 4 + 3] = 255; op[i] = 2; } }
    const M = new Uint8Array(W * H), px = [];
    for (const b of B) for (let y = Math.max(1, Math.floor(b[1] * S) - 2); y < Math.min(H - 1, b[3] * S + 2); y++) for (let X = Math.max(1, Math.floor(b[0] * S) - 2); X < Math.min(W - 1, b[2] * S + 2); X++) { const i = y * W + X; if (!op[i] && !M[i]) { M[i] = 1; px.push(i); } }
    const visti = new Uint8Array(W * H);
    for (const s0 of px) {
      if (visti[s0]) continue; const C = [s0]; visti[s0] = 1; let pieni = 0, vuoti = 0;
      for (let q = 0; q < C.length; q++) for (const v of [-1, 1, -W, W]) { const j = C[q] + v; if (M[j]) { if (!visti[j]) { visti[j] = 1; C.push(j); } } else if (op[j]) pieni++; else vuoti++; }
      if (pieni < 3 * vuoti || !pieni) continue; // pagina bianca, non un buco
      const E = C.map(i => { // media pesata dei quattro bordi più vicini
        const c = [0, 0, 0]; let t = 0;
        for (const v of [-1, 1, -W, W]) { let j = i, n = 0; while (M[j] && n < 900) { j += v; n++; } if (!op[j]) continue; j = op[j + v] ? j + v : j; const w = 1 / n; t += w; for (let k = 0; k < 3; k++) c[k] += d[j * 4 + k] * w; }
        return t ? c.map(q => q / t) : null;
      });
      C.forEach((i, q) => { if (E[q]) { for (let k = 0; k < 3; k++) d[i * 4 + k] = E[q][k]; d[i * 4 + 3] = 255; } });
    }
    x.putImageData(I, 0, 0); x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'destination-over'; x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.restore();
  }

  // Disegna la pagina originale su c1 e quella tradotta su c2. tm(p) dà la traduzione del paragrafo o null
  async function pagina(page, scala, tm, c1, c2) {
    const vp = page.getViewport({ scale: scala });
    const dis = async (c, vuoto) => { c.width = Math.round(vp.width); c.height = Math.round(vp.height); const x = c.getContext('2d', { willReadFrequently: true }); await page.render({ canvasContext: x, viewport: vp, ...(vuoto ? { background: 'rgba(0,0,0,0)' } : {}) }).promise; return x; };
    if (!listaOp(page) || c1) { const t = c1 || document.createElement('canvas'); await dis(t); if (!c1) t.width = 0; }
    const an = analizza(page);
    if (!c2) return an;
    const cambi = [], coperti = [], sfondi = [], tolte = [], opl = listaOp(page);
    const togli = (k, tipo) => { tolte.push([k, opl.fnArray[k], opl.argsArray[k]]); opl.fnArray[k] = tipo === 'via' ? OPS.endPath : OPS.markPoint; opl.argsArray[k] = tipo === 'via' ? null : ['x']; };
    const via = g => { cambi.push([g.a, g.i, g.a[g.i]]); g.a[g.i] = { ...g.a[g.i], fontChar: '', isInFont: false, accent: null }; };
    for (const f of an.cornici) if (f.p.some(p => tm(p) != null)) for (const p of f.p) for (const l of p.l) {
      if (l === p.l[0]) { (p.apici || []).forEach(via); (p.sotto || []).forEach(k => togli(k, 'via')); }
      if (l.g.some(g => g.inv)) coperti.push([l, p]);
      if (l.punti && !l.punti.g[0].inv) { l.punti.g.forEach(via); l.punti.g.tolti = 1; }
      for (const g of l.g) { const o = g.orig || g; via(o); (o.dup || []).forEach(via); for (const q of [o, ...o.dup || []]) for (const c of q.cont || []) { togli(c.k, 'via'); sfondi.push(c.b); } }
    }
    // icone citate nella traduzione: si ritagliano dal fondo e si ridisegnano accanto alle loro parole
    const usate = [];
    for (const f of an.cornici) if (f.p.some(p => tm(p) != null)) for (const p of f.p) { const t = tm(p) ?? p.src; for (const [, i] of t.matchAll(/\{(\d+)\}/g)) if (p.icone[i - 1]) usate.push(p.icone[i - 1]); }
    const ferme = []; for (const q of new Set(usate.map(i => i.comp).filter(Boolean))) for (const z of q.parti) if (!usate.includes(z.ic)) ferme.push(z.ic || { b: z.b, f: z.f, ly: 0 }); // pezzi non citati: restano al loro posto
    const attive = [...new Set([...usate, ...ferme])], buchi = sfondi.length > 0 || attive.some(i => i.f.some(q => q.tipo === 'img'));
    let x; try {
      let con = null;
      if (usate.length) {
        con = document.createElement('canvas'); await dis(con);
        for (const { k, tipo, lett } of new Set(usate.flatMap(ic => ic.f))) {
          if (lett) { via(lett); (lett.dup || []).forEach(via); continue; }
          if (typeof tipo === 'number') { const A = opl.argsArray[k][0], g = A[tipo]; if (typeof g !== 'number') { cambi.push([A, tipo, g]); A[tipo] = -g.width * 1000 * (fontT3(page, opl, k)?.fm || .001); } continue; }
          togli(k, tipo);
        }
      }
      x = await dis(c2, buchi);
      if (buchi) rattoppa(x, attive.flatMap(i => i.f).filter(q => q.tipo === 'img').map(q => q.b).concat(sfondi), scala);
      if (con) {
        const y = con.getContext('2d', { willReadFrequently: true });
        for (const ic of attive) {
          const o = ic.bordo = 1, X = Math.max(0, Math.floor((ic.b[0] - o) * scala)), Y = Math.max(0, Math.floor((ic.b[1] - o) * scala)), w = Math.ceil((ic.b[2] - ic.b[0] + 2 * o) * scala), h = Math.ceil((ic.b[3] - ic.b[1] + 2 * o) * scala);
          const B = y.getImageData(X, Y, w, h), A = x.getImageData(X, Y, w, h).data, d = B.data;
          for (let i = 0; i < d.length; i += 4) d[i + 3] = Math.min(255, Math.max(Math.abs(d[i] - A[i]), Math.abs(d[i + 1] - A[i + 1]), Math.abs(d[i + 2] - A[i + 2])) * 5);
          const pieno = ic.f.some(q => q.tipo === 'img'); if (pieno) for (let i = 3; i < d.length; i += 4) d[i] = Math.max(0, d[i] - 60) * 1.31; // via il quadratino di sfondo attorno all'icona
          const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').putImageData(B, 0, 0); ic.img = c; ic.sc = scala;
        }
        con.width = 0;
        for (const i of ferme) x.drawImage(i.img, Math.max(0, Math.floor((i.b[0] - 1) * scala)), Math.max(0, Math.floor((i.b[1] - 1) * scala)));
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
  return { pagina, reset, pronto, usaScansioni, carica };
})();
