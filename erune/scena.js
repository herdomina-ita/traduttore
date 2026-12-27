/* Schermate d'esempio inventate, per provare la traduzione senza Erune */
window.Scena = (() => {
  const S = [['The flooded crypt', 'Cold water rises to your knees. Behind the altar, something is breathing. The flame of your torch bends towards it, as if it were being called.', 'Approach the altar', 'Search the room'],
    ['The Master of Shadows', 'The Master of Shadows summons 2 Skeleton Archers. All Adventurers must roll a success test. On a failure, lose 1 health point and move back to the nearest door.', 'The test succeeds', 'The test fails']];
  const c = document.createElement('canvas'); c.width = 640; c.height = 800; const x = c.getContext('2d'); let k = 0;
  function dis() {
    x.fillStyle = '#241c33'; x.fillRect(0, 0, 640, 800);
    for (let r = 0; r < 15; r++) for (let q = 0; q < 7; q++) { x.fillStyle = `rgb(${43 + (r * 7 + q * 5) % 9},${34 + (r * 3 + q * 7) % 8},${62 + (r + q * 3) % 9})`; x.fillRect(q * 112 - (r % 2) * 56, r * 54, 107, 49); }
    x.fillStyle = '#0f0b16'; for (const a of [60, 450]) { x.beginPath(); x.arc(a + 65, 200, 65, Math.PI, 0); x.lineTo(a + 130, 330); x.lineTo(a, 330); x.fill(); }
    x.fillStyle = k ? '#6d3a7a' : '#7f7365'; x.beginPath(); x.moveTo(250, 330); x.lineTo(290, k ? 140 : 270); x.lineTo(350, k ? 140 : 270); x.lineTo(390, 330); x.fill();
    x.fillStyle = '#ff6a4d'; x.beginPath(); x.arc(305, 200, 7, 0, 7); x.arc(335, 200, 7, 0, 7); x.fill();
    const g = x.createLinearGradient(0, 330, 0, 800); g.addColorStop(0, '#1b4560'); g.addColorStop(1, '#0c1f2e'); x.fillStyle = g; x.fillRect(0, 330, 640, 470);
    const riq = (y, h, a, b, l) => { const g = x.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, a); g.addColorStop(1, b); x.fillStyle = g; x.strokeStyle = l; x.lineWidth = 3; x.beginPath(); x.roundRect(34, y, 572, h, 14); x.fill(); x.stroke(); };
    riq(350, 236, '#2a1f38', '#15101f', '#8d6f3a'); riq(606, 74, '#743535', '#4a2020', '#c9994d'); riq(696, 74, '#743535', '#4a2020', '#c9994d');
    const [t, s, a, b] = S[k]; x.textAlign = 'center'; x.fillStyle = '#f3cf7a'; x.font = '50px "Pirata One",serif'; x.fillText(t, 320, 84);
    x.font = '700 28px "Cabin Condensed",sans-serif'; x.fillStyle = '#f8e9c8'; x.fillText(a, 320, 653); x.fillText(b, 320, 743);
    x.textAlign = 'left'; x.font = '27px "Cabin Condensed",sans-serif'; x.fillStyle = '#f4ecdc'; let r = '', y = 392; for (const w of s.split(' ')) { if (x.measureText(r + w).width > 520) { x.fillText(r, 58, y); y += 36; r = ''; } r += w + ' '; } x.fillText(r, 58, y);
  }
  return { c, avvia: async () => { await Promise.all(['50px "Pirata One"', '27px "Cabin Condensed"', '700 28px "Cabin Condensed"'].map(f => document.fonts.load(f).catch(() => 0))); k = 0; dis(); return c; }, avanti: () => { k = 1 - k; dis(); } };
})();
