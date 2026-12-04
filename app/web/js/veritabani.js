// Veritabani (collection) gorunumleri: tablo, pano, liste, galeri, takvim, zaman cizelgesi.
// Filtre/siralama/gruplama sunucuda (app/sorgu.py) calisir; burada sadece query2 yazilir.
import { B, durum, op, tx, gecikmeli, istek, yeniId, kisaId, simdi, yay, baslikMetni, sayfaAdi, sayfaAdlariniYukle } from './api.js';
import { tarihYaz, guvenliUrl } from './zengin.js';
import { h, menu, popover, modal, bildir, sor, onayla, emojiSec, RENKLER, rastgeleRenk, tarihAnahtari, indir, panoyaKopyala, icerir } from './ui.js';

export const PROP_TIPLERI = [
  ['text', 'Metin', '≡'], ['number', 'Sayı', '#'], ['select', 'Seçim', '◉'], ['multi_select', 'Çoklu seçim', '☰'],
  ['status', 'Durum', '◐'], ['date', 'Tarih', '📅'], ['person', 'Kişi', '👤'], ['file', 'Dosya', '📎'],
  ['checkbox', 'Onay kutusu', '☑'], ['url', 'URL', '🔗'], ['email', 'E-posta', '@'], ['phone', 'Telefon', '☎'],
  ['formula', 'Formül', 'Σ'], ['relation', 'İlişki', '↗'], ['rollup', 'Toplama', '∑'],
  ['created_time', 'Oluşturma zamanı', '🕘'], ['created_by', 'Oluşturan', '👤'],
  ['last_edited_time', 'Son düzenleme', '🕘'], ['last_edited_by', 'Son düzenleyen', '👤'], ['last_visited_time', 'Son ziyaret', '👁'],
  ['unique_id', 'Benzersiz ID', '№'], ['place', 'Konum', '📍'], ['button', 'Buton', '⏺'], ['verification', 'Doğrulama', '✔'],
];
const TIP = Object.fromEntries(PROP_TIPLERI.map(([t, ad, ikon]) => [t, { ad, ikon }]));
TIP.title = { ad: 'Başlık', ikon: 'Aa' };
const SALT_OKUNUR = new Set(['formula', 'rollup', 'created_time', 'created_by', 'last_edited_time', 'last_edited_by', 'last_visited_time', 'unique_id', 'button']);
const SECIMLI = new Set(['select', 'status', 'multi_select']);
export const GORUNUMLER = [['table', 'Tablo', '▤'], ['board', 'Pano', '▥'], ['list', 'Liste', '☰'], ['gallery', 'Galeri', '▦'], ['calendar', 'Takvim', '📅'], ['timeline', 'Zaman çizelgesi', '⏱'], ['chart', 'Grafik', '📊'], ['feed', 'Akış', '📰'], ['form_editor', 'Form', '📝'], ['map', 'Harita', '🗺'], ['dashboard', 'Gösterge paneli', '🎛']];
const GORUNUM_IKON = Object.fromEntries(GORUNUMLER.map(([t, , i]) => [t, i]));
const GUNLER = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

const klon = x => JSON.parse(JSON.stringify(x ?? null));
const kullanici = () => localStorage.getItem('kullanici-adi') || 'Ben';

// yeni veritabani

export function dbOlusturOps(hostId, tip = 'table', ad = 'Adsız veritabanı') {
  const kid = yeniId(), gid = yeniId();
  const etk = kisaId(), drm = kisaId(), trh = kisaId();
  const sema = { title: { name: 'Ad', type: 'title' } };
  if (tip === 'board') {
    sema[drm] = { name: 'Durum', type: 'status', options: [
      { id: 'yap', value: 'Yapılacak', color: 'gray' }, { id: 'dev', value: 'Devam ediyor', color: 'blue' }, { id: 'bit', value: 'Tamamlandı', color: 'green' }] };
  }
  if (tip === 'calendar' || tip === 'timeline') sema[trh] = { name: 'Tarih', type: 'date' };
  const knm = kisaId();
  if (tip === 'map') sema[knm] = { name: 'Konum', type: 'place' };
  if (tip === 'form_editor') sema[trh] = { name: 'Açıklama', type: 'text' };
  sema[etk] = { name: 'Etiketler', type: 'multi_select', options: [] };
  const query2 = tip === 'board' ? { group_by: { property: drm } } : {};
  const format = tip === 'calendar' ? { calendar_by: trh } : tip === 'timeline' ? { timeline_by: trh } : tip === 'map' ? { map_by: knm } : tip === 'chart' ? { chart: { type: 'bar', x: etk, y: 'count' } }
    : tip === 'dashboard' ? { dashboard: { moduller: [{ id: kisaId(), tip: 'sayi', baslik: 'Toplam kayıt', ayar: { agg: 'count' } }, { id: kisaId(), tip: 'grafik', baslik: 'Etiketlere göre', ayar: { type: 'donut', x: etk, y: 'count' } }, { id: kisaId(), tip: 'liste', baslik: 'Son eklenenler', ayar: { limit: 5 }, genislik: 2 }] } } : {};
  const ad2 = GORUNUMLER.find(g => g[0] === tip)[1];
  const ops = [
    op.set('collection', kid, [], { name: ad, schema: sema, parent_id: hostId, parent_table: 'block' }),
    op.set('collection_view', gid, [], { type: tip, name: ad2, query2, format, parent_id: hostId, parent_table: 'block' }),
    op.set('block', hostId, ['collection_id'], kid),
    op.set('block', hostId, ['view_ids'], [gid]),
  ];
  if (B[hostId]) { B[hostId].collection_id = kid; B[hostId].view_ids = [gid]; }
  if (['table', 'board', 'list', 'feed', 'chart', 'dashboard'].includes(tip)) {
    for (let i = 0; i < 3; i++) {
      const rid = yeniId();
      ops.push(op.set('block', rid, [], { type: 'page', properties: { title: [] }, parent_id: hostId, parent_table: 'block', collection_id: kid }));
      if (tip === 'board') ops.push(op.set('block', rid, ['prop', drm], 'yap'));
    }
  }
  return { ops, kid, gid };
}

// deger gosterimi

function sayiYaz(v, f) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  if (Number.isNaN(n)) return String(v);
  switch (f) {
    case 'number_with_commas': return n.toLocaleString('tr-TR');
    case 'percent': return (n * 100).toLocaleString('tr-TR', { maximumFractionDigits: 2 }) + '%';
    case 'dollar': return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    case 'euro': return '€' + n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    case 'lira': return '₺' + n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    default: return Number.isInteger(n) ? String(n) : String(+n.toFixed(4));
  }
}

const secenekBul = (tanim, id) => (tanim.options || []).find(o => o.id === id || o.value === id);
const etiket = (metin, renk) => h('span', { class: 'etiket renk-bg-' + (renk || 'default'), text: metin });

export function hucreIcerik(tanim, deger, satir) {
  const t = tanim.type;
  const bos = deger === null || deger === undefined || deger === '' || (Array.isArray(deger) && !deger.length);
  if (t === 'title') return h('span', { class: 'satir-baslik' }, satir.ikon ? h('span', { text: satir.ikon + ' ' }) : null, satir.baslik || h('span', { class: 'soluk', text: 'Adsız' }));
  if (t === 'checkbox') return h('span', { class: 'onay' + (deger ? ' dolu' : ''), text: deger ? '✓' : '' });
  if (t === 'button') return ozellikButonu(tanim, satir);
  if (t === 'verification') return dogrulamaRozeti(deger);
  if (bos) return h('span', { class: 'bos-deger' });
  switch (t) {
    case 'number': return h('span', { class: 'sayi', text: sayiYaz(deger, tanim.number_format || tanim.format) });
    case 'select': case 'status': {
      const o = secenekBul(tanim, deger);
      return etiket(o ? o.value : String(deger), o?.color);
    }
    case 'multi_select': return h('span', { class: 'etiketler' }, ...[].concat(deger).map(d => { const o = secenekBul(tanim, d); return etiket(o ? o.value : String(d), o?.color); }));
    case 'person': return h('span', { class: 'etiketler' }, ...[].concat(deger).map(d => h('span', { class: 'kisi' }, h('span', { class: 'avatar', text: String(d)[0] || '?' }), String(d))));
    case 'date': return h('span', { text: tarihYaz(deger) });
    case 'created_time': case 'last_edited_time': case 'last_visited_time': return h('span', { class: 'soluk', text: tarihYaz(deger) });
    case 'unique_id': return h('span', { class: 'soluk', text: String(deger) });
    case 'place': return deger?.ad ? h('span', { class: 'konum', title: `${deger.lat}, ${deger.lon}`, text: '📍 ' + deger.ad.split(',')[0] }) : h('span', { class: 'bos-deger' });
    case 'created_by': case 'last_edited_by': return h('span', { class: 'kisi' }, h('span', { class: 'avatar', text: kullanici()[0] }), kullanici());
    case 'url': return h('a', { href: guvenliUrl(deger), target: '_blank', rel: 'noopener', class: 'hucre-link', text: String(deger).replace(/^https?:\/\//, '') });
    case 'email': return h('a', { href: 'mailto:' + deger, class: 'hucre-link', text: deger });
    case 'phone': return h('a', { href: 'tel:' + deger, class: 'hucre-link', text: deger });
    case 'file': return h('span', { class: 'etiketler' }, ...[].concat(deger).map(d => h('a', { class: 'dosya-etiket', href: d.url, download: d.ad || '', text: '📎 ' + (d.ad || 'dosya') })));
    case 'relation': return h('span', { class: 'etiketler' }, ...[].concat(deger).map(id => { const s = sayfaAdi(id); return h('a', { class: 'iliski', dataset: { git: id }, text: (s.ikon || '📄') + ' ' + s.baslik }); }));
    case 'formula': case 'rollup': {
      if (typeof deger === 'boolean') return h('span', { class: 'onay' + (deger ? ' dolu' : ''), text: deger ? '✓' : '' });
      if (typeof deger === 'number') return h('span', { class: 'sayi', text: sayiYaz(deger, tanim.number_format) });
      if (Array.isArray(deger)) return h('span', { class: 'etiketler' }, ...deger.map(d => etiket(String(d))));
      if (String(deger).startsWith('#HATA')) return h('span', { class: 'hata-deger', title: deger, text: '⚠ hata' });
      return h('span', { text: String(deger) });
    }
    default: return h('span', { text: String(deger) });
  }
}

// deger duzenleme (tablo hucresi ve satir sayfasi ortak)
// ctx: { kid, sema, yenile: async () => {} }

export async function degerYaz(ctx, satirId, kisa, deger) {
  const tanim = ctx.sema[kisa];
  let o;
  if (tanim.type === 'title') o = op.set('block', satirId, ['properties', 'title'], deger ? [[deger]] : []);
  else if (tanim.type === 'relation') o = op.set('block', satirId, ['rel', kisa], deger || []);
  else o = op.set('block', satirId, ['prop', kisa], deger === '' ? null : deger);
  await tx([o]);
  await ctx.yenile();
}

async function semaYaz(ctx, kisa, yol, deger) {
  if (yol.length) ctx.sema[kisa] = { ...ctx.sema[kisa], [yol[0]]: deger };
  else if (deger === null) delete ctx.sema[kisa]; else ctx.sema[kisa] = deger;
  await tx([op.set('collection', ctx.kid, ['schema', kisa, ...yol], deger)]);
}

export function hucreDuzenle(ctx, satir, kisa, hedef) {
  const tanim = ctx.sema[kisa];
  if (!tanim) return;
  const deger = satir.degerler[kisa];
  const t = tanim.type;
  if (t === 'formula') { formulDuzenle(ctx, kisa); return; }
  if (SALT_OKUNUR.has(t)) return;
  if (t === 'checkbox') { degerYaz(ctx, satir.id, kisa, !deger); return; }
  if (SECIMLI.has(t)) { secenekSecici(ctx, satir, kisa, hedef); return; }
  if (t === 'date') { tarihSecici(ctx, satir, kisa, hedef); return; }
  if (t === 'place') { konumSecici(ctx, satir, kisa, hedef); return; }
  if (t === 'verification') { dogrulamaSecici(ctx, satir, kisa, hedef); return; }
  if (t === 'relation') { iliskiSecici(ctx, satir, kisa, hedef); return; }
  if (t === 'person') {
    const ad = kullanici();
    const liste = [].concat(deger || []);
    menu(hedef, [{ ad, ikon: '👤', secili: liste.includes(ad), tik: () => degerYaz(ctx, satir.id, kisa, liste.includes(ad) ? liste.filter(x => x !== ad) : [...liste, ad]) },
      { ad: 'Temizle', ikon: '✕', tik: () => degerYaz(ctx, satir.id, kisa, null) }]);
    return;
  }
  if (t === 'file') {
    const dosya = h('input', { type: 'file', style: { display: 'none' } });
    dosya.addEventListener('change', async () => {
      if (!dosya.files[0]) return;
      const form = new FormData();
      form.append('dosya', dosya.files[0]);
      try {
        const r = await istek('/yukle', { method: 'POST', form });
        p.kapat();
        degerYaz(ctx, satir.id, kisa, [...[].concat(deger || []), { ad: r.ad, url: r.url }]);
      } catch (e) { bildir(e.message, 'hata'); }
    });
    const p = popover(hedef, h('div', { class: 'medya-secici' }, dosya,
      ...[].concat(deger || []).map((d, i) => h('div', { class: 'satir' }, h('a', { href: d.url, text: '📎 ' + d.ad }),
        h('button', { class: 'kucuk-dugme', text: '✕', onclick: () => { p.kapat(); degerYaz(ctx, satir.id, kisa, [].concat(deger).filter((_, j) => j !== i)); } }))),
      h('button', { class: 'dugme mavi genis', text: 'Dosya yükle', onclick: () => dosya.click() })), { genislik: 300 });
    return;
  }
  // metin, sayi, url, e-posta, telefon, baslik
  const cok = t === 'text';
  const giris = cok ? h('textarea', { class: 'giris', rows: 3 }) : h('input', { class: 'giris', type: t === 'number' ? 'number' : 'text', step: 'any' });
  giris.value = t === 'title' ? satir.baslik || '' : (deger ?? '');
  let kaydedildi = false;
  const kaydet = () => {
    if (kaydedildi) return;
    kaydedildi = true;
    let v = giris.value;
    if (t === 'number') v = v === '' ? null : Number(v);
    if (t !== 'title' && (v === (deger ?? '') || (t === 'number' && v === deger))) return;
    if (t === 'title' && v === (satir.baslik || '')) return;
    degerYaz(ctx, satir.id, kisa, v);
  };
  giris.addEventListener('keydown', e => { if (e.key === 'Enter' && (!cok || !e.shiftKey)) { e.preventDefault(); p.kapat(); } });
  const p = popover(hedef, giris, { genislik: Math.max(240, hedef.offsetWidth || 0), sinif: 'hucre-duzen', kapaninca: kaydet });
  setTimeout(() => { giris.focus(); giris.select?.(); }, 0);
}

async function secenekEkle(ctx, kisa, ad) {
  const yeni = { id: kisaId(), value: ad, color: rastgeleRenk() };
  const liste = [...(ctx.sema[kisa].options || []), yeni];
  await semaYaz(ctx, kisa, ['options'], liste);
  return yeni.id;
}

function secenekSecici(ctx, satir, kisa, hedef) {
  const tanim = ctx.sema[kisa];
  const coklu = tanim.type === 'multi_select';
  let secili = coklu ? [].concat(satir.degerler[kisa] || []) : (satir.degerler[kisa] ? [satir.degerler[kisa]] : []);
  const giris = h('input', { class: 'giris', placeholder: coklu ? 'Seçenek ara ya da oluştur...' : 'Bir seçenek seçin ya da oluşturun' });
  const ust = h('div', { class: 'secili-etiketler' });
  const liste = h('div', { class: 'menu-liste' });
  let degisti = false;
  const yaz = async () => { degisti = false; await degerYaz(ctx, satir.id, kisa, coklu ? secili : (secili[0] ?? null)); };
  const ciz = () => {
    ust.innerHTML = '';
    for (const id of secili) {
      const o = secenekBul(tanim, id);
      ust.append(h('span', { class: 'etiket renk-bg-' + (o?.color || 'default') }, o ? o.value : id,
        h('button', { class: 'etiket-sil', text: '×', onmousedown: e => e.preventDefault(), onclick: () => { secili = secili.filter(x => x !== id); degisti = true; ciz(); } })));
    }
    const q = giris.value.trim().toLocaleLowerCase('tr');
    liste.innerHTML = '';
    const secenekler = (ctx.sema[kisa].options || []).filter(o => !q || icerir(o.value, q));
    for (const o of secenekler) {
      const satirEl = h('div', { class: 'menu-oge' },
        h('span', { class: 'etiket renk-bg-' + (o.color || 'default'), text: o.value }), h('span', { class: 'menu-ad' }),
        secili.includes(o.id) ? h('span', { class: 'menu-tik', text: '✓' }) : null,
        h('button', { class: 'kucuk-dugme', text: '⋯', onclick: e => { e.stopPropagation(); secenekMenusu(ctx, kisa, o, e.currentTarget, ciz); } }));
      satirEl.addEventListener('click', () => {
        if (coklu) { secili = secili.includes(o.id) ? secili.filter(x => x !== o.id) : [...secili, o.id]; degisti = true; ciz(); }
        else { secili = secili[0] === o.id ? [] : [o.id]; degisti = true; p.kapat(); }
      });
      liste.append(satirEl);
    }
    if (q && !(ctx.sema[kisa].options || []).some(o => o.value.toLocaleLowerCase('tr') === q)) {
      liste.append(h('div', { class: 'menu-oge', onclick: async () => {
        const id = await secenekEkle(ctx, kisa, giris.value.trim());
        giris.value = '';
        secili = coklu ? [...secili, id] : [id];
        degisti = true;
        if (coklu) ciz(); else p.kapat();
      } }, h('span', { class: 'menu-ad', text: 'Oluştur: ' }), h('span', { class: 'etiket renk-bg-gray', text: giris.value.trim() })));
    }
  };
  giris.addEventListener('input', ciz);
  giris.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); liste.querySelector('.menu-oge')?.click(); } });
  const p = popover(hedef, h('div', { class: 'secenek-secici' }, ust, giris, h('div', { class: 'menu-baslik', text: 'Seçenekler' }), liste),
    { genislik: 300, kapaninca: () => { if (degisti) yaz(); else ctx.yenile(); } });
  ciz();
  setTimeout(() => giris.focus(), 0);
}

function secenekMenusu(ctx, kisa, o, hedef, sonra) {
  const guncelle = async yeniListe => { await semaYaz(ctx, kisa, ['options'], yeniListe); sonra(); };
  menu(hedef, [
    { ad: 'Yeniden adlandır', ikon: '✎', tik: async () => { const ad = await sor('Seçenek adı', o.value); if (ad && ad.trim()) guncelle(ctx.sema[kisa].options.map(x => x.id === o.id ? { ...x, value: ad.trim() } : x)); } },
    { ad: 'Renk', ikon: '🎨', alt: RENKLER.map(([k, ad]) => ({ ad, ikonHtml: `<span class="etiket renk-bg-${k}">A</span>`, ikon: '', secili: o.color === k, tik: () => guncelle(ctx.sema[kisa].options.map(x => x.id === o.id ? { ...x, color: k } : x)) })) },
    { ad: 'Sil', ikon: '🗑', tehlike: true, tik: () => guncelle(ctx.sema[kisa].options.filter(x => x.id !== o.id)) },
  ], { genislik: 200 });
}

// buton ozelligi
// Butona basilinca semadaki (tanim.button.eylemler) eylemler sirayla calisir.
const ACIK_VT = new Set();
function acikVeritabanlariniYenile() {
  for (const v of ACIK_VT) { if (!v.kap.isConnected) { ACIK_VT.delete(v); continue; } v.yenileSessiz(); }
}
const degiskenDoldur = m => String(m ?? '').replaceAll('{{bugun}}', tarihAnahtari(new Date()))
  .replaceAll('{{tarih}}', new Date().toLocaleDateString('tr-TR')).replaceAll('{{saat}}', new Date().toTimeString().slice(0, 5))
  .replaceAll('{{ben}}', kullanici());

function ozellikButonu(tanim, satir) {
  const b = tanim.button || {};
  return h('button', {
    class: 'ozellik-buton', title: b.eylemler?.length ? `${b.eylemler.length} eylem` : 'Henüz eylem yok: sütun başlığından "Butonu ayarla"',
    onclick: e => { e.stopPropagation(); ozellikButonuCalistir(tanim, satir, e.currentTarget); },
  }, h('span', { text: b.ikon || '⏺' }), h('span', { text: b.ad || tanim.name || 'Buton' }));
}

