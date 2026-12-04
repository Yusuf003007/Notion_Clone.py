// Blok editoru. Bir sayfayi (ya da satir sayfasini) bir kapsayiciya cizer ve duzenletir.
// Her degisiklik operation olarak gonderilir; istemci deposu (B) once guncellenir (iyimser yazma).
import {
  B, durum, op, tx, gecikmeli, bekleyeniAl, istek, depola, yeniId, simdi, yay, olay,
  baslikMetni, sayfaAdi, sayfaAdlariniYukle, kisaId, kisiListesi, kisileriYukle,
} from './api.js';
import {
  rtHtml, domRt, rtMetin, rtUzunluk, rtDilim, rtBirlestir, rtBicim, secimAraligi, imlecAl, imlecKoy,
  imlecKutusu, ilkSatirda, sonSatirda, texMathml, kodRenklendir, KOD_DILLERI, kodDilAdi, esc, guvenliUrl, tarihYaz,
} from './zengin.js';
import { h, menu, popover, modal, bildir, sor, onayla, emojiSec, RENKLER, zamanFark, panoyaKopyala, tarihAnahtari, icerir } from './ui.js';
import { VeriTabani, satirOzellikleri, dbOlusturOps } from './veritabani.js';
import { htmlBloklar, htmlTercihEt } from './yapistir.js';

export const METIN_TIPLERI = new Set(['text', 'heading1', 'heading2', 'heading3', 'heading4', 'bulleted_list',
  'numbered_list', 'todo', 'toggle', 'quote', 'callout']);
const LISTE_TIPLERI = new Set(['bulleted_list', 'numbered_list', 'todo', 'toggle']);
const COCUK_ALABILIR = new Set([...METIN_TIPLERI, 'column', 'transclusion_container', 'tab_panel']);
const SAYFA_TIPLERI = new Set(['page', 'collection_view_page']);

const YER_TUTUCU = {
  text: "Yazmaya başlayın ya da komutlar için '/' yazın", heading1: 'Başlık 1', heading2: 'Başlık 2',
  heading3: 'Başlık 3', heading4: 'Başlık 4', bulleted_list: 'Liste', numbered_list: 'Liste', todo: 'Yapılacak',
  toggle: 'Açılır liste', quote: 'Alıntı', callout: 'Bir şey yazın...',
};

export const TIP_ADLARI = {
  text: ['Metin', 'Aa'], heading1: ['Başlık 1', 'H1'], heading2: ['Başlık 2', 'H2'], heading3: ['Başlık 3', 'H3'], heading4: ['Başlık 4', 'H4'],
  bulleted_list: ['Madde işaretli liste', '•'], numbered_list: ['Numaralı liste', '1.'], todo: ['Yapılacaklar', '☑'],
  toggle: ['Açılır liste', '▸'], quote: ['Alıntı', '❝'], callout: ['Bilgi kutusu', '💡'], code: ['Kod', '</>'],
  page: ['Sayfa', '📄'], drawing: ['Çizim', '✎'],
};

const KOMUTLAR = [
  { baslik: 'Temel bloklar' },
  { tip: 'text', ad: 'Metin', ikon: 'Aa', anahtar: 'text duz paragraf', aciklama: 'Düz metinle yazın' },
  { tip: 'page', ad: 'Sayfa', ikon: '📄', anahtar: 'page alt sayfa', aciklama: 'İçine sayfa yerleştirin' },
  { islem: 'sayfa_baglanti', ad: 'Sayfaya bağlantı', ikon: '↗', anahtar: 'link to page sayfa baglanti alias kisayol', aciklama: 'Var olan bir sayfaya giden blok' },
  { tip: 'todo', ad: 'Yapılacaklar listesi', ikon: '☑', anahtar: 'todo checkbox gorev', aciklama: 'İşaret kutulu görevler' },
  { tip: 'heading1', ad: 'Başlık 1', ikon: 'H1', anahtar: 'h1 heading baslik', aciklama: 'Büyük bölüm başlığı' },
  { tip: 'heading2', ad: 'Başlık 2', ikon: 'H2', anahtar: 'h2 heading baslik', aciklama: 'Orta bölüm başlığı' },
  { tip: 'heading3', ad: 'Başlık 3', ikon: 'H3', anahtar: 'h3 heading baslik', aciklama: 'Küçük bölüm başlığı' },
  { tip: 'heading4', ad: 'Başlık 4', ikon: 'H4', anahtar: 'h4 heading baslik', aciklama: 'En küçük bölüm başlığı' },
  { tip: 'bulleted_list', ad: 'Madde işaretli liste', ikon: '•', anahtar: 'bullet liste ul' },
  { tip: 'numbered_list', ad: 'Numaralı liste', ikon: '1.', anahtar: 'numbered liste ol sayi' },
  { tip: 'toggle', ad: 'Açılır liste', ikon: '▸', anahtar: 'toggle katlanir' },
  { tip: 'quote', ad: 'Alıntı', ikon: '❝', anahtar: 'quote alinti' },
  { tip: 'divider', ad: 'Ayırıcı', ikon: '—', anahtar: 'divider cizgi hr ayir' },
  { tip: 'callout', ad: 'Bilgi kutusu', ikon: '💡', anahtar: 'callout not uyari' },
  { tip: 'table', ad: 'Basit tablo', ikon: '▦', anahtar: 'table tablo izgara' },
  { tip: 'heading1', format: { toggleable: true }, ad: 'Açılır başlık 1', ikon: '▸H1', anahtar: 'toggle heading acilir baslik h1' },
  { tip: 'heading2', format: { toggleable: true }, ad: 'Açılır başlık 2', ikon: '▸H2', anahtar: 'toggle heading acilir baslik h2' },
  { tip: 'heading3', format: { toggleable: true }, ad: 'Açılır başlık 3', ikon: '▸H3', anahtar: 'toggle heading acilir baslik h3' },
  { tip: 'heading4', format: { toggleable: true }, ad: 'Açılır başlık 4', ikon: '▸H4', anahtar: 'toggle heading acilir baslik h4' },
  { islem: 'sablon', ad: 'Şablondan', ikon: '📋', anahtar: 'template sablon', aciklama: 'Kayıtlı bir şablonu bu sayfaya uygula' },
  { islem: 'toplanti', ad: 'Toplantı notu', ikon: '🎙', anahtar: 'meeting toplanti not gundem', aciklama: 'Gündem, notlar, yapılacaklar, kararlar' },
  { baslik: 'Medya' },
  { tip: 'image', ad: 'Resim', ikon: '🖼', anahtar: 'image resim foto gorsel' },
  { tip: 'video', ad: 'Video', ikon: '🎬', anahtar: 'video youtube' },
  { tip: 'file', ad: 'Dosya', ikon: '📎', anahtar: 'file dosya ek' },
  { tip: 'audio', ad: 'Ses', ikon: '🎵', anahtar: 'audio ses muzik mp3 kayit' },
  { tip: 'pdf', ad: 'PDF', ikon: '📕', anahtar: 'pdf belge dokuman' },
  { tip: 'bookmark', ad: 'Yer imi', ikon: '🔖', anahtar: 'bookmark link baglanti' },
  { tip: 'embed', ad: 'Gömülü içerik', ikon: '🧩', anahtar: 'embed iframe gom' },
  { tip: 'code', ad: 'Kod', ikon: '</>', anahtar: 'code kod snippet' },
  { tip: 'drawing', ad: 'Çizim', ikon: '✎', anahtar: 'drawing cizim karalama sketch kalem', aciklama: 'Serbest elle çizim tuvali' },
  { islem: 'iceri', ad: 'İçeri aktar', ikon: '📥', anahtar: 'import iceri aktar markdown csv', aciklama: 'Markdown ya da CSV dosyası' },
  { baslik: 'Veritabanı' },
  { db: 'table', ad: 'Tablo görünümü', ikon: '▤', anahtar: 'database veritabani table tablo' },
  { db: 'board', ad: 'Pano görünümü', ikon: '▥', anahtar: 'database board kanban pano' },
  { db: 'list', ad: 'Liste görünümü', ikon: '☰', anahtar: 'database list liste' },
  { db: 'gallery', ad: 'Galeri görünümü', ikon: '▦', anahtar: 'database gallery galeri' },
  { db: 'calendar', ad: 'Takvim görünümü', ikon: '📅', anahtar: 'database calendar takvim' },
  { db: 'timeline', ad: 'Zaman çizelgesi', ikon: '⏱', anahtar: 'database timeline zaman gantt' },
  { db: 'chart', ad: 'Grafik görünümü', ikon: '📊', anahtar: 'database chart grafik' },
  { db: 'feed', ad: 'Akış görünümü', ikon: '📰', anahtar: 'database feed akis' },
  { db: 'form_editor', ad: 'Form', ikon: '📝', anahtar: 'database form anket' },
  { db: 'map', ad: 'Harita görünümü', ikon: '🗺', anahtar: 'database map harita konum' },
  { islem: 'bagli_db', ad: 'Bağlı veritabanı', ikon: '↗', anahtar: 'linked database bagli veritabani view baglanti' },
  { dbSayfa: 'table', ad: 'Tam sayfa veritabanı', ikon: '🗃', anahtar: 'database full page veritabani sayfa' },
  { baslik: 'Gelişmiş' },
  { tip: 'table_of_contents', ad: 'İçindekiler', ikon: '☷', anahtar: 'toc icindekiler' },
  { tip: 'breadcrumb', ad: 'Ekmek kırıntısı', ikon: '›', anahtar: 'breadcrumb yol' },
  { tip: 'equation', ad: 'Blok denklem', ikon: '∑', anahtar: 'equation math tex denklem formul' },
  { islem: 'senkron', ad: 'Senkron blok', ikon: '⟳', anahtar: 'synced block senkron esitle', aciklama: 'Birden çok sayfada aynı içerik' },
  { tip: 'button', ad: 'Buton', ikon: '⏺', anahtar: 'button buton dugme otomasyon', aciklama: 'Tıklayınca blok ekle, satır ekle, sayfa aç' },
  { islem: 'sekme', ad: 'Sekmeler', ikon: '⊟', anahtar: 'tabs sekme sekmeler', aciklama: 'İçeriği sekmelere böl' },
  { islem: 'sutun2', ad: '2 sütun', ikon: '⫴', anahtar: 'column sutun' },
  { islem: 'sutun3', ad: '3 sütun', ikon: '⫴', anahtar: 'column sutun' },
  { islem: 'sutun4', ad: '4 sütun', ikon: '⫴', anahtar: 'column sutun' },
  { islem: 'sutun5', ad: '5 sütun', ikon: '⫴', anahtar: 'column sutun' },
  { baslik: 'Satır içi' },
  { islem: 'bahset', ad: 'Sayfadan bahset', ikon: '@', anahtar: 'mention bahset link sayfa' },
  { islem: 'tarih', ad: 'Bugünün tarihi', ikon: '📅', anahtar: 'date tarih bugun' },
  { islem: 'ieq', ad: 'Satır içi denklem', ikon: '√', anahtar: 'inline equation denklem' },
  { islem: 'emoji', ad: 'Emoji', ikon: '😀', anahtar: 'emoji' },
  { baslik: 'Renk' },
  ...RENKLER.map(([k, ad]) => ({ renk: k, ad: ad + ' metin', ikonHtml: `<span class="renk-ornek renk-${k}">A</span>`, ikon: 'A', anahtar: 'color renk ' + k })),
  ...RENKLER.filter(([k]) => k !== 'default').map(([k, ad]) => ({ renk: k + '_background', ad: ad + ' arka plan', ikonHtml: `<span class="renk-ornek renk-${k}_background">A</span>`, ikon: 'A', anahtar: 'color background arka renk ' + k })),
];

export const KAPAKLAR = ['grad:1', 'grad:2', 'grad:3', 'grad:4', 'grad:5', 'grad:6', 'renk:red', 'renk:yellow', 'renk:blue', 'renk:green'];

// depo yardimcilari (diger moduller de kullanir)

const klon = x => JSON.parse(JSON.stringify(x ?? null));

export function listeYeri(id) {
  const b = B[id];
  if (b.parent_table === 'space') return { table: 'space', id: b.parent_id, path: ['pages'], liste: durum.space.pages };
  const p = B[b.parent_id];
  return { table: 'block', id: b.parent_id, path: ['content'], liste: p ? (p.content ||= []) : [] };
}
function listedenCikar(liste, id) { const i = liste.indexOf(id); if (i >= 0) liste.splice(i, 1); }
function listeyeEkle(liste, id, { after, before, basa } = {}) {
  listedenCikar(liste, id);
  if (before) { const i = liste.indexOf(before); liste.splice(i < 0 ? 0 : i, 0, id); }
  else if (basa) liste.unshift(id);
  else if (after) { const i = liste.indexOf(after); liste.splice(i < 0 ? liste.length : i + 1, 0, id); }
  else liste.push(id);
}
const listeHedefi = (ebeveynId, tablo) => tablo === 'space' ? ['space', ['pages']] : ['block', ['content']];
function listeEkleOp(tablo, ebeveynId, yol, id, { after, before, basa } = {}) {
  if (before) return op.listBefore(tablo, ebeveynId, yol, id, before);
  if (basa) return op.listBefore(tablo, ebeveynId, yol, id);
  return op.listAfter(tablo, ebeveynId, yol, id, after);
}

export function blokOlusturOps(ebeveynId, { tip = 'text', rt = [], format = {}, konum = {}, ebeveynTablo = 'block', id = yeniId(), ekstra = {}, ozellik = {} } = {}) {
  const properties = { title: rt, ...ozellik };
  const b = {
    id, type: tip, properties, content: [], format, parent_id: ebeveynId, parent_table: ebeveynTablo,
    alive: true, moved_to_trash: false, space_id: durum.spaceId, discussions: [], view_ids: [],
    created_time: simdi(), last_edited_time: simdi(), ...ekstra,
  };
  B[id] = b;
  const liste = ebeveynTablo === 'space' ? durum.space.pages : (B[ebeveynId].content ||= []);
  listeyeEkle(liste, id, konum);
  const [tablo, yol] = listeHedefi(ebeveynId, ebeveynTablo);
  return {
    id,
    ops: [
      op.set('block', id, [], { type: tip, properties: klon(properties), format: klon(format), content: [], parent_id: ebeveynId, parent_table: ebeveynTablo, ...ekstra }),
      listeEkleOp(tablo, ebeveynId, yol, id, konum),
    ],
  };
}

export function blokSilOps(id) {
  const y = listeYeri(id);
  listedenCikar(y.liste, id);
  B[id].alive = false;
  return [op.listRemove(y.table, y.id, y.path, id), op.set('block', id, ['alive'], 0), ...sutunTemizleOps(y.id)];
}

export function copeTasiOps(id) {
  B[id].moved_to_trash = true;
  return [op.set('block', id, ['moved_to_trash'], 1), op.set('block', id, ['trashed_time'], simdi())];
}

export function tasimaOps(id, hedefId, hedefTablo = 'block', konum = {}) {
  const b = B[id];
  const eski = listeYeri(id);
  const ops = [op.listRemove(eski.table, eski.id, eski.path, id)];
  listedenCikar(eski.liste, id);
  if (b.parent_id !== hedefId) ops.push(op.set('block', id, ['parent_id'], hedefId));
  if ((b.parent_table || 'block') !== hedefTablo) ops.push(op.set('block', id, ['parent_table'], hedefTablo));
  b.parent_id = hedefId;
  b.parent_table = hedefTablo;
  const liste = hedefTablo === 'space' ? durum.space.pages : (B[hedefId].content ||= []);
  listeyeEkle(liste, id, konum);
  const [tablo, yol] = listeHedefi(hedefId, hedefTablo);
  ops.push(listeEkleOp(tablo, hedefId, yol, id, konum));
  ops.push(...sutunTemizleOps(eski.id));
  return ops;
}

// Bos kalan sutunu kaldir; tek sutun kalirsa sutun duzenini coz.
function sutunTemizleOps(ebeveynId) {
  const sutun = B[ebeveynId];
  if (!sutun || sutun.type !== 'column' || canli(sutun.content).length) return [];
  const ops = [];
  const liste = B[sutun.parent_id];
  if (!liste) return ops;
  listedenCikar(liste.content, sutun.id);
  sutun.alive = false;
  ops.push(op.listRemove('block', liste.id, ['content'], sutun.id), op.set('block', sutun.id, ['alive'], 0));
  const kalan = canli(liste.content);
  if (kalan.length <= 1) {
    let son = liste.id;
    if (kalan.length === 1) {
      for (const c of [...canli(B[kalan[0]].content)]) {
        ops.push(...tasimaOps(c, liste.parent_id, liste.parent_table || 'block', { after: son }));
        son = c;
      }
      B[kalan[0]].alive = false;
      ops.push(op.set('block', kalan[0], ['alive'], 0));
    }
    const y = listeYeri(liste.id);
    listedenCikar(y.liste, liste.id);
    liste.alive = false;
    ops.push(op.listRemove(y.table, y.id, y.path, liste.id), op.set('block', liste.id, ['alive'], 0));
  }
  return ops;
}

const canli = ids => (ids || []).filter(i => B[i] && B[i].alive !== false && !B[i].moved_to_trash);

export async function sayfaYukle(id) {
  const v = await istek('/page/' + id + '?ziyaret=0');
  depola(v.bloklar);
  return v;
}

// Derin kopya (sayfa cogaltma, sablondan olusturma, blok cogaltma).
export async function kopyalaOps(id, hedefId, hedefTablo, konum, { sablon = false } = {}) {
  const ops = [];
  async function kopya(eskiId, ebeveyn, tablo, k) {
    const e = B[eskiId];
    if (!e || e.alive === false || e.moved_to_trash) return null;
    const ekstra = {};
    let sonra = null;
    if (e.collection_id && (e.type === 'collection_view' || e.type === 'collection_view_page')) {
      const hazir = await dbKopyaHazirla(e);
      sonra = hazir._sonra;
      ekstra.collection_id = hazir.collection_id;
      ekstra.view_ids = hazir.view_ids;
    }
    const format = klon(e.format || {});
    const r = blokOlusturOps(ebeveyn, {
      tip: e.type, rt: klon(e.properties?.title || []), format, ebeveynTablo: tablo, konum: k, ekstra,
      ozellik: Object.fromEntries(Object.entries(e.properties || {}).filter(([a]) => a !== 'title').map(([a, v]) => [a, klon(v)])),
    });
    ops.push(...r.ops, ...(sonra ? sonra(r.id) : []));
    let son = null;
    for (const c of canli(e.content)) {
      const y = await kopya(c, r.id, 'block', son ? { after: son } : {});
      if (y) son = y;
    }
    return r.id;
  }
  const yeni = await kopya(id, hedefId, hedefTablo, konum);
  if (sablon && B[yeni]) B[yeni].is_template = false;
  return { id: yeni, ops };
}

async function dbKopyaHazirla(e) {
  const gorunumler = [];
  let sema = {}, ad = '';
  for (const g of e.view_ids || []) {
    try {
      const v = await istek(`/collection/${e.collection_id}/view/${g}`);
      sema = v.koleksiyon.schema; ad = v.koleksiyon.name;
      gorunumler.push(v.gorunum);
    } catch { /* silinmis gorunum */ }
  }
  const kid = yeniId();
  const yeniGorunumler = gorunumler.map(() => yeniId());
  return {
    collection_id: kid,
    view_ids: yeniGorunumler,
    _sonra: blokId => [
      op.set('collection', kid, [], { name: ad, schema: sema, parent_id: blokId, parent_table: 'block' }),
      ...gorunumler.map((g, i) => op.set('collection_view', yeniGorunumler[i], [], {
        type: g.type, name: g.name, format: g.format, query2: g.query2, parent_id: blokId, parent_table: 'block',
      })),
    ],
  };
}

// markdown -> blok listesi

