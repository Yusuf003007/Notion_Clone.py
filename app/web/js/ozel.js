// Ek ekranlar:
//  - Ana sayfa: selam, son ziyaret edilenler, yaklasanlar, bekleyen gorevler
//  - Takvim: tum veritabanlarindaki tarihlerin aylik gorunumu
//  - Toplanti notlari: "Toplanti notlari" veritabani + sablonlu yeni not; toplanti algilama bandi
//  - Yardim dugmesi (sag alt), kenar cubugunu ozellestir
import { B, durum, istek, tx, op, yeniId, kisaId, yay, simdi } from './api.js';
import { h, menu, modal, bildir, zamanFark } from './ui.js';
import { blokOlusturOps } from './editor.js';
import { IKON } from './ikonlar.js';

const AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const GUNLER = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const ikon = (ad, sinif = 'oz-ikon') => h('span', { class: sinif, html: IKON[ad] || '' });
const anahtar = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const gunAdi = (iso) => {
  const d = new Date(iso + 'T00:00:00');
  const bugun = new Date(); bugun.setHours(0, 0, 0, 0);
  const fark = Math.round((d - bugun) / 86400000);
  if (fark === 0) return 'Bugün';
  if (fark === 1) return 'Yarın';
  if (fark === -1) return 'Dün';
  return `${GUNLER[(d.getDay() + 6) % 7]} ${d.getDate()} ${AYLAR[d.getMonth()].slice(0, 3)}`;
};

// Ana sayfa
export async function anaSayfaCiz(kap) {
  kap.innerHTML = '';
  const saat = new Date().getHours();
  const selam = saat < 5 ? 'İyi geceler' : saat < 12 ? 'Günaydın' : saat < 18 ? 'İyi günler' : saat < 22 ? 'İyi akşamlar' : 'İyi geceler';
  const ad = localStorage.getItem('kullanici-adi') || '';
  const govde = h('div', { class: 'ana-sayfa' }, h('h1', { class: 'ana-selam', text: selam + (ad && ad !== 'Ben' ? ', ' + ad : '') }));
  kap.append(govde);
  let d;
  try { d = await istek('/ana-sayfa'); } catch (e) { govde.append(h('p', { class: 'soluk', text: e.message })); return; }

  const bolum = (ikonAd, baslik, ...icerik) => h('section', { class: 'ana-bolum' },
    h('div', { class: 'ana-bolum-baslik' }, ikon(ikonAd), h('span', { text: baslik })), ...icerik);

  const kartlar = h('div', { class: 'ana-kartlar' }, ...(d.son.length ? d.son.map(s => h('div', {
    class: 'ana-kart', title: s.baslik, onclick: ev => (ev.ctrlKey || ev.metaKey) ? yay('sekme-yeni', s.id) : yay('git', s.id),
  },
  h('div', { class: 'ana-kart-kapak', style: s.kapak && /^(https?:|\/api\/)/.test(s.kapak) ? { backgroundImage: `url("${s.kapak.replace(/"/g, '')}")` } : {} }),
  s.ikon ? h('div', { class: 'ana-kart-ikon', text: s.ikon }) : h('div', { class: 'ana-kart-ikon svg', html: s.tip === 'collection_view_page' ? IKON.tablo : IKON.sayfa }),
  h('div', { class: 'ana-kart-ad', text: s.baslik }),
  h('div', { class: 'ana-kart-zaman', text: zamanFark(s.zaman) }))) : [h('div', { class: 'soluk', text: 'Henüz ziyaret edilen sayfa yok.' })]));

  const gruplar = new Map();
  for (const y of d.yaklasan) { if (!gruplar.has(y.tarih)) gruplar.set(y.tarih, []); gruplar.get(y.tarih).push(y); }
  const yaklasan = h('div', { class: 'ana-panel' }, ...(gruplar.size ? [...gruplar].map(([g, ogeler]) => h('div', { class: 'ana-gun' },
    h('div', { class: 'ana-gun-ad', text: gunAdi(g) }),
    ...ogeler.map(y => h('div', { class: 'ana-satir', onclick: () => yay('satir-ac', y.id) },
      h('span', { class: 'ana-satir-ikon', text: y.ikon || '📄' }), h('span', { class: 'ana-satir-ad', text: y.baslik }),
      h('span', { class: 'soluk kucuk-yazi', text: [y.saat, y.db].filter(Boolean).join(' · ') }))))) :
    [h('div', { class: 'soluk ana-bos', text: 'Önümüzdeki 14 günde tarihli kayıt yok.' })]),
  h('button', { class: 'ana-alt-dugme', onclick: () => yay('git', 'takvim') }, ikon('takvim'), 'Takvimi aç'));

  const gorevler = h('div', { class: 'ana-panel' }, ...(d.gorevler.length ? d.gorevler.map(g => {
    const kutu = h('input', { type: 'checkbox', class: 'todo-kutu' });
    kutu.addEventListener('click', async ev => {
      ev.stopPropagation();
      await tx([op.set('block', g.id, ['prop', g.kutu], kutu.checked)]);
      satir.classList.toggle('bitti', kutu.checked);
    });
    const satir = h('div', { class: 'ana-satir', onclick: () => yay('satir-ac', g.id) }, kutu,
      h('span', { class: 'ana-satir-ad', text: g.baslik }), h('span', { class: 'soluk kucuk-yazi', text: g.db }));
    return satir;
  }) : [h('div', { class: 'soluk ana-bos', text: 'Bekleyen görev yok.' })]));

  govde.append(
    bolum('gecmis', 'Son ziyaret edilenler', kartlar),
    h('div', { class: 'ana-iki' }, bolum('takvim', 'Yaklaşanlar', yaklasan), bolum('todo', 'Bekleyen görevler', gorevler)),
    bolum('mikrofon', 'Toplantı notları', h('div', { class: 'ana-panel yatay' },
      h('span', { class: 'soluk', text: 'Toplantı başlayınca (Zoom, Teams, Meet...) uygulama haber verir; tek tıkla şablonlu not açılır.' }),
      h('button', { class: 'dugme', onclick: () => yeniToplantiNotu({}) }, ikon('mikrofon'), 'Yeni toplantı notu'))));
}

