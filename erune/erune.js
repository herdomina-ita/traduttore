const REV = 2, $ = id => document.getElementById(id); $('rev').textContent = REV;
const leggi = (k, d) => { try { return JSON.parse(localStorage['erune.' + k]) ?? d; } catch { return d; } }, tieni = (k, v) => { try { localStorage['erune.' + k] = JSON.stringify(v); } catch { } };
const video = document.createElement('video'); video.muted = true; video.playsInline = true;
let fonte = null, flusso = null, orologio = 0, inPausa = false, originale = false, area = null, occupato = false, risultato = null, provaAttiva = false, forza = false, attesa = 0, avviso = false;
const vista = $('vista'), vx = vista.getContext('2d');
const stato = (s, t) => { if ($('msg').textContent !== t) $('msg').textContent = t; $('stato').dataset.s = s; };

/* ---------- immagine della finestra ---------- */
const misura = () => fonte === video ? [video.videoWidth, video.videoHeight] : [fonte.width, fonte.height];
function scatta() { // la parte scelta della finestra, al massimo 1600 pixel di lato
  const [W, H] = misura(); if (!W) return null; const a = area || [0, 0, 1, 1], w = (a[2] - a[0]) * W, h = (a[3] - a[1]) * H, s = Math.min(1, 1600 / Math.max(w, h)), c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s); c.getContext('2d').drawImage(fonte, a[0] * W, a[1] * H, w, h, 0, 0, c.width, c.height); return c;
}
const GR = 48, mini = document.createElement('canvas'), mx = mini.getContext('2d', { willReadFrequently: true });
function impronta(c) { mini.width = GR * 2; mini.height = GR * 2; mx.imageSmoothingQuality = 'high'; mx.drawImage(c, 0, 0, GR * 2, GR * 2); const d = mx.getImageData(0, 0, GR * 2, GR * 2).data, o = new Float32Array(GR * GR * 2); // per ogni riquadro: luce media e contrasto, così si nota anche un testo diverso con la stessa luce
  for (let y = 0; y < GR; y++) for (let x = 0; x < GR; x++) { const v = [0, 1].flatMap(a => [0, 1].map(b => { const i = ((y * 2 + a) * GR * 2 + x * 2 + b) * 4; return d[i] * .3 + d[i + 1] * .6 + d[i + 2] * .1; })), m = (v[0] + v[1] + v[2] + v[3]) / 4; o[(y * GR + x) * 2] = m; o[(y * GR + x) * 2 + 1] = Math.max(...v) - Math.min(...v); } return o; }
let animate = new Float32Array(GR * GR); // riquadri che si muovono sempre (fiamme, acqua): non contano
function diverso(a, b, soglia) { if (!a || !b) return 1; let n = 0, t = 0; for (let i = 0; i < GR * GR; i++) { if (animate[i] > .3) continue; t++; if (Math.abs(a[i * 2] - b[i * 2]) > soglia || Math.abs(a[i * 2 + 1] - b[i * 2 + 1]) > soglia * 1.4) n++; } return t ? n / t : 0; }
let prec = null, cambiato = 0, fermo = 0, ultimaChiamata = 0; const memoria = [];