export function mdSatirIci(s) {
  const out = [];
  const re = /(\*\*([^*]+)\*\*)|(~~([^~]+)~~)|(`([^`]+)`)|(\*([^*]+)\*)|(_([^_]+)_)|(\[\[([^\]]+)\]\])|(\[([^\]]+)\]\(([^)\s]+)\))/g;
  let son = 0, m;
  while ((m = re.exec(s))) {
    if (m.index > son) out.push([s.slice(son, m.index)]);
    if (m[1]) out.push([m[2], [['b']]]);
    else if (m[3]) out.push([m[4], [['s']]]);
    else if (m[5]) out.push([m[6], [['c']]]);
    else if (m[7]) out.push([m[8], [['i']]]);
    else if (m[9]) out.push([m[10], [['i']]]);
    else if (m[11]) {
      const ad = m[12].split('|')[0].trim().toLocaleLowerCase('tr');
      const bulunan = [...durum.sayfalar.values()].find(p => p.baslik.toLocaleLowerCase('tr') === ad);
      out.push(bulunan ? ['‣', [['p', bulunan.id]]] : [m[12]]);
    } else if (m[13]) out.push([m[14], [['a', m[15]]]]);
    son = re.lastIndex;
  }
  if (son < s.length) out.push([s.slice(son)]);
  return rtBirlestir(out);
}

export function mdBloklar(metin) {
  const out = [];
  let kod = null;
  for (const ham of metin.replace(/\r/g, '').split('\n')) {
    if (kod) {
      if (/^\s*```/.test(ham)) { out.push({ tip: 'code', rt: [[kod.satirlar.join('\n')]], format: { code_language: kod.dil || 'plain' }, girinti: 0 }); kod = null; }
      else kod.satirlar.push(ham);
      continue;
    }
    const km = /^\s*```(\w*)/.exec(ham);
    if (km) { kod = { dil: km[1], satirlar: [] }; continue; }
    if (!ham.trim()) continue;
    const girinti = Math.floor(ham.match(/^\s*/)[0].replace(/\t/g, '  ').length / 2);
    const t = ham.trim();
    let m;
    const ekle = (tip, rt, format = {}) => out.push({ tip, rt, format, girinti });
    if ((m = /^(#{1,4})\s+(.*)/.exec(t))) ekle('heading' + m[1].length, mdSatirIci(m[2]));
    else if ((m = /^[-*+]\s+\[( |x|X)\]\s*(.*)/.exec(t))) ekle('todo', mdSatirIci(m[2]), { checked: m[1] !== ' ' });
    else if ((m = /^[-*+]\s+(.*)/.exec(t))) ekle('bulleted_list', mdSatirIci(m[1]));
    else if ((m = /^\d+[.)]\s+(.*)/.exec(t))) ekle('numbered_list', mdSatirIci(m[1]));
    else if ((m = /^>\s?(.*)/.exec(t))) ekle('quote', mdSatirIci(m[1]));
    else if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) ekle('divider', []);
    else if ((m = /^!\[([^\]]*)\]\(([^)\s]+)\)/.exec(t))) ekle('image', m[1] ? [[m[1]]] : [], { display_source: m[2] });
    else if ((m = /^\$\$(.+)\$\$$/.exec(t))) ekle('equation', [[m[1]]]);
    else ekle('text', mdSatirIci(t));
  }
  if (kod) out.push({ tip: 'code', rt: [[kod.satirlar.join('\n')]], format: { code_language: kod.dil || 'plain' }, girinti: 0 });
  return out;
}

// Blok listesini ebeveyne ekler; girintiye gore ic ice yerlestirir.
export function bloklarEkleOps(ebeveynId, konum, liste) {
  const ops = [];
  const yigin = [{ ebeveyn: ebeveynId, son: null, girinti: -1, ilk: true }];
  const idler = [];
  for (const o of liste) {
    while (yigin.length > 1 && o.girinti <= yigin[yigin.length - 1].girinti) yigin.pop();
    const ust = yigin[yigin.length - 1];
    const k = ust.ilk && ust.ebeveyn === ebeveynId ? konum : (ust.son ? { after: ust.son } : {});
    const r = blokOlusturOps(ust.ebeveyn, { tip: o.tip, rt: o.rt, format: o.format || {}, konum: k, ozellik: o.ozellik || {} });
    ops.push(...r.ops);
    idler.push(r.id);
    ust.son = r.id;
    if (ust.ebeveyn === ebeveynId) { ust.ilk = false; }
    if (COCUK_ALABILIR.has(o.tip) || o.tip === 'table') yigin.push({ ebeveyn: r.id, son: null, girinti: o.girinti, ilk: false });
  }
  return { ops, idler };
}

export function sayfaMarkdown(id, derinlik = 0) {
  const b = B[id];
  if (!b) return '';
  const satirlar = [];
  const yaz = (cid, d) => {
    const c = B[cid];
    if (!c || c.alive === false) return;
    const t = rtMetin(c.properties?.title);
    const g = '  '.repeat(d);
    const s = {
      heading1: `# ${t}`, heading2: `## ${t}`, heading3: `### ${t}`, heading4: `#### ${t}`, bulleted_list: `${g}- ${t}`,
      numbered_list: `${g}1. ${t}`, todo: `${g}- [${c.format?.checked ? 'x' : ' '}] ${t}`, quote: `> ${t}`,
      divider: '---', code: '```' + (c.format?.code_language || '') + '\n' + t + '\n```', toggle: `${g}- ${t}`,
      callout: `> ${c.format?.page_icon || '💡'} ${t}`, equation: `$$${t}$$`, page: `[${t}]`, alias: `[↗ ${c.format?.alias_pointer?.id ? sayfaAdi(c.format.alias_pointer.id).baslik : ''}]`,
      image: `![${t}](${c.format?.display_source || ''})`,
    }[c.type] ?? (g + t);
    satirlar.push(s);
    if (c.type !== 'page') canli(c.content).forEach(x => yaz(x, LISTE_TIPLERI.has(c.type) ? d + 1 : d));
  };
  canli(b.content).forEach(x => yaz(x, derinlik));
  return satirlar.join('\n');
}

const toggleAcik = id => localStorage.getItem('toggle:' + id) === '1';
const metinYaz = (m, rt) => { m.innerHTML = rtHtml(rt) + (rtMetin(rt).endsWith('\n') ? '<br>' : ''); m.classList.toggle('bos', !rtUzunluk(rt)); };
const romen = n => ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'][(n - 1) % 10];
const harf = n => String.fromCharCode(96 + ((n - 1) % 26) + 1);
const youtube = u => { const m = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{6,})/.exec(u || ''); return m ? `https://www.youtube.com/embed/${m[1]}` : null; };
const boyutYaz = n => !n ? '' : n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';

export function kapakStili(k) {
  if (!k) return '';
  if (k.startsWith('grad:')) return '';
  if (k.startsWith('renk:')) return '';
  return `background-image:url("${encodeURI(k)}")`;
}
export const kapakSinifi = k => k && (k.startsWith('grad:') ? 'kapak-grad' + k.slice(5) : k.startsWith('renk:') ? 'kapak-renk-' + k.slice(5) : '');

export async function dosyaYukle(dosya) {
  const form = new FormData();
  form.append('dosya', dosya);
  return istek('/yukle', { method: 'POST', form });
}

// Sayfa
export class Sayfa {
  constructor(kap, { peek = false } = {}) {
    this.kap = kap;
    this.peek = peek;
    this.kokId = null;
    this.veri = null;
    this.secili = [];
    this.dbler = new Map();
    this.slash = null;
    this.bahset = null;
    this.acikMenu = null;
    const d = (ad, f) => kap.addEventListener(ad, f.bind(this));
    d('keydown', this.tus);
    d('input', this.girdi);
    d('paste', this.yapistir);
    d('click', this.tik);
    d('focusin', this.odakGeldi);
    d('focusout', this.odakGitti);
    d('mousedown', this.fareBas);
    d('dragstart', this.surukleBasla);
    d('dragover', this.surukleUstunde);
    d('drop', this.birak);
    d('dragend', this.surukleBitti);
    d('contextmenu', this.sagTik);
    document.addEventListener('selectionchange', () => this.secimDegisti());
    olay.addEventListener('baslik', e => this.baslikYansit(e.detail));
  }

  get kok() { return B[this.kokId]; }
  get kilitli() { return !!this.kok?.format?.block_locked; }

  async ac(id, { blokId } = {}) {
    this.menuKapat();
    this.aracKapat();
    const v = await istek('/page/' + id);
    depola(v.bloklar);
    this.kokId = v.kok;
    this.veri = v;
    this.secili = [];
    this.ciz();
    if (blokId) this.blogaGit(blokId);
    return v;
  }

  async yenile() {
    if (!this.kokId) return;
    const kaydir = this.kap.scrollTop;
    const odak = document.activeElement?.closest?.('.metin[data-id]');
    const odakBilgi = odak && this.kap.contains(odak) ? { id: odak.dataset.id, c: imlecAl(odak) } : null;
    try { await this.ac(this.kokId); } catch { return; }
    this.kap.scrollTop = kaydir;
    if (odakBilgi) this.odakla(odakBilgi.id, odakBilgi.c ?? 'son');
  }

  // cizim
  ciz() {
    const b = this.kok;
    const f = b.format || {};
    this.kap.innerHTML = '';
    this.dbler.clear();
    const sayfa = h('div', {
      class: 'sayfa' + (f.page_full_width ? ' genis' : '') + (f.page_small_text ? ' kucuk' : '') +
        ' font-' + (f.page_font || 'varsayilan') + (this.kilitli ? ' kilitli' : '') + (this.peek ? ' peek-sayfa' : ''),
    });
    if (f.page_cover) sayfa.append(this.kapakCiz(f));
    const govde = h('div', { class: 'sayfa-govde' });
    if (f.page_icon) {
      govde.append(h('div', { class: 'sayfa-ikon' + (f.page_cover ? ' kapakli' : ''), text: f.page_icon, onclick: e => this.ikonDegistir(e.currentTarget) }));
    }
    if (!this.kilitli) {
      govde.append(h('div', { class: 'baslik-arac' },
        !f.page_icon && h('button', { text: '😀 İkon ekle', onclick: e => this.ikonDegistir(e.currentTarget) }),
        !f.page_cover && h('button', { text: '🖼 Kapak ekle', onclick: () => this.formatYaz('page_cover', KAPAKLAR[Math.floor(Math.random() * 6)]) }),
        h('button', { text: '💬 Yorum ekle', onclick: () => yay('yorum-baslat', { blokId: this.kokId }) })));
    }
    const baslik = h('h1', {
      class: 'sayfa-baslik metin', contenteditable: this.kilitli ? 'false' : 'true', spellcheck: 'true',
      'data-ph': 'Adsız', dataset: { id: b.id, baslik: '1' },
    });
    metinYaz(baslik, b.properties?.title);
    if (b.is_template && this.veri.satir) {
      govde.append(h('div', { class: 'sablon-bant' },
        h('span', { text: '📋' }),
        h('span', { text: `"${this.veri.satir.koleksiyon.name || 'Veritabanı'}" şablonunu düzenliyorsunuz. ` }),
        h('span', { class: 'soluk', text: 'Başlıkta {{bugun}} ve {{saat}} kullanılabilir; kayıt oluşunca o günün tarihine dönüşür.' })));
    }
    govde.append(baslik);
    if (this.veri.satir) govde.append(satirOzellikleri(this.veri.satir, b.id, () => this.yenile()));
    this.geriBaglantiKap = h('div', { class: 'geri-baglantilar' });
    this.yorumKap = h('div', { class: 'sayfa-yorumlari' });
    govde.append(this.geriBaglantiKap, this.yorumKap);

    if (b.type === 'collection_view_page') {
      const kap = h('div', { class: 'db-tam' });
      govde.append(kap);
      this.dbKur(kap, b.id, true);
    } else {
      const bloklar = h('div', { class: 'bloklar', dataset: { ebeveyn: b.id } });
      this.cocuklariDoldur(bloklar, b.id, 0);
      govde.append(bloklar);
      if (!canli(b.content).length && !this.kilitli) govde.append(h('div', { class: 'bos-ipucu', text: 'Blok eklemek için / tuşuna basın', onclick: () => this.sonaTikla() }));
      govde.append(h('div', { class: 'sayfa-sonu', onclick: () => this.sonaTikla() }));
    }
    sayfa.append(govde);
    this.kap.append(sayfa);
    this.geriBaglantilar();
    yay('sayfa-cizildi', { sayfa: this });
  }

  kapakCiz(f) {
    const k = h('div', { class: 'kapak ' + kapakSinifi(f.page_cover), style: kapakStili(f.page_cover) });
    if (f.page_cover_position !== undefined) k.style.backgroundPositionY = (f.page_cover_position * 100) + '%';
    if (!this.kilitli) {
      k.append(h('div', { class: 'kapak-arac' },
        h('button', { text: 'Kapağı değiştir', onclick: e => this.kapakSec(e.currentTarget) }),
        !f.page_cover.startsWith('grad:') && !f.page_cover.startsWith('renk:') ? h('button', { text: 'Konumlandır', onclick: e => this.kapakKonumla(k, e.currentTarget) }) : null,
        h('button', { text: 'Kaldır', onclick: () => this.formatYaz('page_cover', null) })));
    }
    return k;
  }

  kapakSec(hedef) {
    const izgara = h('div', { class: 'kapak-izgara' });
    const sec = v => { p.kapat(); this.formatYaz('page_cover', v); };
    for (const k of KAPAKLAR) izgara.append(h('button', { class: 'kapak-ornek ' + kapakSinifi(k), onclick: () => sec(k) }));
    const dosya = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
    dosya.addEventListener('change', async () => {
      if (!dosya.files[0]) return;
      try { const r = await dosyaYukle(dosya.files[0]); sec(r.url); } catch (e) { bildir(e.message, 'hata'); }
    });
    const url = h('input', { class: 'giris', placeholder: 'Resim bağlantısı yapıştırın...' });
    url.addEventListener('keydown', e => { if (e.key === 'Enter' && url.value.trim()) sec(url.value.trim()); });
    const p = popover(hedef, h('div', { class: 'kapak-secici' },
      h('div', { class: 'menu-baslik', text: 'Renk ve geçişler' }), izgara,
      h('div', { class: 'menu-baslik', text: 'Yükle ya da bağlantı' }),
      h('div', { class: 'satir' }, h('button', { class: 'dugme', text: 'Dosya seç...', onclick: () => dosya.click() }), dosya), url),
    { genislik: 380 });
  }

  kapakKonumla(kapak, dugme) {
    dugme.textContent = 'Kaydetmek için bırak';
    kapak.classList.add('konumlaniyor');
    let bas = null, deger = this.kok.format.page_cover_position ?? 0.5;
    const asagi = e => { bas = { y: e.clientY, d: deger }; e.preventDefault(); };
    const hareket = e => {
      if (!bas) return;
      deger = Math.max(0, Math.min(1, bas.d - (e.clientY - bas.y) / 300));
      kapak.style.backgroundPositionY = (deger * 100) + '%';
    };
    const yukari = () => {
      if (!bas) return;
      bas = null;
      kapak.removeEventListener('mousedown', asagi);
      removeEventListener('mousemove', hareket);
      removeEventListener('mouseup', yukari);
      this.formatYaz('page_cover_position', deger);
    };
    kapak.addEventListener('mousedown', asagi);
    addEventListener('mousemove', hareket);
    addEventListener('mouseup', yukari);
  }

  async ikonDegistir(hedef) {
    const e = await emojiSec(hedef);
    if (e === undefined) return;
    this.formatYaz('page_icon', e);
  }

  formatYaz(anahtar, deger, id = this.kokId) {
    const b = B[id];
    b.format ||= {};
    if (deger === null) delete b.format[anahtar]; else b.format[anahtar] = deger;
    tx([op.set('block', id, ['format', anahtar], deger)]);
    if (id === this.kokId) { this.ciz(); yay('agac', null); }
    else this.blokYenile(id);
  }

  // Cizim blogu: serbest el, format.cizim = { yukseklik, cizgiler: [{ r, k, n: [[x,y],...] }] }
  // Koordinatlar 0..1000 yatay olcekte saklanir, boylece genislik degisse de cizim bozulmaz.
  cizimCiz(b) {
    const id = b.id;
    const veri = () => B[id].format?.cizim || { yukseklik: 320, cizgiler: [] };
    const tuval = h('canvas', { class: 'cizim-tuval' });
    const renkler = ['currentColor', '#e03e3e', '#0b6e99', '#0f7b6c', '#d9730d', '#6940a5'];
    let renk = renkler[0], kalinlik = 3, silgi = false, aktif = null;
    const arac = h('div', { class: 'cizim-arac', contenteditable: 'false' });
    const kaydet = () => tx([op.set('block', id, ['format', 'cizim'], veri())]);
    const yaz = d => { B[id].format = { ...B[id].format, cizim: d }; };
    const ciz = () => {
      const r = tuval.getBoundingClientRect();
      const dpr = devicePixelRatio || 1;
      const d = veri();
      tuval.width = Math.max(1, r.width * dpr); tuval.height = d.yukseklik * dpr;
      tuval.style.height = d.yukseklik + 'px';
      const c = tuval.getContext('2d');
      c.scale(dpr, dpr);
      c.lineCap = 'round'; c.lineJoin = 'round';
      const olcek = r.width / 1000;
      const yazi = getComputedStyle(tuval).color;
      for (const s of d.cizgiler) {
        c.strokeStyle = s.r === 'currentColor' ? yazi : s.r;
        c.lineWidth = s.k;
        c.beginPath();
        s.n.forEach(([x, y], i) => (i ? c.lineTo(x * olcek, y) : c.moveTo(x * olcek, y)));
        if (s.n.length === 1) c.lineTo(s.n[0][0] * olcek + 0.01, s.n[0][1]);
        c.stroke();
      }
    };
    const nokta = e => { const r = tuval.getBoundingClientRect(); return [Math.round((e.clientX - r.left) / r.width * 1000), Math.round(e.clientY - r.top)]; };
    if (!this.kilitli) {
      tuval.addEventListener('pointerdown', e => {
        e.preventDefault();
        tuval.setPointerCapture(e.pointerId);
        const d = structuredClone(veri());
        if (silgi) {
          const [x, y] = nokta(e);
          const once = d.cizgiler.length;
          d.cizgiler = d.cizgiler.filter(s => !s.n.some(([a, b2]) => Math.abs(a - x) < 14 && Math.abs(b2 - y) < 10));
          if (d.cizgiler.length !== once) { yaz(d); ciz(); kaydet(); }
          return;
        }
        aktif = { r: renk, k: kalinlik, n: [nokta(e)] };
        d.cizgiler.push(aktif);
        yaz(d);
        ciz();
      });
      tuval.addEventListener('pointermove', e => {
        if (!aktif) return;
        const p = nokta(e), son = aktif.n[aktif.n.length - 1];
        if (Math.abs(p[0] - son[0]) + Math.abs(p[1] - son[1]) < 2) return;
        aktif.n.push(p);
        ciz();
      });
      const bitir = () => { if (!aktif) return; aktif = null; kaydet(); };
      tuval.addEventListener('pointerup', bitir);
      tuval.addEventListener('pointercancel', bitir);
      const secilebilir = (el, f) => { el.addEventListener('click', e => { e.stopPropagation(); f(); arac.querySelectorAll('.secili').forEach(x => x.classList.remove('secili')); el.classList.add('secili'); }); return el; };
      arac.append(
        ...renkler.map((r, i) => secilebilir(h('button', { class: 'cizim-renk' + (i ? '' : ' secili'), title: 'Kalem', style: { background: r === 'currentColor' ? 'var(--yazi)' : r } }), () => { renk = r; silgi = false; })),
        h('span', { class: 'cizim-ayrac' }),
        ...[[2, 'İnce'], [4, 'Orta'], [8, 'Kalın']].map(([k, ad]) => h('button', { class: 'cizim-kalinlik', title: ad, onclick: e => { e.stopPropagation(); kalinlik = k; arac.querySelectorAll('.cizim-kalinlik').forEach(x => x.classList.toggle('aktif', x === e.currentTarget)); } }, h('span', { style: { height: k + 'px' } }))),
        h('span', { class: 'cizim-ayrac' }),
        secilebilir(h('button', { class: 'cizim-dugme', text: 'Silgi', title: 'Tıklanan çizgiyi siler' }), () => { silgi = true; }),
        h('button', { class: 'cizim-dugme', text: 'Geri', title: 'Son çizgiyi geri al', onclick: e => { e.stopPropagation(); const d = structuredClone(veri()); d.cizgiler.pop(); yaz(d); ciz(); kaydet(); } }),
        h('button', { class: 'cizim-dugme', text: 'Temizle', onclick: e => { e.stopPropagation(); const d = { ...veri(), cizgiler: [] }; yaz(d); ciz(); kaydet(); } }),
        h('span', { class: 'bosluk' }),
        h('button', { class: 'cizim-dugme', text: '↕ Yükseklik', title: 'Tuvali uzat / kısalt', onclick: e => { e.stopPropagation(); const d = structuredClone(veri()); d.yukseklik = d.yukseklik >= 640 ? 200 : d.yukseklik + 140; yaz(d); ciz(); kaydet(); } }),
        h('button', { class: 'cizim-dugme', text: 'PNG', title: 'Resim olarak indir', onclick: e => { e.stopPropagation(); const a = document.createElement('a'); a.href = tuval.toDataURL('image/png'); a.download = 'cizim.png'; a.click(); } }));
      arac.querySelector('.cizim-kalinlik:nth-of-type(2)')?.classList.add('aktif');
    }
    const kap = h('div', { class: 'cizim', contenteditable: 'false' }, tuval, this.kilitli ? null : arac);
    requestAnimationFrame(ciz);
    new ResizeObserver(() => ciz()).observe(tuval);
    return kap;
  }