// Takvim (tum veritabanlari)
let takvimAy = null;
export async function takvimCiz(kap) {
  if (!takvimAy) { const b = new Date(); takvimAy = new Date(b.getFullYear(), b.getMonth(), 1); }
  kap.innerHTML = '';
  const ilk = new Date(takvimAy);
  const bas = new Date(ilk); bas.setDate(1 - ((ilk.getDay() + 6) % 7));
  const bit = new Date(bas); bit.setDate(bas.getDate() + 41);
  const govde = h('div', { class: 'genel-takvim' });
  const degis = n => { takvimAy = new Date(takvimAy.getFullYear(), takvimAy.getMonth() + n, 1); takvimCiz(kap); };
  govde.append(h('div', { class: 'gt-ust' },
    h('h1', { text: `${AYLAR[ilk.getMonth()]} ${ilk.getFullYear()}` }), h('span', { class: 'bosluk' }),
    h('button', { class: 'dugme kucuk', text: '‹', title: 'Önceki ay', onclick: () => degis(-1) }),
    h('button', { class: 'dugme kucuk', text: 'Bugün', onclick: () => { takvimAy = null; takvimCiz(kap); } }),
    h('button', { class: 'dugme kucuk', text: '›', title: 'Sonraki ay', onclick: () => degis(1) })),
  h('div', { class: 'soluk kucuk-yazi', text: 'Tüm veritabanlarındaki tarih özellikleri. Bir kayda tıklayınca yan panelde açılır.' }));
  const izgara = h('div', { class: 'gt-izgara' }, ...GUNLER.map(g => h('div', { class: 'gt-gun-adi', text: g })));
  govde.append(izgara);
  kap.append(govde);
  let kayitlar = [];
  try { kayitlar = (await istek(`/takvim?bas=${anahtar(bas)}&bit=${anahtar(bit)}`)).kayitlar; } catch (e) { bildir(e.message, 'hata'); }
  const gunluk = new Map();
  for (const k of kayitlar) {
    const s = new Date(k.tarih + 'T00:00:00'), e = new Date((k.bitis || k.tarih) + 'T00:00:00');
    for (let d = new Date(s); d <= e; d.setDate(d.getDate() + 1)) {
      const a = anahtar(d);
      if (!gunluk.has(a)) gunluk.set(a, []);
      gunluk.get(a).push(k);
    }
  }
  const bugun = anahtar(new Date());
  for (let i = 0; i < 42; i++) {
    const d = new Date(bas); d.setDate(bas.getDate() + i);
    const a = anahtar(d);
    const ogeler = gunluk.get(a) || [];
    izgara.append(h('div', { class: 'gt-hucre' + (d.getMonth() !== ilk.getMonth() ? ' disari' : '') + (a === bugun ? ' bugun' : '') },
      h('div', { class: 'gt-no', text: d.getDate() === 1 ? `${d.getDate()} ${AYLAR[d.getMonth()].slice(0, 3)}` : String(d.getDate()) }),
      ...ogeler.slice(0, 3).map(k => h('div', { class: 'gt-oge', title: `${k.baslik} · ${k.db}`, onclick: () => yay('satir-ac', k.id) },
        h('span', { text: k.ikon || '•' }), h('span', { class: 'gt-oge-ad', text: (k.saat ? k.saat + ' ' : '') + k.baslik }))),
      ogeler.length > 3 ? h('div', { class: 'gt-daha', text: `+${ogeler.length - 3} daha`, onclick: ev => menu(ev.currentTarget, ogeler.map(k => ({ ad: k.baslik, ikon: k.ikon || '•', tik: () => yay('satir-ac', k.id) }))) }) : null));
  }
}

