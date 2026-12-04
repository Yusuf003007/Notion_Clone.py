// Grafik gorunumu.
// Sayfalar dugum, aralarindaki baglantilar (@bahsetme / sayfa linki), alt sayfa iliskisi ve
// veritabani iliski ozellikleri kenar. Kuvvet yonlendirmeli yerlesim (itme + yay + merkez cekimi)
// canvas uzerinde. Dugumler surukleniyor, tuval kaydiriliyor, tekerlekle yakinlasiyor.
import { istek } from './api.js';
import { h, icerir } from './ui.js';

const AYAR_ANAHTAR = 'graf-ayar';
const VARSAYILAN = { ebeveyn: true, satirlar: false, yetimler: true, itme: 1, mesafe: 1, boyut: 1, yerel: false, derinlik: 1, etiket: true };

export async function grafAc({ merkezId = null, yerel = false, git } = {}) {
  document.querySelector('.graf-kap')?.remove();
  const ayar = { ...VARSAYILAN, ...JSON.parse(localStorage.getItem(AYAR_ANAHTAR) || '{}'), ...(yerel ? { yerel: true } : {}) };
  const kaydet = () => localStorage.setItem(AYAR_ANAHTAR, JSON.stringify(ayar));
  const tuval = h('canvas', { class: 'graf-tuval' });
  const ara = h('input', { class: 'giris graf-ara', placeholder: 'Sayfa ara...' });
  const bilgi = h('span', { class: 'soluk kucuk-yazi' });
  const panel = h('div', { class: 'graf-panel' });
  const kap = h('div', { class: 'graf-kap' },
    h('div', { class: 'graf-ust' }, h('b', { text: 'Grafik görünümü' }), bilgi, h('span', { class: 'bosluk' }), ara,
      h('button', { class: 'ust-dugme', text: 'Sığdır', title: 'Tümünü ekrana sığdır', onclick: () => sigdir() }),
      h('button', { class: 'ust-dugme', text: '✕', title: 'Kapat (Esc)', onclick: () => kapat() })),
    h('div', { class: 'graf-govde' }, tuval, panel));
  document.body.append(kap);
  const ctx = tuval.getContext('2d');

  let veri = { dugumler: [], kenarlar: [] };
  let N = [], E = [], komsu = new Map();
  let k = 1, tx = 0, ty = 0, alfa = 1, kare = 0, uzerinde = null, surukle = null, kaydir = null;
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  async function yukle() {
    veri = await istek('/graf' + (ayar.satirlar ? '?satirlar=1' : ''));
    kur();
  }

  function kur() {
    const eski = new Map(N.map(n => [n.id, n]));
    let dugumler = veri.dugumler;
    let kenarlar = veri.kenarlar.filter(e => ayar.ebeveyn || e.tur !== 'ebeveyn');
    if (ayar.yerel && merkezId) {
      const yakin = new Set([merkezId]);
      for (let d = 0; d < ayar.derinlik; d++) for (const e of kenarlar) { if (yakin.has(e.a)) yakin.add(e.b); else if (yakin.has(e.b)) yakin.add(e.a); }
      dugumler = dugumler.filter(n => yakin.has(n.id));
    }
    const q = ara.value.trim().toLocaleLowerCase('tr');
    if (q) dugumler = dugumler.filter(n => icerir(n.baslik, q) || n.id === merkezId);
    const var_ = new Set(dugumler.map(n => n.id));
    kenarlar = kenarlar.filter(e => var_.has(e.a) && var_.has(e.b));
    const derece = new Map();
    for (const e of kenarlar) { derece.set(e.a, (derece.get(e.a) || 0) + 1); derece.set(e.b, (derece.get(e.b) || 0) + 1); }
    if (!ayar.yetimler) dugumler = dugumler.filter(n => derece.get(n.id) || n.id === merkezId);
    N = dugumler.map((n, i) => {
      const o = eski.get(n.id);
      const a = i * 2.39996, r = 30 * Math.sqrt(i + 1);
      return { ...n, d: derece.get(n.id) || 0, x: o?.x ?? Math.cos(a) * r, y: o?.y ?? Math.sin(a) * r, vx: 0, vy: 0, sabit: false };
    });
    const idx = new Map(N.map(n => [n.id, n]));
    E = kenarlar.map(e => ({ a: idx.get(e.a), b: idx.get(e.b), tur: e.tur })).filter(e => e.a && e.b);
    komsu = new Map(N.map(n => [n.id, new Set()]));
    for (const e of E) { komsu.get(e.a.id).add(e.b.id); komsu.get(e.b.id).add(e.a.id); }
    bilgi.textContent = `${N.length} sayfa · ${E.length} bağlantı`;
    alfa = 1;
    panelCiz();
  }

  // kuvvetler
  function adim() {
    if (alfa < 0.005 && !surukle) return;
    const itme = 900 * ayar.itme, mesafe = 70 * ayar.mesafe;
    for (let i = 0; i < N.length; i++) {
      const a = N[i];
      for (let j = i + 1; j < N.length; j++) {
        const b = N[j];
        let dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy;
        if (d2 > 250000) continue;               // 500 px'ten uzaktakiler birbirini itmesin (hiz)
        if (d2 < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
        const f = itme * alfa / d2;
        a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
      }
    }
    for (const e of E) {
      const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, d = Math.hypot(dx, dy) || 1;
      const f = (d - mesafe) / d * 0.08 * alfa;
      e.a.vx += dx * f; e.a.vy += dy * f; e.b.vx -= dx * f; e.b.vy -= dy * f;
    }
    for (const n of N) {
      n.vx -= n.x * 0.006 * alfa; n.vy -= n.y * 0.006 * alfa;
      if (n.sabit) { n.vx = n.vy = 0; continue; }
      n.vx *= 0.55; n.vy *= 0.55;
      n.x += Math.max(-40, Math.min(40, n.vx)); n.y += Math.max(-40, Math.min(40, n.vy));
    }
    alfa *= surukle ? 1 : 0.985;
    if (surukle) alfa = Math.max(alfa, 0.3);
  }

  // cizim
  const yaricap = n => (3.5 + Math.sqrt(n.d) * 2.4) * ayar.boyut;
  function ciz() {
    const W = tuval.clientWidth, H = tuval.clientHeight, dpr = devicePixelRatio || 1;
    if (tuval.width !== W * dpr || tuval.height !== H * dpr) { tuval.width = W * dpr; tuval.height = H * dpr; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.translate(W / 2 + tx, H / 2 + ty);
    ctx.scale(k, k);
    const vurgu = uzerinde || (surukle && surukle.n);
    const yakin = vurgu ? komsu.get(vurgu.id) : null;
    const renk = { cizgi: css('--cizgi2') || '#ccc', yazi: css('--yazi') || '#333', soluk: css('--soluk') || '#999', mavi: css('--mavi') || '#2383e2', mor: css('--t-purple') || '#9065b0', yesil: css('--t-green') || '#448361', bg: css('--bg') || '#fff' };
    ctx.lineWidth = 1 / k;
    for (const e of E) {
      const aktif = vurgu && (e.a === vurgu || e.b === vurgu);
      ctx.globalAlpha = vurgu && !aktif ? 0.12 : aktif ? 0.95 : 0.8;
      ctx.strokeStyle = aktif ? renk.mavi : renk.cizgi;
      ctx.lineWidth = (aktif ? 1.6 : 1) / k;
      if (e.tur === 'ebeveyn') ctx.setLineDash([4 / k, 3 / k]); else ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(e.a.x, e.a.y); ctx.lineTo(e.b.x, e.b.y); ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const n of N) {
      const r = yaricap(n);
      const sonuk = vurgu && n !== vurgu && !yakin.has(n.id);
      ctx.globalAlpha = sonuk ? 0.2 : 1;
      ctx.fillStyle = n === vurgu ? renk.mavi : n.id === merkezId ? renk.mavi : n.tur === 'db' ? renk.mor : n.tur === 'satir' ? renk.yesil : renk.soluk;
      ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, Math.PI * 2); ctx.fill();
      if (n.id === merkezId) { ctx.strokeStyle = renk.mavi; ctx.lineWidth = 2 / k; ctx.beginPath(); ctx.arc(n.x, n.y, r + 3 / k, 0, Math.PI * 2); ctx.stroke(); }
    }
    // etiketler: yakinlastikca belirginlesir, vurgulananlar hep gorunur
    const etiketSaydam = ayar.etiket ? Math.max(0, Math.min(1, (k - 0.55) / 0.5)) : 0;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.font = `${12 / Math.max(k, 0.8)}px ${css('--font') || 'sans-serif'}`;
    for (const n of N) {
      const ozel = n === vurgu || (yakin && yakin.has(n.id)) || n.id === merkezId;
      const a = ozel ? 1 : vurgu ? 0 : etiketSaydam;
      if (a <= 0.02) continue;
      ctx.globalAlpha = a;
      ctx.fillStyle = n === vurgu ? renk.yazi : renk.soluk;
      const metin = (n.ikon ? n.ikon + ' ' : '') + (n.baslik.length > 32 ? n.baslik.slice(0, 31) + '…' : n.baslik);
      ctx.fillText(metin, n.x, n.y + yaricap(n) + 4 / k);
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function dongu() {
    if (!kap.isConnected) return;
    adim(); ciz();
    kare = requestAnimationFrame(dongu);
  }

  // etkilesim
  const dunya = (cx, cy) => { const r = tuval.getBoundingClientRect(); return [(cx - r.left - r.width / 2 - tx) / k, (cy - r.top - r.height / 2 - ty) / k]; };
  const bul = (cx, cy) => {
    const [x, y] = dunya(cx, cy);
    let en = null, enD = Infinity;
    for (const n of N) { const d = Math.hypot(n.x - x, n.y - y); if (d < yaricap(n) + 6 / k && d < enD) { en = n; enD = d; } }
    return en;
  };
  tuval.addEventListener('pointerdown', e => {
    tuval.setPointerCapture(e.pointerId);
    const n = bul(e.clientX, e.clientY);
    if (n) { surukle = { n, x0: e.clientX, y0: e.clientY, oynadi: false }; n.sabit = true; alfa = Math.max(alfa, 0.5); }
    else kaydir = { x0: e.clientX - tx, y0: e.clientY - ty };
  });
  tuval.addEventListener('pointermove', e => {
    if (surukle) {
      const [x, y] = dunya(e.clientX, e.clientY);
      surukle.n.x = x; surukle.n.y = y;
      if (Math.hypot(e.clientX - surukle.x0, e.clientY - surukle.y0) > 4) surukle.oynadi = true;
    } else if (kaydir) { tx = e.clientX - kaydir.x0; ty = e.clientY - kaydir.y0; }
    else { uzerinde = bul(e.clientX, e.clientY); tuval.style.cursor = uzerinde ? 'pointer' : 'grab'; }
  });
  tuval.addEventListener('pointerup', () => {
    if (surukle) {
      surukle.n.sabit = false;
      if (!surukle.oynadi && git) { kapat(); git(surukle.n.id); }
    }
    surukle = null; kaydir = null;
  });
  tuval.addEventListener('pointerleave', () => { if (!surukle) uzerinde = null; });
  tuval.addEventListener('wheel', e => {
    e.preventDefault();
    const r = tuval.getBoundingClientRect();
    const mx = e.clientX - r.left - r.width / 2, my = e.clientY - r.top - r.height / 2;
    const yeni = Math.max(0.15, Math.min(4, k * Math.exp(-e.deltaY * 0.0015)));
    tx = mx - (mx - tx) * yeni / k; ty = my - (my - ty) * yeni / k; k = yeni;
  }, { passive: false });
  tuval.addEventListener('dblclick', e => { if (!bul(e.clientX, e.clientY)) sigdir(); });

  function sigdir() {
    if (!N.length) return;
    const xs = N.map(n => n.x), ys = N.map(n => n.y);
    const w = Math.max(...xs) - Math.min(...xs) + 120, hh = Math.max(...ys) - Math.min(...ys) + 120;
    k = Math.max(0.15, Math.min(2, Math.min(tuval.clientWidth / w, tuval.clientHeight / hh)));
    tx = -((Math.max(...xs) + Math.min(...xs)) / 2) * k; ty = -((Math.max(...ys) + Math.min(...ys)) / 2) * k;
  }

  // ayar paneli: Filtreler / Gorunum / Kuvvetler
  function panelCiz() {
    panel.innerHTML = '';
    const anahtar = (ad, a, yenidenYukle) => h('label', { class: 'graf-secenek' }, h('span', { text: ad }), h('input', {
      type: 'checkbox', checked: !!ayar[a], onchange: async e => { ayar[a] = e.target.checked; kaydet(); if (yenidenYukle) await yukle(); else kur(); } }));
    const kaydirici = (ad, a, min, max, adim2) => h('label', { class: 'graf-secenek dikey' }, h('span', { text: ad }), h('input', {
      type: 'range', min, max, step: adim2, value: ayar[a], oninput: e => { ayar[a] = Number(e.target.value); kaydet(); alfa = Math.max(alfa, 0.6); if (a === 'derinlik') kur(); } }));
    panel.append(...[
      h('div', { class: 'graf-bolum', text: 'Filtreler' }),
      merkezId ? anahtar('Yerel grafik (bu sayfa)', 'yerel') : null,
      ayar.yerel && merkezId ? kaydirici('Derinlik', 'derinlik', 1, 3, 1) : null,
      anahtar('Alt sayfa bağları', 'ebeveyn'),
      anahtar('Veritabanı kayıtları', 'satirlar', true),
      anahtar('Bağsız sayfalar', 'yetimler'),
      h('div', { class: 'graf-bolum', text: 'Görünüm' }),
      anahtar('Etiketler', 'etiket'),
      kaydirici('Düğüm boyutu', 'boyut', 0.5, 2.5, 0.1),
      h('div', { class: 'graf-bolum', text: 'Kuvvetler' }),
      kaydirici('İtme kuvveti', 'itme', 0.2, 4, 0.1),
      kaydirici('Bağlantı mesafesi', 'mesafe', 0.4, 3, 0.1),
      h('div', { class: 'graf-lejant' },
        h('span', {}, h('i', { class: 'gn' }), 'Sayfa'), h('span', {}, h('i', { class: 'gn gn-db' }), 'Veritabanı'),
        h('span', {}, h('i', { class: 'gn gn-satir' }), 'Kayıt'), h('span', {}, h('i', { class: 'gc' }), 'Bağlantı'),
        h('span', {}, h('i', { class: 'gc gc-kesik' }), 'Alt sayfa')),
      h('div', { class: 'soluk kucuk-yazi', text: 'Sürükle: düğümü taşı · boş alanda sürükle: kaydır · tekerlek: yakınlaş · tıkla: sayfayı aç' })].filter(Boolean));
  }

  let araZaman;
  ara.addEventListener('input', () => { clearTimeout(araZaman); araZaman = setTimeout(kur, 150); });
  const tus = e => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); kapat(); } };
  document.addEventListener('keydown', tus, true);
  function kapat() { cancelAnimationFrame(kare); document.removeEventListener('keydown', tus, true); kap.remove(); }

  await yukle();
  for (let i = 0; i < 120; i++) adim();          // ilk yerlesimi hizlica oturt
  sigdir();
  dongu();
}