  bosSayfaOnerisi() {
    const kap = h('div', { class: 'bos-oneri' }, h('span', { class: 'soluk', text: 'Enter ile boş sayfa olarak başlayın ya da:' }));
    const ekle = (ikon, ad, f) => kap.append(h('button', { class: 'oneri', onclick: f }, h('span', { text: ikon }), ad));
    ekle('▤', 'Tablo', () => this.sayfayiDbYap('table'));
    ekle('▥', 'Pano', () => this.sayfayiDbYap('board'));
    ekle('📅', 'Takvim', () => this.sayfayiDbYap('calendar'));
    ekle('☰', 'Liste', () => this.sayfayiDbYap('list'));
    ekle('📋', 'Şablondan', e => yay('sablon-sec', { hedef: e.currentTarget, sayfaId: this.kokId }));
    ekle('📥', 'İçeri aktar', () => yay('iceri-aktar', { sayfaId: this.kokId }));
    return kap;
  }

  async sayfayiDbYap(tip) {
    const id = this.kokId;
    const r = dbOlusturOps(id, tip, baslikMetni(this.kok) || 'Veritabanı');
    B[id].type = 'collection_view_page';
    await tx([op.set('block', id, ['type'], 'collection_view_page'), ...r.ops]);
    yay('agac', null);
    this.ac(id);
  }

  cocuklariDoldur(kap, ebeveynId, derinlik) {
    let no = 0;
    for (const id of canli(B[ebeveynId]?.content)) {
      no = B[id].type === 'numbered_list' ? no + 1 : 0;
      kap.append(this.blokCiz(id, no, derinlik));
    }
  }

  metinEl(b, sinif = '') {
    const m = h('div', {
      class: 'metin ' + sinif, contenteditable: this.kilitli ? 'false' : 'true', spellcheck: 'true',
      'data-ph': YER_TUTUCU[b.type] || '', dataset: { id: b.id },
    });
    metinYaz(m, b.properties?.title);
    return m;
  }

  blokCiz(id, no = 0, derinlik = 0) {
    const b = B[id];
    const f = b.format || {};
    const t = b.type;
    const renk = f.block_color ? ' renk-' + f.block_color : '';
    const el = h('div', { class: `blok tip-${t}${renk}` + (this.secili.includes(id) ? ' secili' : ''), dataset: { id } });
    if (!this.kilitli) {
      el.append(h('div', { class: 'blok-tutamak', contenteditable: 'false' },
        h('button', { class: 'tut-ekle', title: 'Tıkla: aşağıya blok ekle', text: '+' }),
        h('button', { class: 'tut', draggable: 'true', title: 'Sürükle: taşı\nTıkla: menü', text: '⋮⋮' })));
    }
    const ic = h('div', { class: 'blok-ic' });
    el.append(ic);
    switch (t) {
      case 'text': case 'quote': ic.append(this.metinEl(b)); break;
      case 'heading1': case 'heading2': case 'heading3': case 'heading4':
        if (f.toggleable) ic.append(h('button', { class: 'toggle-ok baslik-ok' + (toggleAcik(id) ? ' acik' : ''), contenteditable: 'false', text: '▸' }));
        ic.append(this.metinEl(b, 'h' + t.slice(-1)));
        break;
      case 'bulleted_list': ic.append(h('span', { class: 'isaret', contenteditable: 'false', text: ['•', '◦', '▪'][derinlik % 3] }), this.metinEl(b)); break;
      case 'numbered_list': ic.append(h('span', { class: 'isaret', contenteditable: 'false', text: (derinlik % 3 === 0 ? no : derinlik % 3 === 1 ? harf(no) : romen(no)) + '.' }), this.metinEl(b)); break;
      case 'todo': {
        const kutu = h('input', { type: 'checkbox', class: 'todo-kutu', tabindex: '-1' });
        kutu.checked = !!f.checked;
        if (this.kilitli) kutu.disabled = true;
        ic.append(kutu, this.metinEl(b));
        if (f.checked) el.classList.add('isaretli');
        break;
      }
      case 'toggle': ic.append(h('button', { class: 'toggle-ok' + (toggleAcik(id) ? ' acik' : ''), contenteditable: 'false', text: '▸' }), this.metinEl(b)); break;
      case 'callout': {
        if (!f.block_color) el.classList.add('renk-gray_background');
        ic.append(h('button', { class: 'callout-ikon', contenteditable: 'false', text: f.page_icon || '💡' }), this.metinEl(b));
        break;
      }
      case 'code': ic.append(this.kodCiz(b)); break;
      case 'divider': ic.append(h('hr')); break;
      case 'drawing': ic.append(this.cizimCiz(b)); break;
      case 'equation': {
        const tex = rtMetin(b.properties?.title);
        ic.append(h('div', { class: 'denklem' + (tex ? '' : ' bos-medya'), html: tex ? texMathml(tex, true) : '∑ TeX denklemi eklemek için tıklayın' }));
        break;
      }
      case 'image': case 'video': case 'file': case 'bookmark': case 'embed': case 'audio': case 'pdf': ic.append(this.medyaCiz(b)); break;
      case 'transclusion_container': case 'transclusion_reference': {
        const kaynak = t === 'transclusion_container' ? id : f.transclusion_reference_pointer?.id;
        el.classList.add('senkron');
        ic.append(this.senkronBaslik(b, kaynak));
        if (t === 'transclusion_reference') {
          el.dataset.senkron = kaynak || '';
          const c = h('div', { class: 'cocuklar senkron-govde', dataset: { ebeveyn: kaynak || '' } });
          if (!kaynak) c.append(h('div', { class: 'soluk', text: 'Boş senkron bağlantı.' }));
          else if (!B[kaynak]) {
            c.append(h('div', { class: 'soluk', text: 'Senkron blok yükleniyor...' }));
            sayfaYukle(kaynak).then(() => this.blokYenile(id)).catch(() => { c.innerHTML = ''; c.append(h('div', { class: 'soluk', text: 'Orijinal senkron blok bulunamadı ya da silindi.' })); });
          } else if (B[kaynak].alive === false || B[kaynak].moved_to_trash) c.append(h('div', { class: 'soluk', text: 'Orijinal senkron blok silindi.' }));
          else this.cocuklariDoldur(c, kaynak, 0);
          el.append(c);
        }
        break;
      }
      case 'tab': ic.append(this.sekmeCiz(b)); break;
      case 'button': ic.append(this.butonCiz(b)); break;
      case 'table': ic.append(this.tabloCiz(b)); break;
      case 'column_list': {
        const sutunlar = h('div', { class: 'sutunlar' });
        for (const cid of canli(b.content)) {
          const s = h('div', { class: 'sutun', dataset: { id: cid }, style: { flex: String(B[cid].format?.column_ratio || 1) } });
          const c = h('div', { class: 'cocuklar', dataset: { ebeveyn: cid } });
          this.cocuklariDoldur(c, cid, 0);
          s.append(c);
          sutunlar.append(s);
        }
        ic.append(sutunlar);
        break;
      }
      case 'table_of_contents': ic.append(this.icindekiler()); break;
      case 'breadcrumb': ic.append(h('div', { class: 'blok-yol' }, ...this.yolParcalari())); break;
      case 'alias': {
        const hedef = f.alias_pointer?.id;
        const s = hedef ? sayfaAdi(hedef) : { baslik: 'Boş bağlantı', ikon: null };
        ic.append(h('div', { class: 'sayfa-bag baglanti-blok', dataset: hedef ? { git: hedef } : {}, title: 'Sayfaya bağlantı' },
          h('span', { class: 'sayfa-bag-ikon', text: s.ikon || '📄' }),
          h('span', { class: 'sayfa-bag-ad', text: s.baslik || 'Adsız' }),
          h('span', { class: 'baglanti-ok', text: '↗' })));
        break;
      }
      case 'page': case 'collection_view_page': {
        const s = sayfaAdi(id);
        ic.append(h('div', { class: 'sayfa-bag', dataset: { git: id } },
          h('span', { class: 'sayfa-bag-ikon', text: s.ikon || (t === 'page' ? '📄' : '🗃') }),
          h('span', { class: 'sayfa-bag-ad', text: baslikMetni(b) || 'Adsız' })));
        break;
      }
      case 'collection_view': {
        const kap = h('div', { class: 'db-satirici' });
        ic.append(kap);
        this.dbKur(kap, id, false);
        break;
      }
      default: ic.append(this.metinEl(b));
    }
    if (COCUK_ALABILIR.has(t) && t !== 'column') {
      const c = h('div', { class: 'cocuklar', dataset: { ebeveyn: id } });
      if ((t === 'toggle' || f.toggleable) && !toggleAcik(id)) c.hidden = true;
      if (t === 'transclusion_container' && !canli(b.content).length && !this.kilitli) {
        c.append(h('div', { class: 'toggle-bos', text: 'Boş senkron blok. Yazmak için tıklayın.', onclick: () => this.icineEkle(id) }));
      }
      this.cocuklariDoldur(c, id, derinlik + 1);
      if ((t === 'toggle' || (f.toggleable && toggleAcik(id))) && !canli(b.content).length && !this.kilitli) {
        c.append(h('div', { class: 'toggle-bos', text: 'Boş açılır liste. İçine blok eklemek için tıklayın.', onclick: () => this.icineEkle(id) }));
      }
      el.append(c);
    }
    if ((b.discussions || []).length) {
      el.append(h('button', { class: 'yorum-rozet', contenteditable: 'false', text: '💬 ' + b.discussions.length, onclick: () => yay('yorumlar-ac', { blokId: id }) }));
    }
    return el;
  }

  kodCiz(b) {
    const f = b.format || {};
    const dil = f.code_language || 'plain';
    const secim = h('select', { class: 'kod-dil', disabled: this.kilitli });
    if (!KOD_DILLERI.includes(dil)) secim.append(h('option', { value: dil, text: kodDilAdi(dil), selected: true }));
    for (const d of KOD_DILLERI) secim.append(h('option', { value: d, text: kodDilAdi(d), selected: d === dil }));
    secim.addEventListener('change', () => this.formatYaz('code_language', secim.value, b.id));
    const pre = h('pre', { class: 'metin kod' + (f.code_wrap === false ? ' sarmasiz' : ''), contenteditable: this.kilitli ? 'false' : 'true', spellcheck: 'false', dataset: { id: b.id, dil } });
    const metin = rtMetin(b.properties?.title);
    pre.innerHTML = kodRenklendir(metin, dil) + (metin.endsWith('\n') ? '<br>' : '');
    if (!metin) pre.classList.add('bos');
    return h('div', { class: 'kod-kap' },
      h('div', { class: 'kod-ust', contenteditable: 'false' }, secim,
        h('button', { class: 'kucuk-dugme', text: 'Kopyala', onclick: () => panoyaKopyala(rtMetin(B[b.id].properties?.title)) }),
        h('button', { class: 'kucuk-dugme', text: f.code_wrap === false ? 'Sar' : 'Sarma', onclick: () => this.formatYaz('code_wrap', f.code_wrap === false, b.id) })),
      pre);
  }

  medyaCiz(b) {
    const f = b.format || {};
    const src = f.display_source;
    const t = b.type;
    if (!src) {
      const adlar = { image: '🖼 Resim ekle', video: '🎬 Video ekle', file: '📎 Dosya ekle', bookmark: '🔖 Yer imi ekle', embed: '🧩 Gömülü içerik ekle', audio: '🎵 Ses dosyası ekle', pdf: '📕 PDF ekle' };
      return h('div', { class: 'bos-medya', dataset: { medya: b.id }, text: adlar[t] });
    }
    if (t === 'image') {
      const fig = h('figure', { class: 'resim', style: f.block_width ? { width: f.block_width + 'px' } : {} },
        h('img', { src, alt: rtMetin(b.properties?.title), loading: 'lazy' }),
        !this.kilitli ? h('span', { class: 'resim-boyut', contenteditable: 'false', dataset: { boyut: b.id } }) : null);
      const alt = this.metinEl(b, 'altyazi');
      alt.dataset.ph = 'Açıklama ekle';
      return h('div', {}, fig, alt);
    }
    if (t === 'video') {
      const yt = youtube(src);
      return yt ? h('iframe', { class: 'gomu video', src: yt, allowfullscreen: true, sandbox: 'allow-scripts allow-same-origin allow-presentation allow-popups' })
        : h('video', { class: 'video', src, controls: true });
    }
    if (t === 'audio') {
      return h('div', { class: 'ses-kap' }, h('audio', { class: 'ses', src, controls: true, preload: 'metadata' }),
        f.file_name ? h('small', { class: 'soluk', text: f.file_name }) : null);
    }
    if (t === 'pdf') {
      return h('div', { class: 'pdf-kap' }, h('iframe', { class: 'gomu pdf', src, loading: 'lazy' }),
        h('a', { class: 'soluk kucuk-yazi', href: src, download: f.file_name || '', text: '⬇ ' + (f.file_name || 'PDF indir') }));
    }
    if (t === 'file') {
      return h('a', { class: 'dosya-kart', href: src, download: f.file_name || '' }, h('span', { text: '📎' }),
        h('span', { text: f.file_name || src }), h('small', { class: 'soluk', text: boyutYaz(f.file_size) }));
    }
    if (t === 'bookmark') {
      let alan = src;
      try { alan = new URL(guvenliUrl(src)).hostname; } catch { }
      // yer imi ilk cizildiginde sunucudan baslik, aciklama, kapak ve simge alinir
      if (src && !f.bookmark_denendi && !this.kilitli) setTimeout(() => this.yerImiOnizle(b.id), 0);
      const resim = u => (u && /^https?:/i.test(u) ? u : null);
      const kapak = resim(f.bookmark_cover), ikon = resim(f.bookmark_icon);
      const aciklama = rtMetin(b.properties?.description);
      return h('a', { class: 'yer-imi' + (!f.bookmark_denendi && src ? ' yukleniyor' : ''), href: guvenliUrl(src), target: '_blank', rel: 'noopener' },
        h('div', { class: 'yer-imi-govde' },
          h('div', { class: 'yer-imi-baslik', text: rtMetin(b.properties?.title) || alan }),
          aciklama ? h('div', { class: 'yer-imi-aciklama', text: aciklama }) : null,
          h('div', { class: 'yer-imi-url' },
            ikon ? h('img', { class: 'yer-imi-favicon', src: ikon, alt: '', referrerpolicy: 'no-referrer', onerror: e => e.target.remove() }) : null,
            h('span', { text: src }))),
        kapak ? h('div', { class: 'yer-imi-kapak' }, h('img', { src: kapak, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: e => e.target.parentNode.remove() }))
          : h('div', { class: 'yer-imi-ikon', text: '🔗' }));
    }
    const yt = youtube(src);
    return h('iframe', { class: 'gomu', src: yt || guvenliUrl(src), sandbox: 'allow-scripts allow-same-origin allow-popups allow-forms allow-presentation', loading: 'lazy' });
  }

  async yerImiOnizle(id) {
    const b = B[id];
    const src = b?.format?.display_source;
    if (!src || b.format.bookmark_denendi || this._onizleniyor?.has(id)) return;
    (this._onizleniyor ||= new Set()).add(id);
    let r = null;
    try { r = await istek('/onizleme', { method: 'POST', govde: { url: src } }); } catch { r = null; }
    this._onizleniyor.delete(id);
    if (!B[id] || B[id].format?.display_source !== src) return;
    const ops = [op.set('block', id, ['format', 'bookmark_denendi'], true)];
    b.format = { ...b.format, bookmark_denendi: true };
    if (r && !r.hata) {
      if (!rtMetin(b.properties?.title) && r.baslik) { b.properties = { ...b.properties, title: [[r.baslik]] }; ops.push(op.set('block', id, ['properties', 'title'], [[r.baslik]])); }
      if (r.aciklama) { b.properties = { ...b.properties, description: [[r.aciklama]] }; ops.push(op.set('block', id, ['properties', 'description'], [[r.aciklama]])); }
      for (const [k, v] of [['bookmark_cover', r.kapak], ['bookmark_icon', r.ikon]]) if (v) { b.format[k] = v; ops.push(op.set('block', id, ['format', k], v)); }
    }
    await tx(ops);
    this.blokYenile(id);
  }

  medyaSec(id, hedef) {
    const b = B[id];
    const yuklemeli = ['image', 'video', 'file', 'audio', 'pdf'].includes(b.type);
    const url = h('input', { class: 'giris', placeholder: b.type === 'bookmark' || b.type === 'embed' ? 'https://...' : 'Bağlantı yapıştırın...' });
    const kaydet = async (kaynak, ek = {}) => {
      p.kapat();
      // yer imi adresi degisince eski onizleme silinir, yenisi kart cizilirken alinir
      if (b.type === 'bookmark') ek = { ...ek, bookmark_denendi: null, bookmark_cover: null, bookmark_icon: null };
      b.format = { ...b.format, display_source: kaynak, ...ek };
      const ops = [op.set('block', id, ['format', 'display_source'], kaynak)];
      for (const [k, v] of Object.entries(ek)) ops.push(op.set('block', id, ['format', k], v));
      if (b.type === 'bookmark') {
        b.properties = { ...b.properties, title: [], description: [] };
        ops.push(op.set('block', id, ['properties', 'title'], []), op.set('block', id, ['properties', 'description'], []));
      }
      await tx(ops);
      this.blokYenile(id);
    };
    url.addEventListener('keydown', e => { if (e.key === 'Enter' && url.value.trim()) kaydet(url.value.trim()); });
    const dosya = h('input', { type: 'file', style: { display: 'none' }, accept: { image: 'image/*', video: 'video/*', audio: 'audio/*', pdf: 'application/pdf,.pdf' }[b.type] || '' });
    dosya.addEventListener('change', async () => {
      const d = dosya.files[0];
      if (!d) return;
      try { const r = await dosyaYukle(d); kaydet(r.url, { file_name: r.ad, file_size: r.boyut }); }
      catch (e) { bildir(e.message, 'hata'); }
    });
    const p = popover(hedef, h('div', { class: 'medya-secici' },
      yuklemeli ? h('button', { class: 'dugme mavi genis', text: 'Dosya yükle', onclick: () => dosya.click() }) : null, dosya,
      yuklemeli ? h('div', { class: 'soluk ortala', text: 'ya da' }) : null,
      url, h('button', { class: 'dugme genis', text: 'Bağlantıyı ekle', onclick: () => url.value.trim() && kaydet(url.value.trim()) })),
    { genislik: 380 });
    setTimeout(() => url.focus(), 0);
  }