// Toplanti notlari
async function toplantiVeritabani() {
  const ayar = durum.space.settings || {};
  const mevcut = ayar.toplanti_db;
  if (mevcut) {
    try {
      const b = await istek('/block/' + mevcut);
      const blok = b.blok || b;
      if (blok.alive !== false && !blok.moved_to_trash && blok.collection_id) return { host: mevcut, kid: blok.collection_id, sema: ayar.toplanti_sema };
    } catch { /* silinmis: yeniden olustur */ }
  }
  const sema = { title: { name: 'Toplantı', type: 'title' } };
  const trh = kisaId(), uyg = kisaId(), kat = kisaId(), etk = kisaId();
  sema[trh] = { name: 'Tarih', type: 'date' };
  sema[uyg] = { name: 'Uygulama', type: 'select', options: [] };
  sema[kat] = { name: 'Katılımcılar', type: 'text' };
  sema[etk] = { name: 'Etiketler', type: 'multi_select', options: [
    { id: 'plan', value: 'Planlama', color: 'blue' }, { id: 'ders', value: 'Ders', color: 'purple' }, { id: 'proje', value: 'Proje', color: 'green' }] };
  const r = blokOlusturOps(durum.spaceId, { tip: 'collection_view_page', ebeveynTablo: 'space', rt: [['Toplantı notları']], format: { page_icon: '🎙' } });
  const kid = yeniId(), tablo = yeniId(), takvim = yeniId();
  const ops = [...r.ops,
    op.set('collection', kid, [], { name: 'Toplantı notları', icon: '🎙', schema: sema, parent_id: r.id, parent_table: 'block' }),
    op.set('collection_view', tablo, [], { type: 'table', name: 'Tüm toplantılar', query2: { sort: [{ property: trh, direction: 'descending' }] }, format: {}, parent_id: r.id, parent_table: 'block' }),
    op.set('collection_view', takvim, [], { type: 'calendar', name: 'Takvim', query2: {}, format: { calendar_by: trh }, parent_id: r.id, parent_table: 'block' }),
    op.set('block', r.id, ['collection_id'], kid),
    op.set('block', r.id, ['view_ids'], [tablo, takvim]),
    op.set('space', durum.spaceId, ['settings', 'toplanti_db'], r.id),
    op.set('space', durum.spaceId, ['settings', 'toplanti_sema'], { trh, uyg, kat, etk }),
  ];
  B[r.id].collection_id = kid;
  B[r.id].view_ids = [tablo, takvim];
  await tx(ops);
  durum.space.settings = { ...ayar, toplanti_db: r.id, toplanti_sema: { trh, uyg, kat, etk } };
  yay('agac', null);
  return { host: r.id, kid, sema: durum.space.settings.toplanti_sema };
}