async function ozellikButonuCalistir(tanim, satir, el) {
  const b = tanim.button || {};
  const eylemler = b.eylemler || [];
  if (!eylemler.length) { bildir('Bu butona henüz eylem eklenmedi. Sütun başlığındaki menüden "Butonu ayarla" seçin.'); return; }
  if (b.onay && !(await onayla(degiskenDoldur(b.onay_metni) || `"${b.ad || tanim.name}" çalıştırılsın mı?`))) return;
  el.disabled = true;
  try {
    const ops = [];
    let ac = null;
    for (const e of eylemler) {
      if (e.tip === 'guncelle' && e.ozellik) {
        const eski = satir.degerler[e.ozellik];
        let v = typeof e.deger === 'string' ? degiskenDoldur(e.deger) : e.deger;
        if (e.islem === 'degistir') v = !eski;
        else if (e.islem === 'bugun') v = tarihAnahtari(new Date());
        else if (e.islem === 'artir') v = (Number(eski) || 0) + (Number(e.deger) || 1);
        else if (e.islem === 'temizle') v = null;
        else if (e.islem === 'ekle') v = [...new Set([...[].concat(eski || []), e.deger])];
        else if (e.islem === 'ben') v = [kullanici()];
        else if (e.islem === 'dogrula') v = { durum: 'verified', kim: kullanici(), tarih: new Date().toISOString(), bitis: null };
        if (e.ozellik === 'title') ops.push(op.set('block', satir.id, ['properties', 'title'], v ? [[String(v)]] : []));
        else ops.push(op.set('block', satir.id, ['prop', e.ozellik], v === '' ? null : v));
        satir.degerler[e.ozellik] = v;
      } else if (e.tip === 'ikon') {
        ops.push(op.set('block', satir.id, ['format', 'page_icon'], e.ikon || null));
      } else if (e.tip === 'satir' && e.kid) {
        const kol = (await istek('/koleksiyonlar')).find(k => k.id === e.kid);
        if (!kol) { bildir('Hedef veritabanı bulunamadı', 'hata'); continue; }
        const rid = yeniId();
        ops.push(op.set('block', rid, [], { type: 'page', properties: { title: [[degiskenDoldur(e.baslik || satir.baslik || 'Yeni')]] }, parent_id: kol.parent_id, parent_table: 'block', collection_id: e.kid }));
        if (e.ac) ac = rid;
      } else if (e.tip === 'ac') {
        ac = !e.hedef || e.hedef === 'bu' ? satir.id : e.hedef.trim();
      } else if (e.tip === 'bildir') {
        bildir(degiskenDoldur(e.metin || 'Tamam'));
      }
    }
    if (ops.length) await tx(ops);
    acikVeritabanlariniYenile();
    if (ac) {
      if (/^https?:\/\//i.test(ac)) { const u = guvenliUrl(ac); if (u) window.open(u, '_blank', 'noopener'); }
      else yay('satir-ac', ac);
    }
  } finally { el.disabled = false; }
}

const BUTON_ISLEMLERI = {
  checkbox: [['ayarla:true', 'İşaretle'], ['ayarla:false', 'İşareti kaldır'], ['degistir', 'Tersine çevir']],
  date: [['bugun', 'Bugüne ayarla'], ['temizle', 'Temizle']],
  number: [['ayarla', 'Şu değere ayarla'], ['artir', 'Şu kadar artır'], ['temizle', 'Temizle']],
  person: [['ben', 'Beni ata'], ['temizle', 'Temizle']],
  verification: [['dogrula', 'Doğrula (süresiz)'], ['temizle', 'Doğrulamayı kaldır']],
  multi_select: [['ekle', 'Etiket ekle'], ['temizle', 'Temizle']],
  select: [['ayarla', 'Şu seçeneğe ayarla'], ['temizle', 'Temizle']],
  status: [['ayarla', 'Şu duruma ayarla']],
};
const BUTON_EYLEM_ADI = { guncelle: 'Bu kaydın özelliğini değiştir', satir: 'Başka veritabanına kayıt ekle', ac: 'Sayfa ya da bağlantı aç', ikon: 'Kaydın ikonunu değiştir', bildir: 'Bildirim göster' };
const ilkIslem = t => (BUTON_ISLEMLERI[t] || [['ayarla']])[0][0].split(':')[0];

function ozellikButonuAyarla(ctx, kisa) {
  const tanim = ctx.sema[kisa];
  const cfg = JSON.parse(JSON.stringify(tanim.button || { ad: tanim.name || 'Tamamla', ikon: '✅', eylemler: [] }));
  cfg.eylemler = cfg.eylemler || [];
  const yazilabilir = Object.entries(ctx.sema).filter(([, t]) => !SALT_OKUNUR.has(t.type) && !['relation', 'file', 'place'].includes(t.type));
  const liste = h('div', { class: 'buton-eylemler' });
  const kollar = istek('/koleksiyonlar').catch(() => []);
  const sec = (secenekler, deger, f) => { const s = h('select', { class: 'giris kucuk' }, ...secenekler.map(([v, ad]) => h('option', { value: v, text: ad, selected: v === deger }))); s.addEventListener('change', () => f(s.value)); return s; };
  const gir = (deger, ph, f) => { const g = h('input', { class: 'giris kucuk', value: deger ?? '', placeholder: ph }); g.addEventListener('input', () => f(g.value)); return g; };
  const ciz = async () => {
    const kl = await kollar;
    liste.innerHTML = '';
    cfg.eylemler.forEach((e, i) => {
      const sil = h('button', { class: 'kucuk-dugme', text: '✕', title: 'Eylemi sil', onclick: () => { cfg.eylemler.splice(i, 1); ciz(); } });
      let alanlar = [];
      if (e.tip === 'guncelle') {
        const t = ctx.sema[e.ozellik]?.type || 'text';
        const islemler = BUTON_ISLEMLERI[t] || [['ayarla', 'Şu metne ayarla'], ['temizle', 'Temizle']];
        const anahtar = t === 'checkbox' && e.islem === 'ayarla' ? 'ayarla:' + !!e.deger : e.islem;
        alanlar = [
          sec(yazilabilir.map(([k, x]) => [k, x.name]), e.ozellik, v => { e.ozellik = v; e.islem = ilkIslem(ctx.sema[v]?.type); e.deger = ctx.sema[v]?.type === 'checkbox' ? true : ''; ciz(); }),
          sec(islemler, anahtar, v => { const [is, dg] = v.split(':'); e.islem = is; if (dg !== undefined) e.deger = dg === 'true'; ciz(); })];
        if ((e.islem === 'ayarla' || e.islem === 'ekle') && SECIMLI.has(t)) alanlar.push(sec([['', 'Seçin...'], ...(ctx.sema[e.ozellik].options || []).map(o => [o.id, o.value])], e.deger, v => { e.deger = v; }));
        else if (e.islem === 'ayarla' && t !== 'checkbox') alanlar.push(gir(e.deger, t === 'number' ? 'Sayı' : 'Metin ({{bugun}}, {{ben}} kullanılabilir)', v => { e.deger = t === 'number' ? Number(v) : v; }));
        else if (e.islem === 'artir') alanlar.push(gir(e.deger ?? 1, 'Artış', v => { e.deger = Number(v) || 1; }));
      } else if (e.tip === 'satir') {
        alanlar = [sec([['', 'Veritabanı seçin...'], ...kl.map(k => [k.id, (k.icon || '🗃') + ' ' + (k.name || 'Adsız')])], e.kid, v => { e.kid = v; }),
          gir(e.baslik, 'Başlık ({{bugun}} kullanılabilir)', v => { e.baslik = v; }),
          h('label', { class: 'kucuk-yazi' }, h('input', { type: 'checkbox', checked: !!e.ac, onchange: x => { e.ac = x.target.checked; } }), ' oluşunca aç')];
      } else if (e.tip === 'ac') {
        alanlar = [gir(e.hedef === 'bu' ? '' : e.hedef, 'Boş = bu kaydı aç; ya da https://...', v => { e.hedef = v.trim() || 'bu'; })];
      } else if (e.tip === 'ikon') {
        alanlar = [gir(e.ikon, 'Emoji, or. ✅', v => { e.ikon = v.trim(); })];
      } else if (e.tip === 'bildir') {
        alanlar = [gir(e.metin, 'Bildirim metni', v => { e.metin = v; })];
      }
      liste.append(h('div', { class: 'buton-eylem' },
        h('div', { class: 'satir' }, h('b', { text: `${i + 1}. ${BUTON_EYLEM_ADI[e.tip] || e.tip}` }), h('span', { class: 'bosluk' }), sil),
        h('div', { class: 'buton-eylem-alanlar' }, ...alanlar)));
    });
    if (!cfg.eylemler.length) liste.append(h('div', { class: 'soluk kucuk-yazi', text: 'Eylem yok. Butona basınca sırayla çalışacak eylemleri aşağıdan ekleyin.' }));
  };
  const ad = h('input', { class: 'giris', value: cfg.ad || '' });
  const ikon = h('button', { class: 'dugme', text: cfg.ikon || '⏺', onclick: async e => { const em = await emojiSec(e.currentTarget, { kaldirilabilir: false }); if (em) { cfg.ikon = em; ikon.textContent = em; } } });
  const onay = h('input', { type: 'checkbox', checked: !!cfg.onay });
  const ilk = yazilabilir.find(([, t]) => t.type !== 'title') || yazilabilir[0];
  const ekle = h('button', { class: 'dugme kucuk', text: '+ Eylem ekle', onclick: e => menu(e.currentTarget, Object.entries(BUTON_EYLEM_ADI).map(([tip, ad2]) => ({ ad: ad2, tik: () => {
    const yeni = { tip };
    if (tip === 'guncelle' && ilk) { yeni.ozellik = ilk[0]; yeni.islem = ilkIslem(ilk[1].type); yeni.deger = ilk[1].type === 'checkbox' ? true : ''; }
    if (tip === 'ac') yeni.hedef = 'bu';
    cfg.eylemler.push(yeni);
    ciz();
  } }))) });
  const m = modal(h('div', { class: 'buton-ayar-kap' },
    h('h3', { text: 'Buton özelliği: ' + (tanim.name || '') }),
    h('div', { class: 'satir' }, ikon, ad),
    h('label', { class: 'kucuk-yazi' }, onay, ' Çalıştırmadan önce onay sor'),
    h('div', { class: 'soluk kucuk-yazi', text: 'Her kaydın satırında bu buton görünür; basınca eylemler o kayıt için sırayla çalışır.' }),
    liste, ekle,
    h('div', { class: 'satir sag' }, h('button', { class: 'dugme mavi', text: 'Kaydet', onclick: async () => {
      cfg.ad = ad.value.trim() || tanim.name;
      cfg.onay = onay.checked;
      await semaYaz(ctx, kisa, ['button'], cfg);
      m?.kapat?.();
      ctx.yenile();
    } }))));
  ciz();
}

// dogrulama
// durumlar: verified / expired / none
const DOGRULAMA_SECENEK = [{ id: 'verified', value: 'Dogrulandi', color: 'blue' }, { id: 'expired', value: 'Süresi doldu', color: 'orange' }, { id: 'none', value: 'Dogrulanmadi', color: 'gray' }];
function dogrulamaDurumu(d) {
  if (!d || d.durum !== 'verified') return 'none';
  if (d.bitis && String(d.bitis).slice(0, 10) < tarihAnahtari(new Date())) return 'expired';
  return 'verified';
}
function dogrulamaRozeti(d) {
  const s = dogrulamaDurumu(d);
  if (s === 'none') return h('span', { class: 'dogrulama yok', text: 'Doğrula' });
  return h('span', { class: 'dogrulama ' + s, title: `${d.kim || '?'} · ${String(d.tarih || '').slice(0, 10)}${d.bitis ? ' → ' + d.bitis : ' · süresiz'}` },
    s === 'verified' ? '✔ Doğrulandı' : '⚠ Süresi doldu', d.bitis ? h('span', { class: 'dogrulama-tarih', text: ' · ' + String(d.bitis).slice(0, 10) }) : null);
}
function dogrulamaSecici(ctx, satir, kisa, hedef) {
  const d = satir.degerler[kisa];
  const s = dogrulamaDurumu(d);
  const yaz = v => degerYaz(ctx, satir.id, kisa, v);
  const sonra = gun => { const t = new Date(); t.setDate(t.getDate() + gun); return tarihAnahtari(t); };
  const dogrula = bitis => yaz({ durum: 'verified', kim: kullanici(), tarih: new Date().toISOString(), bitis });
  const ogeler = [];
  if (s !== 'none') ogeler.push({ baslik: `${s === 'verified' ? '✔' : '⚠'} ${d.kim || '?'} · ${String(d.tarih || '').slice(0, 10)}${d.bitis ? ' → ' + d.bitis : ' · süresiz'}` });
  ogeler.push({ baslik: s === 'none' ? 'Bu sayfayı doğrula' : 'Yeniden doğrula' },
    { ad: '1 hafta geçerli', ikon: '✔', tik: () => dogrula(sonra(7)) },
    { ad: '30 gün geçerli', ikon: '✔', tik: () => dogrula(sonra(30)) },
    { ad: '90 gün geçerli', ikon: '✔', tik: () => dogrula(sonra(90)) },
    { ad: 'Süresiz', ikon: '∞', tik: () => dogrula(null) },
    { ad: 'Özel tarih...', ikon: '📅', tik: async () => { const t = await sor('Geçerlilik bitiş tarihi (YYYY-AA-GG)', sonra(14)); if (t && /^\d{4}-\d{2}-\d{2}$/.test(t.trim())) dogrula(t.trim()); else if (t) bildir('Tarih YYYY-AA-GG olmalı', 'hata'); } });
  if (s !== 'none') ogeler.push({ ad: 'Doğrulamayı kaldır', ikon: '✕', tik: () => yaz(null) });
  menu(hedef, ogeler);
}

// konum ozelligi: adres ara (OpenStreetMap, sunucu uzerinden) ya da enlem, boylam gir
function konumSecici(ctx, satir, kisa, hedef) {
  const mevcut = satir.degerler[kisa];
  const giris = h('input', { class: 'giris', placeholder: 'Adres ara ya da "38.61, 27.42" yazın', value: mevcut?.ad || '' });
  const sonuc = h('div', { class: 'menu-liste' });
  const kaydet = async d => { pp.kapat(); await degerYaz(ctx, satir.id, kisa, d); ctx.yenile(); };
  const ara = async () => {
    const q = giris.value.trim();
    const m = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(q);
    sonuc.innerHTML = '';
    if (m) { sonuc.append(h('div', { class: 'menu-oge', text: `📍 ${m[1]}, ${m[2]}`, onclick: () => kaydet({ ad: `${m[1]}, ${m[2]}`, lat: +m[1], lon: +m[2] }) })); return; }
    if (q.length < 3) return;
    sonuc.append(h('div', { class: 'menu-bos', text: 'Aranıyor...' }));
    try {
      const r = await istek('/konum-ara?q=' + encodeURIComponent(q));
      sonuc.innerHTML = '';
      if (!r.length) sonuc.append(h('div', { class: 'menu-bos', text: 'Sonuç yok' }));
      for (const k of r) sonuc.append(h('div', { class: 'menu-oge', onclick: () => kaydet(k) }, h('span', { class: 'menu-ad', text: '📍 ' + k.ad })));
    } catch (e) { sonuc.innerHTML = ''; sonuc.append(h('div', { class: 'menu-bos', text: e.message })); }
  };
  giris.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ara(); } });
  const pp = popover(hedef, h('div', { class: 'filtre-paneli' }, giris, h('div', { class: 'soluk kucuk-yazi', text: 'Enter ile ara. Arama OpenStreetMap Nominatim servisine gönderilir.' }), sonuc,
    mevcut ? h('button', { class: 'dugme kucuk', text: 'Konumu kaldır', onclick: () => kaydet(null) }) : null), { genislik: 380 });
  setTimeout(() => giris.focus(), 0);
}

function tarihSecici(ctx, satir, kisa, hedef) {
  const [bas0, son0] = String(satir.degerler[kisa] || '').split('/');
  const saatli = (bas0 || '').length > 10;
  const tip = saatli ? 'datetime-local' : 'date';
  const bas = h('input', { class: 'giris', type: tip, value: bas0 || '' });
  const son = h('input', { class: 'giris', type: tip, value: son0 || '' });
  const bitisVar = h('input', { type: 'checkbox' });
  bitisVar.checked = !!son0;
  son.hidden = !son0;
  const saatVar = h('input', { type: 'checkbox' });
  saatVar.checked = saatli;
  bitisVar.addEventListener('change', () => { son.hidden = !bitisVar.checked; if (bitisVar.checked && !son.value) son.value = bas.value; });
  saatVar.addEventListener('change', () => {
    const t = saatVar.checked ? 'datetime-local' : 'date';
    for (const g of [bas, son]) { const v = g.value; g.type = t; g.value = v ? (saatVar.checked ? v.slice(0, 10) + 'T09:00' : v.slice(0, 10)) : ''; }
  });
  let yazilacak = undefined;
  // tarih ozelligindeki hatirlatici: satirin format.hatirlatici[kisa] alaninda durur.
  const HAT = [['', 'Yok'], ['0:day', 'Etkinlik günü (09:00)'], ['0:minute', 'Etkinlik saatinde'], ['30:minute', '30 dakika önce'],
    ['1:hour', '1 saat önce'], ['1:day', '1 gün önce'], ['2:day', '2 gün önce'], ['1:week', '1 hafta önce']];
  const eskiHat = satir.hatirlatici?.[kisa] || null;
  const hat = h('select', { class: 'giris' }, ...HAT.map(([v, ad]) => h('option', { value: v, text: ad })));
  hat.value = eskiHat ? `${eskiHat.value || 0}:${eskiHat.unit || 'day'}` : '';
  if (![...hat.options].some(o => o.value === hat.value)) hat.value = '0:day';
  const p = popover(hedef, h('div', { class: 'tarih-secici' },
    h('label', {}, 'Başlangıç'), bas,
    h('label', { class: 'satir' }, bitisVar, ' Bitiş tarihi'), son,
    h('label', { class: 'satir' }, saatVar, ' Saat ekle'),
    h('label', {}, '⏰ Hatırlatıcı'), hat,
    h('div', { class: 'satir' },
      h('button', { class: 'dugme kucuk', text: 'Bugün', onclick: () => { bas.value = saatVar.checked ? new Date().toISOString().slice(0, 16) : tarihAnahtari(Date.now()); } }),
      h('button', { class: 'dugme kucuk', text: 'Temizle', onclick: () => { yazilacak = null; p.kapat(); } }))),
  { genislik: 260, kapaninca: () => {
    const yeniHat = yazilacak === null || !hat.value ? null : (([v, u]) => ({ value: Number(v), unit: u, time: '09:00' }))(hat.value.split(':'));
    const hatDegisti = JSON.stringify(yeniHat) !== JSON.stringify(eskiHat);
    if (hatDegisti) {
      tx([op.set('block', satir.id, ['format', 'hatirlatici', kisa], yeniHat)]);
      satir.hatirlatici = { ...(satir.hatirlatici || {}), [kisa]: yeniHat };
      if (yeniHat) bildir('⏰ Hatırlatıcı kuruldu');
    }
    if (yazilacak === null) { degerYaz(ctx, satir.id, kisa, null); return; }
    let v = bas.value ? (bitisVar.checked && son.value ? `${bas.value}/${son.value}` : bas.value) : null;
    if (v !== (satir.degerler[kisa] ?? null)) degerYaz(ctx, satir.id, kisa, v);
    else if (hatDegisti) ctx.yenile();
  } });
}

async function iliskiSecici(ctx, satir, kisa, hedef) {
  const tanim = ctx.sema[kisa];
  const tumu = await sayfaAdlariniYukle();
  const adaylar = tumu.filter(s => s.koleksiyon === tanim.collection_id && s.id !== satir.id);
  let secili = [].concat(satir.degerler[kisa] || []);
  let degisti = false;
  menu(hedef, [
    { baslik: (adaylar.length ? 'Bağlanacak sayfaları seçin' : 'Hedef veritabanında satır yok') },
    ...adaylar.map(s => ({ ad: s.baslik, ikon: s.ikon || '📄', secili: secili.includes(s.id), tik: () => {
      secili = secili.includes(s.id) ? secili.filter(x => x !== s.id) : [...secili, s.id];
      degisti = true;
      degerYaz(ctx, satir.id, kisa, secili);
    } })),
  ], { filtre: adaylar.length > 6, genislik: 300, kapaninca: () => { if (!degisti) return; } });
}

// ozellik yonetimi

export async function ozellikEkle(ctx, hedef, { gorunum } = {}) {
  menu(hedef, [{ baslik: 'Özellik tipi' }, ...PROP_TIPLERI.map(([t, ad, ikon]) => ({
    ad, ikon, tik: async () => {
      const kisa = kisaId();
      const adlar = new Set(Object.values(ctx.sema).map(x => x.name));
      let yeniAd = ad, n = 2;
      while (adlar.has(yeniAd)) yeniAd = `${ad} ${n++}`;
      const tanim = { name: yeniAd, type: t };
      if (SECIMLI.has(t)) tanim.options = t === 'status' ? [
        { id: 'yap', value: 'Yapılacak', color: 'gray' }, { id: 'dev', value: 'Devam ediyor', color: 'blue' }, { id: 'bit', value: 'Tamamlandı', color: 'green' }] : [];
      if (t === 'number') tanim.number_format = 'number';
      if (t === 'formula') tanim.formula = '';
      const ekOps = [];
      if (t === 'relation') {
        const kolonlar = await istek('/koleksiyonlar');
        const hedefKol = await new Promise(coz => {
          let secilen = null;
          menu(hedef, [{ baslik: 'Hangi veritabanına bağlansın?' }, ...kolonlar.map(k => ({ ad: k.name + (k.id === ctx.kid ? ' (bu veritabanı)' : ''), ikon: k.icon || '🗃', tik: () => { secilen = k.id; } }))],
            { genislik: 280, kapaninca: () => setTimeout(() => coz(secilen), 0) });
        });
        if (!hedefKol) return;
        tanim.collection_id = hedefKol;
        const hedefAd = kolonlar.find(k => k.id === hedefKol)?.name || 'Veritabanı';
        const ikiYonlu = await new Promise(coz => {
          let secim = null;
          menu(hedef, [{ baslik: 'İlişki yönü' },
            { ad: `İki yönlü`, ikon: '⇄', aciklama: `"${hedefAd}" içinde de ters özellik olarak görünür`, tik: () => { secim = true; } },
            { ad: 'Tek yönlü', ikon: '→', aciklama: 'Yalnızca bu veritabanında görünür', tik: () => { secim = false; } }],
            { genislik: 300, kapaninca: () => setTimeout(() => coz(secim), 0) });
        });
        if (ikiYonlu === null) return;
        if (ikiYonlu) {
          tanim.property = kisaId();
          ekOps.push(op.set('collection', hedefKol, ['schema', tanim.property], tersIliskiTanimi(ctx, kolonlar, yeniAd, kisa, hedefKol)));
        }
      }
      if (t === 'rollup') {
        const iliskiler = Object.entries(ctx.sema).filter(([, x]) => x.type === 'relation');
        if (!iliskiler.length) { bildir('Toplama için önce bir İlişki özelliği ekleyin', 'hata'); return; }
        tanim.relation = iliskiler[0][0];
        tanim.target_property = 'title';
        tanim.function = 'count';
      }
      const ops = [op.set('collection', ctx.kid, ['schema', kisa], tanim), ...ekOps];
      ctx.sema[kisa] = tanim;
      if (gorunum) {
        const liste = [...(gorunum.format?.properties || []), { property: kisa, visible: true }];
        gorunum.format = { ...gorunum.format, properties: liste };
        ops.push(op.set('collection_view', gorunum.id, ['format', 'properties'], liste));
      }
      await tx(ops);
      await ctx.yenile();
      if (t === 'formula') formulDuzenle(ctx, kisa);
      if (t === 'rollup') rollupDuzenle(ctx, kisa, hedef);
    },
  }))], { filtre: true, genislik: 240 });
}

export function ozellikMenusu(ctx, kisa, hedef, { gorunum, vt } = {}) {
  const tanim = ctx.sema[kisa];
  const t = tanim.type;
  const ogeler = [
    { baslik: tanim.name },
    { ad: 'Yeniden adlandır', ikon: '✎', tik: async () => { const ad = await sor('Özellik adı', tanim.name); if (ad && ad.trim()) { await semaYaz(ctx, kisa, ['name'], ad.trim()); ctx.yenile(); } } },
  ];
  if (t !== 'title') {
    ogeler.push({ ad: 'Tip: ' + TIP[t]?.ad, ikon: TIP[t]?.ikon || '?', alt: PROP_TIPLERI.filter(([x]) => !['relation', 'rollup'].includes(x)).map(([x, ad, ikon]) => ({
      ad, ikon, secili: x === t, tik: async () => {
        const yeni = { ...tanim, type: x };
        if (SECIMLI.has(x) && !yeni.options) yeni.options = [];
        await semaYaz(ctx, kisa, [], yeni);
        ctx.yenile();
        if (x === 'button') ozellikButonuAyarla(ctx, kisa);
      },
    })) });
  }
  if (t === 'formula') ogeler.push({ ad: 'Formülü düzenle', ikon: 'Σ', tik: () => formulDuzenle(ctx, kisa) });
  if (t === 'button') ogeler.push({ ad: 'Butonu ayarla', ikon: '⚙', tik: () => ozellikButonuAyarla(ctx, kisa) });
  if (t === 'unique_id') ogeler.push({ ad: 'Önek' + (tanim.prefix ? `: ${tanim.prefix}` : ' ekle (or. GRV)'), ikon: '№', tik: async () => { const o = await sor('ID öneki', tanim.prefix || '', { aciklama: 'Örnek: GRV -> GRV-1, GRV-2 ...' }); if (o !== null) { await semaYaz(ctx, kisa, ['prefix'], o.trim().toUpperCase().slice(0, 10) || null); ctx.yenile(); } } });
  if (t === 'rollup') ogeler.push({ ad: 'Toplama ayarı', ikon: '∑', tik: () => rollupDuzenle(ctx, kisa, hedef) });
  if (t === 'relation') ogeler.push({
    ad: tanim.property ? 'İki yönlü' : 'İki yönlü yap', ikon: '⇄', secili: !!tanim.property,
    aciklama: tanim.property ? 'Tek yönlüye çevirmek için tıklayın' : 'Karşı veritabanına ters özellik ekler',
    tik: () => ikiYonluDegistir(ctx, kisa),
  });
  if (t === 'number' || t === 'formula' || t === 'rollup') {
    ogeler.push({ ad: 'Sayı biçimi', ikon: '#', alt: [['number', 'Sayı'], ['number_with_commas', 'Binlik ayraçlı'], ['percent', 'Yüzde'], ['lira', 'Türk lirası'], ['dollar', 'Dolar'], ['euro', 'Euro']]
      .map(([k, ad]) => ({ ad, secili: (tanim.number_format || 'number') === k, tik: async () => { await semaYaz(ctx, kisa, ['number_format'], k); ctx.yenile(); } })) });
  }
  if (vt) {
    ogeler.push({ ayirici: true },
      { ad: 'Artan sırala', ikon: '↑', tik: () => vt.query2Yaz('sort', [{ property: kisa, direction: 'ascending' }]) },
      { ad: 'Azalan sırala', ikon: '↓', tik: () => vt.query2Yaz('sort', [{ property: kisa, direction: 'descending' }]) },
      { ad: 'Filtrele', ikon: '⏷', tik: () => vt.filtrePaneli(vt.kap.querySelector('.db-arac') || hedef, kisa) });
    if (t !== 'title') ogeler.push({ ad: 'Gizle', ikon: '👁', tik: () => vt.gorunurlukYaz(kisa, false) });
    if (gorunum?.type === 'table') {
      const p = vt.ozellikler().find(x => x.kisa === kisa);
      const sira = vt.ozellikler().filter(x => x.gorunur).findIndex(x => x.kisa === kisa) + 1;
      const donuk = vt.donukSayisi();
      ogeler.push({ ad: 'Metni kaydır', ikon: '↵', secili: vt.kaydirilir(p), tik: () => vt.sutunKaydirYaz(kisa, !vt.kaydirilir(p)) },
        donuk === sira
          ? { ad: 'Sütunları çöz', ikon: '❄', tik: () => vt.formatYaz('table_frozen', 0) }
          : { ad: 'Bu sütuna kadar dondur', ikon: '❄', aciklama: donuk ? `Şu an ${donuk} sütun donuk` : 'Yatay kaydırırken sabit kalır', tik: () => vt.formatYaz('table_frozen', sira) });
    }
  }
  if (t !== 'title') {
    ogeler.push({ ayirici: true },
      { ad: 'Çoğalt', ikon: '⧉', tik: async () => { await semaYaz(ctx, kisa + '', [], tanim); const yeni = kisaId(); await tx([op.set('collection', ctx.kid, ['schema', yeni], { ...klon(tanim), name: tanim.name + ' kopya', property: undefined })]); ctx.yenile(); } },
      { ad: 'Özelliği sil', ikon: '🗑', tehlike: true, tik: () => ozellikSil(ctx, kisa) });
  }
  menu(hedef, ogeler, { genislik: 240 });
}