  // basit tablo
  tabloCiz(b) {
    const f = b.format || {};
    const sutunlar = f.table_block_column_order || [];
    const tablo = h('table', { class: 'basit-tablo' + (f.table_block_column_header ? ' baslikli' : '') + (f.table_block_row_header ? ' satir-baslikli' : '') });
    for (const rid of canli(b.content)) {
      const satir = B[rid];
      const tr = h('tr', { dataset: { id: rid } });
      for (const c of sutunlar) {
        const hucre = h('div', { class: 'metin hucre', contenteditable: this.kilitli ? 'false' : 'true', dataset: { satir: rid, sutun: c, tablo: b.id } });
        metinYaz(hucre, satir.properties?.[c]);
        hucre.classList.remove('bos');
        tr.append(h('td', {}, hucre));
      }
      tablo.append(tr);
    }
    return h('div', { class: 'basit-tablo-kap' }, h('div', { class: 'tablo-kaydir' }, tablo),
      !this.kilitli ? h('button', { class: 'tablo-ekle satir-ekle', text: '+', title: 'Satır ekle', onclick: () => this.tabloSatirEkle(b.id) }) : null,
      !this.kilitli ? h('button', { class: 'tablo-ekle sutun-ekle', text: '+', title: 'Sütun ekle', onclick: () => this.tabloSutunEkle(b.id) }) : null);
  }

  tabloSatirEkle(tabloId, konum = {}) {
    const r = blokOlusturOps(tabloId, { tip: 'table_row', konum });
    tx(r.ops);
    this.blokYenile(tabloId);
    return r.id;
  }

  tabloSutunEkle(tabloId, sonra) {
    const b = B[tabloId];
    const sira = [...(b.format.table_block_column_order || [])];
    const i = sonra ? sira.indexOf(sonra) + 1 : sira.length;
    sira.splice(i, 0, kisaId());
    this.formatYaz('table_block_column_order', sira, tabloId);
  }

  tabloMenusu(hucre, x, y) {
    const tabloId = hucre.dataset.tablo, rid = hucre.dataset.satir, col = hucre.dataset.sutun;
    const b = B[tabloId];
    menu({ left: x, top: y, bottom: y, right: x }, [
      { ad: 'Üstüne satır ekle', ikon: '↑', tik: () => this.tabloSatirEkle(tabloId, { before: rid }) },
      { ad: 'Altına satır ekle', ikon: '↓', tik: () => this.tabloSatirEkle(tabloId, { after: rid }) },
      { ad: 'Sağına sütun ekle', ikon: '→', tik: () => this.tabloSutunEkle(tabloId, col) },
      { ayirici: true },
      { ad: 'Başlık satırı', ikon: '▔', secili: !!b.format.table_block_column_header, tik: () => this.formatYaz('table_block_column_header', !b.format.table_block_column_header, tabloId) },
      { ad: 'Başlık sütunu', ikon: '▏', secili: !!b.format.table_block_row_header, tik: () => this.formatYaz('table_block_row_header', !b.format.table_block_row_header, tabloId) },
      { ayirici: true },
      { ad: 'Satırı sil', ikon: '🗑', tehlike: true, tik: () => { tx(blokSilOps(rid)); this.blokYenile(tabloId); } },
      { ad: 'Sütunu sil', ikon: '🗑', tehlike: true, tik: () => this.formatYaz('table_block_column_order', b.format.table_block_column_order.filter(c => c !== col), tabloId) },
    ]);
  }

  icindekiler() {
    const liste = h('div', { class: 'icindekiler' });
    const yuru = id => {
      for (const c of canli(B[id]?.content)) {
        const b = B[c];
        if (/^heading[123]$/.test(b.type)) {
          liste.append(h('a', { class: 'icindekiler-oge seviye' + b.type.slice(-1), text: baslikMetni(b) || 'Adsız başlık', dataset: { kaydir: c } }));
        }
        if (b.type !== 'page' && b.type !== 'collection_view') yuru(c);
      }
    };
    yuru(this.kokId);
    if (!liste.children.length) liste.append(h('div', { class: 'soluk', text: 'İçindekiler için sayfaya başlık ekleyin.' }));
    return liste;
  }

  yolParcalari() {
    const parca = [];
    for (const y of this.veri?.breadcrumb || []) parca.push(h('a', { text: y.baslik, dataset: { git: y.id } }), h('span', { text: ' / ' }));
    parca.push(h('span', { text: baslikMetni(this.kok) || 'Adsız' }));
    return parca;
  }

  dbKur(kap, blokId, tamSayfa) {
    const v = new VeriTabani(kap, blokId, { tamSayfa, kilitli: this.kilitli });
    this.dbler.set(blokId, v);
    v.yukle();
  }

  // canli: baska kullanicinin degisikligi
  // Degisiklik bildirimi gelince guncel kayitlar sunucudan cekilir. Odaktaki
  // bloga dokunulmaz (yazdigin metin ezilmez); ayni blok ayni anda yazilirsa son kaydeden kazanir.
  async canliGuncelle(o) {
    if (!this.kokId || !this.kok) return;
    if (o.tam) { await this.yenile(); return; }
    for (const [hostId, v] of this.dbler) {
      const kid = B[hostId]?.collection_id;
      if ((kid && o.koleksiyonlar.includes(kid)) || o.bloklar.includes(hostId) || (v.g && o.gorunumler.includes(v.g.id))) v.yenileSessiz();
    }
    const bu = o.sayfalar.includes(this.kokId);
    const ids = o.bloklar.filter(id => bu || B[id]);
    if (!ids.length) return;
    let r;
    try { r = await istek('/kayitlar', { method: 'POST', govde: { ids } }); } catch { return; }
    const odak = document.activeElement?.closest?.('.metin[data-id]');
    const odakId = odak && this.kap.contains(odak) ? odak.dataset.id : null;
    const imlec = odakId ? imlecAl(odak) : null;
    const kokEski = B[this.kokId];
    const yapisal = [], icerik = [];
    for (const [id, yeni] of Object.entries(r.bloklar)) {
      const eski = B[id];
      if (id === odakId && eski) { B[id] = { ...yeni, properties: eski.properties }; continue; }
      const cocukDegisti = JSON.stringify(eski?.content || []) !== JSON.stringify(yeni.content || []);
      B[id] = yeni;
      (cocukDegisti || !eski ? yapisal : icerik).push(id);
    }
    const kok = r.bloklar[this.kokId];
    if (kok && JSON.stringify(kok.format || {}) !== JSON.stringify(kokEski?.format || {})) { await this.yenile(); return; }
    if (kok && this.veri?.satir && odakId === null) { await this.yenile(); return; }
    if (kok && odakId !== this.kokId) {
      const hb = this.kap.querySelector('.sayfa-baslik');
      if (hb) metinYaz(hb, B[this.kokId].properties?.title);
      yay('baslik', { id: this.kokId, metin: baslikMetni(B[this.kokId]) });
    }
    for (const id of yapisal) id === this.kokId ? this.ebeveynYenile(id) : this.blokYenile(id);
    for (const id of icerik) if (id !== this.kokId) this.blokYenile(id);
    if (odakId && odakId !== this.kokId && !this.kap.contains(document.activeElement)) this.odakla(odakId, imlec ?? 'son');
    for (const id of [...yapisal, ...icerik]) {
      const el = this.kap.querySelector(`.blok[data-id="${CSS.escape(id)}"]`);
      if (el) { el.classList.add('canli-isik'); el.dataset.kim = o.kim || ''; setTimeout(() => el.classList.remove('canli-isik'), 1600); }
    }
  }

  blokYenile(id) {
    const eski = this.kap.querySelector(`.blok[data-id="${CSS.escape(id)}"]`);
    // senkron blogun orijinali bu sayfada degilse referanslari, sekme paneliyse sekme blogunu yenile
    this.kap.querySelectorAll(`.blok[data-senkron="${CSS.escape(id)}"]`).forEach(r => r !== eski && this.blokYenile(r.dataset.id));
    if (!eski) { if (B[id]?.type === 'tab_panel') this.blokYenile(B[id].parent_id); return; }
    const b = B[id];
    if (!b || b.alive === false) { eski.remove(); return; }
    let no = 0;
    if (b.type === 'numbered_list') {
      const y = canli(B[b.parent_id]?.content);
      for (const s of y) { no = B[s].type === 'numbered_list' ? no + 1 : 0; if (s === id) break; }
    }
    eski.replaceWith(this.blokCiz(id, no, this.derinlik(id)));
  }

  derinlik(id) {
    let d = 0, p = B[id]?.parent_id;
    while (p && p !== this.kokId && B[p] && d < 20) { if (B[p].type !== 'column' && B[p].type !== 'column_list') d++; p = B[p].parent_id; }
    return d;
  }

  ebeveynYenile(ebeveynId) {
    if (ebeveynId === this.kokId) {
      const kap = this.kap.querySelector('.bloklar');
      if (!kap) return this.ciz();
      kap.innerHTML = '';
      this.cocuklariDoldur(kap, ebeveynId, 0);
      const oneri = this.kap.querySelector('.bos-ipucu, .bos-oneri');
      if (oneri && canli(this.kok.content).length) oneri.remove();
      return;
    }
    const b = B[ebeveynId];
    if (b && b.type === 'column') return this.blokYenile(b.parent_id);
    this.blokYenile(ebeveynId);
  }

  odakla(id, konum = 0) {
    const m = this.kap.querySelector(`.metin[data-id="${CSS.escape(id)}"]`);
    if (!m) return;
    m.focus();
    const b = B[id];
    const L = b.type === 'code' ? rtMetin(b.properties?.title).length : rtUzunluk(m.dataset.baslik ? this.kok.properties?.title : b.properties?.title);
    imlecKoy(m, konum === 'son' ? L : Math.min(konum, L));
  }

  blogaGit(id) {
    const el = this.kap.querySelector(`.blok[data-id="${CSS.escape(id)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    el.classList.add('parla');
    setTimeout(() => el.classList.remove('parla'), 1600);
  }

  baslikYansit({ id }) {
    if (!this.kokId) return;
    this.kap.querySelectorAll(`.sayfa-bag[data-git="${CSS.escape(id)}"] .sayfa-bag-ad`).forEach(e => { e.textContent = baslikMetni(B[id]) || 'Adsız'; });
    this.kap.querySelectorAll(`.bahsetme[data-p="${CSS.escape(id)}"] u`).forEach(e => { e.textContent = baslikMetni(B[id]) || 'Adsız'; });
  }

  async geriBaglantilar() {
    const id = this.kokId;
    try {
      const liste = await istek('/geri-baglantilar/' + id);
      if (id !== this.kokId || !liste.length) return;
      const ic = h('div', { class: 'geri-baglanti-liste', hidden: true },
        ...liste.map(s => h('a', { class: 'geri-baglanti', dataset: { git: s.id } }, (s.ikon || '📄') + ' ' + s.baslik)));
      this.geriBaglantiKap.append(h('button', { class: 'kucuk-dugme', text: `↗ ${liste.length} geri bağlantı`, onclick: () => { ic.hidden = !ic.hidden; } }), ic);
    } catch { /* sessiz */ }
  }

  // yazma
  metinKaydet(id, rt) {
    gecikmeli('t:' + id, op.set('block', id, ['properties', 'title'], rt));
  }

  girdi(e) {
    const m = e.target.closest?.('.metin');
    if (!m || !this.kap.contains(m)) return;
    if (m.dataset.baslik) return this.baslikGirdi(m);
    if (m.classList.contains('hucre')) {
      const rid = m.dataset.satir, col = m.dataset.sutun;
      const rt = domRt(m);
      (B[rid].properties ||= {})[col] = rt;
      gecikmeli('h:' + rid + col, op.set('block', rid, ['properties', col], rt));
      return;
    }
    const id = m.dataset.id;
    const b = B[id];
    if (!b) return;
    if (b.type === 'code') {
      const t = m.textContent.replace(/​/g, '');
      b.properties = { ...b.properties, title: t ? [[t]] : [] };
      m.classList.toggle('bos', !t);
      this.metinKaydet(id, b.properties.title);
      return;
    }
    const rt = domRt(m);
    b.properties = { ...b.properties, title: rt };
    m.classList.toggle('bos', !rtUzunluk(rt));
    if (e.inputType === 'insertText' && !e.isComposing) {
      if (this.mdBlok(m, b, e.data)) return;
      if (this.mdSatirIci(m, b)) return;
    }
    this.metinKaydet(id, rt);
    this.menuTakip(m, e);
  }

  baslikGirdi(m) {
    const rt = domRt(m).filter(p => !(p[1] || []).some(x => ['p', 'd', 'e'].includes(x[0])));
    const b = this.kok;
    b.properties = { ...b.properties, title: rt };
    m.classList.toggle('bos', !rtUzunluk(rt));
    const ad = rtMetin(rt);
    gecikmeli('t:' + b.id, op.set('block', b.id, ['properties', 'title'], rt));
    if (b.type === 'collection_view_page' && b.collection_id) gecikmeli('k:' + b.collection_id, op.set('collection', b.collection_id, ['name'], ad));
    const s = durum.sayfalar.get(b.id);
    if (s) s.baslik = ad || 'Adsız';
    yay('baslik', { id: b.id, metin: ad });
  }

  mdBlok(m, b, veri) {
    if (!METIN_TIPLERI.has(b.type)) return false;
    const c = imlecAl(m);
    const rt = b.properties.title;
    const metin = rtMetin(rt);
    const once = metin.slice(0, c);
    const KURAL = { '#': 'heading1', '##': 'heading2', '###': 'heading3', '####': 'heading4', '-': 'bulleted_list', '*': 'bulleted_list', '+': 'bulleted_list', '1.': 'numbered_list', '[]': 'todo', '[ ]': 'todo', '>': 'toggle', '"': 'quote', '|': 'quote' };
    if (veri === ' ' && KURAL[once.slice(0, -1)] && b.type !== 'code') {
      const tip = KURAL[once.slice(0, -1)];
      if (tip === b.type && tip !== 'text') return false;
      this.tipDegistir(b.id, tip, { rt: rtDilim(rt, c), imlec: 0 });
      return true;
    }
    if (veri === '`' && once === '```') {
      this.tipDegistir(b.id, 'code', { rt: rtDilim(rt, c), imlec: 0 });
      return true;
    }
    if (veri === '-' && metin === '---') {
      const sonraki = blokOlusturOps(b.parent_id, { konum: { after: b.id } });
      bekleyeniAl('t:' + b.id);
      b.type = 'divider'; b.properties.title = [];
      tx([op.set('block', b.id, ['type'], 'divider'), op.set('block', b.id, ['properties', 'title'], []), ...sonraki.ops]);
      this.ebeveynYenile(b.parent_id);
      this.odakla(sonraki.id, 0);
      return true;
    }
    return false;
  }

  mdSatirIci(m, b) {
    const c = imlecAl(m);
    if (c === null) return false;
    const rt = b.properties.title;
    const once = rtMetin(rt).slice(0, c);
    const KURALLAR = [
      [/\*\*([^*\n]+)\*\*$/, 2, ['b']], [/~~([^~\n]+)~~$/, 2, ['s']], [/(?:^|[^*])\*([^*\n]+)\*$/, 1, ['i']],
      [/(?:^|[^_\w])_([^_\n]+)_$/, 1, ['i']], [/`([^`\n]+)`$/, 1, ['c']], [/\$\$([^$\n]+)\$\$$/, 2, 'denklem'],
    ];
    for (const [re, n, isaret] of KURALLAR) {
      const mm = re.exec(once);
      if (!mm) continue;
      const ic = mm[1];
      const bas = c - ic.length - 2 * n;
      let yeni;
      let son;
      if (isaret === 'denklem') {
        yeni = rtBirlestir(rtDilim(rt, 0, bas), [['⁍', [['e', ic]]]], rtDilim(rt, c));
        son = bas + 1;
      } else {
        yeni = rtBirlestir(rtDilim(rt, 0, bas), rtBicim(rtDilim(rt, bas + n, c - n), 0, ic.length, isaret, true), rtDilim(rt, c));
        son = bas + ic.length;
      }
      b.properties.title = yeni;
      metinYaz(m, yeni);
      imlecKoy(m, son);
      this.imleciDisariAl(m);
      this.metinKaydet(b.id, yeni);
      return true;
    }
    return false;
  }

  // Bicimli metnin sonundaki imleci bicimin disina cikarir (yazilan yeni metin kalin olmasin).
  imleciDisariAl(m) {
    const s = getSelection();
    if (!s.rangeCount) return;
    let n = s.getRangeAt(0).startContainer;
    if (n.nodeType === 3 && s.getRangeAt(0).startOffset !== n.length) return;
    let dis = null;
    while (n && n !== m) { if (n.nodeType === 1 && /^(B|I|U|S|CODE|A|SPAN)$/.test(n.nodeName)) dis = n; n = n.parentNode; }
    if (!dis) return;
    const bosluk = document.createTextNode('​');
    dis.after(bosluk);
    const r = document.createRange();
    r.setStart(bosluk, 1);
    s.removeAllRanges();
    s.addRange(r);
  }

  tipDegistir(id, tip, { rt, imlec, format } = {}) {
    const b = B[id];
    const ops = [];
    const bekleyen = bekleyeniAl('t:' + id);
    const eskiTip = b.type;
    b.type = tip;
    ops.push(op.set('block', id, ['type'], tip));
    if (rt !== undefined) { b.properties = { ...b.properties, title: rt }; ops.push(op.set('block', id, ['properties', 'title'], rt)); }
    else if (bekleyen) ops.push(bekleyen);
    if (tip === 'code' && rt === undefined) {
      const duz = rtMetin(b.properties.title);
      b.properties.title = duz ? [[duz]] : [];
      ops.push(op.set('block', id, ['properties', 'title'], b.properties.title));
    }
    for (const [k, v] of Object.entries(format || {})) { b.format = { ...b.format, [k]: v }; ops.push(op.set('block', id, ['format', k], v)); }
    tx(ops);
    if (tip === 'page' || eskiTip === 'page') yay('agac', null);
    const ebeveyn = b.parent_id;
    if (tip === 'numbered_list' || eskiTip === 'numbered_list') this.ebeveynYenile(ebeveyn); else this.blokYenile(id);
    if (imlec !== undefined) this.odakla(id, imlec);
    return ops;
  }

  // klavye
  tus(e) {
    if (this.acikMenu && (this.slash || this.bahset)) {
      if (e.key === 'Escape') { e.preventDefault(); this.menuKapat(); return; }
      if (['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key) && this.acikMenu.tus(e)) { e.preventDefault(); return; }
    }
    const m = e.target.closest?.('.metin');
    if (!m || !this.kap.contains(m)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (m.dataset.baslik) {
      if (e.key === 'Enter') { e.preventDefault(); this.baslikEnter(); }
      else if (e.key === 'ArrowDown') { const ilk = this.duzenlenebilirler()[1]; if (ilk) { e.preventDefault(); this.odakla(ilk.dataset.id, 0); } }
      return;
    }
    if (m.classList.contains('hucre')) return this.hucreTus(e, m);
    if (m.classList.contains('altyazi')) {
      if (e.key === 'Enter') { e.preventDefault(); const o = this.komsuMetin(m, 1); if (o) this.odakla(o.dataset.id, 0); }
      if (e.key === 'Backspace' && imlecAl(m) === 0 && getSelection().isCollapsed) e.preventDefault();
      return;
    }
    const id = m.dataset.id;
    const b = B[id];
    if (!b) return;
    const k = e.key.toLowerCase();

    if (ctrl && !e.shiftKey && !e.altKey) {
      const bicim = { b: ['b'], i: ['i'], u: ['_'], e: ['c'] }[k];
      if (bicim && b.type !== 'code') { e.preventDefault(); this.bicimUygula(m, bicim); return; }
      if (k === 'k' && b.type !== 'code') { e.preventDefault(); this.baglantiEkle(m); return; }
      if (k === 'd') { e.preventDefault(); this.cogalt([id]); return; }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (b.type === 'todo') this.todoDegistir(id);
        if (b.type === 'toggle') this.toggleDegistir(id);
        return;
      }
    }
    if (ctrl && e.shiftKey && k === 's') { e.preventDefault(); this.bicimUygula(m, ['s']); return; }
    if (ctrl && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); this.yukariAsagiTasi(id, e.key === 'ArrowUp' ? -1 : 1); return; }
    if (ctrl && e.altKey && /^[0-9]$/.test(e.key)) {
      const tip = ['text', 'heading1', 'heading2', 'heading3', 'todo', 'bulleted_list', 'numbered_list', 'toggle', 'code', 'page'][+e.key];
      e.preventDefault();
      this.donustur(id, tip);
      return;
    }

    if (b.type === 'code') {
      if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); return; }
      if (e.key === 'Enter' && !ctrl) { e.preventDefault(); this.kodSatirSonu(m, b); return; }
    }

    switch (e.key) {
      case 'Enter':
        if (e.shiftKey) { e.preventDefault(); this.satirSonu(m, b); return; }
        e.preventDefault();
        this.enter(id, m);
        return;
      case 'Backspace': {
        const s = secimAraligi(m);
        if (s && s.bos && s.a === 0) { e.preventDefault(); this.geriSil(id); }
        return;
      }
      case 'Delete': {
        const s = secimAraligi(m);
        const L = b.type === 'code' ? rtMetin(b.properties.title).length : rtUzunluk(b.properties.title);
        if (s && s.bos && s.a === L) { const sonraki = this.komsuMetin(m, 1); if (sonraki && !sonraki.dataset.baslik) { e.preventDefault(); this.birlestir(id, sonraki.dataset.id); } }
        return;
      }
      case 'Tab':
        e.preventDefault();
        e.shiftKey ? this.cikinti(id) : this.girinti(id);
        return;
      case 'ArrowUp':
        if (ilkSatirda(m)) { const o = this.komsuMetin(m, -1); if (o) { e.preventDefault(); this.odakla(o.dataset.id, 'son'); } }
        return;
      case 'ArrowDown':
        if (sonSatirda(m)) { const o = this.komsuMetin(m, 1); if (o) { e.preventDefault(); this.odakla(o.dataset.id, 0); } }
        return;
      case 'ArrowLeft': {
        const s = secimAraligi(m);
        if (s && s.bos && s.a === 0) { const o = this.komsuMetin(m, -1); if (o) { e.preventDefault(); this.odakla(o.dataset.id, 'son'); } }
        return;
      }
      case 'ArrowRight': {
        const s = secimAraligi(m);
        const L = rtUzunluk(b.properties.title);
        if (s && s.bos && s.a >= L) { const o = this.komsuMetin(m, 1); if (o) { e.preventDefault(); this.odakla(o.dataset.id, 0); } }
        return;
      }
      case 'Escape':
        e.preventDefault();
        m.blur();
        this.sec([id]);
        return;
    }
  }