export async function toplantiNotlariniAc() {
  const db = await toplantiVeritabani();
  yay('git', db.host);
}

export async function yeniToplantiNotu({ uygulama } = {}) {
  const db = await toplantiVeritabani();
  const simdiT = new Date();
  const saat = `${String(simdiT.getHours()).padStart(2, '0')}:${String(simdiT.getMinutes()).padStart(2, '0')}`;
  const baslik = (uygulama ? `${uygulama} toplantısı` : 'Toplantı') + ` · ${simdiT.getDate()} ${AYLAR[simdiT.getMonth()]} ${saat}`;
  const rid = yeniId();
  const ops = [op.set('block', rid, [], { type: 'page', properties: { title: [[baslik]] }, format: { page_icon: '🎙' }, content: [], parent_id: db.host, parent_table: 'block', collection_id: db.kid })];
  B[rid] = { id: rid, type: 'page', properties: { title: [[baslik]] }, format: { page_icon: '🎙' }, content: [], parent_id: db.host, parent_table: 'block', collection_id: db.kid, alive: true, created_time: simdi(), last_edited_time: simdi() };
  const s = db.sema || {};
  if (s.trh) ops.push(op.set('block', rid, ['prop', s.trh], `${anahtar(simdiT)}T${saat}`));
  if (s.uyg && uygulama) {
    // secenegi semaya ekle (yoksa) ve sec
    const kol = await istek('/koleksiyonlar').then(l => l.find(k => k.id === db.kid)).catch(() => null);
    const secenekler = kol?.schema?.[s.uyg]?.options || [];
    let sec = secenekler.find(o => o.value === uygulama);
    if (!sec) {
      sec = { id: kisaId(), value: uygulama, color: ['blue', 'purple', 'green', 'orange', 'pink'][secenekler.length % 5] };
      ops.push(op.set('collection', db.kid, ['schema', s.uyg, 'options'], [...secenekler, sec]));
    }
    ops.push(op.set('block', rid, ['prop', s.uyg], sec.id));
  }
  const ekle = (tip, metin = '', format = {}) => { const r = blokOlusturOps(rid, { tip, rt: metin ? [[metin]] : [], format }); ops.push(...r.ops); };
  ekle('callout', 'Toplantı notları: gündemi yaz, konuşulanları not al, yapılacakları işaretle.', { page_icon: '🎙', block_color: 'gray_background' });
  ekle('heading2', 'Gündem'); ekle('bulleted_list');
  ekle('heading2', 'Notlar'); ekle('text');
  ekle('heading2', 'Yapılacaklar'); ekle('todo');
  ekle('heading2', 'Kararlar'); ekle('bulleted_list');
  await tx(ops);
  bildir('Toplantı notu oluşturuldu');
  yay('git', rid);
  return rid;
}

// Toplanti algilama bandi: iki ardisik olumlu sonuctan sonra gorunur
let algilaZaman = null, olumlu = 0, olumsuz = 0, kapatilan = null, bant = null;
export function toplantiAlgilamaBaslat() {
  clearInterval(algilaZaman);
  if (localStorage.getItem('toplanti-algila') === '0') { bant?.remove(); return; }
  const kontrol = async () => {
    let d;
    try { d = await istek('/toplanti/durum'); } catch { clearInterval(algilaZaman); return; }   // tarayici/ag: desteklenmez
    if (!d.destek) { clearInterval(algilaZaman); return; }
    if (d.aktif) { olumlu += 1; olumsuz = 0; } else { olumsuz += 1; olumlu = 0; }
    const uyg = d.uygulamalar[0];
    if (olumlu >= 2 && uyg && kapatilan !== uyg.ad) bantGoster(uyg, d.uygulamalar);
    if (olumsuz >= 2) { kapatilan = null; bant?.remove(); bant = null; }
  };
  kontrol();
  algilaZaman = setInterval(kontrol, 10000);
}