function giro() {
  if (!fonte || inPausa || document.body.dataset.sel) return; const c = scatta(); if (!c) return; const f = impronta(c), ora = Date.now();
  if (prec) for (let i = 0; i < animate.length; i++) animate[i] = animate[i] * .92 + (Math.abs(f[i * 2] - prec[i * 2]) > 5 ? .08 : 0);
  const mosso = diverso(f, prec, 7), nuovo = !risultato || diverso(f, risultato.f, 11) > .008; prec = f; fermo = mosso < .006 ? fermo + 1 : 0;
  if (!nuovo && !forza) { cambiato = 0; if (!occupato) mostra(); return; }
  cambiato ||= ora; mostra(c); if (occupato) return;
  if (!forza) { const m = memoria.find(m => diverso(f, m.f, 9) < .004); if (m) { risultato = m; cambiato = 0; stato('ok', 'Tradotto'); racconta(m); mostra(); return; } }
  if (ora < attesa) return;
  if (forza || fermo >= 2 || ora - cambiato > 3500 && ora - ultimaChiamata > 6000) traduci(c, f); else stato('lavoro', 'Schermata nuova…');
}
async function traduci(c, f) {
  occupato = true; forza = false; ultimaChiamata = Date.now(); const chi = fonte; stato('lavoro', 'Leggo e traduco…'); const t0 = performance.now();
  try {
    const s = Math.min(1, 1280 / Math.max(c.width, c.height)), k = document.createElement('canvas'); k.width = Math.round(c.width * s); k.height = Math.round(c.height * s); k.getContext('2d').drawImage(c, 0, 0, k.width, k.height);
    const r = await Gemini.traduci(k.toDataURL('image/jpeg', .85).split(',')[1], storia.filter(x => x.t).slice(-3).map(x => x.t).join(' ')); if (chi !== fonte) return; await Copri.pronto();
    const R = { f, orig: c, img: Copri.componi(c, r.blocchi), b: r.blocchi, ms: Math.round(performance.now() - t0), modello: r.modello }; risultato = R; memoria.unshift(R); memoria.length = Math.min(memoria.length, 25); cambiato = 0; attesa = 0;
    stato('ok', r.blocchi.length ? `Tradotto in ${(R.ms / 1000).toFixed(1).replace('.', ',')} secondi` : 'Qui non c’è testo inglese da tradurre'); racconta(R); mostra();
  } catch (e) { if (chi !== fonte) return; if (!e.testo) console.error(e); stato('errore', e.testo || 'La traduzione non è riuscita. Riprovo tra poco.'); attesa = Date.now() + ({ limite: 60000, blocco: 45000 }[e.tipo] || 8000); }
  finally { occupato = false; }
}
function mostra(vivo) { const r = risultato, i = vivo || (r ? originale ? r.orig : r.img : null); if (!i) return; if (vista.width !== i.width || vista.height !== i.height) { vista.width = i.width; vista.height = i.height; } vx.drawImage(i, 0, 0); if (r) vista.setAttribute('aria-label', 'Schermata di Erune: ' + r.b.map(q => q.it).join('. ').slice(0, 600)); }