  duzenlenebilirler() {
    return [...this.kap.querySelectorAll('.metin:not(.hucre)')].filter(x => !x.closest('.db, .yorum-kutu, .satir-ozellik'));
  }
  komsuMetin(m, yon) {
    const liste = this.duzenlenebilirler();
    const i = liste.indexOf(m);
    return liste[i + yon] || null;
  }

  baslikEnter() {
    const b = this.kok;
    if (b.type === 'collection_view_page') return;
    const r = blokOlusturOps(b.id, { konum: { basa: true } });
    tx(r.ops);
    this.ebeveynYenile(b.id);
    this.odakla(r.id, 0);
  }

  satirSonu(m, b) {
    const s = secimAraligi(m);
    const rt = b.properties.title;
    const yeni = rtBirlestir(rtDilim(rt, 0, s.a), [['\n']], rtDilim(rt, s.b));
    b.properties.title = yeni;
    metinYaz(m, yeni);
    imlecKoy(m, s.a + 1);
    this.metinKaydet(b.id, yeni);
  }

  kodSatirSonu(m, b) {
    const s = secimAraligi(m);
    const metin = rtMetin(b.properties.title);
    const satirBasi = metin.lastIndexOf('\n', s.a - 1) + 1;
    const girinti = /^[ \t]*/.exec(metin.slice(satirBasi, s.a))[0] + (/[:{([]\s*$/.test(metin.slice(satirBasi, s.a)) ? '  ' : '');
    const yeni = metin.slice(0, s.a) + '\n' + girinti + metin.slice(s.b);
    b.properties.title = [[yeni]];
    m.innerHTML = kodRenklendir(yeni, m.dataset.dil) + (yeni.endsWith('\n') ? '<br>' : '');
    imlecKoy(m, s.a + 1 + girinti.length);
    this.metinKaydet(b.id, b.properties.title);
  }

  enter(id, m) {
    const b = B[id];
    const rt = b.properties.title || [];
    const s = secimAraligi(m) || { a: rtUzunluk(rt), b: rtUzunluk(rt) };
    if (LISTE_TIPLERI.has(b.type) && !rtUzunluk(rt)) {
      const p = B[b.parent_id];
      if (p && p.id !== this.kokId && LISTE_TIPLERI.has(p.type)) this.cikinti(id);
      else this.tipDegistir(id, 'text', { imlec: 0 });
      return;
    }
    const ayniTip = ['bulleted_list', 'numbered_list', 'todo', 'toggle'].includes(b.type) ? b.type : 'text';
    if (s.a === 0 && rtUzunluk(rt) > 0) {
      const r = blokOlusturOps(b.parent_id, { tip: ayniTip, konum: { before: id }, format: ayniTip === 'todo' ? { checked: false } : {} });
      tx(r.ops);
      this.ebeveynYenile(b.parent_id);
      this.odakla(id, 0);
      return;
    }
    const sol = rtDilim(rt, 0, s.a), sag = rtDilim(rt, s.b);
    bekleyeniAl('t:' + id);
    b.properties.title = sol;
    const ops = [op.set('block', id, ['properties', 'title'], sol)];
    let r;
    if (b.type === 'toggle' && toggleAcik(id)) {
      r = blokOlusturOps(id, { tip: 'text', rt: sag, konum: { basa: true } });
    } else {
      r = blokOlusturOps(b.parent_id, { tip: ayniTip, rt: sag, konum: { after: id }, format: ayniTip === 'todo' ? { checked: false } : {} });
    }
    tx([...ops, ...r.ops]);
    this.ebeveynYenile(B[r.id].parent_id);
    this.odakla(r.id, 0);
  }

  geriSil(id) {
    const b = B[id];
    if (b.type !== 'text' && METIN_TIPLERI.has(b.type)) { this.tipDegistir(id, 'text', { imlec: 0 }); return; }
    const p = B[b.parent_id];
    if (p && p.id !== this.kokId && LISTE_TIPLERI.has(p.type) && b.type === 'text' && canli(p.content).at(-1) === id) { this.cikinti(id); return; }
    const m = this.kap.querySelector(`.metin[data-id="${CSS.escape(id)}"]`);
    const onceki = m && this.komsuMetin(m, -1);
    const bos = b.type === 'code' ? !rtMetin(b.properties?.title) : !rtUzunluk(b.properties?.title);
    if (!onceki) return;
    if (onceki.dataset.baslik) {
      if (bos && canli(this.kok.content).length > 1) { tx(blokSilOps(id)); this.ebeveynYenile(b.parent_id); }
      this.odakla(this.kokId, 'son');
      return;
    }
    // onceki duzenlenebilir blok ile aradaki duzenlenemeyen bloklar (ayirici, resim...) varsa once onlari sil
    const kardesler = canli(B[b.parent_id]?.content);
    const i = kardesler.indexOf(id);
    const oncekiKardes = i > 0 ? B[kardesler[i - 1]] : null;
    if (oncekiKardes && !METIN_TIPLERI.has(oncekiKardes.type) && oncekiKardes.type !== 'code' && !canli(oncekiKardes.content).length) {
      if (bos) { tx(blokSilOps(id)); this.ebeveynYenile(b.parent_id); this.sec([oncekiKardes.id]); }
      else { tx(blokSilOps(oncekiKardes.id)); this.ebeveynYenile(b.parent_id); this.odakla(id, 0); }
      return;
    }
    this.birlestir(onceki.dataset.id, id);
  }

  birlestir(hedefId, kaynakId) {
    const hedef = B[hedefId], kaynak = B[kaynakId];
    if (!hedef || !kaynak || hedef.type === 'code' || kaynak.type === 'code' && hedef.type !== 'code') {
      if (kaynak && !rtUzunluk(kaynak.properties?.title)) { tx(blokSilOps(kaynakId)); this.ebeveynYenile(kaynak.parent_id); this.odakla(hedefId, 'son'); }
      return;
    }
    bekleyeniAl('t:' + hedefId);
    bekleyeniAl('t:' + kaynakId);
    const L = rtUzunluk(hedef.properties.title);
    const yeni = rtBirlestir(hedef.properties.title, kaynak.properties.title);
    hedef.properties.title = yeni;
    const ops = [op.set('block', hedefId, ['properties', 'title'], yeni)];
    let son = canli(hedef.content).at(-1);
    for (const c of canli(kaynak.content)) { ops.push(...tasimaOps(c, hedefId, 'block', son ? { after: son } : {})); son = c; }
    const kaynakEbeveyn = kaynak.parent_id;
    ops.push(...blokSilOps(kaynakId));
    tx(ops);
    this.ebeveynYenile(kaynakEbeveyn);
    if (hedef.parent_id !== kaynakEbeveyn) this.ebeveynYenile(hedef.parent_id);
    this.odakla(hedefId, L);
  }

  girinti(id) {
    const b = B[id];
    const kardesler = canli(B[b.parent_id]?.content);
    const i = kardesler.indexOf(id);
    if (i <= 0) return;
    const yeniEbeveyn = B[kardesler[i - 1]];
    if (!COCUK_ALABILIR.has(yeniEbeveyn.type) || yeniEbeveyn.type === 'column') return;
    const c = this.imlecNerede(id);
    const eski = b.parent_id;
    const son = canli(yeniEbeveyn.content).at(-1);
    tx(tasimaOps(id, yeniEbeveyn.id, 'block', son ? { after: son } : {}));
    if (yeniEbeveyn.type === 'toggle') localStorage.setItem('toggle:' + yeniEbeveyn.id, '1');
    this.ebeveynYenile(eski);
    this.odakla(id, c);
  }

  cikinti(id) {
    const b = B[id];
    const p = B[b.parent_id];
    if (!p || p.id === this.kokId || p.type === 'column' || p.parent_table === 'space') return;
    const c = this.imlecNerede(id);
    tx(tasimaOps(id, p.parent_id, p.parent_table || 'block', { after: p.id }));
    this.ebeveynYenile(p.parent_id === this.kokId ? this.kokId : p.parent_id);
    this.odakla(id, c);
  }

  imlecNerede(id) {
    const m = this.kap.querySelector(`.metin[data-id="${CSS.escape(id)}"]`);
    return (m && imlecAl(m)) ?? 0;
  }

  yukariAsagiTasi(id, yon) {
    const b = B[id];
    const kardesler = canli(B[b.parent_id]?.content);
    const i = kardesler.indexOf(id);
    const j = i + yon;
    if (j < 0 || j >= kardesler.length) return;
    const c = this.imlecNerede(id);
    tx(tasimaOps(id, b.parent_id, 'block', yon < 0 ? { before: kardesler[j] } : { after: kardesler[j] }));
    this.ebeveynYenile(b.parent_id);
    this.odakla(id, c);
  }

  icineEkle(id) {
    const r = blokOlusturOps(id, { konum: { basa: true } });
    tx(r.ops);
    this.blokYenile(id);
    this.odakla(r.id, 0);
  }

  sonaTikla() {
    if (this.kilitli) return;
    const kok = this.kok;
    const son = canli(kok.content).at(-1);
    if (son && B[son].type === 'text' && !rtUzunluk(B[son].properties?.title)) { this.odakla(son, 0); return; }
    const r = blokOlusturOps(kok.id);
    tx(r.ops);
    this.ebeveynYenile(kok.id);
    this.odakla(r.id, 0);
  }

  todoDegistir(id) {
    const b = B[id];
    b.format = { ...b.format, checked: !b.format?.checked };
    tx([op.set('block', id, ['format', 'checked'], b.format.checked)]);
    const el = this.kap.querySelector(`.blok[data-id="${CSS.escape(id)}"]`);
    if (el) { el.classList.toggle('isaretli', b.format.checked); const k = el.querySelector(':scope > .blok-ic .todo-kutu'); if (k) k.checked = b.format.checked; }
  }

  // senkron blok (transclusion_container / transclusion_reference)
  senkronBaslik(b, kaynak) {
    const orijinal = b.type === 'transclusion_container';
    const bilgi = h('span', { class: 'senkron-bilgi', text: orijinal ? '⟳ Senkron blok' : '⟳ Senkron kopya' });
    if (kaynak) istek('/senkron/' + kaynak).then(r => {
      bilgi.textContent = orijinal ? `⟳ Senkron blok · ${r.kullanim.length + 1} sayfada` : `⟳ Orijinali: ${r.kaynak_baslik || 'Adsız'}`;
      bilgi.dataset.kaynakSayfa = r.kaynak_sayfa || '';
    }).catch(() => {});
    return h('div', { class: 'senkron-baslik', contenteditable: 'false' }, bilgi,
      !orijinal ? h('button', { class: 'kucuk-dugme', text: 'Orijinali aç ↗', onclick: () => bilgi.dataset.kaynakSayfa && yay('git', bilgi.dataset.kaynakSayfa) }) : null,
      !this.kilitli && orijinal ? h('button', { class: 'kucuk-dugme', text: 'Başka sayfaya ekle', onclick: e => this.senkronEkle(b.id, e.currentTarget) }) : null,
      !this.kilitli ? h('button', { class: 'kucuk-dugme', text: 'Senkronu kaldır', onclick: () => this.senkronuKaldir(b.id) }) : null);
  }

  async senkronEkle(kaynak, hedef) {
    const liste = await sayfaAdlariniYukle();
    menu(hedef, liste.filter(s => !s.koleksiyon && s.id !== this.kokId).map(s => ({ ad: s.baslik, ikon: s.ikon || '📄', tik: async () => {
      if (!B[s.id]?.content) await sayfaYukle(s.id);
      const r = blokOlusturOps(s.id, { tip: 'transclusion_reference', format: { transclusion_reference_pointer: { id: kaynak, table: 'block', spaceId: durum.spaceId } } });
      await tx(r.ops);
      bildir(`Senkron kopya "${s.baslik}" sayfasının sonuna eklendi`);
      this.blokYenile(kaynak);
    } })), { filtre: true, genislik: 300 });
  }

  async senkronuKaldir(id) {
    const b = B[id];
    const ops = [];
    let onceki = id;
    if (b.type === 'transclusion_container') {
      if (!(await onayla('Senkron kaldırılsın mı? İçerik bu sayfada normal bloklar olarak kalır, diğer sayfalardaki kopyalar boş kalır.', { evet: 'Kaldır' }))) return;
      for (const cid of canli(b.content)) { ops.push(...tasimaOps(cid, b.parent_id, 'block', { after: onceki })); onceki = cid; }
    } else {
      const kaynak = b.format?.transclusion_reference_pointer?.id;
      if (kaynak && B[kaynak]) for (const cid of canli(B[kaynak].content)) {
        const k = await kopyalaOps(cid, b.parent_id, 'block', { after: onceki });
        ops.push(...k.ops); onceki = k.id;
      }
    }
    ops.push(...blokSilOps(id));
    await tx(ops);
    this.ebeveynYenile(b.parent_id);
  }

  // sekmeler blogu
  sekmeCiz(b) {
    const paneller = canli(b.content).filter(p => B[p]?.type === 'tab_panel');
    let aktif = localStorage.getItem('sekme:' + b.id);
    if (!paneller.includes(aktif)) aktif = paneller[0];
    const ust = h('div', { class: 'sekme-ust', contenteditable: 'false' },
      ...paneller.map(pid => h('button', {
        class: 'sekme-dugme' + (pid === aktif ? ' aktif' : ''), text: baslikMetni(B[pid]) || 'Adsız sekme', title: 'Çift tıkla: yeniden adlandır · Sağ tık: menü',
        onclick: () => { localStorage.setItem('sekme:' + b.id, pid); this.blokYenile(b.id); },
        ondblclick: () => !this.kilitli && this.sekmeAdlandir(pid),
        oncontextmenu: e => { e.preventDefault(); if (!this.kilitli) this.sekmeMenusu(b.id, pid, e.currentTarget); },
      })),
      !this.kilitli ? h('button', { class: 'sekme-dugme ekle', text: '+', title: 'Sekme ekle', onclick: () => this.sekmeEkle(b.id) }) : null);
    const govde = h('div', { class: 'cocuklar sekme-govde', dataset: { ebeveyn: aktif || '' } });
    if (aktif) {
      this.cocuklariDoldur(govde, aktif, 0);
      if (!canli(B[aktif].content).length && !this.kilitli) govde.append(h('div', { class: 'toggle-bos', text: 'Boş sekme. Yazmak için tıklayın.', onclick: () => this.icineEkle(aktif) }));
    }
    return h('div', { class: 'sekmeler-kap' }, ust, govde);
  }

  async sekmeEkle(tabId) {
    const n = canli(B[tabId].content).length + 1;
    const pn = blokOlusturOps(tabId, { tip: 'tab_panel', rt: [['Sekme ' + n]] });
    const t = blokOlusturOps(pn.id, {});
    await tx([...pn.ops, ...t.ops]);
    localStorage.setItem('sekme:' + tabId, pn.id);
    this.blokYenile(tabId);
    this.odakla(t.id, 0);
  }

  async sekmeAdlandir(pid) {
    const ad = await sor('Sekme adı', baslikMetni(B[pid]) || '');
    if (ad === null) return;
    B[pid].properties = { ...B[pid].properties, title: [[ad.trim() || 'Adsız sekme']] };
    await tx([op.set('block', pid, ['properties', 'title'], B[pid].properties.title)]);
    this.blokYenile(B[pid].parent_id);
  }

  sekmeMenusu(tabId, pid, hedef) {
    menu(hedef, [
      { ad: 'Yeniden adlandır', ikon: '✎', tik: () => this.sekmeAdlandir(pid) },
      { ad: 'Sola taşı', ikon: '←', tik: async () => { const l = canli(B[tabId].content); const i = l.indexOf(pid); if (i > 0) { await tx(tasimaOps(pid, tabId, 'block', { before: l[i - 1] })); this.blokYenile(tabId); } } },
      { ad: 'Sekmeyi sil', ikon: '🗑', tehlike: true, pasif: canli(B[tabId].content).length < 2, tik: async () => { if (canli(B[tabId].content).length < 2) return; await tx(blokSilOps(pid)); this.blokYenile(tabId); } },
    ]);
  }

  // buton blogu ve eylemleri
  butonCiz(b) {
    const a = b.format?.button || {};
    return h('div', { class: 'buton-kap', contenteditable: 'false' },
      h('button', { class: 'buton-blok', onclick: () => this.butonCalistir(b.id) }, h('span', { text: a.ikon || '⏺' }), h('span', { text: a.ad || 'Buton' })),
      !this.kilitli ? h('button', { class: 'kucuk-dugme buton-ayar', text: '⚙', title: 'Butonu düzenle', onclick: () => this.butonAyarla(b.id) }) : null,
      a.eylemler?.length ? null : h('span', { class: 'soluk kucuk-yazi', text: 'Eylem tanımlı değil' }));
  }

  async butonCalistir(id) {
    const a = B[id].format?.button || {};
    const eylemler = a.eylemler || [];
    if (!eylemler.length) { if (!this.kilitli) this.butonAyarla(id); return; }
    if (a.onay && !(await onayla(a.onay_metni || `"${a.ad}" çalıştırılsın mı?`, { evet: 'Çalıştır' }))) return;
    const simdiT = new Date();
    const degisken = m => String(m || '').replaceAll('{{bugun}}', tarihAnahtari(Date.now())).replaceAll('{{saat}}', simdiT.toTimeString().slice(0, 5))
      .replaceAll('{{tarih}}', simdiT.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }));
    for (const e of eylemler) {
      try {
        if (e.tip === 'ekle') {
          const liste = mdBloklar(degisken(e.metin));
          if (!liste.length) continue;
          const sonda = e.konum === 'sayfa_sonu';
          const ebeveyn = sonda ? this.kokId : B[id].parent_id;
          const r = bloklarEkleOps(ebeveyn, sonda ? {} : e.konum === 'ust' ? { before: id } : { after: id }, liste);
          await tx(r.ops);
          this.ebeveynYenile(ebeveyn);
        } else if (e.tip === 'satir' && e.kid) {
          const kols = await istek('/koleksiyonlar');
          const kol = kols.find(c => c.id === e.kid);
          if (!kol) { bildir('Butonun veritabanı bulunamadı', 'hata'); continue; }
          const rid = yeniId();
          await tx([op.set('block', rid, [], { type: 'page', properties: { title: [[degisken(e.baslik) || 'Yeni kayıt']] }, parent_id: kol.parent_id, parent_table: 'block', collection_id: kol.id })]);
          this.dbler.forEach(v => v.blok?.collection_id === kol.id && v.yenile());
          bildir(`"${kol.name}" veritabanına kayıt eklendi`);
          if (e.ac) yay('satir-ac', rid);
        } else if (e.tip === 'ac' && e.hedef) {
          if (/^https?:\/\//.test(e.hedef)) window.open(e.hedef, '_blank', 'noopener'); else yay('git', e.hedef);
        } else if (e.tip === 'bildir') {
          bildir(degisken(e.metin) || 'Tamam');
        }
      } catch (err) { bildir(err.message, 'hata'); }
    }
  }

  async butonAyarla(id) {
    const a = klon(B[id].format?.button) || { ad: 'Buton', ikon: '⏺', eylemler: [] };
    a.eylemler ||= [];
    const [sayfalar, kols] = await Promise.all([sayfaAdlariniYukle(), istek('/koleksiyonlar')]);
    const ad = h('input', { class: 'giris', value: a.ad || '' });
    const ikon = h('button', { class: 'dugme', text: a.ikon || '⏺', onclick: async e => { const em = await emojiSec(e.currentTarget, { kaldirilabilir: false }); if (em) { a.ikon = em; ikon.textContent = em; } } });
    const onay = h('input', { type: 'checkbox', checked: !!a.onay });
    const liste = h('div', { class: 'buton-eylemler' });
    const TIPLER = [['ekle', 'Blok ekle'], ['satir', 'Veritabanına kayıt ekle'], ['ac', 'Sayfa / bağlantı aç'], ['bildir', 'Bildirim göster']];
    const ciz = () => {
      liste.innerHTML = '';
      a.eylemler.forEach((e, i) => {
        const secim = h('select', { class: 'giris kucuk' }, ...TIPLER.map(([v, t]) => h('option', { value: v, text: t, selected: v === e.tip })));
        secim.addEventListener('change', () => { a.eylemler[i] = { tip: secim.value }; ciz(); });
        const alanlar = [];
        if (e.tip === 'ekle') {
          const ta = h('textarea', { class: 'giris kod-giris', rows: 3, placeholder: '- [ ] {{bugun}} günlük görev\n## Başlık (markdown)' }); ta.value = e.metin || '';
          ta.addEventListener('input', () => { e.metin = ta.value; });
          const k = h('select', { class: 'giris kucuk' }, ...[['alt', 'Butonun altına'], ['ust', 'Butonun üstüne'], ['sayfa_sonu', 'Sayfanın sonuna']].map(([v, t]) => h('option', { value: v, text: t, selected: (e.konum || 'alt') === v })));
          k.addEventListener('change', () => { e.konum = k.value; });
          alanlar.push(ta, k);
        } else if (e.tip === 'satir') {
          const k = h('select', { class: 'giris kucuk' }, h('option', { value: '', text: 'Veritabanı seçin' }), ...kols.map(c => h('option', { value: c.id, text: (c.icon || '🗃') + ' ' + c.name, selected: c.id === e.kid })));
          k.addEventListener('change', () => { e.kid = k.value; });
          const bas = h('input', { class: 'giris kucuk', placeholder: 'Başlık, ör. Toplantı {{tarih}}', value: e.baslik || '' });
          bas.addEventListener('input', () => { e.baslik = bas.value; });
          const ac = h('label', { class: 'kucuk-yazi' }, h('input', { type: 'checkbox', checked: !!e.ac, onchange: ev => { e.ac = ev.target.checked; } }), ' eklenen kaydı aç');
          alanlar.push(k, bas, ac);
        } else if (e.tip === 'ac') {
          const k = h('select', { class: 'giris kucuk' }, h('option', { value: '', text: 'Sayfa seçin' }), ...sayfalar.map(sf => h('option', { value: sf.id, text: (sf.ikon || '📄') + ' ' + sf.baslik, selected: sf.id === e.hedef })));
          const url = h('input', { class: 'giris kucuk', placeholder: 'ya da https://...', value: /^https?:/.test(e.hedef || '') ? e.hedef : '' });
          k.addEventListener('change', () => { e.hedef = k.value; url.value = ''; });
          url.addEventListener('input', () => { e.hedef = url.value.trim(); });
          alanlar.push(k, url);
        } else if (e.tip === 'bildir') {
          const m = h('input', { class: 'giris kucuk', placeholder: 'Mesaj, or. Kaydedildi {{saat}}', value: e.metin || '' });
          m.addEventListener('input', () => { e.metin = m.value; });
          alanlar.push(m);
        }
        liste.append(h('div', { class: 'buton-eylem' }, h('div', { class: 'satir' }, h('b', { text: (i + 1) + '.' }), secim,
          h('button', { class: 'kucuk-dugme', text: '🗑', onclick: () => { a.eylemler.splice(i, 1); ciz(); } })), ...alanlar));
      });
    };
    ciz();
    const kaydet = () => { a.ad = ad.value.trim() || 'Buton'; a.onay = onay.checked; md.kapat(); this.formatYaz('button', a, id); };
    const md = modal(h('div', { class: 'soru buton-ayar-kap' },
      h('h3', { text: 'Buton' }),
      h('div', { class: 'satir' }, ikon, ad),
      h('div', { class: 'menu-baslik', text: 'Eylemler (sırayla çalışır)' }), liste,
      h('button', { class: 'dugme kucuk', text: '+ Eylem ekle', onclick: () => { a.eylemler.push({ tip: 'ekle', konum: 'alt' }); ciz(); } }),
      h('label', { class: 'kucuk-yazi satir' }, onay, 'Çalıştırmadan önce onay sor'),
      h('p', { class: 'soluk kucuk-yazi', text: 'Değişkenler: {{bugun}} {{tarih}} {{saat}}' }),
      h('div', { class: 'soru-dugmeler' }, h('button', { class: 'dugme', text: 'Vazgeç', onclick: () => md.kapat() }), h('button', { class: 'dugme mavi', text: 'Kaydet', onclick: kaydet }))),
    { genislik: 520 });
    ad.focus();
  }

  // bagli veritabani icin koleksiyon secimi
  async sayfaSec(hedef) {
    const liste = (await sayfaAdlariniYukle()).filter(s => s.id !== this.kokId);
    if (!liste.length) { bildir('Bağlanacak başka sayfa yok'); return null; }
    return new Promise(coz => {
      menu(hedef, liste.map(s => ({ ad: s.baslik, ikon: s.ikon || '📄', tik: () => coz(s.id) })),
        { filtre: true, genislik: 300, kapaninca: () => setTimeout(() => coz(null), 0) });
    });
  }

  async koleksiyonSec(hedef) {
    const kols = await istek('/koleksiyonlar');
    if (!kols.length) { bildir('Henüz veritabanı yok'); return null; }
    return new Promise(coz => {
      menu(hedef, kols.map(c => ({ ad: c.name, ikon: c.icon || '🗃', aciklama: Object.keys(c.schema || {}).length + ' özellik', tik: () => coz(c.id) })),
        { filtre: true, genislik: 300, kapaninca: () => setTimeout(() => coz(null), 0) });
    });
  }

  toggleDegistir(id) {
    localStorage.setItem('toggle:' + id, toggleAcik(id) ? '0' : '1');
    this.blokYenile(id);
  }

  // satir ici bicim
  bicimUygula(m, isaret) {
    const s = secimAraligi(m);
    if (!s || s.bos) return;
    const id = m.dataset.id;
    const b = B[id];
    const yeni = rtBicim(b.properties.title, s.a, s.b, isaret);
    b.properties.title = yeni;
    metinYaz(m, yeni);
    imlecKoy(m, s.a, s.b);
    this.metinKaydet(id, yeni);
  }

  async baglantiEkle(m) {
    const s = secimAraligi(m);
    if (!s || s.bos) return;
    const id = m.dataset.id;
    const b = B[id];
    const mevcut = (rtDilim(b.properties.title, s.a, s.b)[0]?.[1] || []).find(x => x[0] === 'a');
    const url = await sor('Bağlantı', mevcut ? mevcut[1] : 'https://', { aciklama: 'Boş bırakırsanız bağlantı kaldırılır.' });
    if (url === null) return;
    const yeni = url.trim() ? rtBicim(b.properties.title, s.a, s.b, ['a', url.trim()], true) : rtBicim(b.properties.title, s.a, s.b, ['a'], false);
    b.properties.title = yeni;
    metinYaz(m, yeni);
    this.metinKaydet(id, yeni);
  }

  secimDegisti() {
    if (this._secimZaman) return;
    this._secimZaman = requestAnimationFrame(() => {
      this._secimZaman = null;
      const s = getSelection();
      if (!s.rangeCount || s.isCollapsed) return this.aracKapat();
      const r = s.getRangeAt(0);
      const kap = r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentElement;
      const m = kap?.closest('.metin');
      if (!m || !this.kap.contains(m) || m.classList.contains('kod') || m.dataset.baslik || m.classList.contains('hucre') || this.kilitli) return this.aracKapat();
      this.aracAc(m, r.getBoundingClientRect());
    });
  }

  aracAc(m, kutu) {
    if (!this.arac) {
      const d = (metin, baslik, f, sinif = '') => h('button', { class: 'arac-dugme ' + sinif, html: metin, title: baslik, onmousedown: e => { e.preventDefault(); f(e.currentTarget); } });
      this.arac = h('div', { class: 'secim-araci' },
        d('Dönüştür ▾', 'Blok tipini değiştir', el => this.blokMenusu(this.aracMetin.dataset.id, el, true)),
        h('span', { class: 'arac-ayirici' }),
        d('<b>B</b>', 'Kalın (Ctrl+B)', () => this.bicimUygula(this.aracMetin, ['b'])),
        d('<i>i</i>', 'İtalik (Ctrl+I)', () => this.bicimUygula(this.aracMetin, ['i'])),
        d('<u>U</u>', 'Altı çizili (Ctrl+U)', () => this.bicimUygula(this.aracMetin, ['_'])),
        d('<s>S</s>', 'Üstü çizili (Ctrl+Shift+S)', () => this.bicimUygula(this.aracMetin, ['s'])),
        d('&lt;/&gt;', 'Kod (Ctrl+E)', () => this.bicimUygula(this.aracMetin, ['c'])),
        d('√x', 'Denklem', () => this.secimiDenklemYap(this.aracMetin)),
        d('🔗', 'Bağlantı (Ctrl+K)', () => this.baglantiEkle(this.aracMetin)),
        d('A ▾', 'Renk', el => this.renkMenusu(el, secimAraligi(this.aracMetin))),
        h('span', { class: 'arac-ayirici' }),
        d('💬', 'Yorum', () => this.secimYorumu(this.aracMetin)));
      document.body.append(this.arac);
    }
    this.aracMetin = m;
    this.arac.hidden = false;
    const g = this.arac.offsetWidth;
    this.arac.style.left = Math.max(8, Math.min(innerWidth - g - 8, kutu.left + kutu.width / 2 - g / 2)) + 'px';
    this.arac.style.top = Math.max(8, kutu.top - 44) + 'px';
  }
  aracKapat() { if (this.arac) this.arac.hidden = true; }

  renkMenusu(el, secim) {
    const m = this.aracMetin;
    const ogeler = [{ baslik: 'Metin rengi' },
      ...RENKLER.map(([k, ad]) => ({ ad, ikonHtml: `<span class="renk-ornek renk-${k}">A</span>`, ikon: 'A', tik: () => this.bicimUygula2(m, ['h', k], secim) })),
      { baslik: 'Arka plan' },
      ...RENKLER.filter(([k]) => k !== 'default').map(([k, ad]) => ({ ad: ad + ' arka plan', ikonHtml: `<span class="renk-ornek renk-${k}_background">A</span>`, ikon: 'A', tik: () => this.bicimUygula2(m, ['h', k + '_background'], secim) }))];
    menu(el, ogeler, { genislik: 220 });
  }

  bicimUygula2(m, isaret, s) {
    if (!s) return;
    const b = B[m.dataset.id];
    const yeni = isaret[1] === 'default' ? rtBicim(b.properties.title, s.a, s.b, ['h'], false) : rtBicim(b.properties.title, s.a, s.b, isaret, true);
    b.properties.title = yeni;
    metinYaz(m, yeni);
    this.metinKaydet(b.id, yeni);
  }

  secimiDenklemYap(m) {
    const s = secimAraligi(m);
    if (!s || s.bos) return;
    const b = B[m.dataset.id];
    const tex = rtMetin(rtDilim(b.properties.title, s.a, s.b));
    const yeni = rtBirlestir(rtDilim(b.properties.title, 0, s.a), [['⁍', [['e', tex]]]], rtDilim(b.properties.title, s.b));
    b.properties.title = yeni;
    metinYaz(m, yeni);
    this.metinKaydet(b.id, yeni);
  }

  async secimYorumu(m) {
    const s = secimAraligi(m);
    if (!s || s.bos) return;
    const id = m.dataset.id;
    const b = B[id];
    const baglam = rtMetin(rtDilim(b.properties.title, s.a, s.b));
    const metin = await sor('Yorum ekle', '', { cokSatir: true, aciklama: `"${baglam.slice(0, 80)}" için. Ctrl+Enter ile gönderin.` });
    if (!metin || !metin.trim()) return;
    const did = yeniId(), cid = yeniId();
    bekleyeniAl('t:' + id);
    const yeni = rtBicim(b.properties.title, s.a, s.b, ['m', did], true);
    b.properties.title = yeni;
    b.discussions = [...(b.discussions || []), did];
    await tx([
      op.set('discussion', did, [], { parent_id: id, parent_table: 'block', context: baglam, comments: [cid] }),
      op.set('comment', cid, [], { parent_id: did, parent_table: 'discussion', text: [[metin.trim()]] }),
      op.set('block', id, ['properties', 'title'], yeni),
      op.listAfter('block', id, ['discussions'], did),
    ]);
    this.blokYenile(id);
    yay('yorumlar-ac', { blokId: id });
  }

  // / ve @ menuleri
  menuTakip(m, e) {
    const c = imlecAl(m);
    const metin = rtMetin(B[m.dataset.id].properties.title);
    if (e.inputType === 'insertText' && e.data === '/' && !this.slash) {
      this.menuKapat();
      this.slash = { id: m.dataset.id, bas: c - 1 };
      this.acikMenu = menu(imlecKutusu(), this.komutOgeleri(), { genislik: 300, kapaninca: () => { this.slash = null; this.acikMenu = null; } });
      return;
    }
    if (e.inputType === 'insertText' && (e.data === '@' || (e.data === '[' && metin[c - 2] === '[')) && !this.bahset) {
      this.menuKapat();
      this.bahset = { id: m.dataset.id, bas: c - (e.data === '@' ? 1 : 2) };
      this.bahsetMenusuAc('');
      return;
    }
    const takip = this.slash || this.bahset;
    if (!takip) return;
    if (takip.id !== m.dataset.id || c <= takip.bas || !'/@['.includes(metin[takip.bas])) { this.menuKapat(); return; }
    const sorgu = metin.slice(takip.bas + 1, c).replace(/^\[/, '');
    if (sorgu.length > 24 || /\s{2}/.test(sorgu)) { this.menuKapat(); return; }
    if (this.slash) {
      this.acikMenu.filtrele(sorgu);
      if (this.acikMenu.bosMu() && sorgu.length > 4) this.menuKapat();
    } else this.bahsetMenusuAc(sorgu);
  }

  menuKapat() {
    if (this.acikMenu) { const m = this.acikMenu; this.acikMenu = null; m.kapat(); }
    this.slash = null;
    this.bahset = null;
  }

  // "/sorgu" ya da "@sorgu" metnini bloktan siler, kalan imlec konumunu dondurur.
  tetikMetniniSil(takip) {
    const m = this.kap.querySelector(`.metin[data-id="${CSS.escape(takip.id)}"]`);
    const b = B[takip.id];
    const c = m ? imlecAl(m) ?? takip.bas + 1 : takip.bas + 1;
    const yeni = rtBirlestir(rtDilim(b.properties.title, 0, takip.bas), rtDilim(b.properties.title, Math.max(c, takip.bas + 1)));
    b.properties.title = yeni;
    if (m) metinYaz(m, yeni);
    return { m, b, konum: takip.bas };
  }

  komutOgeleri() {
    const takip = this.slash;
    return KOMUTLAR.map(k => k.baslik ? k : { ...k, tik: () => this.komutCalistir(k, takip) });
  }

  async komutCalistir(k, takip) {
    this.slash = null;
    if (!takip) return;
    const { m, b, konum } = this.tetikMetniniSil(takip);
    const bos = !rtUzunluk(b.properties.title);
    bekleyeniAl('t:' + b.id);
    const metinOp = op.set('block', b.id, ['properties', 'title'], b.properties.title);

    if (k.renk) {
      b.format = { ...b.format, block_color: k.renk === 'default' ? undefined : k.renk };
      tx([metinOp, op.set('block', b.id, ['format', 'block_color'], k.renk === 'default' ? null : k.renk)]);
      this.blokYenile(b.id);
      this.odakla(b.id, konum);
      return;
    }
    if (k.islem === 'bahset') {
      tx([metinOp]);
      const yeni = rtBirlestir(rtDilim(b.properties.title, 0, konum), [['@']], rtDilim(b.properties.title, konum));
      b.properties.title = yeni;
      metinYaz(m, yeni);
      imlecKoy(m, konum + 1);
      this.bahset = { id: b.id, bas: konum };
      m.focus();
      this.bahsetMenusuAc('');
      return;
    }
    if (k.islem === 'tarih' || k.islem === 'ieq' || k.islem === 'emoji') {
      let parca = null;
      if (k.islem === 'tarih') parca = ['‣', [['d', { type: 'date', start_date: tarihAnahtari(Date.now()) }]]];
      if (k.islem === 'ieq') { const tex = await sor('Satır içi denklem (TeX)', 'E = mc^2'); if (tex) parca = ['⁍', [['e', tex]]]; }
      if (k.islem === 'emoji') { const em = await emojiSec(m || this.kap, { kaldirilabilir: false }); if (em) parca = [em]; }
      const yeni = parca ? rtBirlestir(rtDilim(b.properties.title, 0, konum), [parca], rtDilim(b.properties.title, konum)) : b.properties.title;
      b.properties.title = yeni;
      tx([op.set('block', b.id, ['properties', 'title'], yeni)]);
      this.blokYenile(b.id);
      this.odakla(b.id, konum + (parca ? parca[0].length : 0));
      return;
    }
    if (k.tip && METIN_TIPLERI.has(k.tip) && METIN_TIPLERI.has(b.type) && (bos || k.tip !== 'page')) {
      tx([metinOp]);
      this.tipDegistir(b.id, k.tip, { imlec: konum, format: k.tip === 'todo' ? { checked: false } : k.format || (b.format?.toggleable ? { toggleable: null } : undefined) });
      return;
    }
    if (k.islem === 'sablon' || k.islem === 'iceri' || k.islem === 'toplanti') {
      tx([metinOp]);
      if (k.islem === 'sablon') yay('sablon-sec', { hedef: m || this.kap, sayfaId: this.kokId });
      else if (k.islem === 'iceri') yay('iceri-aktar', { sayfaId: this.kokId });
      else yay('toplanti-notu', {});
      return;
    }
    // yeni blok: bos metin blogu yerine gecer, dolu ise altina eklenir
    const ops = [metinOp];
    let yerine = bos && METIN_TIPLERI.has(b.type) && !canli(b.content).length;
    const ebeveyn = b.parent_id;
    const konumBilgisi = { after: b.id };
    let hedefId;
    let odak = null;
    if (k.db || k.dbSayfa) {
      const tip = k.dbSayfa ? 'collection_view_page' : 'collection_view';
      const r = blokOlusturOps(ebeveyn, { tip, konum: konumBilgisi });
      const d = dbOlusturOps(r.id, k.db || k.dbSayfa, k.dbSayfa ? 'Adsız veritabanı' : 'Adsız veritabanı');
      ops.push(...r.ops, ...d.ops);
      hedefId = r.id;
      if (k.dbSayfa) { if (yerine) ops.push(...blokSilOps(b.id)); await tx(ops); yay('agac', null); yay('git', hedefId); return; }
    } else if (/^sutun\d$/.test(k.islem || '')) {
      const n = +k.islem.slice(5);
      const r = blokOlusturOps(ebeveyn, { tip: 'column_list', konum: konumBilgisi });
      ops.push(...r.ops);
      for (let i = 0; i < n; i++) {
        const s = blokOlusturOps(r.id, { tip: 'column', format: { column_ratio: 1 } });
        const t = blokOlusturOps(s.id, {});
        ops.push(...s.ops, ...t.ops);
        if (i === 0) odak = t.id;
      }
      hedefId = r.id;
    } else if (k.islem === 'senkron') {
      const r = blokOlusturOps(ebeveyn, { tip: 'transclusion_container', konum: konumBilgisi });
      const t = blokOlusturOps(r.id, {});
      ops.push(...r.ops, ...t.ops);
      hedefId = r.id; odak = t.id;
    } else if (k.islem === 'sekme') {
      const r = blokOlusturOps(ebeveyn, { tip: 'tab', konum: konumBilgisi });
      ops.push(...r.ops);
      for (const ad of ['Sekme 1', 'Sekme 2']) {
        const pn = blokOlusturOps(r.id, { tip: 'tab_panel', rt: [[ad]] });
        const t = blokOlusturOps(pn.id, {});
        ops.push(...pn.ops, ...t.ops);
        if (!odak) odak = t.id;
      }
      hedefId = r.id;
    } else if (k.islem === 'sayfa_baglanti') {
      const sid = await this.sayfaSec(m || this.kap);
      if (!sid) { tx([metinOp]); return; }
      const r = blokOlusturOps(ebeveyn, { tip: 'alias', konum: konumBilgisi, format: { alias_pointer: { id: sid, table: 'block', spaceId: durum.spaceId } } });
      ops.push(...r.ops);
      hedefId = r.id;
    } else if (k.islem === 'bagli_db') {
      const kid = await this.koleksiyonSec(m || this.kap);
      if (!kid) { tx([metinOp]); return; }
      const gid = yeniId();
      const r = blokOlusturOps(ebeveyn, { tip: 'collection_view', konum: konumBilgisi, ekstra: { collection_id: kid, view_ids: [gid] } });
      ops.push(...r.ops, op.set('collection_view', gid, [], { type: 'table', name: 'Tablo', query2: {}, format: {}, parent_id: r.id, parent_table: 'block' }));
      hedefId = r.id;
    } else if (k.tip === 'page') {
      const r = blokOlusturOps(ebeveyn, { tip: 'page', konum: konumBilgisi });
      ops.push(...r.ops);
      if (yerine) ops.push(...blokSilOps(b.id));
      await tx(ops);
      yay('agac', null);
      yay('git', r.id);
      return;
    } else {
      const format = {};
      if (k.tip === 'table') { format.table_block_column_order = [kisaId(), kisaId(), kisaId()]; format.table_block_column_header = true; }
      if (k.tip === 'code') format.code_language = 'python';
      if (k.tip === 'drawing') format.cizim = { yukseklik: 320, cizgiler: [] };
      if (k.tip === 'button') format.button = { ad: 'Yeni buton', ikon: '⏺', eylemler: [] };
      const r = blokOlusturOps(ebeveyn, { tip: k.tip, konum: konumBilgisi, format });
      ops.push(...r.ops);
      hedefId = r.id;
      if (k.tip === 'table') for (let i = 0; i < 3; i++) ops.push(...blokOlusturOps(r.id, { tip: 'table_row' }).ops);
      if (k.tip === 'code') odak = r.id;
      if (k.tip === 'divider') { const t = blokOlusturOps(ebeveyn, { konum: { after: r.id } }); ops.push(...t.ops); odak = t.id; }
    }
    if (yerine) ops.push(...blokSilOps(b.id));
    tx(ops);
    this.ebeveynYenile(ebeveyn);
    if (odak) this.odakla(odak, 0);
    else if (hedefId && k.tip === 'button') setTimeout(() => this.butonAyarla(hedefId), 30);
    else if (hedefId && ['image', 'video', 'file', 'bookmark', 'embed', 'audio', 'pdf'].includes(k.tip)) {
      const el = this.kap.querySelector(`[data-medya="${CSS.escape(hedefId)}"]`);
      if (el) this.medyaSec(hedefId, el);
    } else if (k.tip === 'equation') {
      const el = this.kap.querySelector(`.blok[data-id="${CSS.escape(hedefId)}"] .denklem`);
      if (el) this.denklemDuzenle(hedefId, el);
    }
  }

  bahsetMenusuAc(sorgu) {
    const takip = this.bahset;
    const q = sorgu.toLocaleLowerCase('tr');
    const sayfalar = [...durum.sayfalar.values()].filter(s => s.id !== this.kokId && icerir(s.baslik, q)).slice(0, 8);
    const bugun = new Date();
    const gun = n => tarihAnahtari(bugun.getTime() + n * 86400000);
    const kisiler = kisiListesi().filter(k => !q || icerir(k.ad, q)).slice(0, 5);
    // metinde hatirlaticili tarih: "hatırlat" yazilinca secenekler cogalir.
    const hatSorgu = /^(hat|rem)/.test(q);
    const birSaatSonra = new Date(Date.now() + 60 * 60000);
    birSaatSonra.setMinutes(Math.ceil(birSaatSonra.getMinutes() / 5) * 5, 0, 0);
    const hatirlat = (tarih, saat) => ['‣', [['d', { type: 'date', start_date: tarih, start_time: saat, reminder: { value: 0, unit: 'minute' } }]]];
    const hatirlaticilar = [
      ['1 saat sonra hatırlat', tarihAnahtari(birSaatSonra.getTime()), birSaatSonra.toTimeString().slice(0, 5)],
      ['Bu akşam 18:00\'de hatırlat', gun(0), '18:00'],
      ['Yarın 09:00\'da hatırlat', gun(1), '09:00'],
      ['Gelecek hafta 09:00\'da hatırlat', gun(7), '09:00'],
    ].filter(([ad], i) => hatSorgu ? true : (!q ? i === 2 : icerir(ad, q)));
    const ogeler = [
      ...(kisiler.length ? [{ baslik: 'Kişiler' }] : []),
      ...kisiler.map(k => ({ ad: k.ad, ikon: '👤', aciklama: k.ben ? 'Siz' : '', tik: () => this.bahsetEkle(['‣', [['u', k.id]]], takip) })),
      { baslik: 'Sayfalar' },
      ...sayfalar.map(s => ({ ad: s.baslik, ikon: s.ikon || '📄', tik: () => this.bahsetEkle(['‣', [['p', s.id]]], takip) })),
      ...(sayfalar.length ? [] : [{ ad: 'Eşleşen sayfa yok', ikon: '·', pasif: true }]),
      { baslik: 'Tarih ve hatırlatıcı' },
      ...[['Bugün', 0], ['Yarın', 1], ['Gelecek hafta', 7]].filter(([ad]) => icerir(ad, q) || !q)
        .map(([ad, n]) => ({ ad, ikon: '📅', aciklama: tarihYaz(gun(n)), tik: () => this.bahsetEkle(['‣', [['d', { type: 'date', start_date: gun(n) }]]], takip) })),
      ...hatirlaticilar.map(([ad, tarih, saat]) => ({ ad, ikon: '⏰', aciklama: tarihYaz(tarih) + ' ' + saat, tik: () => this.bahsetEkle(hatirlat(tarih, saat), takip) })),
    ];
    if (!kisiListesi().length && !this._kisiIstendi) { this._kisiIstendi = true; kisileriYukle().then(() => { if (this.bahset === takip && this.acikMenu) this.bahsetMenusuAc(sorgu); }); }
    if (this.acikMenu) { const eski = this.acikMenu; this.acikMenu = null; eski.kapat(); }
    this.bahset = takip;
    this.acikMenu = menu(imlecKutusu() || this.kap, ogeler, { genislik: 300, kapaninca: () => { if (this.acikMenu === yeniMenu) { this.bahset = null; this.acikMenu = null; } } });
    const yeniMenu = this.acikMenu;
  }

  // Tarih bahsetmesine tiklayinca: tarih, saat ve hatirlatici duzenlenir
  tarihBahsetmeDuzenle(el) {
    const blokEl = el.closest('.blok[data-id]');
    const m = el.closest('.metin');
    const b = blokEl && B[blokEl.dataset.id];
    if (!b || !m) return;
    const sira = [...m.querySelectorAll('.bahsetme[data-d]')].indexOf(el);
    let d;
    try { d = JSON.parse(el.dataset.d); } catch { return; }
    const tarih = h('input', { class: 'giris', type: 'date', value: d.start_date || '' });
    const saat = h('input', { class: 'giris', type: 'time', value: d.start_time || '' });
    const SECENEK = [['', 'Yok'], ['0:minute', 'Zamanında'], ['5:minute', '5 dakika önce'], ['30:minute', '30 dakika önce'],
      ['1:hour', '1 saat önce'], ['1:day', '1 gün önce'], ['2:day', '2 gün önce'], ['1:week', '1 hafta önce']];
    const hat = h('select', { class: 'giris' }, ...SECENEK.map(([v, ad]) => h('option', { value: v, text: ad })));
    hat.value = d.reminder ? `${d.reminder.value || 0}:${d.reminder.unit || 'minute'}` : '';
    if (![...hat.options].some(o => o.value === hat.value)) hat.value = '0:minute';
    const not = h('div', { class: 'soluk kucuk-yazi', text: 'Saat boşsa hatırlatıcı 09:00\'a göre hesaplanır.' });
    popover(el, h('div', { class: 'tarih-secici' }, h('label', {}, 'Tarih'), tarih, h('label', {}, 'Saat'), saat,
      h('label', {}, 'Hatırlatıcı'), hat, not), { genislik: 240, kapaninca: () => {
      const yeni = { type: 'date', start_date: tarih.value || d.start_date };
      if (saat.value) yeni.start_time = saat.value;
      if (hat.value) { const [v, u] = hat.value.split(':'); yeni.reminder = { value: Number(v), unit: u }; if (!saat.value) yeni.reminder.time = '09:00'; }
      if (JSON.stringify(yeni) === JSON.stringify(d)) return;
      let n = -1;
      const rt = (b.properties.title || []).map(p => {
        if (!Array.isArray(p) || !(p[1] || []).some(x => x[0] === 'd')) return p;
        n++;
        return n === sira ? ['‣', [['d', yeni]]] : p;
      });
      b.properties.title = rt;
      bekleyeniAl('t:' + b.id);
      tx([op.set('block', b.id, ['properties', 'title'], rt)]);
      metinYaz(m, rt);
      if (yeni.reminder) bildir('⏰ Hatırlatıcı kuruldu: ' + tarihYaz(yeni.start_date) + ' ' + (yeni.start_time || '09:00'));
    } });
  }

  bahsetEkle(parca, takip) {
    this.bahset = null;
    if (!takip) return;
    const { m, b, konum } = this.tetikMetniniSil(takip);
    const yeni = rtBirlestir(rtDilim(b.properties.title, 0, konum), [parca, [' ']], rtDilim(b.properties.title, konum));
    b.properties.title = yeni;
    bekleyeniAl('t:' + b.id);
    tx([op.set('block', b.id, ['properties', 'title'], yeni)]);
    if (m) { metinYaz(m, yeni); m.focus(); imlecKoy(m, konum + 2); }
  }

  // tiklama
  tik(e) {
    const t = e.target;
    const git = t.closest('[data-git]');
    if (git && this.kap.contains(git)) { e.preventDefault(); yay('git', git.dataset.git); return; }
    const kaydir = t.closest('[data-kaydir]');
    if (kaydir) { e.preventDefault(); this.blogaGit(kaydir.dataset.kaydir); return; }
    const bahsetme = t.closest('.bahsetme[data-p]');
    if (bahsetme) { e.preventDefault(); yay('git', bahsetme.dataset.p); return; }
    const tarihB = t.closest('.bahsetme[data-d]');
    if (tarihB && this.kap.contains(tarihB)) { e.preventDefault(); if (!this.kilitli) this.tarihBahsetmeDuzenle(tarihB); return; }
    const ieq = t.closest('.ieq');
    if (ieq && !this.kilitli) { this.satirIciDenklemDuzenle(ieq); return; }
    const a = t.closest('.metin a[href]');
    if (a) { e.preventDefault(); this.baglantiBalonu(a); return; }
    if (t.closest('.yorumlu')) { const blok = t.closest('.blok'); if (blok) yay('yorumlar-ac', { blokId: blok.dataset.id }); }
    const blokEl = t.closest('.blok');
    if (!blokEl || !this.kap.contains(blokEl)) { if (!t.closest('.popover')) this.sec([]); return; }
    const id = blokEl.dataset.id;
    if (t.classList.contains('todo-kutu')) { e.preventDefault(); if (!this.kilitli) this.todoDegistir(id); return; }
    if (t.classList.contains('toggle-ok')) { this.toggleDegistir(id); return; }
    if (t.classList.contains('callout-ikon') && !this.kilitli) {
      emojiSec(t, { kaldirilabilir: false }).then(em => { if (em) this.formatYaz('page_icon', em, id); });
      return;
    }
    if (t.classList.contains('tut')) { this.sec(this.secili.includes(id) ? this.secili : [id]); this.blokMenusu(id, t); return; }
    if (t.classList.contains('tut-ekle')) { this.altinaEkleVeMenu(id, e.altKey); return; }
    if (t.closest('.bos-medya') && t.closest('.bos-medya').dataset.medya && !this.kilitli) { this.medyaSec(id, t.closest('.bos-medya')); return; }
    if (t.closest('.denklem') && B[id].type === 'equation' && !this.kilitli) { this.denklemDuzenle(id, t.closest('.denklem')); return; }
    if (['divider', 'image', 'video', 'file', 'bookmark', 'embed', 'equation'].includes(B[id].type) && !t.closest('.metin, a, iframe, video')) this.sec([id]);
  }

  baglantiBalonu(a) {
    const url = a.dataset.href || a.getAttribute('href');
    const m = a.closest('.metin');
    const p = popover(a, h('div', { class: 'baglanti-balonu' },
      h('span', { class: 'baglanti-url', text: url }),
      h('button', { class: 'kucuk-dugme', text: 'Aç', onclick: () => { p.kapat(); window.open(guvenliUrl(url), '_blank', 'noopener'); } }),
      h('button', { class: 'kucuk-dugme', text: 'Kopyala', onclick: () => { p.kapat(); panoyaKopyala(url); } }),
      !this.kilitli ? h('button', { class: 'kucuk-dugme', text: 'Düzenle', onclick: () => { p.kapat(); this.baglantiDuzenle(m, a); } }) : null));
  }

  baglantiDuzenle(m, a) {
    const r = document.createRange();
    r.selectNodeContents(a);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
    this.baglantiEkle(m);
  }

  altinaEkleVeMenu(id, ustune) {
    const b = B[id];
    const r = blokOlusturOps(b.parent_id, { rt: [['/']], konum: ustune ? { before: id } : { after: id } });
    tx(r.ops);
    this.ebeveynYenile(b.parent_id);
    this.odakla(r.id, 1);
    const m = this.kap.querySelector(`.metin[data-id="${CSS.escape(r.id)}"]`);
    this.slash = { id: r.id, bas: 0 };
    this.acikMenu = menu(m || this.kap, this.komutOgeleri(), { genislik: 300, kapaninca: () => { this.slash = null; this.acikMenu = null; } });
  }

  denklemDuzenle(id, hedef) {
    const b = B[id];
    const alan = h('textarea', { class: 'giris kod-giris', rows: 4, placeholder: 'örnek: \\frac{a}{b} + \\sqrt{x^2}' });
    alan.value = rtMetin(b.properties?.title);
    const onizleme = h('div', { class: 'denklem-onizleme' });
    const guncelle = () => { onizleme.innerHTML = alan.value ? texMathml(alan.value, true) : ''; };
    alan.addEventListener('input', guncelle);
    guncelle();
    const kaydet = () => {
      p.kapat();
      b.properties = { ...b.properties, title: alan.value ? [[alan.value]] : [] };
      tx([op.set('block', id, ['properties', 'title'], b.properties.title)]);
      this.blokYenile(id);
    };
    alan.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || !e.shiftKey)) { e.preventDefault(); kaydet(); } });
    const p = popover(hedef, h('div', { class: 'denklem-duzen' }, alan, onizleme,
      h('div', { class: 'satir' }, h('small', { class: 'soluk', text: 'Desteklenen: \\frac \\sqrt ^ _ \\sum \\int, Yunan harfleri' }),
        h('button', { class: 'dugme mavi', text: 'Tamam', onclick: kaydet }))), { genislik: 420 });
    setTimeout(() => alan.focus(), 0);
  }

  satirIciDenklemDuzenle(el) {
    const m = el.closest('.metin');
    const id = m.dataset.id;
    const b = B[id];
    const sira = [...m.querySelectorAll('.ieq')].indexOf(el);
    sor('Satır içi denklem (TeX)', el.dataset.e).then(tex => {
      if (tex === null) return;
      let n = -1;
      const yeni = b.properties.title.map(p => {
        if ((p[1] || []).some(x => x[0] === 'e')) { n++; if (n === sira) return tex ? ['⁍', [['e', tex]]] : ['']; }
        return p;
      });
      b.properties.title = rtBirlestir(yeni);
      tx([op.set('block', id, ['properties', 'title'], b.properties.title)]);
      this.blokYenile(id);
    });
  }

  odakGeldi(e) {
    const m = e.target.closest?.('.metin');
    if (m && this.secili.length) this.sec([]);
    if (m) yay('odak', { sayfa: this });
  }

  odakGitti(e) {
    const m = e.target.closest?.('.metin.kod');
    if (m) {
      const b = B[m.dataset.id];
      if (b) { const t = rtMetin(b.properties?.title); m.innerHTML = kodRenklendir(t, m.dataset.dil) + (t.endsWith('\n') ? '<br>' : ''); }
    }
  }

  // blok secimi
  sec(ids) {
    this.kap.querySelectorAll('.blok.secili').forEach(e => e.classList.remove('secili'));
    this.secili = ids.filter(i => B[i]);
    for (const id of this.secili) this.kap.querySelector(`.blok[data-id="${CSS.escape(id)}"]`)?.classList.add('secili');
    if (this.secili.length) yay('odak', { sayfa: this });
  }

  seciliTus(e) {
    if (!this.secili.length) return false;
    const ctrl = e.ctrlKey || e.metaKey;
    const gorunen = [...this.kap.querySelectorAll('.bloklar .blok')].map(x => x.dataset.id).filter(id => !x_kapali(this.kap, id));
    const ilk = this.secili[0], son = this.secili.at(-1);
    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      const ops = [];
      const ebeveynler = new Set();
      for (const id of this.kokSecililer()) {
        ebeveynler.add(B[id].parent_id);
        if (B[id].type === 'page' || B[id].type === 'collection_view_page') ops.push(...copeTasiOps(id)); else ops.push(...blokSilOps(id));
      }
      tx(ops);
      this.sec([]);
      this.ciz();
      yay('agac', null);
      return true;
    }
    if (ctrl && e.key.toLowerCase() === 'd') { e.preventDefault(); this.cogalt(this.kokSecililer()); return true; }
    if (ctrl && e.key.toLowerCase() === 'c') { e.preventDefault(); this.seciliKopyala(); return true; }
    if (ctrl && e.key.toLowerCase() === 'x') { e.preventDefault(); this.seciliKopyala(); tx(this.kokSecililer().flatMap(id => blokSilOps(id))); this.sec([]); this.ciz(); return true; }
    if (e.key === 'Escape') { this.sec([]); return true; }
    if (e.key === 'Enter') { e.preventDefault(); const id = this.secili[0]; this.sec([]); this.odakla(id, 'son'); return true; }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const yon = e.key === 'ArrowUp' ? -1 : 1;
      if (ctrl && e.shiftKey) { if (this.secili.length === 1) { this.yukariAsagiTasi(this.secili[0], yon); this.sec([this.secili[0]]); } return true; }
      const ref = yon < 0 ? ilk : son;
      const i = gorunen.indexOf(ref);
      const yeni = gorunen[i + yon];
      if (!yeni) return true;
      this.sec(e.shiftKey ? (yon < 0 ? [yeni, ...this.secili] : [...this.secili, yeni]) : [yeni]);
      this.kap.querySelector(`.blok[data-id="${CSS.escape(yeni)}"]`)?.scrollIntoView({ block: 'nearest' });
      return true;
    }
    if (e.key === 'Tab') { e.preventDefault(); for (const id of this.kokSecililer()) e.shiftKey ? this.cikinti(id) : this.girinti(id); this.sec(this.secili); return true; }
    if (ctrl && e.altKey && /^[0-9]$/.test(e.key)) {
      e.preventDefault();
      const tip = ['text', 'heading1', 'heading2', 'heading3', 'todo', 'bulleted_list', 'numbered_list', 'toggle', 'code', 'page'][+e.key];
      for (const id of this.kokSecililer()) this.donustur(id, tip);
      return true;
    }
    return false;
  }

  // Secili bloklardan, atasi da secili olanlari ayikla.
  kokSecililer() {
    const s = new Set(this.secili);
    return this.secili.filter(id => { let p = B[id]?.parent_id; while (p) { if (s.has(p)) return false; p = B[p]?.parent_id; } return true; });
  }

  seciliKopyala() {
    const satirlar = this.kokSecililer().map(id => {
      const yedek = { content: [id] };
      const sahte = '__kopya__';
      B[sahte] = yedek;
      const md = sayfaMarkdown(sahte);
      delete B[sahte];
      return md;
    });
    panoyaKopyala(satirlar.join('\n'));
  }

  fareBas(e) {
    if (e.button !== 0 || this.kilitli) return;
    const t = e.target;
    if (t.closest('.metin, button, input, select, textarea, a, .db, iframe, video, .popover, .kapak, .resim-boyut, .sayfa-ikon')) {
      const boyut = t.closest('.resim-boyut');
      if (boyut) this.resimBoyutla(e, boyut.dataset.boyut);
      return;
    }
    const sayfa = t.closest('.sayfa');
    if (!sayfa) return;
    // bos alandan surukleyerek coklu secim (lastik bant)
    const bas = { x: e.clientX, y: e.clientY };
    let kutu = null;
    const bloklar = [...this.kap.querySelectorAll('.bloklar > .blok, .bloklar .cocuklar > .blok')];
    const hareket = ev => {
      if (!kutu && Math.hypot(ev.clientX - bas.x, ev.clientY - bas.y) < 6) return;
      if (!kutu) { kutu = h('div', { class: 'lastik' }); document.body.append(kutu); getSelection().removeAllRanges(); }
      const x1 = Math.min(bas.x, ev.clientX), y1 = Math.min(bas.y, ev.clientY), x2 = Math.max(bas.x, ev.clientX), y2 = Math.max(bas.y, ev.clientY);
      Object.assign(kutu.style, { left: x1 + 'px', top: y1 + 'px', width: (x2 - x1) + 'px', height: (y2 - y1) + 'px' });
      const secilen = bloklar.filter(b => { const r = b.getBoundingClientRect(); return r.bottom > y1 && r.top < y2 && r.right > x1 && r.left < x2; }).map(b => b.dataset.id);
      this.sec(secilen);
    };
    const birak = () => {
      removeEventListener('mousemove', hareket);
      removeEventListener('mouseup', birak);
      if (kutu) { kutu.remove(); this.sec(this.kokSecililer()); }
    };
    addEventListener('mousemove', hareket);
    addEventListener('mouseup', birak);
  }

  resimBoyutla(e, id) {
    e.preventDefault();
    const fig = e.target.closest('figure');
    const bas = e.clientX, w0 = fig.offsetWidth;
    const max = fig.parentElement.offsetWidth;
    const hareket = ev => { fig.style.width = Math.max(80, Math.min(max, w0 + (ev.clientX - bas))) + 'px'; };
    const birak = () => {
      removeEventListener('mousemove', hareket);
      removeEventListener('mouseup', birak);
      B[id].format = { ...B[id].format, block_width: fig.offsetWidth };
      tx([op.set('block', id, ['format', 'block_width'], fig.offsetWidth)]);
    };
    addEventListener('mousemove', hareket);
    addEventListener('mouseup', birak);
  }

  // blok menusu
  blokMenusu(id, hedef, sadeceDonustur = false) {
    const b = B[id];
    const donustur = Object.entries(TIP_ADLARI).map(([tip, [ad, ikon]]) => ({ ad, ikon, secili: b.type === tip, tik: () => { this.secili.length > 1 ? this.kokSecililer().forEach(i => this.donustur(i, tip)) : this.donustur(id, tip); } }));
    if (sadeceDonustur) { menu(hedef, donustur, { genislik: 220 }); return; }
    const renkler = [{ baslik: 'Metin' }, ...RENKLER.map(([k, ad]) => ({ ad, ikonHtml: `<span class="renk-ornek renk-${k}">A</span>`, ikon: 'A', tik: () => this.blokRengi(k) })),
      { baslik: 'Arka plan' }, ...RENKLER.filter(([k]) => k !== 'default').map(([k, ad]) => ({ ad: ad + ' arka plan', ikonHtml: `<span class="renk-ornek renk-${k}_background">A</span>`, ikon: 'A', tik: () => this.blokRengi(k + '_background') }))];
    const ogeler = [
      { baslik: TIP_ADLARI[b.type]?.[0] || b.type },
      { ad: 'Sil', ikon: '🗑', kisayol: 'Del', tik: () => this.seciliTus(new KeyboardEvent('keydown', { key: 'Delete' })) },
      { ad: 'Çoğalt', ikon: '⧉', kisayol: 'Ctrl+D', tik: () => this.cogalt(this.kokSecililer()) },
      { ad: 'Dönüştür', ikon: '↻', alt: donustur },
      { ad: 'Renk', ikon: '🎨', alt: renkler },
      { ad: 'Bağlantıyı kopyala', ikon: '🔗', tik: () => panoyaKopyala(`#/${this.kokId}?blok=${id}`) },
      { ad: 'Taşı', ikon: '↪', tik: () => this.tasiMenusu(hedef) },
      { ad: 'Yorum ekle', ikon: '💬', tik: () => yay('yorum-baslat', { blokId: id }) },
      { ayirici: true },
      { ad: 'Son düzenleme: ' + zamanFark(b.last_edited_time), ikon: '🕘', pasif: true },
    ];
    menu(hedef, ogeler, { filtre: true, genislik: 260 });
  }

  blokRengi(renk) {
    const ops = [];
    for (const id of this.kokSecililer()) {
      const b = B[id];
      b.format = { ...b.format };
      if (renk === 'default') delete b.format.block_color; else b.format.block_color = renk;
      ops.push(op.set('block', id, ['format', 'block_color'], renk === 'default' ? null : renk));
    }
    tx(ops);
    this.kokSecililer().forEach(id => this.blokYenile(id));
  }

  donustur(id, tip) {
    const b = B[id];
    if (!b || b.type === tip) return;
    if (tip === 'page') {
      const cocuklar = canli(b.content);
      this.tipDegistir(id, 'page');
      if (cocuklar.length) this.blokYenile(id);
      return;
    }
    if (!METIN_TIPLERI.has(b.type) && b.type !== 'code' && b.type !== 'page') return;
    this.tipDegistir(id, tip, { format: tip === 'todo' ? { checked: false } : undefined });
  }

  async cogalt(ids) {
    const ops = [];
    let son = null;
    for (const id of ids) {
      const b = B[id];
      const r = await kopyalaOps(id, b.parent_id, b.parent_table || 'block', { after: son && B[son].parent_id === b.parent_id ? son : id });
      ops.push(...r.ops);
      son = r.id;
    }
    await tx(ops);
    this.ciz();
    yay('agac', null);
  }

  async tasiMenusu(hedef) {
    const ids = this.kokSecililer();
    await sayfaAdlariniYukle();
    const sayfalar = [...durum.sayfalar.values()].filter(s => !ids.includes(s.id) && !s.koleksiyon);
    menu(hedef, sayfalar.map(s => ({
      ad: s.baslik, ikon: s.ikon || '📄',
      tik: async () => {
        if (!B[s.id]) await sayfaYukle(s.id);
        const ops = [];
        let son = canli(B[s.id].content).at(-1);
        for (const id of ids) { ops.push(...tasimaOps(id, s.id, 'block', son ? { after: son } : {})); son = id; }
        await tx(ops);
        bildir(`${ids.length} blok "${s.baslik}" sayfasına taşındı`);
        this.sec([]);
        this.ciz();
        yay('agac', null);
      },
    })), { filtre: true, genislik: 300 });
  }

  sagTik(e) {
    const hucre = e.target.closest('.hucre');
    if (hucre && !this.kilitli) { e.preventDefault(); this.tabloMenusu(hucre, e.clientX, e.clientY); }
  }

  hucreTus(e, m) {
    const tablo = B[m.dataset.tablo];
    const satirlar = canli(tablo.content);
    const sutunlar = tablo.format.table_block_column_order || [];
    let r = satirlar.indexOf(m.dataset.satir), c = sutunlar.indexOf(m.dataset.sutun);
    const git = (rr, cc) => {
      const h2 = this.kap.querySelector(`.hucre[data-satir="${CSS.escape(satirlar[rr])}"][data-sutun="${CSS.escape(sutunlar[cc])}"]`);
      if (h2) { h2.focus(); imlecKoy(h2, rtUzunluk(B[satirlar[rr]].properties?.[sutunlar[cc]])); }
    };
    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey) { c--; if (c < 0) { c = sutunlar.length - 1; r--; } }
      else { c++; if (c >= sutunlar.length) { c = 0; r++; } }
      if (r >= satirlar.length) { this.tabloSatirEkle(tablo.id); setTimeout(() => this.kap.querySelector(`.hucre[data-satir="${CSS.escape(canli(tablo.content).at(-1))}"]`)?.focus(), 0); return; }
      if (r >= 0) git(r, c);
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (r + 1 >= satirlar.length) { const yeni = this.tabloSatirEkle(tablo.id); setTimeout(() => this.kap.querySelector(`.hucre[data-satir="${CSS.escape(yeni)}"][data-sutun="${CSS.escape(sutunlar[c])}"]`)?.focus(), 0); }
      else git(r + 1, c);
    } else if (e.key === 'ArrowUp' && ilkSatirda(m) && r > 0) { e.preventDefault(); git(r - 1, c); }
    else if (e.key === 'ArrowDown' && sonSatirda(m) && r + 1 < satirlar.length) { e.preventDefault(); git(r + 1, c); }
  }

  // yapistirma
  async yapistir(e) {
    const m = e.target.closest?.('.metin');
    if (!m || !this.kap.contains(m)) return;
    const veri = e.clipboardData;
    const dosyalar = [...(veri.files || [])];
    if (dosyalar.length && !m.dataset.baslik && !m.classList.contains('hucre')) {
      e.preventDefault();
      const id = m.dataset.id;
      let son = id;
      for (const d of dosyalar) {
        try {
          const r = await dosyaYukle(d);
          const tip = d.type.startsWith('image/') ? 'image' : d.type.startsWith('video/') ? 'video' : 'file';
          const y = blokOlusturOps(B[id].parent_id, { tip, konum: { after: son }, format: { display_source: r.url, file_name: r.ad, file_size: r.boyut } });
          await tx(y.ops);
          son = y.id;
        } catch (err) { bildir(err.message, 'hata'); }
      }
      this.ebeveynYenile(B[id].parent_id);
      return;
    }
    const metin = veri.getData('text/plain') || '';
    const html = veri.getData('text/html') || '';
    if (!metin && !html) return;
    e.preventDefault();
    if (m.dataset.baslik || m.classList.contains('hucre') || m.classList.contains('kod')) {
      document.execCommand('insertText', false, m.dataset.baslik ? metin.replace(/\s*\n\s*/g, ' ') : metin);
      return;
    }
    const id = m.dataset.id;
    const b = B[id];
    const s = secimAraligi(m);
    if (/^https?:\/\/\S+$/.test(metin.trim()) && s && !s.bos) {
      const yeni = rtBicim(b.properties.title, s.a, s.b, ['a', metin.trim()], true);
      b.properties.title = yeni;
      metinYaz(m, yeni);
      this.metinKaydet(id, yeni);
      return;
    }
    // Word / Google Docs / web sayfasi: text/html icindeki baslik, liste, kalin, baglanti ve tabloyu koru
    let liste = null;
    if (html) {
      try { const l = htmlBloklar(html); if (htmlTercihEt(l, metin)) liste = l; } catch (err) { console.warn('html yapıştırma', err); }
    }
    if (!liste) {
      if (!metin.includes('\n')) { document.execCommand('insertText', false, metin); return; }
      liste = mdBloklar(metin);
    }
    if (!liste.length) return;
    // ilk satir mevcut bloga, kalanlar alta
    const rt = b.properties.title;
    const sol = rtDilim(rt, 0, s.a), sag = rtDilim(rt, s.b);
    const ilk = liste[0];
    const ops = [];
    bekleyeniAl('t:' + id);
    let kalan = liste;
    // ilk parca mevcut bloga yalnizca blok bossa ya da ayni tipteyse yapisir; dolu paragrafa baslik yapismaz
    if (METIN_TIPLERI.has(ilk.tip) && ilk.girinti === 0 && (!rtUzunluk(sol) || ilk.tip === 'text' || ilk.tip === b.type)) {
      b.properties.title = rtBirlestir(sol, ilk.rt);
      ops.push(op.set('block', id, ['properties', 'title'], b.properties.title));
      if (!rtUzunluk(sol) && ilk.tip !== b.type && b.type === 'text') { b.type = ilk.tip; ops.push(op.set('block', id, ['type'], ilk.tip)); }
      kalan = liste.slice(1);
      if (!kalan.length) {
        // tek parca bicimli metin: imlecin sagindaki kisim ayni blokta kalir
        const imlec = rtUzunluk(b.properties.title);
        b.properties.title = rtBirlestir(b.properties.title, sag);
        ops[0] = op.set('block', id, ['properties', 'title'], b.properties.title);
        tx(ops);
        this.ebeveynYenile(b.parent_id);
        this.odakla(id, imlec);
        return;
      }
    } else {
      b.properties.title = sol;
      ops.push(op.set('block', id, ['properties', 'title'], sol));
    }
    const r = bloklarEkleOps(b.parent_id, { after: id }, kalan);
    ops.push(...r.ops);
    let sonId = r.idler.at(-1) || id;
    if (rtUzunluk(sag)) { const y = blokOlusturOps(B[sonId].parent_id, { rt: sag, konum: { after: sonId } }); ops.push(...y.ops); }
    tx(ops);
    this.ebeveynYenile(b.parent_id);
    this.odakla(sonId, 'son');
  }

  // surukle birak
  surukleBasla(e) {
    const tut = e.target.closest?.('.tut');
    if (!tut) return;
    const el = tut.closest('.blok');
    const id = el.dataset.id;
    const ids = this.secili.includes(id) ? this.kokSecililer() : [id];
    this.surukle = { ids };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', ids.map(i => rtMetin(B[i].properties?.title)).join('\n'));
    e.dataTransfer.setDragImage(el, 20, 14);
    this.sec(ids);
  }

  surukleUstunde(e) {
    const dosyaMi = e.dataTransfer.types.includes('Files');
    if (!this.surukle && !dosyaMi) return;
    const blok = e.target.closest?.('.blok');
    if (!blok || !this.kap.contains(blok) || blok.closest('.db')) { this.gostergeGizle(); return; }
    const id = blok.dataset.id;
    if (this.surukle && this.surukle.ids.some(s => s === id || blok.closest(`.blok[data-id="${CSS.escape(s)}"]`))) { this.gostergeGizle(); return; }
    e.preventDefault();
    const r = blok.getBoundingClientRect();
    let yer = e.clientY < r.top + Math.min(r.height / 2, 16) ? 'ust' : 'alt';
    if (!dosyaMi && e.clientX > r.right - 48 && !blok.closest('.sutun') && B[id].parent_id === this.kokId) yer = 'sag';
    this.birakHedefi = { id, yer };
    if (!this.gosterge) { this.gosterge = h('div', { class: 'birak-gostergesi' }); document.body.append(this.gosterge); }
    const g = this.gosterge;
    g.hidden = false;
    if (yer === 'sag') Object.assign(g.style, { left: r.right - 2 + 'px', top: r.top + 'px', width: '4px', height: r.height + 'px' });
    else Object.assign(g.style, { left: r.left + 'px', top: (yer === 'ust' ? r.top - 2 : r.bottom - 2) + 'px', width: r.width + 'px', height: '4px' });
  }

  gostergeGizle() { if (this.gosterge) this.gosterge.hidden = true; this.birakHedefi = null; }

  async birak(e) {
    const hedef = this.birakHedefi;
    this.gostergeGizle();
    if (!hedef) return;
    e.preventDefault();
    const hb = B[hedef.id];
    if (!this.surukle && e.dataTransfer.files.length) {
      let son = hedef.id;
      for (const d of e.dataTransfer.files) {
        try {
          const r = await dosyaYukle(d);
          const tip = d.type.startsWith('image/') ? 'image' : d.type.startsWith('video/') ? 'video' : 'file';
          const y = blokOlusturOps(hb.parent_id, { tip, konum: { after: son }, format: { display_source: r.url, file_name: r.ad, file_size: r.boyut } });
          await tx(y.ops);
          son = y.id;
        } catch (err) { bildir(err.message, 'hata'); }
      }
      this.ebeveynYenile(hb.parent_id);
      return;
    }
    const ids = this.surukle.ids;
    this.surukle = null;
    const ops = [];
    if (hedef.yer === 'sag') {
      const liste = blokOlusturOps(hb.parent_id, { tip: 'column_list', konum: { before: hb.id } });
      const s1 = blokOlusturOps(liste.id, { tip: 'column', format: { column_ratio: 1 } });
      const s2 = blokOlusturOps(liste.id, { tip: 'column', format: { column_ratio: 1 } });
      ops.push(...liste.ops, ...s1.ops, ...s2.ops, ...tasimaOps(hb.id, s1.id));
      let son = null;
      for (const id of ids) { ops.push(...tasimaOps(id, s2.id, 'block', son ? { after: son } : {})); son = id; }
    } else {
      let konum = hedef.yer === 'ust' ? { before: hb.id } : { after: hb.id };
      for (const id of ids) {
        if (id === hb.id) continue;
        ops.push(...tasimaOps(id, hb.parent_id, hb.parent_table || 'block', konum));
        konum = { after: id };
      }
    }
    await tx(ops);
    this.ciz();
    this.sec(ids);
  }

  surukleBitti() { this.gostergeGizle(); this.surukle = null; }
}

function x_kapali(kap, id) {
  const el = kap.querySelector(`.blok[data-id="${CSS.escape(id)}"]`);
  return !el || !!el.closest('.cocuklar[hidden]');
}