function bantGoster(uyg, hepsi) {
  if (bant?.isConnected && bant.dataset.uyg === uyg.ad) return;
  bant?.remove();
  const ad = uyg.tur === 'tarayici' ? `${uyg.ad} (tarayıcıda toplantı)` : uyg.ad;
  bant = h('div', { class: 'toplanti-bant', dataset: { uyg: uyg.ad } },
    h('div', { class: 'tb-ust' }, ikon('mikrofon', 'tb-ikon'), h('b', { text: 'Toplantı algılandı' }), h('span', { class: 'bosluk' }),
      h('button', { class: 'ust-dugme ikonlu', title: 'Kapat', html: IKON.kapat, onclick: () => { kapatilan = uyg.ad; bant.remove(); bant = null; } })),
    h('div', { class: 'soluk kucuk-yazi', text: `${ad} mikrofonu kullanıyor` + (uyg.udp ? ' · ses akışı açık' : '') + (hepsi.length > 1 ? ` · +${hepsi.length - 1} uygulama` : '') }),
    h('div', { class: 'tb-dugmeler' },
      h('button', { class: 'dugme mavi', text: 'Not almaya başla', onclick: async () => { kapatilan = uyg.ad; bant.remove(); bant = null; await yeniToplantiNotu({ uygulama: uyg.ad }); } }),
      h('button', { class: 'dugme', text: 'Şimdi değil', onclick: () => { kapatilan = uyg.ad; bant.remove(); bant = null; } })));
  document.body.append(bant);
}

// Yardim dugmesi (sag alt)
export const KISAYOLLAR = [
  ['Ctrl+K / Ctrl+P', 'Ara'], ['Ctrl+N', 'Yeni sayfa'], ['Ctrl+T', 'Yeni sekme'], ['Ctrl+W', 'Sekmeyi kapat'], ['Ctrl+Tab', 'Sonraki sekme'],
  ['Ctrl+[ / Ctrl+]', 'Geri / ileri'], ['Ctrl+Shift+U', 'Üst sayfaya git'], ['Ctrl+G', 'Grafik görünümü'], ['Ctrl+\\', 'Kenar çubuğu'],
  ['Ctrl+Shift+L', 'Koyu tema'], ['Ctrl+Shift+F', 'Odak modu'], ['Ctrl+Z / Ctrl+Y', 'Geri al / yinele'],
  ['/', 'Blok menüsü'], ['@ ya da [[', 'Sayfadan bahset'], ['Ctrl+B / I / U / E', 'Kalın / italik / altı çizili / kod'],
  ['Ctrl+D', 'Bloğu çoğalt'], ['Tab / Shift+Tab', 'Girinti'], ['Ctrl+Shift+↑↓', 'Bloğu taşı'], ['Ctrl+Alt+0..9', 'Blok tipini değiştir'],
  ['Esc', 'Bloğu seç'], ['Ctrl+Enter', 'Yapılacağı işaretle / açılırı aç']];
const MARKDOWN = [['#  ##  ###  ####', 'Başlık 1-4'], ['- * +', 'Madde işaretli liste'], ['1.', 'Numaralı liste'], ['[]', 'Yapılacak'],
  ['>', 'Açılır liste'], ['"', 'Alıntı'], ['```', 'Kod bloğu'], ['---', 'Ayırıcı'], ['**metin**', 'Kalın'], ['*metin*', 'İtalik'], ['`metin`', 'Satır içi kod'], ['~~metin~~', 'Üstü çizili']];

function tabloModal(baslik, satirlar) {
  modal(h('div', { class: 'yardim-modal' }, h('h2', { text: baslik }),
    h('table', { class: 'kisayol-tablo' }, ...satirlar.map(([k, a]) => h('tr', {}, h('td', {}, h('kbd', { text: k })), h('td', { text: a }))))), { genislik: 520 });
}