function tersIliskiTanimi(ctx, kolonlar, ad, kisa, hedefKol) {
  const buAd = kolonlar.find(k => k.id === ctx.kid)?.name || 'Veritabanı';
  return { name: hedefKol === ctx.kid ? `${ad} (karşı)` : buAd, type: 'relation', collection_id: ctx.kid, property: kisa };
}

async function ikiYonluDegistir(ctx, kisa) {
  const tanim = ctx.sema[kisa];
  const kolonlar = await istek('/koleksiyonlar');
  const karsiKol = kolonlar.find(k => k.id === tanim.collection_id);
  if (!karsiKol) { bildir('Bağlı veritabanı bulunamadı', 'hata'); return; }
  if (tanim.property) {
    if (!await onayla(`"${karsiKol.name}" içindeki ters özellik kaldırılsın mı? Buradaki bağlantılar korunur.`, { evet: 'Tek yönlü yap' })) return;
    const ops = [op.set('collection', ctx.kid, ['schema', kisa, 'property'], null)];
    if (karsiKol.schema?.[tanim.property]) ops.push(op.set('collection', karsiKol.id, ['schema', tanim.property], null));
    await tx(ops);
  } else {
    const yeni = kisaId();
    await tx([
      op.set('collection', karsiKol.id, ['schema', yeni], tersIliskiTanimi(ctx, kolonlar, tanim.name, kisa, karsiKol.id)),
      op.set('collection', ctx.kid, ['schema', kisa, 'property'], yeni),
    ]);
    bildir(`"${karsiKol.name}" içine ters ilişki eklendi`);
  }
  ctx.yenile();
}

async function ozellikSil(ctx, kisa) {
  const tanim = ctx.sema[kisa];
  const ikiYonlu = tanim.type === 'relation' && tanim.property;
  const metin = `"${tanim.name}" özelliği silinsin mi?` + (ikiYonlu ? ' Karşı veritabanındaki ters özellik tek yönlü kalır.' : '');
  if (!await onayla(metin, { evet: 'Sil', tehlike: true })) return;
  const ops = [op.set('collection', ctx.kid, ['schema', kisa], null)];
  if (ikiYonlu) {
    const karsi = (await istek('/koleksiyonlar')).find(k => k.id === tanim.collection_id);
    if (karsi?.schema?.[tanim.property]) ops.push(op.set('collection', karsi.id, ['schema', tanim.property, 'property'], null));
  }
  delete ctx.sema[kisa];
  await tx(ops);
  ctx.yenile();
}

export function formulDuzenle(ctx, kisa) {
  const tanim = ctx.sema[kisa];
  const alan = h('textarea', { class: 'giris kod-giris', rows: 4, spellcheck: 'false' });
  alan.value = tanim.formula || '';
  const ekle = metin => { const a = alan.selectionStart; alan.value = alan.value.slice(0, a) + metin + alan.value.slice(alan.selectionEnd); alan.focus(); alan.selectionStart = alan.selectionEnd = a + metin.length; };
  const ozellikler = Object.values(ctx.sema).filter(x => x !== tanim).map(x => h('button', { class: 'formul-oge', text: x.name, onclick: () => ekle(`prop("${x.name}")`) }));
  const KATEGORI = {
    'Mantik': ['if(koşul, a, b)', 'ifs(k1, a, k2, b, varsayılan)', 'and(a, b)', 'or(a, b)', 'not(x)', 'empty(x)', 'equal(a, b)', 'let(ad, değer, ifade)', 'lets(a, 1, b, 2, ifade)'],
    'Metin': ['length(x)', 'substring(m, bas, son)', 'contains(m, aranan)', 'test(m, "regex")', 'match(m, "regex")', 'replace(m, "regex", yeni)', 'replaceAll(m, "regex", yeni)', 'lower(m)', 'upper(m)', 'trim(m)', 'repeat(m, n)', 'padStart(m, n, "0")', 'padEnd(m, n, " ")', 'format(x)', 'concat(a, b)', 'join(liste, ", ")', 'split(m, ",")', 'link(etiket, url)', 'style(m, "b")'],
    'Sayi': ['add(a, b)', 'subtract(a, b)', 'multiply(a, b)', 'divide(a, b)', 'mod(a, b)', 'pow(a, b)', 'min(a, b)', 'max(a, b)', 'sum(liste)', 'mean(liste)', 'median(liste)', 'abs(x)', 'round(x, 2)', 'ceil(x)', 'floor(x)', 'sqrt(x)', 'cbrt(x)', 'exp(x)', 'ln(x)', 'log10(x)', 'log2(x)', 'sign(x)', 'pi()', 'e()', 'toNumber(x)', 'formatNumber(x, "lira", 2)'],
    'Tarih': ['now()', 'today()', 'minute(t)', 'hour(t)', 'day(t)', 'date(t)', 'week(t)', 'month(t)', 'year(t)', 'dateAdd(t, 1, "days")', 'dateSubtract(t, 1, "weeks")', 'dateBetween(a, b, "days")', 'dateRange(bas, son)', 'dateStart(aralık)', 'dateEnd(aralık)', 'timestamp(t)', 'fromTimestamp(ms)', 'formatDate(t, "DD MMMM YYYY")', 'parseDate("2026-12-04")'],
    'Liste': ['at(liste, 0)', 'first(liste)', 'last(liste)', 'slice(liste, 0, 2)', 'sort(liste)', 'reverse(liste)', 'unique(liste)', 'includes(liste, x)', 'map(liste, current * 2)', 'filter(liste, current > 1)', 'find(liste, current == x)', 'findIndex(liste, current == x)', 'some(liste, ifade)', 'every(liste, ifade)', 'flat(liste)', 'count(liste)'],
    'Diger': ['id()', 'name(kişi)'],
  };
  const fonksiyonlar = Object.entries(KATEGORI).flatMap(([kat, liste]) => [
    h('div', { class: 'formul-kat', text: kat }),
    ...liste.map(f => h('button', { class: 'formul-oge kod', text: f, title: f, onclick: () => ekle(f.replace(/\(.*\)/, '(')) })),
  ]);
  const onizleme = h('div', { class: 'formul-onizleme soluk kucuk-yazi', text: 'Yazdıkça ilk satırların sonucu burada görünür.' });
  let zaman;
  const onizle = () => {
    clearTimeout(zaman);
    zaman = setTimeout(async () => {
      try {
        const r = await istek('/formul/dene', { method: 'POST', govde: { kid: ctx.kid, kisa, formula: alan.value } });
        onizleme.innerHTML = '';
        if (r.hata) { onizleme.append(h('span', { class: 'hata-deger', text: '⚠ ' + r.hata })); return; }
        onizleme.append(...r.sonuclar.map(x => h('div', { class: 'formul-sonuc' }, h('span', { class: 'soluk', text: x.baslik }),
          String(x.deger ?? '').startsWith('#HATA') ? h('span', { class: 'hata-deger', text: '⚠ ' + String(x.deger).slice(7) })
            : h('b', { text: Array.isArray(x.deger) ? x.deger.join(', ') : typeof x.deger === 'boolean' ? (x.deger ? '✓ true' : '✗ false') : String(x.deger ?? '—') }))));
      } catch (e) { onizleme.textContent = e.message; }
    }, 250);
  };
  alan.addEventListener('input', onizle);
  onizle();
  const kaydet = async () => {
    await semaYaz(ctx, kisa, ['formula'], alan.value.trim());
    m.kapat();
    ctx.yenile();
  };
  const m = popover(document.body.getBoundingClientRect(), h('div', { class: 'formul-duzen' },
    h('h3', { text: 'Formül: ' + tanim.name }), alan,
    h('div', { class: 'menu-baslik', text: 'Özellikler' }), h('div', { class: 'formul-liste' }, ...ozellikler),
    onizleme,
    h('div', { class: 'menu-baslik', text: 'Fonksiyonlar' }), h('div', { class: 'formul-liste formul-kaydir' }, ...fonksiyonlar),
    h('div', { class: 'soluk kucuk-yazi', text: 'Operatörler: + - * / % ^ == != < > <= >= and or not ? : · Metod sözdizimi: prop("Ad").upper() · Lambda: current, index. Sunucuda Python ayrıştırıcı ile hesaplanır (eval yok).' }),
    h('div', { class: 'soru-dugmeler' }, h('button', { class: 'dugme', text: 'Vazgeç', onclick: () => m.kapat() }), h('button', { class: 'dugme mavi', text: 'Kaydet', onclick: kaydet }))),
  { genislik: 520, sinif: 'ortada' });
  const r = m.el.getBoundingClientRect();
  m.el.style.left = Math.max(8, (innerWidth - r.width) / 2) + 'px';
  m.el.style.top = Math.max(8, (innerHeight - r.height) / 3) + 'px';
  setTimeout(() => alan.focus(), 0);
}

async function rollupDuzenle(ctx, kisa, hedef) {
  const tanim = ctx.sema[kisa];
  const iliskiler = Object.entries(ctx.sema).filter(([, x]) => x.type === 'relation');
  const kolonlar = await istek('/koleksiyonlar');
  const iliskiSec = h('select', { class: 'giris' }, ...iliskiler.map(([k, x]) => h('option', { value: k, text: x.name, selected: k === tanim.relation })));
  const hedefSec = h('select', { class: 'giris' });
  const islevSec = h('select', { class: 'giris' }, ...[['count', 'Say'], ['sum', 'Toplam'], ['avg', 'Ortalama'], ['min', 'En küçük'], ['max', 'En büyük'], ['show', 'Değerleri göster']]
    .map(([k, ad]) => h('option', { value: k, text: ad, selected: k === tanim.function })));
  const hedefDoldur = () => {
    const rel = ctx.sema[iliskiSec.value];
    const kol = kolonlar.find(k => k.id === rel?.collection_id);
    hedefSec.innerHTML = '';
    for (const [k, x] of Object.entries(kol?.schema || {})) {
      hedefSec.append(h('option', { value: x.type === 'title' ? 'title' : k, text: x.name, selected: (x.type === 'title' ? 'title' : k) === tanim.target_property }));
    }
  };
  iliskiSec.addEventListener('change', hedefDoldur);
  hedefDoldur();
  popover(hedef, h('div', { class: 'tarih-secici' }, h('label', { text: 'İlişki' }), iliskiSec, h('label', { text: 'Hedef özellik' }), hedefSec, h('label', { text: 'Hesap' }), islevSec),
    { genislik: 260, kapaninca: async () => {
      await semaYaz(ctx, kisa, [], { ...ctx.sema[kisa], relation: iliskiSec.value, target_property: hedefSec.value, function: islevSec.value });
      ctx.yenile();
    } });
}

// satir sayfasinin ozellik listesi

export function satirOzellikleri(bilgi, satirId, yenile) {
  const ctx = { kid: bilgi.koleksiyon.id, sema: bilgi.koleksiyon.schema, yenile };
  const satir = { id: satirId, degerler: bilgi.degerler, baslik: baslikMetni(B[satirId]) };
  const kap = h('div', { class: 'satir-ozellikler' });
  for (const [kisa, tanim] of Object.entries(ctx.sema)) {
    if (!tanim || tanim.type === 'title') continue;
    const deger = h('div', { class: 'satir-deger' + (SALT_OKUNUR.has(tanim.type) && tanim.type !== 'formula' ? ' salt' : '') }, hucreIcerik(tanim, bilgi.degerler[kisa], satir));
    deger.addEventListener('click', e => { if (e.target.closest('a')) return; hucreDuzenle(ctx, satir, kisa, deger); });
    kap.append(h('div', { class: 'satir-ozellik' },
      h('div', { class: 'satir-ad', onclick: e => ozellikMenusu(ctx, kisa, e.currentTarget) }, h('span', { class: 'tip-ikon', text: TIP[tanim.type]?.ikon || '?' }), tanim.name),
      deger));
  }
  kap.append(h('button', { class: 'kucuk-dugme ozellik-ekle', text: '+ Özellik ekle', onclick: e => ozellikEkle(ctx, e.currentTarget) }));
  return kap;
}

// VeriTabani
export class VeriTabani {
  constructor(kap, blokId, { tamSayfa = false, kilitli = false } = {}) {
    ACIK_VT.add(this);
    this.kap = kap;
    this.blokId = blokId;
    this.tamSayfa = tamSayfa;
    this.kilitli = kilitli;
    this.arama = '';
    this.ay = new Date();
    this.ay.setDate(1);
    this.zBas = null;
    kap.addEventListener('click', e => {
      const g = e.target.closest('[data-git]');
      if (g) { e.preventDefault(); e.stopPropagation(); yay('git', g.dataset.git); }
    });
  }

  get blok() { return B[this.blokId]; }
  get ctx() { return { kid: this.blok.collection_id, sema: this.sema, yenile: () => this.yenile() }; }

  async yukle(gid) {
    const ids = this.blok?.view_ids || [];
    const kayitli = localStorage.getItem('gorunum:' + this.blokId);
    gid = gid || (ids.includes(kayitli) ? kayitli : ids[0]);
    if (!this.blok?.collection_id || !gid) { this.kap.innerHTML = '<div class="soluk">Veritabanı bulunamadı.</div>'; return; }
    try {
      this.v = await istek(`/collection/${this.blok.collection_id}/view/${gid}`);
    } catch (e) { this.kap.textContent = 'Veritabanı yüklenemedi: ' + e.message; return; }
    localStorage.setItem('gorunum:' + this.blokId, gid);
    this.sema = this.v.koleksiyon.schema;
    this.g = this.v.gorunum;
    if (!durum.sayfalar.size) await sayfaAdlariniYukle().catch(() => {});
    this.ciz();
  }

  yenile() { return this.yukle(this.g?.id); }

  // gorunumdeki ozellik sirasi + gorunurluk
  ozellikler() {
    const kayit = this.g.format?.properties || [];
    const anahtarlar = Object.keys(this.sema).filter(k => this.sema[k] && typeof this.sema[k] === 'object');
    const baslik = anahtarlar.find(k => this.sema[k].type === 'title');
    const sira = [baslik, ...kayit.map(x => x.property).filter(k => k !== baslik && anahtarlar.includes(k)),
      ...anahtarlar.filter(k => k !== baslik && !kayit.some(x => x.property === k))].filter(Boolean);
    let sayac = 0;
    return sira.map(k => {
      const x = kayit.find(y => y.property === k);
      const tanim = this.sema[k];
      const gorunur = tanim.type === 'title' ? true : x ? x.visible !== false : (this.g.type === 'table' || sayac++ < 2);
      return { kisa: k, tanim, gorunur, genislik: x?.width || (tanim.type === 'title' ? 280 : 180), kaydir: x?.wrap };
    });
  }

  async formatYaz(anahtar, deger) {
    this.g.format = { ...this.g.format, [anahtar]: deger };
    await tx([op.set('collection_view', this.g.id, ['format', anahtar], deger)]);
    this.yenile();
  }

  ozellikListesiYaz(liste) {
    return this.formatYaz('properties', liste.map(p => ({ property: p.kisa, visible: p.gorunur, width: p.genislik, ...(p.kaydir !== undefined ? { wrap: p.kaydir } : {}) })));
  }

  sutunKaydirYaz(kisa, deger) {
    return this.ozellikListesiYaz(this.ozellikler().map(p => p.kisa === kisa ? { ...p, kaydir: deger } : p));
  }

  // table_wrap gorunum geneli, sutundaki wrap onu ezer
  kaydirilir(p) { return p.kaydir ?? !!this.g.format?.table_wrap; }

  // 'Bu sutuna kadar dondur': soldan kac sutunun sabit kalacagi
  donukSayisi() { return Math.max(0, Number(this.g.format?.table_frozen) || 0); }

  gorunurlukYaz(kisa, gorunur) {
    const liste = this.ozellikler().map(p => p.kisa === kisa ? { ...p, gorunur } : p);
    return this.ozellikListesiYaz(liste);
  }

  async query2Yaz(anahtar, deger) {
    this.g.query2 = { ...this.g.query2 };
    if (deger === null) delete this.g.query2[anahtar]; else this.g.query2[anahtar] = deger;
    await tx([op.set('collection_view', this.g.id, ['query2', anahtar], deger)]);
    this.yenile();
  }

  satirlar() {
    const q = this.arama.trim().toLocaleLowerCase('tr');
    return this.v.gruplar.map(g => ({ ...g, satirlar: q ? g.satirlar.filter(s => icerir((s.baslik || ''), q)) : g.satirlar }));
  }
  duzSatirlar() {
    const gorulen = new Set();
    return this.satirlar().flatMap(g => g.satirlar).filter(s => !gorulen.has(s.id) && gorulen.add(s.id));
  }

