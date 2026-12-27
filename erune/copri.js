/* Toglie una scritta dall'immagine ricostruendo lo sfondo, e disegna al suo posto l'italiano con lo stesso colore e una grandezza simile */
window.Copri = (() => {
  const med = v => { v.sort((a, b) => a - b); return v[v.length >> 1]; }, dist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  const FONT = { gotico: ['"Pirata One",serif', 1.1], romano: ['Marcellus,Georgia,serif', .95], semplice: ['"Cabin Condensed",sans-serif', 1], classico: ['"EB Garamond",Georgia,serif', 1.05] };
  const pronto = () => Promise.all(['20px "Pirata One"', '20px Marcellus', '20px "Cabin Condensed"', '700 20px "Cabin Condensed"', '20px "EB Garamond"', '700 20px "EB Garamond"'].map(f => document.fonts.load(f).catch(() => 0)));
  function pulisci(ctx, b) { // b = [x0,y0,x1,y1] in pixel. Torna il colore delle lettere
    const W = ctx.canvas.width, H = ctx.canvas.height, m = Math.max(3, Math.round((b[3] - b[1]) * .05)), X = Math.max(0, Math.floor(b[0] - m)), Y = Math.max(0, Math.floor(b[1] - m)), w = Math.min(W, Math.ceil(b[2] + m)) - X, h = Math.min(H, Math.ceil(b[3] + m)) - Y;
    if (w < 4 || h < 4) return null; const I = ctx.getImageData(X, Y, w, h), d = I.data, M = new Uint8Array(w * h), px = (x, y) => { const i = (y * w + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
    // lo sfondo può sfumare: colore tipico riga per riga, reso stabile dalle righe vicine
    const R = []; for (let y = 0; y < h; y++) { const v = [[], [], []]; for (let x = 0; x < w; x += Math.max(1, w / 160 | 0)) { const p = px(x, y); v[0].push(p[0]); v[1].push(p[1]); v[2].push(p[2]); } R.push(v.map(med)); }
    const k = Math.max(4, h * .12 | 0), F = R.map((_, y) => [0, 1, 2].map(c => med(R.slice(Math.max(0, y - k), y + k + 1).map(r => r[c]))));
    const D = new Uint16Array(w * h); let forti = []; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = dist(px(x, y), F[y]); D[y * w + x] = q; if (q > 90) forti.push(q); }
    if (!forti.length) return null; forti.sort((a, b2) => b2 - a); const alto = forti[forti.length * .15 | 0], soglia = Math.max(38, alto * .22), chiaro = [], C = [[], [], []]; let n = 0;
    for (let i = 0; i < D.length; i++) { if (D[i] > soglia) { M[i] = 1; n++; } if (D[i] >= alto * .85) { C[0].push(d[i * 4]); C[1].push(d[i * 4 + 1]); C[2].push(d[i * 4 + 2]); } }
    const col = C[0].length ? C.map(med) : [240, 230, 210], fondo = F[h >> 1];
    const g = Math.max(2, Math.round(h / 60 + 1)), E = M.slice(); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (M[y * w + x]) for (let a = -g; a <= g; a++) for (let c = -g; c <= g; c++) { const u = x + c, v = y + a; if (u >= 0 && v >= 0 && u < w && v < h) E[v * w + u] = 1; }
    if (n > w * h * .5) { ctx.save(); ctx.globalAlpha = .9; ctx.fillStyle = `rgb(${fondo})`; ctx.beginPath(); ctx.roundRect(X, Y, w, h, 6); ctx.fill(); ctx.restore(); return { col, fondo }; }
    const S = new Uint8ClampedArray(d); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { if (!E[y * w + x]) continue; const s = [0, 0, 0]; let t = 0; for (const [a, c] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { let u = x, v = y, q = 0; do { u += a; v += c; q++; } while (u >= 0 && v >= 0 && u < w && v < h && E[v * w + u]); if (u < 0 || v < 0 || u >= w || v >= h) continue; const i = (v * w + u) * 4, p = 1 / (q * q); for (let z = 0; z < 3; z++) s[z] += S[i + z] * p; t += p; }
      const i = (y * w + x) * 4; for (let z = 0; z < 3; z++) d[i + z] = t ? s[z] / t : F[y][z]; }
    ctx.putImageData(I, X, Y); return { col, fondo };
  }
  function righe(ctx, t, larg) { const R = []; for (const par of t.split('\n')) { let r = ''; for (const w of par.split(/\s+/)) { const q = r ? r + ' ' + w : w; if (r && ctx.measureText(q).width > larg) { R.push(r); r = w; } else r = q; } R.push(r); } return R; }
  function scrivi(ctx, b, q, col) {
    const W = ctx.canvas.width, [fam, k] = FONT[q.font] || FONT.semplice, n = Math.max(1, q.righe | 0), h = b[3] - b[1], w = b[2] - b[0], una = n === 1, gr = q.tipo === 'pulsante' || q.grassetto ? '700 ' : '', cen = q.al !== 'sinistra';
    const extra = una ? Math.min(w * .35, cen ? Math.min(b[0], W - b[2]) - 6 : W - b[2] - 6) : w * .02, larg = w + Math.max(0, extra) * (cen ? 2 : 1); let z = (q.z || (una ? h * (/[gjpqyç]/.test(q.en || '') ? .98 : 1.18) : h / n * .84)) * k, R, lead; const z0 = z;
    for (; ; z *= .97) { ctx.font = `${gr}${z}px ${fam}`; R = righe(ctx, q.it, larg); lead = una ? z * 1.05 : Math.min(h / n, z * 1.28); const troppo = Math.max(...R.map(r => ctx.measureText(r).width)) > larg + 1; if (z < 9 || !troppo && (una ? R.length === 1 || z < z0 * .62 && R.length === 2 : R.length * lead <= h * 1.05 + z * .15)) break; }
    ctx.save(); ctx.fillStyle = `rgb(${col.col})`; ctx.textBaseline = 'alphabetic'; ctx.textAlign = cen ? 'center' : 'left'; const lum = c => c[0] * .3 + c[1] * .6 + c[2] * .1; if (Math.abs(lum(col.col) - lum(col.fondo)) < 60) { ctx.lineWidth = z * .1; ctx.strokeStyle = lum(col.col) > 128 ? '#000' : '#fff'; }
    const tot = R.length * lead, y0 = una || cen ? (b[1] + b[3]) / 2 - tot / 2 : b[1]; R.forEach((r, i) => { const x = cen ? (b[0] + b[2]) / 2 : b[0], y = y0 + lead * i + lead / 2 + z * .33; if (ctx.lineWidth > 1) ctx.strokeText(r, x, y); ctx.fillText(r, x, y); }); ctx.restore();
  }
  // immagine originale + blocchi tradotti -> tela nuova
  function componi(img, blocchi) {
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0);
    const L = blocchi.map(q => ({ q, b: [q.box[1] * c.width / 1000, q.box[0] * c.height / 1000, q.box[3] * c.width / 1000, q.box[2] * c.height / 1000] })).filter(({ b }) => b[2] - b[0] > 6 && b[3] - b[1] > 5);
    const ALT = ({ q, b }) => (b[3] - b[1]) * (/[gjpqyç]/.test(q.en || '') ? .98 : 1.18); // pulsanti e titoli simili: stessa grandezza
    for (const l of L) if (Math.max(1, l.q.righe | 0) === 1) { const S = L.filter(m => m.q.tipo === l.q.tipo && Math.max(1, m.q.righe | 0) === 1 && Math.abs(ALT(m) / ALT(l) - 1) < .4).map(ALT); l.q = { ...l.q, z: med(S) }; }
    for (const l of L) l.col = pulisci(x, l.b); for (const l of L) if (l.col) scrivi(x, l.b, l.q, l.col); return c;
  }
  return { componi, pronto };
})();