export function yardimMenusu(hedef, { tanilama } = {}) {
  menu(hedef, [
    { ad: 'Klavye kısayolları', ikon: '⌨', tik: () => tabloModal('Klavye kısayolları', KISAYOLLAR) },
    { ad: 'Markdown kısayolları', ikon: 'M↓', tik: () => tabloModal('Markdown kısayolları', MARKDOWN) },
    { ad: 'Toplantı notları', ikon: '🎙', tik: () => toplantiNotlariniAc() },
    { ayirici: true },
    { ad: 'Tanılama bilgisi', ikon: '🩺', tik: () => tanilama?.() },
    { ad: 'Hakkında', ikon: 'ℹ', tik: () => tabloModal('Potion', [['Backend', 'Python: Flask + waitress + sqlite3'], ['Pencere', 'pywebview (WebView2)'], ['Veritabanı', 'SQLite (WAL, FTS5)'], ['Ders', 'Python programlama · Manisa CBÜ']]) },
  ], { genislik: 260 });
}

export function yardimDugmesi(tanilama) {
  if (document.querySelector('.yardim-dugme')) return;
  document.body.append(h('button', { class: 'yardim-dugme', title: 'Yardım ve kısayollar', html: IKON.yardim, onclick: e => yardimMenusu(e.currentTarget, { tanilama }) }));
}

// Kenar cubugunu ozellestir
export const KENAR_OGELERI = [
  ['gelen', 'Gelen kutusu'], ['graf', 'Grafik görünümü'], ['ayar', 'Ayarlar'], ['iceri', 'İçeri aktar'],
  ['denetim', 'Denetim kaydı'], ['odak', 'Odak modu'], ['cop', 'Çöp kutusu']];
export const KENAR_BOLUMLERI = [['favoriler', 'Favoriler'], ['ekip', 'Ekip alanları'], ['paylasilan', 'Paylaşılan'], ['sablonlar', 'Şablonlar'], ['davet', 'Üye davet et kartı']];
const VARSAYILAN_OZEL = { ogeler: [], bolumler: { favoriler: true, ekip: true, paylasilan: true, sablonlar: false, davet: true } };

export function kenarOzel() {
  try {
    const d = JSON.parse(localStorage.getItem('kenar-ozel') || 'null');
    return d ? { ogeler: d.ogeler || [], bolumler: { ...VARSAYILAN_OZEL.bolumler, ...(d.bolumler || {}) } } : structuredClone(VARSAYILAN_OZEL);
  } catch { return structuredClone(VARSAYILAN_OZEL); }
}

export function kenarOzellestir(yenile) {
  const o = kenarOzel();
  const kaydet = () => { localStorage.setItem('kenar-ozel', JSON.stringify(o)); yenile(); };
  const kutu = (secili, f) => { const k = h('input', { type: 'checkbox', checked: secili }); k.addEventListener('change', () => { f(k.checked); kaydet(); }); return k; };
  modal(h('div', { class: 'ozellestir-modal' },
    h('h2', { text: 'Kenar çubuğunu özelleştir' }),
    h('p', { class: 'soluk kucuk-yazi', text: 'Hangi kısayollar ve bölümler kenar çubuğunda görünsün. Gizlenenler sol alttaki araçlar menüsünden de açılır.' }),
    h('h3', { text: 'Kısayollar' }),
    ...KENAR_OGELERI.map(([k, ad]) => h('label', { class: 'ayar-anahtar' }, kutu(o.ogeler.includes(k), v => { o.ogeler = v ? [...new Set([...o.ogeler, k])] : o.ogeler.filter(x => x !== k); }), h('span', {}, ikon(k), ' ', ad))),
    h('h3', { text: 'Bölümler' }),
    ...KENAR_BOLUMLERI.map(([k, ad]) => h('label', { class: 'ayar-anahtar' }, kutu(o.bolumler[k], v => { o.bolumler[k] = v; }), h('span', { text: ad }))),
    h('div', { class: 'satir' }, h('span', { class: 'bosluk' }), h('button', { class: 'dugme', text: 'Varsayılana dön', onclick: () => { localStorage.removeItem('kenar-ozel'); localStorage.removeItem('davet-karti-kapali'); yenile(); bildir('Kenar çubuğu varsayılana döndü'); } }))),
  { genislik: 440 });
}