  // cizim
  ciz() {
    const kaydir = this.kap.querySelector('.db-govde')?.scrollLeft || 0;
    this.kap.innerHTML = '';
    const db = h('div', { class: 'db' + (this.tamSayfa ? ' tam' : '') });
    if (!this.tamSayfa) {
      const baslik = h('div', { class: 'db-baslik', contenteditable: this.kilitli ? 'false' : 'true', 'data-ph': 'Adsız veritabanı', text: this.v.koleksiyon.name || '' });
      baslik.addEventListener('input', () => gecikmeli('k:' + this.blok.collection_id, op.set('collection', this.blok.collection_id, ['name'], baslik.textContent)));
      baslik.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); baslik.blur(); } });
      db.append(baslik);
    }
    const sekmeler = h('div', { class: 'db-sekmeler' },
      ...this.v.gorunumler.map(g => h('button', {
        class: 'db-sekme' + (g.id === this.g.id ? ' aktif' : ''), text: (GORUNUM_IKON[g.type] || '▤') + ' ' + (g.name || 'Görünüm'),
        onclick: e => { if (g.id === this.g.id) this.gorunumMenusu(g, e.currentTarget); else this.yukle(g.id); },
        oncontextmenu: e => { e.preventDefault(); this.gorunumMenusu(g, e.currentTarget); },
      })),
      !this.kilitli ? h('button', { class: 'db-sekme ekle', text: '+', title: 'Görünüm ekle', onclick: e => this.gorunumEkle(e.currentTarget) }) : null);
    const q = this.g.query2 || {};
    const filtreSayisi = (q.filter?.filters || []).length;
    const aramaKutusu = h('input', { class: 'db-arama', placeholder: 'Ara...', value: this.arama, hidden: !this.arama });
    aramaKutusu.addEventListener('input', () => { this.arama = aramaKutusu.value; this.govdeCiz(); });
    const d = (metin, f, aktif) => h('button', { class: 'db-arac-dugme' + (aktif ? ' aktif' : ''), text: metin, onclick: e => f(e.currentTarget) });
    const arac = h('div', { class: 'db-arac' },
      d('Filtre' + (filtreSayisi ? ` (${filtreSayisi})` : ''), el => this.filtrePaneli(el), filtreSayisi),
      d('Sırala' + ((q.sort || []).length ? ` (${q.sort.length})` : ''), el => this.siralaPaneli(el), (q.sort || []).length),
      ['table', 'board', 'list', 'gallery'].includes(this.g.type) ? d('Grupla', el => this.gruplaMenusu(el), q.group_by?.property) : null,
      this.g.type === 'map' ? d('Konum: ' + (this.sema[this.g.format?.map_by]?.name || 'otomatik'), el => menu(el, Object.keys(this.sema).filter(k => this.sema[k].type === 'place').map(k => ({ ad: this.sema[k].name, tik: async () => { await this.formatYaz('map_by', k); this.yenile(); } })))) : null,
      this.g.type === 'calendar' || this.g.type === 'timeline' ? d('Tarih: ' + (this.sema[this.tarihOzelligi()]?.name || 'yok'), el => this.tarihOzelligiSec(el)) : null,
      d('Özellikler', el => this.ozelliklerPaneli(el)),
      d('🔍', () => { aramaKutusu.hidden = false; aramaKutusu.focus(); }),
      aramaKutusu,
      d('⋯', el => this.dbMenusu(el)),
      !this.kilitli ? h('div', { class: 'yeni-bolunmus' },
        h('button', { class: 'dugme mavi kucuk yeni-ana', text: 'Yeni', title: this.varsayilanSablon() ? 'Varsayılan şablonla yeni kayıt' : 'Yeni kayıt', onclick: () => this.yeniSatir() }),
        h('button', { class: 'dugme mavi kucuk yeni-ok', text: '▾', title: 'Şablonlar', onclick: e => this.sablonMenusu(e.currentTarget) })) : null);
    db.append(h('div', { class: 'db-ust' }, sekmeler, arac));
    this.govde = h('div', { class: 'db-govde tip-' + this.g.type });
    db.append(this.govde);
    this.kap.append(db);
    this.govdeCiz();
    this.govde.scrollLeft = kaydir;
  }

  govdeCiz() {
    this.govde.innerHTML = '';
    ({ table: () => this.tabloCiz(), board: () => this.panoCiz(), list: () => this.listeCiz(), gallery: () => this.galeriCiz(),
      calendar: () => this.takvimCiz(), timeline: () => this.zamanCiz(), chart: () => this.grafikCiz(),
      feed: () => this.akisCiz(), form_editor: () => this.formCiz(), map: () => this.haritaCiz(), dashboard: () => this.gostergeCiz() }[this.g.type] || (() => this.tabloCiz()))();
    const toplam = this.v.toplam, gosterilen = this.v.gosterilen;
    if (gosterilen !== toplam) this.govde.append(h('div', { class: 'soluk kucuk-yazi db-not', text: `${toplam} kayıttan ${gosterilen} tanesi filtreye uyuyor` }));
  }

  gruplariSirala() {
    const gruplar = this.satirlar();
    const gk = this.g.query2?.group_by?.property;
    const tanim = gk && this.sema[gk];
    if (!tanim) return gruplar;
    if (SECIMLI.has(tanim.type)) {
      const sira = (tanim.options || []).map(o => o.id);
      const harita = new Map(gruplar.map(g => [g.anahtar, g]));
      const sonuc = sira.map(id => harita.get(id) || { anahtar: id, satirlar: [] });
      for (const g of gruplar) if (!sira.includes(g.anahtar) && g.anahtar !== null) sonuc.push(g);
      sonuc.push(harita.get(null) || { anahtar: null, satirlar: [] });
      return sonuc;
    }
    return gruplar;
  }

  grupBasligi(anahtar, ozellik) {
    const gk = ozellik || this.g.query2?.group_by?.property;
    const tanim = this.sema[gk];
    if (anahtar === null) return h('span', { class: 'soluk', text: 'Boş ' + (tanim?.name || '') });
    if (tanim && SECIMLI.has(tanim.type)) { const o = secenekBul(tanim, anahtar); return etiket(o ? o.value : anahtar, o?.color); }
    if (tanim?.type === 'checkbox') return h('span', { text: anahtar === 'True' ? '☑ İşaretli' : '☐ İşaretsiz' });
    return h('span', { text: anahtar });
  }

  hucre(satir, p, ek = '', agac = null) {
    const td = h('div', { class: 'dbt-hucre ' + ek + (SALT_OKUNUR.has(p.tanim.type) ? ' salt' : '') + (this.kaydirilir(p) ? ' sarili' : ''), style: { width: p.genislik + 'px' }, dataset: { kisa: p.kisa } });
    this.dondur(td, p);
    if (p.tanim.type === 'title') {
      if (agac) {
        td.classList.add('agacli');
        td.append(h('span', { class: 'altoge-girinti', style: { width: agac.derinlik * 22 + 'px' } }),
          agac.cocuk ? h('button', { class: 'altoge-ok' + (agac.acik ? ' acik' : ''), text: '▸', title: agac.acik ? 'Alt öğeleri gizle' : `${agac.cocuk} alt öğeyi göster`, onclick: e => { e.stopPropagation(); agac.tik(); } })
            : h('span', { class: 'altoge-ok bos' }));
      }
      td.append(...[hucreIcerik(p.tanim, null, satir),
        agac?.cocuk && !agac.acik ? h('span', { class: 'altoge-sayi', text: agac.cocuk }) : null,
        h('button', { class: 'ac-dugme', text: '↗ AÇ', onclick: e => { e.stopPropagation(); yay('satir-ac', satir.id); } })].filter(Boolean));
    } else td.append(hucreIcerik(p.tanim, satir.degerler[p.kisa], satir));
    if (!this.kilitli) td.addEventListener('click', e => { if (e.target.closest('a,.ac-dugme,.altoge-ok')) return; hucreDuzenle(this.ctx, satir, p.kisa, td); });
    return td;
  }

  satirMenusu(satir, hedef) {
    menu(hedef, [
      { ad: 'Yan panelde aç', ikon: '↗', tik: () => yay('satir-ac', satir.id) },
      { ad: 'Tam sayfa aç', ikon: '⤢', tik: () => yay('git', satir.id) },
      { ad: 'Çoğalt', ikon: '⧉', tik: () => this.satirCogalt(satir) },
      ...(this.ustOgeKisa() ? [{ ad: 'Alt öğe ekle', ikon: '⤷', tik: () => this.altOgeEkle(satir) }] : []),
      { ad: 'Bağlantıyı kopyala', ikon: '🔗', tik: () => panoyaKopyala('#/' + satir.id) },
      { ayirici: true },
      { ad: 'Sil', ikon: '🗑', tehlike: true, tik: async () => { await tx([op.set('block', satir.id, ['moved_to_trash'], 1), op.set('block', satir.id, ['trashed_time'], simdi())]); this.yenile(); } },
    ]);
  }

  async satirCogalt(satir) {
    const rid = yeniId();
    const ops = [op.set('block', rid, [], { type: 'page', properties: { title: satir.baslik ? [[satir.baslik + ' (kopya)']] : [] }, parent_id: this.blokId, parent_table: 'block', collection_id: this.blok.collection_id, format: satir.ikon ? { page_icon: satir.ikon } : {} })];
    for (const [k, v] of Object.entries(satir.degerler)) {
      const t = this.sema[k]?.type;
      if (!t || t === 'title' || SALT_OKUNUR.has(t) || v === null || v === undefined) continue;
      ops.push(t === 'relation' ? op.set('block', rid, ['rel', k], v) : op.set('block', rid, ['prop', k], v));
    }
    await tx(ops);
    this.yenile();
  }

  varsayilanSablon() { return this.v?.koleksiyon?.format?.varsayilan_sablon || null; }

  async sablonMenusu(el) {
    const kid = this.blok.collection_id;
    let veri;
    try { veri = await istek(`/koleksiyon/${kid}/sablonlar`); } catch (e) { bildir(e.message, 'hata'); return; }
    const { sablonlar } = veri;
    const ozet = s => [s.varsayilan ? 'varsayılan' : '', s.tekrar ? '↻ ' + s.tekrar.ad : ''].filter(Boolean).join(' · ');
    const ogeler = [{ baslik: `"${this.v.koleksiyon.name || 'Veritabanı'}" şablonları` },
      ...sablonlar.map(s => ({ ad: s.baslik || 'Adsız şablon', ikon: s.ikon || '📋', aciklama: ozet(s), tik: () => this.yeniSatir({}, { sablon: s.id }) }))];
    if (!sablonlar.length) ogeler.push({ ad: 'Henüz şablon yok', ikon: 'ⓘ', aciklama: 'Sık oluşturduğunuz kayıtlar için şablon ekleyin', pasif: true });
    ogeler.push({ ayirici: true },
      { ad: 'Boş kayıt', ikon: '📄', tik: () => this.yeniSatir({}, { bos: true, ac: true }) },
      { ad: 'Yeni şablon', ikon: '＋', tik: () => this.yeniSablon() });
    if (sablonlar.length) ogeler.push({ ad: 'Şablonları yönet', ikon: '⚙', alt: sablonlar.map(s => ({
      ad: s.baslik || 'Adsız şablon', ikon: s.ikon || '📋', aciklama: ozet(s), alt: [
        { ad: 'Düzenle', ikon: '✎', tik: () => yay('satir-ac', s.id) },
        { ad: s.varsayilan ? 'Varsayılan olmaktan çıkar' : 'Varsayılan yap', ikon: '★', tik: () => this.varsayilanSablonYaz(s.varsayilan ? null : s.id) },
        { ad: 'Tekrarla', ikon: '↻', alt: [['', 'Kapalı'], ['gunluk', 'Her gün'], ['haftalik', 'Her hafta'], ['aylik', 'Her ay']].map(([k, ad]) => ({
          ad, secili: (s.tekrar?.siklik || '') === k, tik: () => this.sablonTekrarYaz(s.id, k) })) },
        { ad: 'Sil', ikon: '🗑', tehlike: true, tik: () => this.sablonSil(s) },
      ] })) });
    menu(el, ogeler, { genislik: 290 });
  }

  async yeniSablon() {
    const kid = this.blok.collection_id;
    const tid = yeniId();
    const ev = this.v.koleksiyon.parent_id || this.blokId;
    const baslik = [['Yeni şablon']];
    B[tid] = { id: tid, type: 'page', properties: { title: baslik }, format: { page_icon: '📋' }, content: [], parent_id: ev, parent_table: 'block', collection_id: kid, is_template: true, alive: true };
    await tx([
      op.set('block', tid, [], { type: 'page', properties: { title: baslik }, format: { page_icon: '📋' }, parent_id: ev, parent_table: 'block', collection_id: kid, is_template: 1 }),
      op.listAfter('collection', kid, ['template_pages'], tid),
    ]);
    bildir('Şablon oluşturuldu. İçeriğini ve özelliklerini doldurun; "Yeni ▾" menüsünden kullanılır.');
    yay('satir-ac', tid);
  }

  async varsayilanSablonYaz(tid) {
    const kid = this.blok.collection_id;
    this.v.koleksiyon.format = { ...(this.v.koleksiyon.format || {}), varsayilan_sablon: tid };
    await tx([op.set('collection', kid, ['format', 'varsayilan_sablon'], tid)]);
    bildir(tid ? 'Yeni kayıtlar bu şablonla oluşturulacak' : 'Varsayılan şablon kaldırıldı');
    this.yenile();
  }

  async sablonTekrarYaz(tid, siklik) {
    await tx([op.set('block', tid, ['format', 'sablon_tekrar'], siklik ? { siklik, son: null } : null)]);
    bildir(siklik ? 'Tekrar açıldı: ilk kayıt bir dakika içinde oluşur' : 'Tekrar kapatıldı');
  }

  async sablonSil(s) {
    if (!await onayla(`"${s.baslik || 'Adsız şablon'}" şablonu silinsin mi?`, { evet: 'Sil', tehlike: true })) return;
    const kid = this.blok.collection_id;
    const ops = [op.listRemove('collection', kid, ['template_pages'], s.id), op.set('block', s.id, ['alive'], 0)];
    if (s.varsayilan) ops.push(op.set('collection', kid, ['format', 'varsayilan_sablon'], null));
    await tx(ops);
    this.yenile();
  }

  async yeniSatir(degerler = {}, { ac = this.g.type !== 'table', bos = false, sablon = null } = {}) {
    const sablonId = sablon || (bos ? null : this.varsayilanSablon());
    const rid = sablonId ? null : yeniId();
    // filtredeki "esittir" kurallarini yeni satira tasi
    for (const f of this.g.query2?.filter?.filters || []) {
      const o = f.filter?.operator, v = f.filter?.value?.value;
      if (degerler[f.property] !== undefined || v === undefined || v === '') continue;
      const t = this.sema[f.property]?.type;
      if (o === 'enum_is' || o === 'string_is') degerler[f.property] = v;
      if (o === 'enum_contains' && t === 'multi_select') degerler[f.property] = [v];
      if (o === 'checkbox_is') degerler[f.property] = !!v;
    }
    if (sablonId) {
      // sablondan: kopyalama sunucuda, tek transaction (geri alinabilir)
      let r;
      try { r = await istek(`/koleksiyon/${this.blok.collection_id}/sablondan`, { method: 'POST', govde: { sablon: sablonId } }); }
      catch (e) { bildir(e.message, 'hata'); return; }
      const ek = Object.entries(degerler).filter(([k]) => this.sema[k])
        .map(([k, v]) => op.set('block', r.id, [this.sema[k].type === 'relation' ? 'rel' : 'prop', k], v));
      if (ek.length) await tx(ek);
      await this.yenile();
      yay('satir-ac', r.id);
      return;
    }
    const ev = this.v.koleksiyon.parent_id || this.blokId;   // bagli veritabani: satir orijinalin altina
    const ops = [op.set('block', rid, [], { type: 'page', properties: { title: [] }, parent_id: ev, parent_table: 'block', collection_id: this.blok.collection_id })];
    for (const [k, v] of Object.entries(degerler)) if (this.sema[k]) ops.push(op.set('block', rid, [this.sema[k].type === 'relation' ? 'rel' : 'prop', k], v));
    B[rid] = { id: rid, type: 'page', properties: { title: [] }, format: {}, content: [], parent_id: ev, parent_table: 'block', collection_id: this.blok.collection_id, alive: true };
    await tx(ops);
    await this.yenile();
    if (ac) yay('satir-ac', rid);
    else {
      const td = this.kap.querySelector(`.dbt-satir[data-id="${CSS.escape(rid)}"] .dbt-hucre[data-kisa]`);
      if (td) td.click();
    }
  }

  // tablo
  tabloCiz() {
    const props = this.ozellikler().filter(p => p.gorunur);
    this.donukSol = new Map();
    let sol = 0;
    props.slice(0, this.donukSayisi()).forEach((p, i, l) => { this.donukSol.set(p.kisa, { sol, son: i === l.length - 1 }); sol += p.genislik; });
    const tablo = h('div', { class: 'dbt' + (this.donukSol.size ? ' donuk' : '') });
    const baslik = h('div', { class: 'dbt-satir dbt-baslik' });
    for (const p of props) {
      const th = h('div', { class: 'dbt-hucre' + (this.kaydirilir(p) ? ' sarili-baslik' : ''), style: { width: p.genislik + 'px' } },
        h('span', { class: 'tip-ikon', text: TIP[p.tanim.type]?.ikon || '?' }), h('span', { class: 'kisalt', text: p.tanim.name }),
        this.kaydirilir(p) ? h('span', { class: 'sutun-isaret', text: '↵', title: 'Metin kaydırılıyor' }) : null,
        h('span', { class: 'boyutlandir' }));
      this.dondur(th, p);
      th.addEventListener('click', e => { if (e.target.classList.contains('boyutlandir')) return; ozellikMenusu(this.ctx, p.kisa, th, { gorunum: this.g, vt: this }); });
      th.querySelector('.boyutlandir').addEventListener('mousedown', e => this.sutunBoyutla(e, p, th));
      baslik.append(th);
    }
    if (!this.kilitli) baslik.append(h('div', { class: 'dbt-hucre dbt-ekle', text: '+', title: 'Özellik ekle', onclick: e => ozellikEkle(this.ctx, e.currentTarget, { gorunum: this.g }) }));
    tablo.append(baslik);
    const gk = this.g.query2?.group_by?.property;
    const ak = this.altGrupOzelligi();
    const grupBasi = (anahtar, sayi, depo, ic, baslikEl) => {
      const kapali = localStorage.getItem(depo) === '1';
      tablo.append(h('div', { class: 'dbt-grup' + (ic ? ' alt' : ''), onclick: () => { localStorage.setItem(depo, kapali ? '0' : '1'); this.govdeCiz(); } },
        h('span', { class: 'toggle-ok' + (kapali ? '' : ' acik'), text: '▸' }), baslikEl, h('span', { class: 'soluk', text: ' ' + sayi })));
      return kapali;
    };
    const satirEkle = (s, agac) => {
      const satir = h('div', { class: 'dbt-satir' + (agac?.derinlik ? ' alt-satir' : ''), dataset: { id: s.id } }, ...props.map((p, i) => this.hucre(s, p, i === 0 ? 'ilk' : '', p.tanim.type === 'title' ? agac : null)));
      satir.addEventListener('contextmenu', e => { e.preventDefault(); this.satirMenusu(s, { left: e.clientX, top: e.clientY, bottom: e.clientY, right: e.clientX }); });
      tablo.append(satir);
    };
    const satirlariCiz = (liste, varsayilan) => {
      if (this.altOgelerAcik()) this.agacCiz(liste, satirEkle);
      else for (const s of liste) satirEkle(s, null);
      if (!this.kilitli) tablo.append(h('div', { class: 'dbt-yeni', text: '+ Yeni', onclick: () => this.yeniSatir(varsayilan) }));
    };
    for (const g of (gk ? this.gruplariSirala() : this.satirlar())) {
      const grupDeger = gk && g.anahtar !== null ? { [gk]: this.grupDegeri(gk, g.anahtar) } : {};
      if (gk && grupBasi(g.anahtar, g.satirlar.length, `grup:${this.g.id}:${g.anahtar}`, false, this.grupBasligi(g.anahtar))) continue;
      if (!ak) { satirlariCiz(g.satirlar, grupDeger); continue; }
      for (const a of this.altGrupla(g.satirlar, ak)) {
        if (grupBasi(a.anahtar, a.satirlar.length, `altgrup:${this.g.id}:${g.anahtar}:${a.anahtar}`, true, this.grupBasligi(a.anahtar, ak))) continue;
        satirlariCiz(a.satirlar, { ...grupDeger, ...(a.anahtar !== null ? { [ak]: this.grupDegeri(ak, a.anahtar) } : {}) });
      }
    }
    tablo.append(this.hesapSatiri(props));
    this.govde.append(tablo);
  }

  dondur(el, p) {
    const d = this.donukSol?.get(p.kisa);
    if (!d) return;
    el.classList.add('donuk-hucre');
    if (d.son) el.classList.add('donuk-son');
    el.style.left = d.sol + 'px';
  }


  // alt ogeler (collection.format.subitem_property)
  // "Ust oge" ile "Alt ogeler" ayni veritabanina baglanan iki yonlu bir oz iliski ciftidir.
  altOgeKisa() { const k = this.v.koleksiyon.format?.subitem_property; return k && this.sema[k]?.type === 'relation' ? k : null; }
  ustOgeKisa() { const k = this.altOgeKisa(); const u = k && this.sema[k].property; return u && this.sema[u] ? u : null; }
  altOgelerAcik() { return !!this.ustOgeKisa() && (this.g.format?.subitem_display_mode || 'nested') === 'nested'; }

  agacCiz(liste, satirEkle) {
    const ust = this.ustOgeKisa();
    const kume = new Set(liste.map(s => s.id));
    const cocuklar = new Map(), kokler = [];
    for (const s of liste) {
      const ebeveyn = [].concat(s.degerler[ust] || []).find(x => kume.has(x) && x !== s.id);
      if (ebeveyn) { if (!cocuklar.has(ebeveyn)) cocuklar.set(ebeveyn, []); cocuklar.get(ebeveyn).push(s); } else kokler.push(s);
    }
    // birbirini ust oge gosteren (dongulu) kayitlar kok sayilir ki kaybolmasinlar
    const ulasilan = new Set();
    const gez = s => { if (ulasilan.has(s.id)) return; ulasilan.add(s.id); (cocuklar.get(s.id) || []).forEach(gez); };
    kokler.forEach(gez);
    for (const s of liste) if (!ulasilan.has(s.id)) { kokler.push(s); gez(s); }
    const cizilen = new Set();
    const ciz = (s, derinlik) => {
      if (cizilen.has(s.id)) return;
      cizilen.add(s.id);
      const c = cocuklar.get(s.id) || [];
      const anahtar = `altoge:${this.g.id}:${s.id}`;
      const acik = localStorage.getItem(anahtar) === '1';
      satirEkle(s, { derinlik, cocuk: c.length, acik, tik: () => { localStorage.setItem(anahtar, acik ? '0' : '1'); this.govdeCiz(); } });
      if (acik) c.forEach(x => ciz(x, derinlik + 1));
    };
    kokler.forEach(s => ciz(s, 0));
  }

  async altOgeleriAc() {
    const kid = this.blok.collection_id;
    if (!this.altOgeKisa()) {
      const u = kisaId(), a = kisaId();
      await tx([
        op.set('collection', kid, ['schema', u], { name: 'Üst öğe', type: 'relation', collection_id: kid, property: a, limit: 1 }),
        op.set('collection', kid, ['schema', a], { name: 'Alt öğeler', type: 'relation', collection_id: kid, property: u }),
        op.set('collection', kid, ['format', 'subitem_property'], a),
      ]);
      bildir('Alt öğeler açıldı. Bir kaydın sağ tık menüsünden "Alt öğe ekle" ile ekleyebilirsiniz.');
    }
    if (this.g.format?.subitem_display_mode === 'flat') await this.formatYaz('subitem_display_mode', 'nested');
    else await this.yenile();
  }

  async altOgeleriKapat() {
    await tx([op.set('collection', this.blok.collection_id, ['format', 'subitem_property'], null)]);
    bildir('Alt öğeler kapatıldı. "Üst öğe" ve "Alt öğeler" özellikleri duruyor.');
    await this.yenile();
  }

  async altOgeEkle(satir) {
    const ust = this.ustOgeKisa();
    if (!ust) return;
    localStorage.setItem(`altoge:${this.g.id}:${satir.id}`, '1');
    await this.yeniSatir({ [ust]: [satir.id] }, { ac: this.g.type !== 'table' });
  }

  // bagimliliklar (collection.format.blocked_by_property)
  engelleyenKisa() { const k = this.v.koleksiyon.format?.blocked_by_property; return k && this.sema[k]?.type === 'relation' ? k : null; }
  engelledigiKisa() { const k = this.engelleyenKisa(); const t = k && this.sema[k].property; return t && this.sema[t] ? t : null; }

  async bagimliliklariAc() {
    const kid = this.blok.collection_id;
    if (!this.engelleyenKisa()) {
      const e = kisaId(), b = kisaId();
      await tx([
        op.set('collection', kid, ['schema', e], { name: 'Engelleyen', type: 'relation', collection_id: kid, property: b }),
        op.set('collection', kid, ['schema', b], { name: 'Engellediği', type: 'relation', collection_id: kid, property: e }),
        op.set('collection', kid, ['format', 'blocked_by_property'], e),
      ]);
      bildir('Bağımlılıklar açıldı. Bir çubuğun sağ ucundaki noktadan başka bir çubuğa sürükleyerek bağlayın.');
    }
    await this.formatYaz('timeline_arrows', true);
  }

  // Engelleyen kaydin bitisi bagimli kaydin baslangicini gecerse bagimliyi o kadar ileri kaydirir
  // (yalnizca cakisinca kaydirir). Tum degisiklikler tek transaction'da gider.
  bagimliKaydirmaOps(s, yeniDeger, tk) {
    const engelledigi = this.engelledigiKisa();
    if (!engelledigi) return [];
    const satirlar = new Map(this.duzSatirlar().map(x => [x.id, x]));
    const degerler = new Map([[s.id, yeniDeger]]);
    const ops = [];
    const bitis = v => { const [a, b] = String(v || '').split('/'); return (b || a || '').slice(0, 10); };
    const kuyruk = [s.id];
    for (let adim = 0; kuyruk.length && adim < 200; adim++) {
      const id = kuyruk.shift();
      const son = bitis(degerler.get(id));
      if (!son) continue;
      for (const did of [].concat(satirlar.get(id)?.degerler[engelledigi] || [])) {
        const d = satirlar.get(did);
        const dv = degerler.get(did) ?? d?.degerler[tk];
        if (!d || !dv || did === s.id) continue;
        const bas = String(dv).split('/')[0].slice(0, 10);
        if (bas > son) continue;
        const yeni = tarihKaydir(dv, gunFarki(bas, son) + 1);
        degerler.set(did, yeni);
        ops.push(op.set('block', did, ['prop', tk], yeni));
        kuyruk.push(did);
      }
    }
    return ops;
  }

  okCiz(cizelge, cubuklar) {
    const ek = this.engelleyenKisa();
    if (!ek || this.g.format?.timeline_arrows === false) return;
    const kutu = cizelge.getBoundingClientRect();
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'zaman-oklar');
    svg.setAttribute('width', cizelge.scrollWidth);
    svg.setAttribute('height', cizelge.scrollHeight);
    svg.innerHTML = '<defs><marker id="ok-ucu" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="currentColor"/></marker>'
      + '<marker id="ok-ucu-k" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#e03e3e"/></marker></defs>';
    const yer = el => { const r = el.getBoundingClientRect(); return { sol: r.left - kutu.left + cizelge.scrollLeft, sag: r.right - kutu.left + cizelge.scrollLeft, orta: r.top - kutu.top + r.height / 2 }; };
    for (const [id, { el, satir }] of cubuklar) {
      for (const eid of [].concat(satir.degerler[ek] || [])) {
        const e = cubuklar.get(eid);
        if (!e) continue;
        const a = yer(e.el), b = yer(el);
        const cakisma = b.sol < a.sag - 2;
        const x1 = a.sag, y1 = a.orta, x2 = b.sol - 2, y2 = b.orta;
        const kirik = Math.max(x1 + 10, Math.min(x2 - 10, x1 + 10));
        const d = x2 - 10 > x1 ? `M${x1},${y1} H${kirik} V${y2} H${x2}` : `M${x1},${y1} H${x1 + 10} V${(y1 + y2) / 2} H${x2 - 12} V${y2} H${x2}`;
        const yol = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        yol.setAttribute('d', d);
        yol.setAttribute('class', 'zaman-ok' + (cakisma ? ' cakisma' : ''));
        yol.setAttribute('marker-end', cakisma ? 'url(#ok-ucu-k)' : 'url(#ok-ucu)');
        const baslik = document.createElementNS('http://www.w3.org/2000/svg', 'title');
        baslik.textContent = `${e.satir.baslik || 'Adsız'} → ${satir.baslik || 'Adsız'}` + (cakisma ? ' (tarihler çakışıyor)' : '');
        yol.append(baslik);
        svg.append(yol);
      }
    }
    cizelge.append(svg);
  }

  // cubugun sag ucundaki noktadan baska bir cubuga surukleyince "Engelleyen" iliskisi kurar
  bagSurukle(nokta, s, cizelge, cubuklar) {
    nokta.addEventListener('mousedown', e => {
      e.preventDefault();
      e.stopPropagation();
      const ek = this.engelleyenKisa();
      const kutu = cizelge.getBoundingClientRect();
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'zaman-oklar gecici');
      svg.setAttribute('width', cizelge.scrollWidth);
      svg.setAttribute('height', cizelge.scrollHeight);
      const cizgi = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      const r = nokta.getBoundingClientRect();
      const x0 = r.left + r.width / 2 - kutu.left + cizelge.scrollLeft, y0 = r.top + r.height / 2 - kutu.top;
      cizgi.setAttribute('x1', x0); cizgi.setAttribute('y1', y0); cizgi.setAttribute('x2', x0); cizgi.setAttribute('y2', y0);
      cizgi.setAttribute('class', 'zaman-ok');
      svg.append(cizgi);
      cizelge.append(svg);
      const hareket = ev => { cizgi.setAttribute('x2', ev.clientX - kutu.left + cizelge.scrollLeft); cizgi.setAttribute('y2', ev.clientY - kutu.top); };
      const birak = async ev => {
        removeEventListener('mousemove', hareket);
        removeEventListener('mouseup', birak);
        svg.remove();
        const hedefEl = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.zaman-cubuk');
        const hedef = [...cubuklar.values()].find(x => x.el === hedefEl);
        if (!hedef || hedef.satir.id === s.id) return;
        const mevcut = [].concat(hedef.satir.degerler[ek] || []);
        if (mevcut.includes(s.id)) return;
        await degerYaz(this.ctx, hedef.satir.id, ek, [...mevcut, s.id]);
      };
      addEventListener('mousemove', hareket);
      addEventListener('mouseup', birak);
    });
  }

  // alt gruplama (sub_group_by)
  altGrupOzelligi() {
    const k = this.g.query2?.sub_group_by?.property;
    return k && this.sema[k] && k !== this.g.query2?.group_by?.property ? k : null;
  }

  altGrupla(satirlar, k) {
    const tanim = this.sema[k];
    const harita = new Map();
    const ekle = (anahtar, s) => { if (!harita.has(anahtar)) harita.set(anahtar, []); harita.get(anahtar).push(s); };
    for (const s of satirlar) {
      let v = s.degerler[k];
      if (tanim.type === 'checkbox') { ekle(v ? 'True' : 'False', s); continue; }
      if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) { ekle(null, s); continue; }
      if (Array.isArray(v)) { [...new Set(v.map(String))].forEach(x => ekle(x, s)); continue; }
      ekle(String(v), s);
    }
    let sira = [...harita.keys()].filter(x => x !== null);
    if (SECIMLI.has(tanim.type)) {
      const op = (tanim.options || []).map(o => o.id);
      sira.sort((a, b) => (op.indexOf(a) + 1 || 1e9) - (op.indexOf(b) + 1 || 1e9));
    } else if (tanim.type === 'number') sira.sort((a, b) => Number(a) - Number(b));
    else if (tanim.type === 'checkbox') sira.sort().reverse();
    else sira.sort((a, b) => a.localeCompare(b, 'tr'));
    if (harita.has(null)) sira.push(null);
    return sira.map(anahtar => ({ anahtar, satirlar: harita.get(anahtar) }));
  }

  sutunBoyutla(e, p, th) {
    e.preventDefault();
    e.stopPropagation();
    const bas = e.clientX, w0 = th.offsetWidth;
    const hucreler = [...this.govde.querySelectorAll(`.dbt-hucre[data-kisa="${CSS.escape(p.kisa)}"]`), th];
    const hareket = ev => { const w = Math.max(80, w0 + ev.clientX - bas); hucreler.forEach(x => { x.style.width = w + 'px'; }); };
    const birak = () => {
      removeEventListener('mousemove', hareket);
      removeEventListener('mouseup', birak);
      const liste = this.ozellikler().map(x => x.kisa === p.kisa ? { ...x, genislik: th.offsetWidth } : x);
      this.ozellikListesiYaz(liste);
    };
    addEventListener('mousemove', hareket);
    addEventListener('mouseup', birak);
  }

  hesapSatiri(props) {
    const satirlar = this.duzSatirlar();
    const hesaplar = this.g.format?.aggregations || {};
    const satir = h('div', { class: 'dbt-satir dbt-hesap' });
    for (const p of props) {
      const fn = hesaplar[p.kisa] || (p.tanim.type === 'title' ? 'count' : 'none');
      const td = h('div', { class: 'dbt-hucre', style: { width: p.genislik + 'px' } });
      this.dondur(td, p);
      const sonuc = hesapla(fn, satirlar.map(s => p.tanim.type === 'title' ? s.baslik : s.degerler[p.kisa]), p.tanim);
      td.append(h('span', { class: sonuc === null ? 'soluk hesap-bos' : 'soluk', text: sonuc === null ? 'Hesapla ▾' : sonuc }));
      td.addEventListener('click', () => menu(td, HESAPLAR.filter(([k]) => uygunHesap(k, p.tanim.type)).map(([k, ad]) => ({
        ad, secili: k === fn, tik: () => this.formatYaz('aggregations', { ...hesaplar, [p.kisa]: k }),
      })), { genislik: 200 }));
      satir.append(td);
    }
    return satir;
  }

  // pano
  panoCiz() {
    const gk = this.g.query2?.group_by?.property;
    const tanim = gk && this.sema[gk];
    if (!tanim) {
      this.govde.append(h('div', { class: 'db-bos' }, 'Pano için satırları gruplayacak bir özellik seçin. ',
        h('button', { class: 'dugme kucuk', text: 'Grupla...', onclick: e => this.gruplaMenusu(e.currentTarget) })));
      return;
    }
    const props = this.ozellikler().filter(p => p.gorunur && p.tanim.type !== 'title');
    const ak = this.altGrupOzelligi();
    if (ak) {
      // her alt grup bir serit; seritte ayni sutunlar yalnizca o alt grubun kartlariyla
      const tum = this.gruplariSirala();
      const anahtarlar = this.altGrupla(tum.flatMap(g => g.satirlar).filter((s, i, l) => l.findIndex(x => x.id === s.id) === i), ak);
      for (const a of anahtarlar) {
        const ids = new Set(a.satirlar.map(x => x.id));
        const depo = `altgrup:${this.g.id}:pano:${a.anahtar}`;
        const kapali = localStorage.getItem(depo) === '1';
        this.govde.append(h('div', { class: 'dbt-grup alt pano-serit-baslik', onclick: () => { localStorage.setItem(depo, kapali ? '0' : '1'); this.govdeCiz(); } },
          h('span', { class: 'toggle-ok' + (kapali ? '' : ' acik'), text: '▸' }), this.grupBasligi(a.anahtar, ak), h('span', { class: 'soluk', text: ' ' + a.satirlar.length })));
        if (kapali) continue;
        this.panoSeridi(tum.map(g => ({ ...g, satirlar: g.satirlar.filter(x => ids.has(x.id)) })), props, gk, tanim, a.anahtar === null ? {} : { [ak]: this.grupDegeri(ak, a.anahtar) });
      }
      return;
    }
    this.panoSeridi(this.gruplariSirala(), props, gk, tanim, {});
  }

  panoSeridi(gruplar, props, gk, tanim, ekDeger) {
    const pano = h('div', { class: 'pano' });
    for (const g of gruplar) {
      const sutun = h('div', { class: 'pano-sutun', dataset: { anahtar: g.anahtar ?? '' } },
        h('div', { class: 'pano-baslik' }, this.grupBasligi(g.anahtar), h('span', { class: 'soluk', text: ' ' + g.satirlar.length })));
      const kartlar = h('div', { class: 'pano-kartlar' });
      for (const s of g.satirlar) {
        const kart = this.kartCiz(s, props);
        kart.draggable = !this.kilitli;
        kart.addEventListener('dragstart', e => { e.dataTransfer.setData('text/x-satir', JSON.stringify({ id: s.id, eski: g.anahtar })); e.dataTransfer.effectAllowed = 'move'; });
        kartlar.append(kart);
      }
      sutun.append(kartlar);
      if (!this.kilitli) sutun.append(h('div', { class: 'pano-yeni', text: '+ Yeni', onclick: () => this.yeniSatir({ ...ekDeger, [gk]: this.grupDegeri(gk, g.anahtar) }) }));
      sutun.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('text/x-satir')) { e.preventDefault(); sutun.classList.add('uzerinde'); } });
      sutun.addEventListener('dragleave', () => sutun.classList.remove('uzerinde'));
      sutun.addEventListener('drop', async e => {
        sutun.classList.remove('uzerinde');
        const veri = e.dataTransfer.getData('text/x-satir');
        if (!veri) return;
        e.preventDefault();
        const { id, eski } = JSON.parse(veri);
        if (eski === g.anahtar) return;
        const s = this.duzSatirlar().find(x => x.id === id);
        let yeni = this.grupDegeri(gk, g.anahtar);
        if (tanim.type === 'multi_select') yeni = [...[].concat(s?.degerler[gk] || []).filter(x => x !== eski), ...(g.anahtar === null ? [] : [g.anahtar])];
        await degerYaz(this.ctx, id, gk, yeni);
      });
      pano.append(sutun);
    }
    this.govde.append(pano);
  }

  grupDegeri(gk, anahtar) {
    const t = this.sema[gk]?.type;
    if (anahtar === null) return null;
    if (t === 'multi_select' || t === 'person') return [anahtar];
    if (t === 'checkbox') return anahtar === 'True';
    if (t === 'number') return Number(anahtar);
    return anahtar;
  }

  kartCiz(s, props, { kapak = false } = {}) {
    const kart = h('div', { class: 'kart', dataset: { id: s.id } });
    if (kapak) {
      const boyut = this.g.format?.gallery_cover_size || 'medium';
      const k = h('div', { class: 'kart-kapak ' + boyut });
      if (s.kapak && /^grad:|^renk:/.test(s.kapak)) k.classList.add(s.kapak.startsWith('grad:') ? 'kapak-grad' + s.kapak.slice(5) : 'kapak-renk-' + s.kapak.slice(5));
      else if (s.kapak) k.style.backgroundImage = `url("${encodeURI(s.kapak)}")`;
      else k.classList.add('bos');
      kart.append(k);
    }
    kart.append(h('div', { class: 'kart-baslik' }, s.ikon ? s.ikon + ' ' : '', s.baslik || h('span', { class: 'soluk', text: 'Adsız' })));
    for (const p of props) {
      const v = s.degerler[p.kisa];
      if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
      kart.append(h('div', { class: 'kart-ozellik' }, hucreIcerik(p.tanim, v, s)));
    }
    kart.addEventListener('click', e => { if (e.target.closest('a')) return; yay('satir-ac', s.id); });
    kart.addEventListener('contextmenu', e => { e.preventDefault(); this.satirMenusu(s, { left: e.clientX, top: e.clientY, bottom: e.clientY, right: e.clientX }); });
    return kart;
  }

  // liste / galeri
  listeCiz() {
    const props = this.ozellikler().filter(p => p.gorunur && p.tanim.type !== 'title');
    const gk = this.g.query2?.group_by?.property;
    const liste = h('div', { class: 'db-liste' });
    for (const g of (gk ? this.gruplariSirala() : this.satirlar())) {
      if (gk) liste.append(h('div', { class: 'dbt-grup' }, this.grupBasligi(g.anahtar), h('span', { class: 'soluk', text: ' ' + g.satirlar.length })));
      for (const s of g.satirlar) {
        const satir = h('div', { class: 'liste-satir' },
          h('span', { class: 'liste-baslik' }, (s.ikon || '📄') + ' ', s.baslik || h('span', { class: 'soluk', text: 'Adsız' })),
          h('span', { class: 'liste-ozellikler' }, ...props.map(p => hucreIcerik(p.tanim, s.degerler[p.kisa], s))));
        satir.addEventListener('click', e => { if (e.target.closest('a')) return; yay('satir-ac', s.id); });
        satir.addEventListener('contextmenu', e => { e.preventDefault(); this.satirMenusu(s, { left: e.clientX, top: e.clientY, bottom: e.clientY, right: e.clientX }); });
        liste.append(satir);
      }
    }
    if (!this.kilitli) liste.append(h('div', { class: 'dbt-yeni', text: '+ Yeni', onclick: () => this.yeniSatir() }));
    this.govde.append(liste);
  }

  galeriCiz() {
    const props = this.ozellikler().filter(p => p.gorunur && p.tanim.type !== 'title');
    const izgara = h('div', { class: 'galeri ' + (this.g.format?.gallery_cover_size || 'medium') });
    for (const s of this.duzSatirlar()) izgara.append(this.kartCiz(s, props, { kapak: true }));
    if (!this.kilitli) izgara.append(h('div', { class: 'kart kart-yeni', text: '+ Yeni', onclick: () => this.yeniSatir() }));
    this.govde.append(izgara);
  }

  // akis: satirlar icerik onizlemesiyle
  akisCiz() {
    const props = this.ozellikler().filter(p => p.gorunur && p.tanim.type !== 'title').slice(0, 4);
    const oniz = this.v.onizlemeler || {};
    const kap = h('div', { class: 'akis' });
    for (const s of this.duzSatirlar()) {
      const o = oniz[s.id] || {};
      kap.append(h('article', { class: 'akis-kart', onclick: e => { if (!e.target.closest('a')) yay('satir-ac', s.id); } },
        h('div', { class: 'akis-ust' }, h('span', { class: 'akis-ikon', text: s.ikon || '📄' }),
          h('div', {}, h('div', { class: 'akis-baslik', text: s.baslik || 'Adsız' }),
            h('div', { class: 'akis-ozellikler' }, ...props.filter(p => s.degerler[p.kisa] !== undefined && s.degerler[p.kisa] !== null && s.degerler[p.kisa] !== '')
              .map(p => h('span', { class: 'akis-ozellik' }, h('span', { class: 'soluk', text: p.tanim.name + ': ' }), hucreIcerik(p.tanim, s.degerler[p.kisa], s)))))),
        o.satirlar?.length ? h('div', { class: 'akis-metin' }, ...o.satirlar.map(x => h('p', { class: 'akis-' + x.tip, text: x.metin }))) : h('div', { class: 'soluk kucuk-yazi', text: 'Boş sayfa' }),
        o.resim ? h('img', { class: 'akis-resim', src: o.resim, loading: 'lazy' }) : null));
    }
    if (!this.kilitli) kap.append(h('div', { class: 'pano-yeni', text: '+ Yeni gönderi', onclick: () => this.yeniSatir() }));
    this.govde.append(kap);
  }

  // form: soru = ozellik, gonder = yeni satir
  formCiz() {
    const ayar = this.g.format?.form || {};
    const sorular = ayar.sorular || {};
    const duzen = this.formDuzen && !this.kilitli;
    const yazilabilir = this.ozellikler().filter(p => !SALT_OKUNUR.has(p.tanim.type) && !['relation', 'file', 'verification'].includes(p.tanim.type));
    const yaz = async (k, v) => { await this.formatYaz('form', { ...ayar, [k]: v }); };
    const cevap = {};
    const kart = h('div', { class: 'form-kart' });
    const baslik = h('div', { class: 'form-baslik', contenteditable: duzen ? 'true' : 'false', 'data-ph': 'Form başlığı', text: ayar.baslik ?? (this.v.koleksiyon.name || 'Form') });
    const aciklama = h('div', { class: 'form-aciklama soluk', contenteditable: duzen ? 'true' : 'false', 'data-ph': 'Açıklama ekleyin', text: ayar.aciklama || '' });
    if (duzen) { baslik.addEventListener('blur', () => yaz('baslik', baslik.textContent)); aciklama.addEventListener('blur', () => yaz('aciklama', aciklama.textContent)); }
    kart.append(baslik, aciklama);
    for (const p of yazilabilir) {
      const sr = sorular[p.kisa] || {};
      if (!duzen && sr.gizli) continue;
      const t = p.tanim.type;
      let alan;
      if (t === 'checkbox') { alan = h('input', { type: 'checkbox' }); alan.addEventListener('change', () => { cevap[p.kisa] = alan.checked; }); }
      else if (t === 'select' || t === 'status') {
        alan = h('div', { class: 'form-secenekler' }, ...(p.tanim.options || []).map(o => h('label', { class: 'form-secenek' },
          h('input', { type: 'radio', name: 'f-' + p.kisa, onchange: () => { cevap[p.kisa] = o.id; } }), etiket(o.value, o.color))));
      } else if (t === 'multi_select') {
        alan = h('div', { class: 'form-secenekler' }, ...(p.tanim.options || []).map(o => h('label', { class: 'form-secenek' },
          h('input', { type: 'checkbox', onchange: e => { const l = new Set(cevap[p.kisa] || []); e.target.checked ? l.add(o.id) : l.delete(o.id); cevap[p.kisa] = [...l]; } }), etiket(o.value, o.color))));
      } else {
        const tur = { number: 'number', date: 'date', email: 'email', url: 'url', phone: 'tel' }[t] || 'text';
        alan = t === 'text' ? h('textarea', { class: 'giris', rows: 2 }) : h('input', { class: 'giris', type: tur });
        alan.addEventListener('input', () => {
          const v = alan.value;
          cevap[p.kisa] = t === 'title' ? v : t === 'number' ? (v === '' ? null : Number(v)) : t === 'place' ? (v ? { ad: v, lat: null, lon: null } : null) : v;
        });
      }
      kart.append(h('div', { class: 'form-soru' + (sr.gizli ? ' gizli-soru' : '') },
        h('div', { class: 'form-soru-ust' }, h('span', { class: 'tip-ikon', text: TIP[t]?.ikon || '' }), h('b', { text: p.tanim.name }), sr.zorunlu || t === 'title' ? h('span', { class: 'zorunlu', text: '*' }) : null,
          duzen ? h('span', { class: 'bosluk' }) : null,
          duzen && t !== 'title' ? h('label', { class: 'kucuk-yazi soluk' }, h('input', { type: 'checkbox', checked: !!sr.zorunlu, onchange: e => yaz('sorular', { ...sorular, [p.kisa]: { ...sr, zorunlu: e.target.checked } }) }), ' zorunlu') : null,
          duzen && t !== 'title' ? h('label', { class: 'kucuk-yazi soluk' }, h('input', { type: 'checkbox', checked: !!sr.gizli, onchange: e => yaz('sorular', { ...sorular, [p.kisa]: { ...sr, gizli: e.target.checked } }) }), ' gizle') : null),
        alan));
    }
    const gonder = h('button', { class: 'dugme mavi', text: 'Gönder', disabled: duzen });
    gonder.addEventListener('click', async () => {
      const baslikKisa = Object.keys(this.sema).find(k => this.sema[k].type === 'title');
      const eksik = yazilabilir.filter(p => (p.tanim.type === 'title' || sorular[p.kisa]?.zorunlu) && !sorular[p.kisa]?.gizli && (cevap[p.kisa] === undefined || cevap[p.kisa] === '' || cevap[p.kisa] === null || (Array.isArray(cevap[p.kisa]) && !cevap[p.kisa].length)));
      if (eksik.length) { bildir('Zorunlu alanlar: ' + eksik.map(p => p.tanim.name).join(', '), 'hata'); return; }
      const rid = yeniId();
      const ev = this.v.koleksiyon.parent_id || this.blokId;
      const ops = [op.set('block', rid, [], { type: 'page', properties: { title: [[String(cevap[baslikKisa] || 'Form yanıtı')]] }, parent_id: ev, parent_table: 'block', collection_id: this.blok.collection_id })];
      for (const [k, v] of Object.entries(cevap)) if (k !== baslikKisa && v !== undefined) ops.push(op.set('block', rid, ['prop', k], v));
      await tx(ops);
      bildir('Yanıt kaydedildi ✓');
      this.yenile();
    });
    kart.append(h('div', { class: 'form-alt' }, gonder, h('span', { class: 'soluk kucuk-yazi', text: `${this.v.toplam} yanıt` })));
    this.govde.append(h('div', { class: 'form-ust' },
      !this.kilitli ? h('button', { class: 'db-arac-dugme' + (duzen ? ' aktif' : ''), text: duzen ? '✓ Düzenlemeyi bitir' : '✎ Formu düzenle', onclick: () => { this.formDuzen = !duzen; this.govdeCiz(); } }) : null,
      h('span', { class: 'soluk kucuk-yazi', text: 'Yanıtlar bu veritabanına satır olarak eklenir; tablo görünümünden görebilirsiniz.' })), kart);
  }

  // harita: konum ozelligi, OpenStreetMap karolari
  haritaCiz() {
    const kisa = this.g.format?.map_by && this.sema[this.g.format.map_by] ? this.g.format.map_by : Object.keys(this.sema).find(k => this.sema[k].type === 'place');
    if (!kisa) {
      this.govde.append(h('div', { class: 'db-bos' }, 'Harita için "Konum" tipinde bir özellik gerekli. ',
        !this.kilitli ? h('button', { class: 'dugme kucuk', text: '+ Konum özelliği ekle', onclick: async () => { const k = kisaId(); await tx([op.set('collection', this.blok.collection_id, ['schema', k], { name: 'Konum', type: 'place' })]); await this.formatYaz('map_by', k); this.yenile(); } }) : null));
      return;
    }
    const noktalar = this.duzSatirlar().map(s => ({ s, k: s.degerler[kisa] })).filter(x => x.k && Number.isFinite(x.k.lat) && Number.isFinite(x.k.lon));
    const G = Math.max(600, this.govde.clientWidth || 700), Y = 440;
    const merc = (lat, lon, z) => { const n = 256 * 2 ** z, r = Math.min(Math.max(lat, -85), 85) * Math.PI / 180; return [(lon + 180) / 360 * n, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n]; };
    let z = 2, merkez = [39, 35];
    if (noktalar.length) {
      const lats = noktalar.map(x => x.k.lat), lons = noktalar.map(x => x.k.lon);
      merkez = [(Math.min(...lats) + Math.max(...lats)) / 2, (Math.min(...lons) + Math.max(...lons)) / 2];
      for (z = 15; z > 1; z--) {
        const [x1, y1] = merc(Math.max(...lats), Math.min(...lons), z), [x2, y2] = merc(Math.min(...lats), Math.max(...lons), z);
        if (x2 - x1 < G - 120 && y2 - y1 < Y - 120) break;
      }
    }
    z = this.haritaZoom ?? z;
    const [mx, my] = merc(merkez[0], merkez[1], z);
    const solUst = [mx - G / 2, my - Y / 2];
    const harita = h('div', { class: 'harita', style: { width: G + 'px', height: Y + 'px' } });
    const n = 2 ** z;
    for (let tx_ = Math.floor(solUst[0] / 256); tx_ <= Math.floor((solUst[0] + G) / 256); tx_++)
      for (let ty = Math.floor(solUst[1] / 256); ty <= Math.floor((solUst[1] + Y) / 256); ty++) {
        if (ty < 0 || ty >= n) continue;
        harita.append(h('img', { class: 'harita-karo', src: `https://tile.openstreetmap.org/${z}/${((tx_ % n) + n) % n}/${ty}.png`, draggable: 'false', referrerpolicy: 'strict-origin-when-cross-origin',
          style: { left: (tx_ * 256 - solUst[0]) + 'px', top: (ty * 256 - solUst[1]) + 'px' } }));
      }
    for (const { s, k } of noktalar) {
      const [px, py] = merc(k.lat, k.lon, z);
      harita.append(h('button', { class: 'harita-isaret', title: `${s.baslik || 'Adsız'}\n${k.ad}`, style: { left: (px - solUst[0]) + 'px', top: (py - solUst[1]) + 'px' }, onclick: () => yay('satir-ac', s.id) },
        h('span', { class: 'harita-pin', text: s.ikon || '📍' }), h('span', { class: 'harita-etiket', text: s.baslik || 'Adsız' })));
    }
    harita.append(h('div', { class: 'harita-kontrol' },
      h('button', { text: '+', onclick: () => { this.haritaZoom = Math.min(18, z + 1); this.govdeCiz(); } }),
      h('button', { text: '−', onclick: () => { this.haritaZoom = Math.max(1, z - 1); this.govdeCiz(); } }),
      h('button', { text: '⌖', title: 'Tüm noktalara sığdır', onclick: () => { this.haritaZoom = null; this.govdeCiz(); } })),
      h('div', { class: 'harita-telif', text: '© OpenStreetMap katkıcıları' }));
    const eksik = this.duzSatirlar().length - noktalar.length;
    this.govde.append(harita, h('div', { class: 'soluk kucuk-yazi db-not', text: `${noktalar.length} konum gösteriliyor` + (eksik ? ` · ${eksik} kaydın konumu yok (tablo görünümünden "${this.sema[kisa].name}" hücresine tıklayıp ekleyin)` : '') }));
  }

  // gosterge paneli
  // Gosterge paneli modullerden olusur. Gorunumun Filtre'si
  // genel filtredir; her modulun kendi filtresi, hesabi ve genisligi format.dashboard.moduller icinde.
  varsayilanModul(tip) {
    const bul = (...tipler) => Object.keys(this.sema).find(k => tipler.includes(this.sema[k].type));
    const id = kisaId();
    if (tip === 'sayi') return { id, tip, baslik: 'Toplam kayıt', ayar: { agg: 'count' } };
    if (tip === 'grafik') { const x = bul('status', 'select', 'multi_select', 'checkbox', 'person') || bul('date', 'created_time'); return { id, tip, baslik: x ? this.sema[x].name + ' dağılımı' : 'Grafik', ayar: { type: 'donut', x, y: 'count' } }; }
    if (tip === 'liste') return { id, tip, baslik: 'Son eklenenler', ayar: { limit: 5, prop: bul('status', 'select', 'date') }, genislik: 2 };
    const p = bul('checkbox', 'status', 'verification', 'select');
    const t = this.sema[p];
    return { id, tip: 'ilerleme', baslik: 'Tamamlanma', ayar: { prop: p, tamam: t && SECIMLI.has(t.type) ? [t.options?.at(-1)?.id].filter(Boolean) : [] } };
  }

  gostergeCiz() {
    const ayar = this.g.format?.dashboard || {};
    const moduller = ayar.moduller || [];
    const sonuc = this.v.pano || {};
    const izgara = h('div', { class: 'gosterge' });
    const MODUL = { sayi: ['Sayı', '#'], grafik: ['Grafik', '📊'], liste: ['Liste', '☰'], ilerleme: ['İlerleme', '◔'] };
    moduller.forEach((m, i) => {
      const r = sonuc[m.id] || {};
      izgara.append(h('div', { class: 'gosterge-kart' + (m.genislik === 2 ? ' genis' : '') },
        h('div', { class: 'gosterge-ust' }, h('span', { class: 'gosterge-baslik', text: m.baslik || MODUL[m.tip]?.[0] || 'Modül' }),
          m.filtre?.filters?.length ? h('span', { class: 'rozet', text: 'filtreli' }) : null, h('span', { class: 'bosluk' }),
          !this.kilitli ? h('button', { class: 'kucuk-dugme', text: '⋯', title: 'Modül ayarları', onclick: e => this.modulMenusu(m, i, e.currentTarget) }) : null),
        r.hata ? h('div', { class: 'hata-yazi', text: r.hata }) : this.modulGovde(m, r)));
    });
    if (!this.kilitli) izgara.append(h('button', { class: 'gosterge-ekle', onclick: e => menu(e.currentTarget, Object.entries(MODUL).map(([t, [ad, ikon]]) => ({ ad, ikon, tik: () => this.modulleriYaz([...moduller, this.varsayilanModul(t)]) }))) }, '+ Modül ekle'));
    this.govde.append(h('div', { class: 'soluk kucuk-yazi db-not', text: `${this.v.gosterilen} / ${this.v.toplam} kayıt · üstteki Filtre tüm modüllere uygulanır; modül filtresi ⋯ menüsünde` }), izgara);
  }

  async modulleriYaz(liste) { await this.formatYaz('dashboard', { ...(this.g.format?.dashboard || {}), moduller: liste }); }

  modulGovde(m, r) {
    const a = m.ayar || {};
    const sayi = v => v === null || v === undefined ? '—' : Number(v).toLocaleString('tr-TR', { maximumFractionDigits: 2 });
    const oz = k => this.sema[k]?.name || '—';
    if (m.tip === 'sayi') {
      const yuzde = String(a.agg || '').startsWith('percent');
      return h('div', { class: 'gosterge-sayi' }, h('div', { class: 'gosterge-buyuk', text: sayi(r.deger) + (yuzde ? '%' : '') }),
        h('div', { class: 'soluk kucuk-yazi', text: a.agg === 'count' || !a.agg ? `${r.adet ?? 0} kayıt` : `${HESAP_ADI[a.agg] || a.agg} · ${oz(a.prop)}` }));
    }
    if (m.tip === 'ilerleme') {
      const oran = r.toplam ? Math.round(100 * r.tamam / r.toplam) : 0;
      return h('div', { class: 'gosterge-sayi' }, h('div', { class: 'gosterge-buyuk', text: oran + '%' }),
        h('div', { class: 'ilerleme-iz' }, h('div', { class: 'ilerleme-dolgu', style: { width: oran + '%' } })),
        h('div', { class: 'soluk kucuk-yazi', text: a.prop ? `${r.tamam ?? 0} / ${r.toplam ?? 0} · ${oz(a.prop)}` : 'Özellik seçin (⋯)' }));
    }
    if (m.tip === 'liste') {
      const tanim = this.sema[a.prop];
      if (!r.satirlar?.length) return h('div', { class: 'soluk kucuk-yazi', text: 'Kayıt yok' });
      return h('div', { class: 'gosterge-liste' }, ...r.satirlar.map(s => h('div', { class: 'gosterge-satir', onclick: () => yay('satir-ac', s.id) },
        h('span', { text: s.ikon || '📄' }), h('span', { class: 'gosterge-satir-ad', text: s.baslik || 'Adsız' }),
        tanim && s.deger !== null && s.deger !== undefined ? hucreIcerik(tanim, s.deger, { id: s.id, degerler: {}, baslik: s.baslik }) : null)));
    }
    return miniGrafik(r, a, this.sema[a.x]);
  }

  modulMenusu(m, i, hedef) {
    const moduller = [...(this.g.format?.dashboard?.moduller || [])];
    const guncelle = degis => { moduller[i] = { ...moduller[i], ...degis, ayar: { ...moduller[i].ayar, ...(degis.ayar || {}) } }; return this.modulleriYaz(moduller); };
    const a = m.ayar || {};
    const ozellikler = (...tipler) => Object.keys(this.sema).filter(k => !tipler.length || tipler.includes(this.sema[k].type));
    const ogeler = [{ baslik: m.baslik || 'Modül' },
      { ad: 'Başlığı değiştir', ikon: '✎', tik: async () => { const b = await sor('Modül başlığı', m.baslik || ''); if (b !== null) guncelle({ baslik: b.trim() }); } }];
    if (m.tip === 'sayi') {
      const hesaplar = k => { const t = this.sema[k].type; return t === 'checkbox' ? ['checked', 'percent_checked'] : ['number', 'formula', 'rollup'].includes(t) ? ['sum', 'average', 'min', 'max', 'not_empty'] : ['not_empty', 'empty', 'percent_not_empty', 'unique']; };
      ogeler.push({ ad: 'Hesap: ' + (a.agg === 'count' || !a.agg ? 'Kayıt sayısı' : `${HESAP_ADI[a.agg]} · ${this.sema[a.prop]?.name || '?'}`), ikon: '#', alt: [
        { ad: 'Kayıt sayısı', secili: !a.agg || a.agg === 'count', tik: () => guncelle({ ayar: { agg: 'count', prop: null } }) },
        ...ozellikler().filter(k => this.sema[k].type !== 'button').map(k => ({ ad: this.sema[k].name, alt: hesaplar(k).map(agg => ({ ad: HESAP_ADI[agg], secili: a.prop === k && a.agg === agg, tik: () => guncelle({ ayar: { agg, prop: k } }) })) }))] });
    }
    if (m.tip === 'grafik') {
      ogeler.push({ ad: 'Tur: ' + ({ bar: 'Çubuk', donut: 'Halka' }[a.type || 'bar']), ikon: '📊', alt: [['bar', 'Çubuk'], ['donut', 'Halka']].map(([t, ad]) => ({ ad, secili: (a.type || 'bar') === t, tik: () => guncelle({ ayar: { type: t } }) })) },
        { ad: 'Gruplama: ' + (this.sema[a.x]?.name || '—'), ikon: '⇶', alt: ozellikler('select', 'status', 'multi_select', 'checkbox', 'person', 'date', 'created_time', 'text', 'number').map(k => ({ ad: this.sema[k].name, secili: a.x === k, tik: () => guncelle({ ayar: { x: k } }) })) },
        { ad: 'Değer: ' + (a.y === 'count' || !a.y ? 'Kayıt sayısı' : `${HESAP_ADI[a.y.agg]} · ${this.sema[a.y.prop]?.name}`), ikon: 'Σ', alt: [{ ad: 'Kayıt sayısı', tik: () => guncelle({ ayar: { y: 'count' } }) },
          ...ozellikler('number', 'formula', 'rollup').flatMap(k => ['sum', 'average'].map(agg => ({ ad: `${HESAP_ADI[agg]} · ${this.sema[k].name}`, tik: () => guncelle({ ayar: { y: { agg, prop: k } } }) })))] });
    }
    if (m.tip === 'liste') {
      ogeler.push({ ad: 'Gösterilen özellik: ' + (this.sema[a.prop]?.name || 'yok'), ikon: '☰', alt: [{ ad: 'Yok', tik: () => guncelle({ ayar: { prop: null } }) }, ...ozellikler().filter(k => !['title', 'button'].includes(this.sema[k].type)).map(k => ({ ad: this.sema[k].name, secili: a.prop === k, tik: () => guncelle({ ayar: { prop: k } }) }))] },
        { ad: 'Sıralama', ikon: '⇅', alt: [{ ad: 'En yeni önce', secili: !a.sort, tik: () => guncelle({ ayar: { sort: null } }) },
          ...ozellikler('number', 'date', 'title', 'select', 'status', 'created_time', 'last_edited_time', 'last_visited_time').flatMap(k => [['ascending', '↑'], ['descending', '↓']].map(([d, ok]) => ({ ad: `${this.sema[k].name} ${ok}`, secili: a.sort?.[0]?.property === k && a.sort[0].direction === d, tik: () => guncelle({ ayar: { sort: [{ property: k, direction: d }] } }) })))] },
        { ad: 'Adet: ' + (a.limit || 5), ikon: '№', alt: [3, 5, 10, 20].map(n => ({ ad: String(n), secili: (a.limit || 5) === n, tik: () => guncelle({ ayar: { limit: n } }) })) });
    }
    if (m.tip === 'ilerleme') {
      const t = this.sema[a.prop];
      ogeler.push({ ad: 'Özellik: ' + (t?.name || 'secin'), ikon: '◔', alt: ozellikler('checkbox', 'status', 'select', 'verification').map(k => ({ ad: this.sema[k].name, secili: a.prop === k, tik: () => guncelle({ ayar: { prop: k, tamam: SECIMLI.has(this.sema[k].type) ? [this.sema[k].options?.at(-1)?.id].filter(Boolean) : [] } }) })) });
      if (t && SECIMLI.has(t.type)) ogeler.push({ ad: 'Tamam sayılan seçenekler', ikon: '✓', alt: (t.options || []).map(o => ({ ad: o.value, secili: (a.tamam || []).includes(o.id), tik: () => { const s2 = new Set(a.tamam || []); s2.has(o.id) ? s2.delete(o.id) : s2.add(o.id); return guncelle({ ayar: { tamam: [...s2] } }); } })) });
    }
    const fk = m.filtre?.filters?.[0];
    ogeler.push({ ad: 'Modül filtresi' + (fk ? `: ${this.sema[fk.property]?.name || '?'}` : ''), ikon: '⏷', alt: [
      ...(fk ? [{ ad: 'Filtreyi kaldır', ikon: '✕', tik: () => guncelle({ filtre: null }) }] : []),
      ...ozellikler('select', 'status', 'checkbox', 'verification').map(k => {
        const tt = this.sema[k];
        const secenekler = tt.type === 'checkbox' ? [{ id: true, value: 'Isaretli' }, { id: false, value: 'Isaretsiz' }] : tt.type === 'verification' ? DOGRULAMA_SECENEK : tt.options || [];
        const opr = tt.type === 'checkbox' ? 'checkbox_is' : tt.type === 'verification' ? 'verification_is' : 'enum_is';
        return { ad: tt.name, alt: secenekler.map(o => ({ ad: o.value, secili: fk?.property === k && fk.filter.value?.value === o.id, tik: () => guncelle({ filtre: { operator: 'and', filters: [{ property: k, filter: { operator: opr, value: { type: 'exact', value: o.id } } }] } }) })) };
      })] },
      { ad: m.genislik === 2 ? 'Dar yap' : 'Geniş yap', ikon: '↔', tik: () => guncelle({ genislik: m.genislik === 2 ? 1 : 2 }) },
      i > 0 ? { ad: 'Sola taşı', ikon: '←', tik: () => { [moduller[i - 1], moduller[i]] = [moduller[i], moduller[i - 1]]; this.modulleriYaz(moduller); } } : null,
      i < moduller.length - 1 ? { ad: 'Sağa taşı', ikon: '→', tik: () => { [moduller[i + 1], moduller[i]] = [moduller[i], moduller[i + 1]]; this.modulleriYaz(moduller); } } : null,
      { ad: 'Modülü sil', ikon: '🗑', tik: () => { moduller.splice(i, 1); this.modulleriYaz(moduller); } });
    menu(hedef, ogeler.filter(Boolean));
  }

  // grafik gorunumu
  // Toplama sunucuda Python'da yapilir (sorgu.grafik); burada sadece SVG cizilir.
  grafikCiz() {
    const ayar = this.g.format?.chart || { type: 'bar', y: 'count' };
    const veri = this.v.grafik || { kovalar: [] };
    const yaz = async (anahtar, deger) => { await this.formatYaz('chart', { ...ayar, [anahtar]: deger }); this.yenile(); };
    const ozellik = k => this.sema[k]?.name || '—';
    const sayiOzellikleri = Object.keys(this.sema).filter(k => ['number', 'formula', 'rollup'].includes(this.sema[k].type));
    const yAd = ayar.y === 'count' || !ayar.y ? 'Kayıt sayısı' : `${{ sum: 'Toplam', average: 'Ortalama', min: 'En az', max: 'En çok' }[ayar.y.agg] || 'Toplam'}: ${ozellik(ayar.y.prop)}`;
    const dugme = (metin, f) => h('button', { class: 'db-arac-dugme', text: metin, onclick: e => f(e.currentTarget) });
    const tarihMi = ['date', 'created_time', 'last_edited_time', 'last_visited_time'].includes(this.sema[ayar.x]?.type);
    const ust = h('div', { class: 'grafik-ayar' },
      ...[['bar', '▮ Sütun'], ['hbar', '▬ Yatay'], ['line', '📈 Çizgi'], ['donut', '◔ Halka']].map(([t, ad]) =>
        h('button', { class: 'db-arac-dugme' + ((ayar.type || 'bar') === t ? ' aktif' : ''), text: ad, onclick: () => yaz('type', t) })),
      h('span', { class: 'arac-ayirici' }),
      dugme('X: ' + ozellik(ayar.x), el => menu(el, Object.keys(this.sema).filter(k => !['relation', 'rollup', 'formula', 'file', 'place', 'button', 'verification'].includes(this.sema[k].type))
        .map(k => ({ ad: this.sema[k].name, secili: k === ayar.x, tik: () => yaz('x', k) })))),
      dugme('Y: ' + yAd, el => menu(el, [{ ad: 'Kayıt sayısı', secili: ayar.y === 'count', tik: () => yaz('y', 'count') },
        ...sayiOzellikleri.flatMap(k => ['sum', 'average', 'min', 'max'].map(agg => ({ ad: `${{ sum: 'Toplam', average: 'Ortalama', min: 'En az', max: 'En çok' }[agg]}: ${this.sema[k].name}`, secili: ayar.y?.prop === k && ayar.y?.agg === agg, tik: () => yaz('y', { agg, prop: k }) })))])),
      tarihMi ? dugme('Zaman: ' + ({ day: 'Gün', week: 'Hafta', month: 'Ay', year: 'Yıl' }[ayar.date_group || 'month']), el => menu(el, [['day', 'Gün'], ['week', 'Hafta'], ['month', 'Ay'], ['year', 'Yıl']].map(([b, ad]) => ({ ad, secili: (ayar.date_group || 'month') === b, tik: () => yaz('date_group', b) })))) : null,
      dugme('Sırala', el => menu(el, [['x', 'X eksenine göre'], ['y-desc', 'Değere göre (azalan)'], ['y-asc', 'Değere göre (artan)']].map(([v, ad]) => ({ ad, secili: ayar.sort === v, tik: () => yaz('sort', v) })))));
    this.govde.append(ust);
    const kovalar = veri.kovalar || [];
    if (!kovalar.length) { this.govde.append(h('div', { class: 'db-bos', text: 'Grafikte gösterilecek veri yok. X ekseni için bir özellik seçin ya da satır ekleyin.' })); return; }
    const tanim = this.sema[ayar.x] || {};
    const PALET = ['blue', 'green', 'orange', 'purple', 'pink', 'yellow', 'red', 'brown', 'gray'];
    const etiketAd = a => {
      if (a === null || a === undefined) return 'Boş';
      const o = secenekBul(tanim, a);
      if (o) return o.value;
      if (tanim.type === 'checkbox') return a === 'true' ? '✓ İşaretli' : '☐ İşaretsiz';
      if (tanim.type === 'person' || tanim.type === 'created_by' || tanim.type === 'last_edited_by') return a === 'kullanici' ? 'Ben' : a;
      return String(a);
    };
    const renk = (a, i) => `var(--t-${secenekBul(tanim, a)?.color && secenekBul(tanim, a).color !== 'default' ? secenekBul(tanim, a).color : PALET[i % PALET.length]})`;
    const enCok = Math.max(...kovalar.map(k => k.deger), 0) || 1;
    const sayi = v => Number.isInteger(v) ? v.toLocaleString('tr-TR') : v.toLocaleString('tr-TR', { maximumFractionDigits: 2 });
    const ns = 'http://www.w3.org/2000/svg';
    const s = (ad, at = {}, ...ic) => { const el = document.createElementNS(ns, ad); for (const [k, v] of Object.entries(at)) el.setAttribute(k, v); el.append(...ic); return el; };
    const ipucu = (el, k) => { el.append(s('title', {}, `${etiketAd(k.anahtar)}: ${sayi(k.deger)}`)); el.style.cursor = 'pointer'; el.addEventListener('click', () => this.grafikSuz(ayar.x, k.anahtar)); return el; };
    const tur = ayar.type || 'bar';
    const G = Math.max(560, this.govde.clientWidth || 700), Y = 320, SOL = 48, ALT = 56, UST = 16;
    let svg;
    if (tur === 'donut') {
      const toplam = kovalar.reduce((a, k) => a + k.deger, 0) || 1;
      const R = 110, r = 66, cx = 140, cy = 140;
      svg = s('svg', { viewBox: `0 0 ${G} 280`, class: 'grafik-svg' });
      let aci = -Math.PI / 2;
      kovalar.forEach((k, i) => {
        const pay = k.deger / toplam, son = aci + pay * Math.PI * 2, buyuk = pay > 0.5 ? 1 : 0;
        const nk = (rr, a) => `${cx + rr * Math.cos(a)} ${cy + rr * Math.sin(a)}`;
        const yol = pay >= 0.9999 ? `M ${nk(R, 0)} A ${R} ${R} 0 1 1 ${nk(R, Math.PI)} A ${R} ${R} 0 1 1 ${nk(R, 0)} M ${nk(r, 0)} A ${r} ${r} 0 1 0 ${nk(r, Math.PI)} A ${r} ${r} 0 1 0 ${nk(r, 0)} Z`
          : `M ${nk(R, aci)} A ${R} ${R} 0 ${buyuk} 1 ${nk(R, son)} L ${nk(r, son)} A ${r} ${r} 0 ${buyuk} 0 ${nk(r, aci)} Z`;
        svg.append(ipucu(s('path', { d: yol, fill: renk(k.anahtar, i), 'fill-rule': 'evenodd', class: 'grafik-dilim' }), k));
        aci = son;
      });
      svg.append(s('text', { x: cx, y: cy - 4, 'text-anchor': 'middle', class: 'grafik-buyuk' }, sayi(Math.round(toplam * 100) / 100)),
        s('text', { x: cx, y: cy + 16, 'text-anchor': 'middle', class: 'grafik-kucuk' }, ayar.y === 'count' || !ayar.y ? 'kayit' : 'toplam'));
      kovalar.slice(0, 12).forEach((k, i) => {
        const yy = 30 + i * 20;
        svg.append(s('rect', { x: 300, y: yy - 10, width: 12, height: 12, rx: 3, fill: renk(k.anahtar, i) }),
          s('text', { x: 320, y: yy, class: 'grafik-etiket' }, `${etiketAd(k.anahtar)} — ${sayi(k.deger)} (%${Math.round(k.deger / toplam * 100)})`));
      });
    } else if (tur === 'hbar') {
      const SAT = 30, sol = 150, gen = G - sol - 60;
      svg = s('svg', { viewBox: `0 0 ${G} ${kovalar.length * SAT + 10}`, class: 'grafik-svg' });
      kovalar.forEach((k, i) => {
        const w = Math.max(2, k.deger / enCok * gen), yy = i * SAT + 4;
        svg.append(s('text', { x: sol - 8, y: yy + 16, 'text-anchor': 'end', class: 'grafik-etiket' }, etiketAd(k.anahtar).slice(0, 22)),
          ipucu(s('rect', { x: sol, y: yy, width: w, height: SAT - 10, rx: 4, fill: renk(k.anahtar, i), class: 'grafik-cubuk' }), k),
          s('text', { x: sol + w + 6, y: yy + 16, class: 'grafik-deger' }, sayi(k.deger)));
      });
    } else {
      const gen = G - SOL - 10, yuk = Y - ALT - UST, adim = gen / kovalar.length;
      svg = s('svg', { viewBox: `0 0 ${G} ${Y}`, class: 'grafik-svg' });
      for (let i = 0; i <= 4; i++) {
        const yy = UST + yuk - yuk * i / 4;
        svg.append(s('line', { x1: SOL, x2: G - 10, y1: yy, y2: yy, class: 'grafik-izgara' }),
          s('text', { x: SOL - 6, y: yy + 4, 'text-anchor': 'end', class: 'grafik-kucuk' }, sayi(Math.round(enCok * i / 4 * 100) / 100)));
      }
      const noktalar = [];
      kovalar.forEach((k, i) => {
        const yy = k.deger / enCok * yuk, cx = SOL + adim * i + adim / 2;
        if (tur === 'line') noktalar.push([cx, UST + yuk - yy, k]);
        else svg.append(ipucu(s('rect', { x: cx - Math.min(adim * 0.32, 36), y: UST + yuk - yy, width: Math.min(adim * 0.64, 72), height: Math.max(1, yy), rx: 4, fill: renk(k.anahtar, i), class: 'grafik-cubuk' }), k),
          s('text', { x: cx, y: UST + yuk - yy - 5, 'text-anchor': 'middle', class: 'grafik-deger' }, sayi(k.deger)));
        if (kovalar.length <= 24 || i % Math.ceil(kovalar.length / 24) === 0)
          svg.append(s('text', { x: cx, y: UST + yuk + 18, 'text-anchor': 'middle', class: 'grafik-etiket' }, etiketAd(k.anahtar).slice(0, Math.max(4, Math.floor(adim / 7)))));
      });
      if (tur === 'line') {
        svg.append(s('path', { d: `M ${noktalar.map(n => `${n[0]} ${UST + yuk}`)[0]} ` + noktalar.map(n => `L ${n[0]} ${n[1]}`).join(' ') + ` L ${noktalar.at(-1)[0]} ${UST + yuk} Z`, class: 'grafik-alan' }),
          s('polyline', { points: noktalar.map(n => n.slice(0, 2).join(',')).join(' '), class: 'grafik-cizgi' }));
        noktalar.forEach(([x, y, k]) => svg.append(ipucu(s('circle', { cx: x, cy: y, r: 4.5, class: 'grafik-nokta' }), k)));
      }
    }
    this.govde.append(h('div', { class: 'grafik' }, svg),
      h('div', { class: 'soluk kucuk-yazi db-not', text: `${yAd} · ${ozellik(ayar.x)} · ${kovalar.length} kategori · çubuğa tıklayınca o kategoriye göre filtrelenir` }));
  }

  // grafikte bir cubuga tiklayinca: o degere esit filtreyi gorunume ekle
  async grafikSuz(kisa, deger) {
    const t = this.sema[kisa]?.type;
    if (!kisa || deger === null || ['date', 'created_time', 'last_edited_time', 'last_visited_time'].includes(t)) return;
    const q = klon(this.g.query2) || {};
    const operator = ['multi_select', 'person', 'relation'].includes(t) ? 'enum_contains' : t === 'checkbox' ? 'checkbox_is' : 'enum_is';
    const filtreler = (q.filter?.filters || []).filter(f => f.property !== kisa);
    filtreler.push({ property: kisa, filter: { operator: t === 'checkbox' ? 'checkbox_is' : ['select', 'status', 'multi_select'].includes(t) ? operator : 'string_is', value: { type: 'exact', value: t === 'checkbox' ? deger === 'true' : deger } } });
    await tx([op.set('collection_view', this.g.id, ['query2', 'filter'], { operator: 'and', filters: filtreler })]);
    bildir(`Filtre eklendi: ${this.sema[kisa].name}`);
    this.yenile();
  }

  // takvim
  tarihOzelligi() {
    const f = this.g.format || {};
    const anahtar = this.g.type === 'timeline' ? f.timeline_by : f.calendar_by;
    if (anahtar && this.sema[anahtar]) return anahtar;
    return Object.keys(this.sema).find(k => ['date', 'created_time', 'last_edited_time', 'last_visited_time'].includes(this.sema[k]?.type));
  }

  tarihOzelligiSec(hedef) {
    const anahtar = this.g.type === 'timeline' ? 'timeline_by' : 'calendar_by';
    const tarihler = Object.entries(this.sema).filter(([, x]) => ['date', 'created_time', 'last_edited_time', 'last_visited_time'].includes(x.type));
    menu(hedef, [...tarihler.map(([k, x]) => ({ ad: x.name, ikon: '📅', secili: k === this.tarihOzelligi(), tik: () => this.formatYaz(anahtar, k) })),
      { ayirici: true }, { ad: 'Yeni tarih özelliği', ikon: '+', tik: async () => {
        const k = kisaId();
        await tx([op.set('collection', this.blok.collection_id, ['schema', k], { name: 'Tarih', type: 'date' }), op.set('collection_view', this.g.id, ['format', anahtar], k)]);
        this.yenile();
      } }]);
  }

  takvimCiz() {
    const tk = this.tarihOzelligi();
    if (!tk) { this.govde.append(h('div', { class: 'db-bos' }, 'Takvim için bir tarih özelliği gerekli. ', h('button', { class: 'dugme kucuk', text: 'Tarih özelliği seç', onclick: e => this.tarihOzelligiSec(e.currentTarget) }))); return; }
    const yil = this.ay.getFullYear(), ay = this.ay.getMonth();
    const ust = h('div', { class: 'takvim-ust' },
      h('strong', { text: this.ay.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' }) }),
      h('span', { class: 'bosluk' }),
      h('button', { class: 'kucuk-dugme', text: '‹', onclick: () => { this.ay = new Date(yil, ay - 1, 1); this.govdeCiz(); } }),
      h('button', { class: 'kucuk-dugme', text: 'Bugün', onclick: () => { const b = new Date(); this.ay = new Date(b.getFullYear(), b.getMonth(), 1); this.govdeCiz(); } }),
      h('button', { class: 'kucuk-dugme', text: '›', onclick: () => { this.ay = new Date(yil, ay + 1, 1); this.govdeCiz(); } }));
    const izgara = h('div', { class: 'takvim' }, ...GUNLER.map(g => h('div', { class: 'takvim-gun-adi', text: g })));
    const ilk = new Date(yil, ay, 1);
    const bas = new Date(yil, ay, 1 - ((ilk.getDay() + 6) % 7));
    const bugun = tarihAnahtari(Date.now());
    const satirlar = this.duzSatirlar().map(s => {
      const [a, b] = String(s.degerler[tk] || '').split('/');
      return { s, a: a ? a.slice(0, 10) : null, b: (b || a || '').slice(0, 10) };
    }).filter(x => x.a);
    const props = this.ozellikler().filter(p => p.gorunur && p.tanim.type !== 'title' && p.kisa !== tk);
    for (let i = 0; i < 42; i++) {
      const gun = new Date(bas.getFullYear(), bas.getMonth(), bas.getDate() + i);
      const anahtar = tarihAnahtari(gun);
      const hucre = h('div', { class: 'takvim-gun' + (gun.getMonth() !== ay ? ' diger-ay' : '') + (anahtar === bugun ? ' bugun' : ''), dataset: { gun: anahtar } },
        h('div', { class: 'takvim-ust-satir' }, h('span', { class: 'gun-no', text: gun.getDate() }),
          !this.kilitli && this.sema[tk].type === 'date' ? h('button', { class: 'gun-ekle', text: '+', onclick: () => this.yeniSatir({ [tk]: anahtar }) }) : null));
      for (const x of satirlar) {
        if (x.a <= anahtar && anahtar <= x.b) {
          const kart = h('div', { class: 'takvim-kart', draggable: String(!this.kilitli && this.sema[tk].type === 'date') },
            (x.s.ikon || '') + ' ' + (x.s.baslik || 'Adsız'),
            ...props.slice(0, 2).map(p => h('div', { class: 'kart-ozellik' }, hucreIcerik(p.tanim, x.s.degerler[p.kisa], x.s))));
          kart.addEventListener('click', () => yay('satir-ac', x.s.id));
          kart.addEventListener('dragstart', e => e.dataTransfer.setData('text/x-takvim', JSON.stringify({ id: x.s.id, a: x.a, b: x.b, gun: anahtar, ham: x.s.degerler[tk] })));
          hucre.append(kart);
        }
      }
      hucre.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('text/x-takvim')) { e.preventDefault(); hucre.classList.add('uzerinde'); } });
      hucre.addEventListener('dragleave', () => hucre.classList.remove('uzerinde'));
      hucre.addEventListener('drop', e => {
        hucre.classList.remove('uzerinde');
        const v = e.dataTransfer.getData('text/x-takvim');
        if (!v) return;
        e.preventDefault();
        const d = JSON.parse(v);
        const fark = gunFarki(d.gun, anahtar);
        degerYaz(this.ctx, d.id, tk, tarihKaydir(d.ham, fark));
      });
      izgara.append(hucre);
    }
    this.govde.append(ust, izgara);
  }

  // zaman cizelgesi
  zamanCiz() {
    const tk = this.tarihOzelligi();
    if (!tk) { this.govde.append(h('div', { class: 'db-bos' }, 'Zaman çizelgesi için bir tarih özelliği gerekli. ', h('button', { class: 'dugme kucuk', text: 'Tarih özelliği seç', onclick: e => this.tarihOzelligiSec(e.currentTarget) }))); return; }
    const GUN_EN = 34, GUN_SAYI = 42;
    if (!this.zBas) { const b = new Date(); b.setDate(b.getDate() - ((b.getDay() + 6) % 7) - 7); this.zBas = new Date(b.getFullYear(), b.getMonth(), b.getDate()); }
    const bas = this.zBas;
    const gunAnahtari = i => tarihAnahtari(new Date(bas.getFullYear(), bas.getMonth(), bas.getDate() + i));
    const basAnahtar = gunAnahtari(0);
    const ust = h('div', { class: 'takvim-ust' },
      h('strong', { text: bas.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' }) }), h('span', { class: 'bosluk' }),
      h('button', { class: 'kucuk-dugme', text: '‹', onclick: () => { this.zBas = new Date(bas.getFullYear(), bas.getMonth(), bas.getDate() - 14); this.govdeCiz(); } }),
      h('button', { class: 'kucuk-dugme', text: 'Bugün', onclick: () => { this.zBas = null; this.govdeCiz(); } }),
      h('button', { class: 'kucuk-dugme', text: '›', onclick: () => { this.zBas = new Date(bas.getFullYear(), bas.getMonth(), bas.getDate() + 14); this.govdeCiz(); } }));
    const bugun = tarihAnahtari(Date.now());
    const cizelge = h('div', { class: 'zaman', style: { '--gun': GUN_EN + 'px' } });
    const baslik = h('div', { class: 'zaman-satir zaman-baslik' }, h('div', { class: 'zaman-ad' }));
    const serit0 = h('div', { class: 'zaman-serit', style: { width: GUN_EN * GUN_SAYI + 'px' } });
    for (let i = 0; i < GUN_SAYI; i++) {
      const g = new Date(bas.getFullYear(), bas.getMonth(), bas.getDate() + i);
      serit0.append(h('div', { class: 'zaman-gun' + (gunAnahtari(i) === bugun ? ' bugun' : '') + (g.getDay() % 6 === 0 ? ' haftasonu' : ''), style: { left: i * GUN_EN + 'px', width: GUN_EN + 'px' }, text: g.getDate() }));
    }
    baslik.append(serit0);
    cizelge.append(baslik);
    const salt = this.sema[tk].type !== 'date' || this.kilitli;
    const cubuklar = new Map();
    const bagli = !!this.engelleyenKisa() && this.g.format?.timeline_arrows !== false;
    for (const s of this.duzSatirlar()) {
      const [a0, b0] = String(s.degerler[tk] || '').split('/');
      const serit = h('div', { class: 'zaman-serit', style: { width: GUN_EN * GUN_SAYI + 'px' } });
      if (a0) {
        const a = gunFarki(basAnahtar, a0.slice(0, 10)), b = gunFarki(basAnahtar, (b0 || a0).slice(0, 10));
        const cubuk = h('div', { class: 'zaman-cubuk', style: { left: a * GUN_EN + 'px', width: Math.max(1, b - a + 1) * GUN_EN - 4 + 'px' } },
          h('span', { text: (s.ikon || '') + ' ' + (s.baslik || 'Adsız') }), !salt ? h('span', { class: 'cubuk-uc' }) : null);
        if (!salt) this.cubukSurukle(cubuk, s, tk, GUN_EN);
        else cubuk.addEventListener('click', () => yay('satir-ac', s.id));
        if (bagli && !salt) {
          const nokta = h('span', { class: 'bag-noktasi', title: 'Sürükleyip başka bir çubuğa bırakın: o kayıt bunu beklesin' });
          cubuk.append(nokta);
          this.bagSurukle(nokta, s, cizelge, cubuklar);
        }
        cubuklar.set(s.id, { el: cubuk, satir: s });
        serit.append(cubuk);
      } else if (!salt) {
        serit.addEventListener('click', e => {
          if (e.target !== serit) return;
          const i = Math.floor((e.clientX - serit.getBoundingClientRect().left) / GUN_EN);
          degerYaz(this.ctx, s.id, tk, gunAnahtari(i));
        });
        serit.title = 'Tarih vermek için bir güne tıklayın';
      }
      cizelge.append(h('div', { class: 'zaman-satir' },
        h('div', { class: 'zaman-ad', onclick: () => yay('satir-ac', s.id) }, (s.ikon || '📄') + ' ' + (s.baslik || 'Adsız')), serit));
    }
    if (!this.kilitli) cizelge.append(h('div', { class: 'dbt-yeni', text: '+ Yeni', onclick: () => this.yeniSatir({ [tk]: this.sema[tk].type === 'date' ? bugun : undefined }) }));
    this.govde.append(ust, cizelge);
    if (bagli) requestAnimationFrame(() => this.okCiz(cizelge, cubuklar));
  }

  cubukSurukle(cubuk, s, tk, GUN_EN) {
    cubuk.addEventListener('mousedown', e => {
      if (e.target.classList.contains('bag-noktasi')) return;
      e.preventDefault();
      const uc = e.target.classList.contains('cubuk-uc');
      const bas = e.clientX;
      const l0 = cubuk.offsetLeft, w0 = cubuk.offsetWidth;
      let hareketEtti = false;
      const hareket = ev => {
        const dx = ev.clientX - bas;
        if (Math.abs(dx) > 3) hareketEtti = true;
        if (uc) cubuk.style.width = Math.max(GUN_EN - 4, w0 + dx) + 'px';
        else cubuk.style.left = l0 + dx + 'px';
      };
      const birak = ev => {
        removeEventListener('mousemove', hareket);
        removeEventListener('mouseup', birak);
        if (!hareketEtti) { yay('satir-ac', s.id); return; }
        const fark = Math.round((ev.clientX - bas) / GUN_EN);
        if (!fark) { this.govdeCiz(); return; }
        const [a0, b0] = String(s.degerler[tk]).split('/');
        let yeni;
        if (uc) { const son = tarihAnahtari(new Date(new Date((b0 || a0).slice(0, 10) + 'T00:00').getTime() + fark * 86400000)); yeni = son < a0.slice(0, 10) ? a0 : `${a0}/${son}`; }
        else yeni = tarihKaydir(s.degerler[tk], fark);
        const bagimli = this.bagimliKaydirmaOps(s, yeni, tk);
        if (!bagimli.length) { degerYaz(this.ctx, s.id, tk, yeni); return; }
        tx([op.set('block', s.id, ['prop', tk], yeni), ...bagimli]).then(() => this.yenile());
        bildir(`${bagimli.length} bağımlı kayıt da ileri kaydırıldı`);
      };
      addEventListener('mousemove', hareket);
      addEventListener('mouseup', birak);
    });
  }

  // paneller
  filtrePaneli(hedef, yeniOzellik) {
    const q = this.g.query2 || {};
    const filtre = klon(q.filter) || { operator: 'and', filters: [] };
    filtre.filters = (filtre.filters || []).filter(f => f.property);
    if (yeniOzellik) filtre.filters.push(varsayilanKural(yeniOzellik, this.sema[yeniOzellik]));
    const kap = h('div', { class: 'filtre-paneli' });
    let zaman;
    const kaydet = (hemen) => {
      clearTimeout(zaman);
      const is = () => { this.g.query2 = { ...this.g.query2, filter: filtre }; tx([op.set('collection_view', this.g.id, ['query2', 'filter'], filtre)]).then(() => this.yenileSessiz()); };
      if (hemen) is(); else zaman = setTimeout(is, 350);
    };
    const ciz = () => {
      kap.innerHTML = '';
      if (!filtre.filters.length) kap.append(h('div', { class: 'soluk', text: 'Filtre yok. Aşağıdan ekleyin.' }));
      filtre.filters.forEach((f, i) => {
        const tanim = this.sema[f.property] || { type: 'text' };
        const ozSec = h('select', { class: 'giris kucuk' }, ...Object.entries(this.sema).map(([k, x]) => h('option', { value: k, text: x.name, selected: k === f.property })));
        ozSec.addEventListener('change', () => { filtre.filters[i] = varsayilanKural(ozSec.value, this.sema[ozSec.value]); kaydet(true); ciz(); });
        const ops = operatorler(tanim.type);
        const opSec = h('select', { class: 'giris kucuk' }, ...ops.map(([k, ad]) => h('option', { value: k, text: ad, selected: k === f.filter.operator })));
        opSec.addEventListener('change', () => {
          const eskiAralik = f.filter.operator === 'date_is_within';
          f.filter.operator = opSec.value;
          if (opSec.value === 'date_is_within') f.filter.value = { type: 'relative', value: 'the_past_week' };
          else if (eskiAralik) f.filter.value = { type: 'relative', value: 'today' };
          kaydet(true); ciz();
        });
        let deger = null;
        const degerYok = ['is_empty', 'is_not_empty'].includes(f.filter.operator) || tanim.type === 'checkbox';
        if (!degerYok) {
          if (SECIMLI.has(tanim.type) || tanim.type === 'verification') {
            deger = h('select', { class: 'giris kucuk' }, h('option', { value: '', text: 'Seçin...' }), ...(tanim.type === 'verification' ? DOGRULAMA_SECENEK : tanim.options || []).map(o => h('option', { value: o.id, text: o.value, selected: o.id === f.filter.value?.value })));
            deger.addEventListener('change', () => { f.filter.value = { type: 'exact', value: deger.value }; kaydet(true); });
          } else if (TARIH_TIPLERI.has(tanim.type)) {
            deger = this.tarihFiltreDegeri(f, kaydet, ciz);
          } else {
            const tip = ['number', 'rollup'].includes(tanim.type) ? 'number' : 'text';
            deger = h('input', { class: 'giris kucuk', type: tip, value: f.filter.value?.value ?? '', placeholder: 'Değer' });
            deger.addEventListener('input', () => { f.filter.value = { type: 'exact', value: tip === 'number' ? (deger.value === '' ? '' : Number(deger.value)) : deger.value }; kaydet(false); });
          }
        }
        kap.append(h('div', { class: 'filtre-satir' },
          h('span', { class: 'filtre-bag', text: i === 0 ? 'Nerede' : (filtre.operator === 'and' ? 've' : 'veya') }),
          ozSec, opSec, deger || h('span'),
          h('button', { class: 'kucuk-dugme', text: '✕', onclick: () => { filtre.filters.splice(i, 1); kaydet(true); ciz(); } })));
      });
      const alt = h('div', { class: 'satir' },
        h('button', { class: 'kucuk-dugme', text: '+ Filtre ekle', onclick: () => { const k = Object.keys(this.sema)[0]; filtre.filters.push(varsayilanKural(k, this.sema[k])); kaydet(true); ciz(); } }));
      if (filtre.filters.length > 1) {
        const bag = h('select', { class: 'giris kucuk' }, h('option', { value: 'and', text: 'Hepsi (ve)', selected: filtre.operator === 'and' }), h('option', { value: 'or', text: 'Herhangi biri (veya)', selected: filtre.operator === 'or' }));
        bag.addEventListener('change', () => { filtre.operator = bag.value; kaydet(true); ciz(); });
        alt.append(bag);
      }
      kap.append(alt);
    };
    ciz();
    popover(hedef, kap, { genislik: 560, kapaninca: () => { clearTimeout(zaman); this.yenile(); } });
  }

  // Tarih filtresinin deger alani: goreli secim (Bugun, Bir hafta once...) ya da tam tarih.
  tarihFiltreDegeri(f, kaydet, ciz) {
    const v = f.filter.value || {};
    if (f.filter.operator === 'date_is_within') {
      const sec = h('select', { class: 'giris kucuk' }, ...GORELI_ARALIK.map(([k, ad]) => h('option', { value: k, text: ad, selected: k === v.value })));
      sec.addEventListener('change', () => { f.filter.value = { type: 'relative', value: sec.value }; kaydet(true); });
      if (!GORELI_ARALIK.some(([k]) => k === v.value)) f.filter.value = { type: 'relative', value: sec.value };
      return sec;
    }
    const goreli = v.type === 'relative' ? v.value : 'exact';
    const sec = h('select', { class: 'giris kucuk' }, ...GORELI_TARIH.map(([k, ad]) => h('option', { value: k, text: ad, selected: k === goreli })));
    sec.addEventListener('change', () => {
      f.filter.value = sec.value === 'exact' ? { type: 'exact', value: tarihAnahtari(Date.now()) } : { type: 'relative', value: sec.value };
      kaydet(true); ciz();
    });
    if (goreli !== 'exact') return sec;
    const giris = h('input', { class: 'giris kucuk', type: 'date', value: String(v.value ?? '').slice(0, 10) });
    giris.addEventListener('input', () => { f.filter.value = { type: 'exact', value: giris.value }; kaydet(false); });
    return h('span', { class: 'filtre-tarih' }, sec, giris);
  }

  async yenileSessiz() {
    try {
      this.v = await istek(`/collection/${this.blok.collection_id}/view/${this.g.id}`);
      this.sema = this.v.koleksiyon.schema;
      this.govdeCiz();
    } catch { /* sessiz */ }
  }

  siralaPaneli(hedef) {
    const sira = klon(this.g.query2?.sort) || [];
    const kap = h('div', { class: 'filtre-paneli' });
    const kaydet = () => { this.g.query2 = { ...this.g.query2, sort: sira }; tx([op.set('collection_view', this.g.id, ['query2', 'sort'], sira)]).then(() => this.yenileSessiz()); };
    const ciz = () => {
      kap.innerHTML = '';
      if (!sira.length) kap.append(h('div', { class: 'soluk', text: 'Sıralama yok.' }));
      sira.forEach((s, i) => {
        const oz = h('select', { class: 'giris kucuk' }, ...Object.entries(this.sema).map(([k, x]) => h('option', { value: k, text: x.name, selected: k === s.property })));
        oz.addEventListener('change', () => { s.property = oz.value; kaydet(); });
        const yon = h('select', { class: 'giris kucuk' }, h('option', { value: 'ascending', text: 'Artan', selected: s.direction !== 'descending' }), h('option', { value: 'descending', text: 'Azalan', selected: s.direction === 'descending' }));
        yon.addEventListener('change', () => { s.direction = yon.value; kaydet(); });
        kap.append(h('div', { class: 'filtre-satir' }, oz, yon, h('button', { class: 'kucuk-dugme', text: '✕', onclick: () => { sira.splice(i, 1); kaydet(); ciz(); } })));
      });
      kap.append(h('button', { class: 'kucuk-dugme', text: '+ Sıralama ekle', onclick: () => { sira.push({ property: Object.keys(this.sema)[0], direction: 'ascending' }); kaydet(); ciz(); } }));
    };
    ciz();
    popover(hedef, kap, { genislik: 380, kapaninca: () => this.yenile() });
  }

  gruplaMenusu(hedef) {
    const gk = this.g.query2?.group_by?.property;
    const uygun = Object.entries(this.sema).filter(([, x]) => ['select', 'status', 'multi_select', 'checkbox', 'person', 'text', 'number', 'url'].includes(x.type));
    menu(hedef, [
      { baslik: 'Gruplama özelliği' },
      ...uygun.map(([k, x]) => ({ ad: x.name, ikon: TIP[x.type]?.ikon, secili: k === gk, tik: () => this.query2Yaz('group_by', { property: k }) })),
      ...(this.g.type !== 'board' ? [{ ayirici: true }, { ad: 'Gruplama yok', ikon: '✕', secili: !gk, tik: () => this.query2Yaz('group_by', null) }] : []),
      ...(gk && ['table', 'board'].includes(this.g.type) ? [{ ayirici: true }, {
        ad: 'Alt gruplama', ikon: '⤷', aciklama: this.sema[this.altGrupOzelligi()]?.name || 'Yok',
        alt: [...uygun.filter(([k]) => k !== gk).map(([k, x]) => ({ ad: x.name, ikon: TIP[x.type]?.ikon, secili: k === this.altGrupOzelligi(), tik: () => this.query2Yaz('sub_group_by', { property: k }) })),
          { ayirici: true }, { ad: 'Alt gruplama yok', ikon: '✕', secili: !this.altGrupOzelligi(), tik: () => this.query2Yaz('sub_group_by', null) }],
      }] : []),
    ]);
  }

  ozelliklerPaneli(hedef) {
    const kap = h('div', { class: 'ozellik-paneli' });
    let liste = this.ozellikler();
    let suruklenen = null;
    const ciz = () => {
      kap.innerHTML = '';
      liste.forEach((p, i) => {
        const goz = h('button', { class: 'kucuk-dugme', text: p.gorunur ? '👁' : '—', disabled: p.tanim.type === 'title', onclick: () => { liste[i] = { ...p, gorunur: !p.gorunur }; this.ozellikListesiYaz(liste); ciz(); } });
        const satir = h('div', { class: 'ozellik-satir', draggable: 'true' }, h('span', { class: 'tutamak', text: '⋮⋮' }),
          h('span', { class: 'tip-ikon', text: TIP[p.tanim.type]?.ikon }), h('span', { class: 'menu-ad', text: p.tanim.name }), goz);
        satir.addEventListener('dragstart', () => { suruklenen = i; });
        satir.addEventListener('dragover', e => e.preventDefault());
        satir.addEventListener('drop', e => {
          e.preventDefault();
          if (suruklenen === null || suruklenen === i) return;
          const [x] = liste.splice(suruklenen, 1);
          liste.splice(i, 0, x);
          suruklenen = null;
          this.ozellikListesiYaz(liste);
          ciz();
        });
        kap.append(satir);
      });
      kap.append(h('div', { class: 'satir' },
        h('button', { class: 'kucuk-dugme', text: 'Hepsini göster', onclick: () => { liste = liste.map(p => ({ ...p, gorunur: true })); this.ozellikListesiYaz(liste); ciz(); } }),
        h('button', { class: 'kucuk-dugme', text: 'Hepsini gizle', onclick: () => { liste = liste.map(p => ({ ...p, gorunur: p.tanim.type === 'title' })); this.ozellikListesiYaz(liste); ciz(); } }),
        h('button', { class: 'kucuk-dugme', text: '+ Yeni özellik', onclick: e => ozellikEkle(this.ctx, e.currentTarget, { gorunum: this.g }) })));
    };
    ciz();
    popover(hedef, kap, { genislik: 300 });
  }

  // otomasyonlar
  // Sunucuda calisir (app/otomasyon.py): hangi istemci degistirirse degistirsin tetiklenir.
  async otomasyonlar() {
    const kid = this.blok.collection_id;
    const sema = this.sema;
    const liste = JSON.parse(JSON.stringify(this.v.koleksiyon.format?.otomasyonlar || []));
    const yazilabilir = Object.entries(sema).filter(([, t]) => !SALT_OKUNUR.has(t.type) && !['relation', 'file', 'place', 'person'].includes(t.type));
    const kollar = await istek('/koleksiyonlar').catch(() => []);
    const sec = (secenekler, deger, f) => { const s = h('select', { class: 'giris kucuk' }, ...secenekler.map(([v, ad]) => h('option', { value: v, text: ad, selected: String(v) === String(deger ?? '') }))); s.addEventListener('change', () => f(s.value)); return s; };
    const gir = (deger, ph, f) => { const g = h('input', { class: 'giris kucuk', value: deger ?? '', placeholder: ph }); g.addEventListener('input', () => f(g.value)); return g; };
    const EYLEM = { guncelle: 'Bu kaydın özelliğini değiştir', satir: 'Başka veritabanına kayıt ekle', bildir: 'Gelen kutusuna bildirim gönder' };
    const kap = h('div', { class: 'otomasyon-liste' });
    const ciz = () => {
      kap.innerHTML = '';
      if (!liste.length) kap.append(h('div', { class: 'soluk panel-bos', text: 'Henüz otomasyon yok. Örnek: "Durum = Bitti olunca Tamamlanma tarihini bugüne ayarla".' }));
      liste.forEach((o, i) => {
        const t = o.tetik || (o.tetik = { tur: 'eklendi' });
        o.eylemler = o.eylemler || [];
        const tetik = [sec([['eklendi', 'Yeni kayıt eklenince'], ['degisti', 'Bir özellik değişince']], t.tur, v => { t.tur = v; if (v === 'degisti' && !t.ozellik) t.ozellik = yazilabilir[0]?.[0]; ciz(); })];
        if (t.tur === 'degisti') {
          tetik.push(sec(yazilabilir.map(([k, x]) => [k, x.name]), t.ozellik, v => { t.ozellik = v; t.deger = ''; ciz(); }));
          const tt = sema[t.ozellik];
          if (tt && SECIMLI.has(tt.type)) tetik.push(sec([['', 'herhangi bir değere'], ...(tt.options || []).map(x => [x.id, '= ' + x.value])], t.deger, v => { t.deger = v; }));
          else if (tt?.type === 'checkbox') tetik.push(sec([['', 'herhangi'], ['true', 'isaretlenince'], ['false', 'işaret kalkınca']], t.deger, v => { t.deger = v; }));
        }
        const eylemler = o.eylemler.map((e, j) => {
          let alan = [];
          if (e.tip === 'guncelle') {
            const tip = sema[e.ozellik]?.type || 'text';
            const islemler = (BUTON_ISLEMLERI[tip] || [['ayarla', 'Şu metne ayarla'], ['temizle', 'Temizle']]).filter(([x]) => x !== 'ben');
            const anahtar = tip === 'checkbox' && e.islem === 'ayarla' ? 'ayarla:' + !!e.deger : e.islem;
            alan = [sec(yazilabilir.map(([k, x]) => [k, x.name]), e.ozellik, v => { e.ozellik = v; e.islem = ilkIslem(sema[v]?.type); e.deger = sema[v]?.type === 'checkbox' ? true : ''; ciz(); }),
              sec(islemler, anahtar, v => { const [is, dg] = v.split(':'); e.islem = is; if (dg !== undefined) e.deger = dg === 'true'; ciz(); })];
            if ((e.islem === 'ayarla' || e.islem === 'ekle') && SECIMLI.has(tip)) alan.push(sec([['', 'Seçin...'], ...(sema[e.ozellik].options || []).map(x => [x.id, x.value])], e.deger, v => { e.deger = v; }));
            else if (e.islem === 'ayarla' && tip !== 'checkbox') alan.push(gir(e.deger, tip === 'number' ? 'Sayı' : 'Metin ({{bugun}}, {{kayit}})', v => { e.deger = tip === 'number' ? Number(v) : v; }));
          } else if (e.tip === 'satir') {
            alan = [sec([['', 'Veritabanı seçin...'], ...kollar.map(x => [x.id, (x.icon || '🗃') + ' ' + (x.name || 'Adsız')])], e.kid, v => { e.kid = v; }),
              gir(e.baslik, 'Başlık ({{kayit}}, {{bugun}})', v => { e.baslik = v; })];
          } else alan = [gir(e.metin, 'Bildirim metni ({{kayit}})', v => { e.metin = v; })];
          return h('div', { class: 'otomasyon-eylem' }, h('span', { class: 'soluk kucuk-yazi', text: `${j + 1}. ${EYLEM[e.tip]}` }), ...alan,
            h('button', { class: 'kucuk-dugme', text: '✕', onclick: () => { o.eylemler.splice(j, 1); ciz(); } }));
        });
        const acik = h('input', { type: 'checkbox', checked: o.acik !== false, onchange: e => { o.acik = e.target.checked; } });
        kap.append(h('div', { class: 'otomasyon-kart' + (o.acik === false ? ' kapali' : '') },
          h('div', { class: 'satir' }, h('span', { class: 'otomasyon-simsek', text: '⚡' }), gir(o.ad, 'Otomasyon adı', v => { o.ad = v; }), h('span', { class: 'bosluk' }),
            h('label', { class: 'kucuk-yazi' }, acik, ' acik'), h('button', { class: 'kucuk-dugme', text: '🗑', title: 'Sil', onclick: () => { liste.splice(i, 1); ciz(); } })),
          h('div', { class: 'otomasyon-satir' }, h('b', { text: 'Ne zaman' }), ...tetik),
          h('div', { class: 'otomasyon-satir dikey' }, h('b', { text: 'Ne yapılsın' }), ...eylemler,
            h('button', { class: 'dugme kucuk', text: '+ Eylem', onclick: ev => menu(ev.currentTarget, Object.entries(EYLEM).map(([tip, ad]) => ({ ad, tik: () => {
              const yeni = { tip };
              if (tip === 'guncelle' && yazilabilir[0]) { const ilk = yazilabilir.find(([, x]) => x.type !== 'title') || yazilabilir[0]; yeni.ozellik = ilk[0]; yeni.islem = ilkIslem(ilk[1].type); yeni.deger = ilk[1].type === 'checkbox' ? true : ''; }
              o.eylemler.push(yeni); ciz();
            } }))) }))));
      });
    };
    const m = modal(h('div', { class: 'otomasyon-kap' },
      h('h2', { text: '⚡ Otomasyonlar · ' + (this.v.koleksiyon.name || 'Veritabanı') }),
      h('div', { class: 'soluk kucuk-yazi', text: 'Bir kayıt eklenince ya da bir özellik değişince sırayla çalışır. Sunucuda çalıştığı için ortak çalışmada başkasının değişikliği de tetikler.' }),
      kap,
      h('div', { class: 'satir' },
        h('button', { class: 'dugme kucuk', text: '+ Yeni otomasyon', onclick: () => { liste.push({ id: kisaId(), ad: 'Yeni otomasyon', acik: true, tetik: { tur: 'eklendi' }, eylemler: [{ tip: 'bildir', metin: 'Yeni kayıt: {{kayit}}' }] }); ciz(); } }),
        h('span', { class: 'bosluk' }),
        h('button', { class: 'dugme mavi', text: 'Kaydet', onclick: async () => {
          await tx([op.set('collection', kid, ['format', 'otomasyonlar'], liste)]);
          this.v.koleksiyon.format = { ...(this.v.koleksiyon.format || {}), otomasyonlar: liste };
          bildir(`${liste.filter(x => x.acik !== false).length} otomasyon aktif`);
          m.kapat();
        } }))), { genislik: 760 });
    ciz();
  }

  dbMenusu(hedef) {
    const ogeler = [
      { ad: 'Görünümü yeniden adlandır', ikon: '✎', tik: () => this.gorunumYenidenAdlandir(this.g) },
      { ad: 'CSV olarak dışa aktar', ikon: '⬇', tik: () => indir(`/api/disa-aktar/collection/${this.blok.collection_id}.csv`) },
      { ad: 'Otomasyonlar' + ((this.v.koleksiyon.format?.otomasyonlar || []).length ? ` (${this.v.koleksiyon.format.otomasyonlar.length})` : ''), ikon: '⚡', tik: () => this.otomasyonlar() },
    ];
    if (this.g.type === 'gallery') {
      ogeler.push({ ad: 'Kapak boyutu', ikon: '▦', alt: [['small', 'Küçük'], ['medium', 'Orta'], ['large', 'Büyük']].map(([k, ad]) => ({ ad, secili: (this.g.format?.gallery_cover_size || 'medium') === k, tik: () => this.formatYaz('gallery_cover_size', k) })) });
    }
    if (['table', 'list', 'board', 'gallery', 'timeline'].includes(this.g.type)) {
      const ak = !!this.altOgeKisa();
      ogeler.push({ ad: 'Alt öğeler', ikon: '⤷', aciklama: !ak ? 'Kapalı' : this.altOgelerAcik() ? 'İç içe' : 'Düz liste', alt: [
        { ad: 'İç içe göster', secili: ak && this.altOgelerAcik(), tik: () => this.altOgeleriAc() },
        { ad: 'Düz liste', secili: ak && !this.altOgelerAcik(), pasif: !ak, tik: () => this.formatYaz('subitem_display_mode', 'flat') },
        { ayirici: true },
        { ad: 'Alt öğeleri kapat', ikon: '✕', pasif: !ak, tik: () => this.altOgeleriKapat() },
      ] });
    }
    if (this.g.type === 'timeline') {
      const acik = !!this.engelleyenKisa() && this.g.format?.timeline_arrows !== false;
      ogeler.push({ ad: 'Bağımlılık okları', ikon: '➝', secili: acik, aciklama: this.engelleyenKisa() ? 'Engelleyen → Engellediği' : 'Engelleyen ilişkisini kurar',
        tik: () => acik ? this.formatYaz('timeline_arrows', false) : this.bagimliliklariAc() });
    }
    if (this.g.type === 'table') {
      ogeler.push({ ad: 'Tüm sütunlarda metni kaydır', ikon: '↵', secili: !!this.g.format?.table_wrap, tik: () => this.formatYaz('table_wrap', !this.g.format?.table_wrap) });
      if (this.donukSayisi()) ogeler.push({ ad: 'Sütunları çöz', ikon: '❄', tik: () => this.formatYaz('table_frozen', 0) });
    }
    if (!this.tamSayfa) ogeler.push({ ad: 'Tam sayfa aç', ikon: '⤢', tik: () => yay('git', this.blokId) });
    ogeler.push({ ayirici: true }, { ad: `${this.v.toplam} kayıt · ${Object.keys(this.sema).length} özellik`, ikon: 'ℹ', pasif: true });
    menu(hedef, ogeler);
  }

  gorunumMenusu(g, hedef) {
    const ogeler = [
      { ad: 'Yeniden adlandır', ikon: '✎', tik: () => this.gorunumYenidenAdlandir(g) },
      { ad: 'Tipi değiştir', ikon: '↻', alt: GORUNUMLER.map(([t, ad, ikon]) => ({ ad, ikon, secili: g.type === t, tik: async () => { await tx([op.set('collection_view', g.id, ['type'], t)]); this.yukle(g.id); } })) },
      { ad: 'Çoğalt', ikon: '⧉', tik: () => this.gorunumEkleTip(g.type, g.name + ' kopya', g.id) },
    ];
    if (this.v.gorunumler.length > 1) {
      ogeler.push({ ayirici: true }, { ad: 'Görünümü sil', ikon: '🗑', tehlike: true, tik: async () => {
        await tx([op.set('collection_view', g.id, ['alive'], 0), op.listRemove('block', this.blokId, ['view_ids'], g.id)]);
        this.blok.view_ids = this.blok.view_ids.filter(x => x !== g.id);
        this.yukle(this.blok.view_ids[0]);
      } });
    }
    menu(hedef, ogeler);
  }

  async gorunumYenidenAdlandir(g) {
    const ad = await sor('Görünüm adı', g.name || '');
    if (!ad || !ad.trim()) return;
    await tx([op.set('collection_view', g.id, ['name'], ad.trim())]);
    this.yenile();
  }

  gorunumEkle(hedef) {
    menu(hedef, GORUNUMLER.map(([t, ad, ikon]) => ({ ad, ikon, tik: () => this.gorunumEkleTip(t, ad) })));
  }

  async gorunumEkleTip(tip, ad, kaynakId) {
    const gid = yeniId();
    let query2 = {}, format = {};
    if (kaynakId === this.g.id) { query2 = klon(this.g.query2) || {}; format = klon(this.g.format) || {}; }
    if (tip === 'board' && !query2.group_by) {
      const k = Object.keys(this.sema).find(x => ['status', 'select'].includes(this.sema[x].type));
      if (k) query2.group_by = { property: k };
    }
    const tarih = Object.keys(this.sema).find(x => this.sema[x].type === 'date');
    if (tip === 'calendar' && tarih) format.calendar_by = tarih;
    if (tip === 'timeline' && tarih) format.timeline_by = tarih;
    if (tip === 'dashboard' && !format.dashboard) format.dashboard = { moduller: ['sayi', 'ilerleme', 'grafik', 'liste'].map(t => this.varsayilanModul(t)) };
    if (tip === 'map' && !format.map_by) format.map_by = Object.keys(this.sema).find(k => this.sema[k].type === 'place');
    if (tip === 'chart' && !format.chart) {
      const x = Object.keys(this.sema).find(k => ['status', 'select', 'multi_select'].includes(this.sema[k].type)) || tarih || Object.keys(this.sema)[0];
      format.chart = { type: 'bar', x, y: 'count' };
    }
    await tx([
      op.set('collection_view', gid, [], { type: tip, name: ad, query2, format, parent_id: this.blokId, parent_table: 'block' }),
      op.listAfter('block', this.blokId, ['view_ids'], gid, this.g.id),
    ]);
    const ids = this.blok.view_ids;
    ids.splice(ids.indexOf(this.g.id) + 1, 0, gid);
    this.yukle(gid);
  }
}

// yardimcilar

const HESAPLAR = [['none', 'Yok'], ['count', 'Tümünü say'], ['count_values', 'Değerleri say'], ['unique', 'Benzersiz'],
  ['empty', 'Boş'], ['not_empty', 'Dolu'], ['percent_empty', 'Boş yüzdesi'], ['sum', 'Toplam'], ['average', 'Ortalama'],
  ['min', 'En küçük'], ['max', 'En büyük'], ['range', 'Aralık'], ['checked', 'İşaretli'], ['percent_checked', 'İşaretli yüzdesi']];

function uygunHesap(k, tip) {
  if (['sum', 'average', 'min', 'max', 'range'].includes(k)) return ['number', 'formula', 'rollup'].includes(tip);
  if (['checked', 'percent_checked'].includes(k)) return tip === 'checkbox';
  return true;
}

function hesapla(fn, degerler, tanim) {
  const bosMu = v => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
  const sayilar = degerler.map(Number).filter((n, i) => !bosMu(degerler[i]) && !Number.isNaN(n));
  const n = degerler.length;
  const sayiBicim = x => sayiYaz(+x.toFixed(2), tanim.number_format);
  switch (fn) {
    case 'none': return null;
    case 'count': return 'Say ' + n;
    case 'count_values': return 'Değer ' + degerler.filter(v => !bosMu(v)).length;
    case 'unique': return 'Benzersiz ' + new Set(degerler.filter(v => !bosMu(v)).map(v => JSON.stringify(v))).size;
    case 'empty': return 'Boş ' + degerler.filter(bosMu).length;
    case 'not_empty': return 'Dolu ' + degerler.filter(v => !bosMu(v)).length;
    case 'percent_empty': return 'Boş ' + (n ? Math.round(100 * degerler.filter(bosMu).length / n) : 0) + '%';
    case 'sum': return 'Toplam ' + sayiBicim(sayilar.reduce((a, b) => a + b, 0));
    case 'average': return sayilar.length ? 'Ort ' + sayiBicim(sayilar.reduce((a, b) => a + b, 0) / sayilar.length) : 'Ort —';
    case 'min': return sayilar.length ? 'Min ' + sayiBicim(Math.min(...sayilar)) : 'Min —';
    case 'max': return sayilar.length ? 'Maks ' + sayiBicim(Math.max(...sayilar)) : 'Maks —';
    case 'range': return sayilar.length ? 'Aralık ' + sayiBicim(Math.max(...sayilar) - Math.min(...sayilar)) : 'Aralık —';
    case 'checked': return 'İşaretli ' + degerler.filter(Boolean).length;
    case 'percent_checked': return 'İşaretli ' + (n ? Math.round(100 * degerler.filter(Boolean).length / n) : 0) + '%';
  }
  return null;
}

const METIN_OP = [['string_contains', 'içeriyor'], ['string_does_not_contain', 'içermiyor'], ['string_is', 'eşittir'], ['string_is_not', 'eşit değil'], ['string_starts_with', 'ile başlar'], ['string_ends_with', 'ile biter'], ['is_empty', 'boş'], ['is_not_empty', 'boş değil']];
const SAYI_OP = [['number_equals', '='], ['number_does_not_equal', '≠'], ['number_greater_than', '>'], ['number_less_than', '<'], ['number_greater_than_or_equal_to', '≥'], ['number_less_than_or_equal_to', '≤'], ['is_empty', 'boş'], ['is_not_empty', 'boş değil']];
const SECIM_OP = [['enum_is', 'eşittir'], ['enum_is_not', 'eşit değil'], ['is_empty', 'boş'], ['is_not_empty', 'boş değil']];
const COKLU_OP = [['enum_contains', 'içeriyor'], ['enum_does_not_contain', 'içermiyor'], ['is_empty', 'boş'], ['is_not_empty', 'boş değil']];
const TARIH_OP = [['date_is', 'tarihinde'], ['date_is_before', 'öncesinde'], ['date_is_after', 'sonrasında'], ['date_is_on_or_before', 'tarihinde ya da öncesinde'], ['date_is_on_or_after', 'tarihinde ya da sonrasında'], ['date_is_within', 'aralığında'], ['is_empty', 'boş'], ['is_not_empty', 'boş değil']];
// goreli tarih degerleri (filtre degeri {type: 'relative', value})
const TARIH_TIPLERI = new Set(['date', 'created_time', 'last_edited_time', 'last_visited_time']);
const GORELI_TARIH = [['exact', 'Tam tarih'], ['today', 'Bugün'], ['tomorrow', 'Yarın'], ['yesterday', 'Dün'], ['one_week_ago', 'Bir hafta önce'], ['one_week_from_now', 'Bir hafta sonra'], ['one_month_ago', 'Bir ay önce'], ['one_month_from_now', 'Bir ay sonra']];
const GORELI_ARALIK = [['the_past_week', 'Geçen hafta'], ['the_past_month', 'Geçen ay'], ['the_past_year', 'Geçen yıl'], ['this_week', 'Bu hafta'], ['the_next_week', 'Gelecek hafta'], ['the_next_month', 'Gelecek ay'], ['the_next_year', 'Gelecek yıl']];
const ONAY_OP = [['checkbox_is', 'işaretli'], ['checkbox_is_not', 'işaretsiz']];
const DOGRULAMA_OP = [['verification_is', 'durumu'], ['verification_is_not', 'durumu değil']];

function operatorler(tip) {
  if (['number', 'rollup'].includes(tip)) return SAYI_OP;
  if (['select', 'status'].includes(tip)) return SECIM_OP;
  if (['multi_select', 'person', 'relation'].includes(tip)) return COKLU_OP;
  if (['date', 'created_time', 'last_edited_time', 'last_visited_time'].includes(tip)) return TARIH_OP;
  if (tip === 'checkbox') return ONAY_OP;
  if (tip === 'verification') return DOGRULAMA_OP;
  return METIN_OP;
}

function varsayilanKural(kisa, tanim) {
  const ilk = operatorler(tanim?.type)[0][0];
  if (TARIH_TIPLERI.has(tanim?.type)) return { property: kisa, filter: { operator: ilk, value: { type: 'relative', value: 'today' } } };
  return { property: kisa, filter: { operator: ilk, value: { type: 'exact', value: tanim?.type === 'checkbox' ? true : tanim?.type === 'verification' ? 'verified' : '' } } };
}

function gunFarki(a, b) {
  return Math.round((new Date(b.slice(0, 10) + 'T00:00') - new Date(a.slice(0, 10) + 'T00:00')) / 86400000);
}

function tarihKaydir(ham, fark) {
  const kaydir = x => {
    const saat = x.length > 10 ? x.slice(10) : '';
    return tarihAnahtari(new Date(x.slice(0, 10) + 'T00:00').getTime() + fark * 86400000) + saat;
  };
  return String(ham).split('/').map(kaydir).join('/');
}

// gosterge paneli yardimcilari
const HESAP_ADI = { count: 'Kayıt sayısı', sum: 'Toplam', average: 'Ortalama', min: 'En az', max: 'En çok', not_empty: 'Dolu', empty: 'Boş', percent_not_empty: 'Dolu %', checked: 'İşaretli', percent_checked: 'İşaretli %', unique: 'Farklı değer' };

function miniGrafik(veri, ayar, tanim) {
  const kovalar = (veri.kovalar || []).slice(0, 12);
  if (!ayar.x || !tanim) return h('div', { class: 'soluk kucuk-yazi', text: 'Gruplama özelliği seçin (⋯)' });
  if (!kovalar.length) return h('div', { class: 'soluk kucuk-yazi', text: 'Veri yok' });
  const PALET = ['blue', 'green', 'orange', 'purple', 'pink', 'yellow', 'red', 'brown', 'gray'];
  const ad = a => {
    if (a === null || a === undefined) return 'Boş';
    const o = secenekBul(tanim, a);
    if (o) return o.value;
    if (tanim.type === 'checkbox') return a === 'true' ? 'İşaretli' : 'İşaretsiz';
    return String(a);
  };
  const renk = (a, i) => { const o = secenekBul(tanim, a); return `var(--t-${o?.color && o.color !== 'default' ? o.color : PALET[i % PALET.length]})`; };
  const fmt = v => Number(v).toLocaleString('tr-TR', { maximumFractionDigits: 2 });
  if ((ayar.type || 'bar') === 'donut') {
    const toplam = kovalar.reduce((t, k) => t + k.deger, 0) || 1;
    let aci = 0;
    const duraklar = kovalar.map((k, i) => { const bas = aci; aci += k.deger / toplam * 360; return `${renk(k.anahtar, i)} ${bas}deg ${aci}deg`; }).join(', ');
    return h('div', { class: 'mini-halka-kap' },
      h('div', { class: 'mini-halka', style: { background: `conic-gradient(${duraklar})` } }, h('span', { text: fmt(toplam) })),
      h('div', { class: 'mini-lejant' }, ...kovalar.map((k, i) => h('div', { class: 'mini-lejant-oge' }, h('i', { style: { background: renk(k.anahtar, i) } }), h('span', { text: `${ad(k.anahtar)} · ${fmt(k.deger)}` })))));
  }
  const enCok = Math.max(...kovalar.map(k => k.deger)) || 1;
  return h('div', { class: 'mini-cubuklar' }, ...kovalar.map((k, i) => h('div', { class: 'mini-cubuk-satir', title: `${ad(k.anahtar)}: ${fmt(k.deger)}` },
    h('span', { class: 'mini-ad', text: ad(k.anahtar) }),
    h('span', { class: 'mini-iz' }, h('span', { class: 'mini-dolgu', style: { width: Math.max(2, k.deger / enCok * 100) + '%', background: renk(k.anahtar, i) } })),
    h('span', { class: 'mini-sayi', text: fmt(k.deger) }))));
}