/* ---------- storia e voce ---------- */
let storia = leggi('storia', []), detto = '', daDire = '';
const nudo = t => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function racconta(r) {
  const s = r.b.filter(q => q.tipo === 'storia').map(q => q.it), ti = r.b.find(q => q.tipo === 'titolo')?.it || '', T = $('testo'); T.textContent = ''; const met = (t, x) => { const e = document.createElement(t); e.textContent = x; T.append(e); };
  if (ti) met('b', ti); for (const q of s.length ? s : r.b.filter(q => q.tipo !== 'titolo').map(q => q.it)) met('p', q); if (!T.childNodes.length) met('p', 'Nessun testo in questa schermata.');
  const t = s.join(' '); if (!t) return; daDire = (ti ? ti + '. ' : '') + t; const u = storia.at(-1), n = nudo(t), v = u && nudo(u.t);
  if (u && v.endsWith(n) || storia.slice(-8).some(x => nudo(x.t) === n)) return; let resto = t;
  if (u && n.startsWith(v) && v.length > 15) { resto = t.slice(u.t.length); u.t = t; } else storia.push({ ti, t, q: Date.now() });
  storia = storia.slice(-400); tieni('storia', storia); elenca(); if ($('voce').getAttribute('aria-pressed') === 'true') parla(resto === t ? daDire : resto);
}
function elenca() { const S = $('storia'); S.textContent = ''; for (const x of storia.slice(-60).reverse()) { const l = document.createElement('li'); if (x.ti) { const b = document.createElement('b'); b.textContent = x.ti + ' '; l.append(b); } l.append(x.t); S.append(l); } if (!storia.length) { const l = document.createElement('li'); l.className = 'soft'; l.textContent = 'La storia della partita si salva qui, su questo dispositivo.'; S.append(l); } }
const voci = () => { const V = (window.speechSynthesis?.getVoices() || []).filter(v => /^it/i.test(v.lang)), s = $('quale'), p = leggi('quale', ''); s.textContent = ''; for (const v of V) { const o = document.createElement('option'); o.value = o.textContent = v.name; o.selected = v.name === p; s.append(o); } if (!V.length) { const o = document.createElement('option'); o.textContent = 'Nessuna voce italiana su questo dispositivo'; s.append(o); } };
function parla(t) { if (!window.speechSynthesis || !t) return; speechSynthesis.cancel(); const v = speechSynthesis.getVoices().find(v => v.name === $('quale').value); for (const f of t.match(/[^.!?…]+[.!?…]*["»”]?/g) || [t]) { const u = new SpeechSynthesisUtterance(f.trim()); u.lang = 'it-IT'; if (v) u.voice = v; u.rate = +$('vel').value; speechSynthesis.speak(u); } }
if (window.speechSynthesis) { voci(); speechSynthesis.onvoiceschanged = voci; }
$('vel').value = leggi('vel', .95); $('vel').onchange = () => tieni('vel', +$('vel').value); $('quale').onchange = () => tieni('quale', $('quale').value);
const premi = (id, v) => $(id).setAttribute('aria-pressed', v); premi('voce', leggi('voce', false));
$('voce').onclick = () => { const v = $('voce').getAttribute('aria-pressed') !== 'true'; premi('voce', v); tieni('voce', v); if (v) parla(daDire); else speechSynthesis?.cancel(); }; $('rileggi').onclick = () => parla(daDire || storia.at(-1)?.t); $('zitto').onclick = () => window.speechSynthesis?.cancel();
$('salva').onclick = () => { if (!storia.length) return stato('ok', 'Non c’è ancora nessuna storia da salvare.'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([storia.map(x => (x.ti ? x.ti.toUpperCase() + '\n' : '') + x.t).join('\n\n')], { type: 'text/plain' })); a.download = 'Storia di Erune.txt'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
let certo = 0; $('svuota').onclick = e => { if (Date.now() - certo > 4000) { certo = Date.now(); e.target.textContent = 'Premi ancora per svuotare'; setTimeout(() => { e.target.textContent = 'Svuota'; }, 4000); return; } certo = 0; e.target.textContent = 'Svuota'; storia = []; tieni('storia', storia); elenca(); };

/* ---------- avvio e comandi ---------- */
function apri(f, prova) { fonte = f; provaAttiva = !!prova; risultato = prec = null; animate.fill(0); memoria.length = 0; area = null; cambiato = fermo = attesa = 0; occupato = false; inPausa = originale = false; premi('pausa', false); premi('orig', false); $('avanti').hidden = !prova; $('inizio').hidden = true; $('gioco').hidden = false; stato('lavoro', 'Aspetto la schermata…'); clearInterval(orologio); orologio = setInterval(giro, 350); giro(); }
function chiudi(t = '') { clearInterval(orologio); flusso?.getTracks().forEach(t => t.stop()); flusso = null; fonte = null; video.srcObject = null; window.speechSynthesis?.cancel(); esciSolo(); $('gioco').hidden = true; $('inizio').hidden = false; $('erroreCasa').textContent = t; }
$('guarda').onclick = async () => {
  $('erroreCasa').textContent = ''; if (!navigator.mediaDevices?.getDisplayMedia) return $('erroreCasa').textContent = 'Questo dispositivo non può guardare un’altra finestra: serve Chrome o Edge su un PC. Qui puoi usare «Apri uno screenshot».';
  try { const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 8, max: 15 }, displaySurface: 'window' }, audio: false, selfBrowserSurface: 'exclude' }); flusso = s; video.srcObject = s; await video.play(); s.getVideoTracks()[0].addEventListener('ended', () => { if (flusso === s) chiudi('La finestra di Erune non è più condivisa. Premi «Guarda lo schermo» per riprendere.'); }); apri(video); }
  catch (e) { if (e?.name !== 'NotAllowedError') { console.error(e); $('erroreCasa').textContent = 'Non riesco a guardare la finestra. Riprova e scegli quella di Erune.'; } }
};
const daFile = async f => { if (!f || !/^image\//.test(f.type)) return; try { const b = await createImageBitmap(f); apri(b); forza = true; } catch { $('erroreCasa').textContent = 'Non riesco ad aprire questa immagine.'; } };
$('apriImg').onclick = () => $('file').click(); $('file').onchange = e => { daFile(e.target.files[0]); e.target.value = ''; }; addEventListener('paste', e => daFile([...e.clipboardData?.files || []][0]));
$('prova').onclick = async () => apri(await Scena.avvia(), true); $('avanti').onclick = () => Scena.avanti();
$('ora').onclick = () => { if (inPausa) $('pausa').click(); attesa = 0; forza = true; giro(); }; $('fine').onclick = () => chiudi();
$('pausa').onclick = () => { inPausa = !inPausa; premi('pausa', inPausa); $('pausa').textContent = inPausa ? 'Riprendi' : 'Pausa'; if (inPausa) { stato('ok', 'In pausa'); window.speechSynthesis?.cancel(); } else giro(); };
$('orig').onclick = () => { originale = !originale; premi('orig', originale); mostra(); };
const esciSolo = () => { document.body.classList.remove('solo'); $('esci').hidden = true; if (document.fullscreenElement) document.exitFullscreen().catch(() => { }); };
$('solo').onclick = () => { document.body.classList.add('solo'); $('esci').hidden = false; document.documentElement.requestFullscreen?.().catch(() => { }); }; $('esci').onclick = esciSolo; document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) esciSolo(); });
// scelta dell'area: si trascina un riquadro sulla schermata intera
$('area').onclick = () => { if (document.body.dataset.sel) return fineArea(); if (area) { area = null; } document.body.dataset.sel = 1; $('palco').classList.add('area'); $('area').textContent = 'Usa tutta la finestra'; mostra(scatta()); stato('lavoro', 'Trascina un riquadro attorno alla schermata di Erune.'); };
const fineArea = () => { delete document.body.dataset.sel; $('palco').classList.remove('area'); $('sel').hidden = true; $('area').textContent = 'Scegli l’area'; risultato = prec = null; animate.fill(0); memoria.length = 0; giro(); };
let da = null; vista.onpointerdown = e => { if (!document.body.dataset.sel) return; e.preventDefault(); vista.setPointerCapture(e.pointerId); da = [e.clientX, e.clientY]; };
vista.onpointermove = e => { if (!da) return; const p = $('palco').getBoundingClientRect(), s = $('sel'); s.hidden = false; s.style.left = Math.min(da[0], e.clientX) - p.left + 'px'; s.style.top = Math.min(da[1], e.clientY) - p.top + 'px'; s.style.width = Math.abs(e.clientX - da[0]) + 'px'; s.style.height = Math.abs(e.clientY - da[1]) + 'px'; };
vista.onpointerup = e => { if (!da) return; const r = vista.getBoundingClientRect(), q = (v, a, b) => Math.max(0, Math.min(1, (v - a) / b)), x = [q(da[0], r.left, r.width), q(e.clientX, r.left, r.width)].sort((a, b) => a - b), y = [q(da[1], r.top, r.height), q(e.clientY, r.top, r.height)].sort((a, b) => a - b); da = null; if (x[1] - x[0] > .08 && y[1] - y[0] > .08) area = [x[0], y[0], x[1], y[1]]; fineArea(); };
elenca(); Copri.pronto();
