window.D20 = (() => {
  const requestAnimationFrame = window.requestAnimationFrame.bind(window);
  const P = (1 + Math.sqrt(5)) / 2, V = [];
  for (const a of [1, -1]) for (const b of [1, -1]) V.push([0, a * P, b], [a * P, b, 0], [b, 0, a * P]);
  const R0 = Math.hypot(1, P); V.forEach((v, i) => V[i] = v.map(x => x / R0));
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), E = 2 / R0 + 1e-3, F = [];
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) for (let k = j + 1; k < 12; k++) if (d(V[i], V[j]) < E && d(V[j], V[k]) < E && d(V[i], V[k]) < E) F.push([i, j, k]);
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a, k) => a.map(x => x * k), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], nz = a => mul(a, 1 / Math.hypot(...a));
  const FC = F.map(f => { const c = mul(add(add(V[f[0]], V[f[1]]), V[f[2]]), 1 / 3); return {f, c, n: nz(c), up: nz(add(V[f[0]], mul(c, -1)))}; });
  // numeri: le facce opposte sommano 21
  const dir = [0.31, 0.77, 0.56]; let k = 1; FC.filter(x => dot(x.n, dir) > 0).forEach(x => { x.num = k; const o = FC.find(y => dot(y.n, x.n) < -0.99); o.num = 21 - k; k++; });
  const LUCE = nz([-0.45, -0.6, 1]);
  const rot = (v, a, b, c) => { let [x, y, z] = v; [y, z] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)]; [x, z] = [x * Math.cos(b) + z * Math.sin(b), -x * Math.sin(b) + z * Math.cos(b)]; [x, y] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)]; return [x, y, z]; };
  return cv => {
    if (!cv) return; const lento = matchMedia('(prefers-reduced-motion: reduce)').matches, t0 = performance.now();
    const frame = now => {
      if (!cv.isConnected) return;
      const dpr = Math.min(2, devicePixelRatio || 1), W = cv.clientWidth || 150, Hh = cv.clientHeight || 150;
      if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(Hh * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(Hh * dpr); }
      const ctx = cv.getContext('2d'), t = (now - t0) / 1000 * (lento ? 0.25 : 1), R = Math.min(W, Hh) * 0.38, cx = W / 2;
      // rimbalzo leggero
      const hop = lento ? 0 : Math.abs(Math.sin(t * 2.2)) * W * 0.06, cy = Hh / 2 - hop + W * 0.03;
      const A = t * 1.9, B = t * 1.3 + 0.6, C = t * 0.7;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, Hh);
      ctx.fillStyle = `rgba(0,0,0,${0.32 - hop / W})`; ctx.beginPath(); ctx.ellipse(cx, Hh * 0.92, R * (0.85 - hop / W), R * 0.16, 0, 0, Math.PI * 2); ctx.fill();
      const RV = V.map(v => rot(v, A, B, C)), S = RV.map(v => [cx + v[0] * R, cy - v[1] * R]);
      const vis = FC.map(x => ({x, n: rot(x.n, A, B, C), c: rot(x.c, A, B, C)})).filter(o => o.n[2] > 0).sort((a, b) => a.c[2] - b.c[2]);
      for (const o of vis) {
        const l = 0.55 + 0.6 * Math.max(0, dot(o.n, LUCE)), sp = Math.pow(Math.max(0, dot(o.n, nz(add(LUCE, [0, 0, 1])))), 24) * 90;
        ctx.beginPath(); o.x.f.forEach((vi, j) => j ? ctx.lineTo(S[vi][0], S[vi][1]) : ctx.moveTo(S[vi][0], S[vi][1])); ctx.closePath();
        ctx.fillStyle = `rgb(${[196, 82, 31].map(c => Math.min(255, Math.round(c * l + sp))).join(',')})`; ctx.fill();
        ctx.strokeStyle = 'rgba(255,214,170,.55)'; ctx.lineWidth = 1.1; ctx.lineJoin = 'round'; ctx.stroke();
        if (o.n[2] < 0.25) continue;
        const up = rot(o.x.up, A, B, C), rt = cr(up, o.n), O = [cx + o.c[0] * R, cy - o.c[1] * R];
        ctx.save(); ctx.setTransform(dpr * rt[0], -dpr * rt[1], -dpr * up[0], dpr * up[1], dpr * O[0], dpr * O[1]);
        ctx.globalAlpha = Math.min(1, (o.n[2] - 0.25) * 3); ctx.fillStyle = '#fff6e8'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const sz = R * (o.x.num > 9 ? 0.27 : 0.33); ctx.font = `800 ${sz}px Georgia,serif`; ctx.fillText(String(o.x.num), 0, sz * 0.05);
        if (o.x.num === 6 || o.x.num === 9) ctx.fillRect(-sz * 0.25, sz * 0.45, sz * 0.5, sz * 0.07);
        ctx.restore();
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  };
})();
