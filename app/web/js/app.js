// Ana modul: kabuk, yonlendirme (#/sayfa-id), ust cubuk, yan panel, onizleme (peek), kisayollar.
import { B, durum, istek, olay, yay, tx, op, hepsiniGonder, sayfaAdlariniYukle, baslikMetni, kisileriYukle, benimKimligim } from './api.js';
import { h, menu, bildir, indir, panoyaKopyala, zamanFark, katmanAcikMi, hepsiniKapat } from './ui.js';
import { Sayfa, sayfaMarkdown, tasimaOps, sayfaYukle } from './editor.js';
import { Kenar, sayfaOlustur, sayfaSil, sayfaCogalt, aramaAc, iceriAktar, sablonSecMenusu, ortakPenceresi, tanilamaPenceresi } from './kenar.js';
import { sekmeKur, rotaDegisti, yeniSekme, sekmeKapat, sekmeSec, sonrakiSekme, sekmeleriYenile, sayfaSekmeleriniKapat, aktifRota, OZEL_ROTALAR } from './sekmeler.js';
import { anaSayfaCiz, takvimCiz, yeniToplantiNotu, toplantiNotlariniAc, toplantiAlgilamaBaslat, yardimDugmesi } from './ozel.js';
import { yorumPaneli, gecmisPaneli } from './panel.js';
import { canliBaslat, varliklar } from './canli.js';
import { grafAc } from './graf.js';
import { zamanMakinesi } from './zaman.js';
import { sayfaAnalizi } from './analiz.js';
import { IKON } from './ikonlar.js';
import { bulAc } from './bul.js';

const $ = s => document.querySelector(s);
const kenar = new Kenar($('#kenar'), $('#ust-sol'));
const ana = new Sayfa($('#sayfa-kap'));
const onizleme = new Sayfa($('#peek-govde'), { peek: true });
let aktifSayfa = ana;
let panel = null;       // 'yorum' | 'gecmis' | null
let peekId = null;
let ozelRota = null;   // 'ana-sayfa' | 'takvim' | null

// tema
function temaUygula() {
  const t = localStorage.getItem('tema') || 'sistem';
  const koyu = t === 'koyu' || (t === 'sistem' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('koyu', koyu);
  if (temaUygula.son !== koyu) { temaUygula.son = koyu; istek('/masaustu/pencere', { method: 'POST', govde: { koyu } }).catch(() => {}); }
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', temaUygula);
olay.addEventListener('tema', temaUygula);
temaUygula();

// yonlendirme
function hashOku() {
  const m = /^#\/([\w-]+)(?:\?blok=([\w-]+))?/.exec(location.hash);
  return m ? { id: m[1], blok: m[2] } : null;
}

function kabGoster(ozel) {
  $('#sayfa-kap').hidden = ozel;
  $('#ozel-kap').hidden = !ozel;
}

async function ozelAc(id) {
  peekKapat(false);
  await hepsiniGonder();
  ozelRota = id;
  kabGoster(true);
  if (panel) { panel = null; panelCiz(); }
  const kap = $('#ozel-kap');
  kap.scrollTop = 0;
  await (id === 'takvim' ? takvimCiz(kap) : anaSayfaCiz(kap));
  localStorage.setItem('son-sayfa', id);
  kenar.aktif(id);
  ustCubuk();
  rotaDegisti(id);
}

async function sayfaAc(id, blok) {
  if (OZEL_ROTALAR[id]) return ozelAc(id);
  peekKapat(false);
  ozelRota = null;
  kabGoster(false);
  try {
    await hepsiniGonder();
    await ana.ac(id, { blokId: blok });
  } catch (e) {
    const ilk = durum.space.pages.find(p => p !== id);
    $('#sayfa-kap').innerHTML = '';
    $('#sayfa-kap').append(h('div', { class: 'bulunamadi' }, h('h2', { text: 'Sayfa bulunamadı' }),
      h('p', { class: 'soluk', text: 'Silinmiş ya da çöpe taşınmış olabilir.' }),
      h('button', { class: 'dugme', text: 'Ana sayfaya don', onclick: () => git('ana-sayfa') })));
    $('#ust-cubuk').innerHTML = '';
    rotaDegisti(id);
    return;
  }
  localStorage.setItem('son-sayfa', id);
  kenar.aktif(id);
  ustCubuk();
  rotaDegisti(id);
  if (panel) panelCiz();
}

function git(id, { blok } = {}) {
  const hedef = '#/' + id + (blok ? '?blok=' + blok : '');
  if (location.hash === hedef) sayfaAc(id, blok);
  else location.hash = hedef;
}
addEventListener('hashchange', () => { const r = hashOku(); if (r) sayfaAc(r.id, r.blok); });
const rotayaGit = rota => { const [id, blok] = String(rota || 'ana-sayfa').split('?blok='); git(id, { blok }); };

// ust cubuk
function ustCubuk() {
  const ust = $('#ust-cubuk');
  const d = (ikon, baslik, f, aktif, metin) => h('button', { class: 'ust-dugme' + (aktif ? ' aktif' : '') + (metin ? ' ikon-metin' : ' ikonlu'), title: baslik, onclick: e => f(e.currentTarget) },
    h('span', { class: 'ust-svg', html: IKON[ikon] }), metin ? h('span', { text: metin }) : null);
  if (ozelRota) {
    const [ik, ad] = OZEL_ROTALAR[ozelRota];
    ust.innerHTML = '';
    ust.append(h('div', { class: 'yol' }, h('span', { class: 'yol-oge aktif' }, h('span', { class: 'yol-svg', html: IKON[ik] }), ad)),
      h('span', { class: 'bosluk' }),
      ...[ozelRota === 'takvim' ? d('mikrofon', 'Yeni toplantı notu', () => yeniToplantiNotu({}), false, 'Toplantı notu') : null,
        d('yeni', 'Yeni sayfa (Ctrl+N)', () => sayfaOlustur(), false, 'Yeni sayfa')].filter(Boolean));
    return;
  }
  const v = ana.veri;
  const b = ana.kok;
  if (!v || !b) return;
  ust.innerHTML = '';
  const yol = h('div', { class: 'yol' });
  for (const y of v.breadcrumb) yol.append(h('a', { class: 'yol-oge', text: y.baslik, onclick: e => (e.ctrlKey || e.metaKey) ? yeniSekme(y.id) : git(y.id) }), h('span', { class: 'yol-ayrac', text: '/' }));
  yol.append(h('span', { class: 'yol-oge aktif', id: 'yol-baslik' }, (b.format?.page_icon ? b.format.page_icon + ' ' : '') + (baslikMetni(b) || 'Adsız')));
  yol.append(gizlilikRozeti(v, b));
  if (b.format?.block_locked) yol.append(h('span', { class: 'rozet', text: '🔒 Kilitli' }));
  if (b.is_template) yol.append(h('span', { class: 'rozet', text: '📋 Şablon' }));
  ust.append(...[
    yol,
    h('span', { class: 'bosluk' }),
    h('span', { class: 'duzenlendi', id: 'duzenlendi', text: 'Düzenlendi ' + zamanFark(b.last_edited_time) }),
    h('span', { class: 'varlik-yuzleri', id: 'varlik-yuzleri' }),
    d('kilit', 'Paylaş ve dışa aktar', el => paylasMenusu(el), false, 'Paylaş'),
    d('baglanti', 'Bağlantıyı kopyala (potion://)', () => panoyaKopyala('potion://' + b.id)),
    panel ? d(panel === 'yorum' ? 'yorum' : 'gecmis', panel === 'yorum' ? 'Yorumları kapat' : 'Geçmişi kapat', () => panelDegistir(panel), true) : null,
    d(v.favori ? 'yildizDolu' : 'yildiz', v.favori ? 'Favorilerden çıkar' : 'Favorilere ekle', async () => { const r = await istek('/favori/' + b.id, { method: 'POST' }); v.favori = r.favori; ustCubuk(); kenar.yukle(); }, v.favori),
    d('daha', 'Yorumlar, geçmiş, stil, analiz...', el => sayfaMenusu(el))].filter(Boolean));
}

// sayfa yolunun yanindaki rozet: sayfanin kenar cubugundaki yeri (Ozel / ekip alani / paylasilan)
function gizlilikRozeti(v, b) {
  const kokId = v.breadcrumb[0]?.id || b.id;
  const kokDugum = kenar.veri?.agac.find(x => x.id === kokId);
  const ekipler = durum.space.settings?.ekip_alanlari || [];
  const ekip = ekipler.find(e => e.id === kokDugum?.ekip);
  const ortak = !!kenar.veri?.ortak?.acik;
  const rozet = h('button', { class: 'gizlilik-rozet', title: ekip ? `${ekip.ad} ekip alanında` : ortak ? 'Yerel ağda paylaşılıyor' : 'Yalnızca sizin çalışma alanınızda',
    onclick: e => menu(e.currentTarget, [
      { baslik: 'Sayfanın yeri' },
      { ad: 'Özel', ikon: '🔒', secili: !ekip, pasif: !kokDugum, tik: () => kenar.sayfaEkibi(kokId, null) },
      ...ekipler.map(x => ({ ad: x.ad, ikon: x.ikon || '🏠', secili: ekip?.id === x.id, pasif: !kokDugum, tik: () => kenar.sayfaEkibi(kokId, x.id) })),
      { ad: 'Yeni ekip alanı...', ikon: '+', tik: () => kenar.ekipOlustur() },
      { ayirici: true },
      { ad: ortak ? 'Paylaşım açık · davet bağlantısı' : 'Yerel ağda paylaş...', ikon: '👥', tik: () => ortakPenceresi() },
    ], { genislik: 250 }) },
  ekip ? h('span', { text: ekip.ikon || '🏠' }) : h('span', { class: 'rozet-svg', html: ortak ? IKON.ekip : IKON.kilit }),
  h('span', { text: ekip ? ekip.ad : ortak ? 'Paylaşılıyor' : 'Özel' }),
  h('span', { class: 'rozet-svg ok', html: IKON.asagi }));
  return rozet;
}

olay.addEventListener('baslik', e => {
  if (e.detail.id === ana.kokId) { const y = $('#yol-baslik'); if (y) y.textContent = (ana.kok.format?.page_icon || '') + ' ' + (e.detail.metin || 'Adsız'); }
  if (e.detail.id === peekId) { const p = $('#peek-baslik'); if (p) p.textContent = e.detail.metin || 'Adsız'; }
});
// ortak calisma (canli)
// sayfadaki kisilerin yuzleri ust cubukta, duzenledikleri blogun
// yaninda renkli isaret. Degisiklikler 'canli-degisti' ile acik sayfalara uygulanir.
const basHarf = ad => (ad || '?').trim().split(/\s+/).map(x => x[0]).join('').slice(0, 2).toUpperCase();
function varlikCiz(liste = varliklar) {
  const yuzler = $('#varlik-yuzleri');
  const buradakiler = liste.filter(v => v.sayfa && v.sayfa === ana.kokId);
  if (yuzler) {
    yuzler.innerHTML = '';
    for (const v of buradakiler.slice(0, 5)) yuzler.append(h('span', { class: 'varlik-yuz', style: { background: v.renk || '#888' }, title: `${v.ad} bu sayfada${v.yerel ? '' : ' (ağdan)'}`, text: basHarf(v.ad) }));
    if (buradakiler.length > 5) yuzler.append(h('span', { class: 'varlik-yuz fazla', text: '+' + (buradakiler.length - 5) }));
    const digerleri = liste.length - buradakiler.length;
    if (digerleri > 0) yuzler.append(h('span', { class: 'soluk kucuk-yazi', title: liste.filter(v => v.sayfa !== ana.kokId).map(v => v.ad).join(', '), text: `+${digerleri} çevrimiçi` }));
  }
  document.querySelectorAll('.varlik-imi').forEach(x => x.remove());
  document.querySelectorAll('.blok.baskasi').forEach(x => { x.classList.remove('baskasi'); x.style.removeProperty('--varlik-renk'); });
  for (const v of liste) {
    if (!v.blok) continue;
    for (const el of document.querySelectorAll(`.blok[data-id="${CSS.escape(v.blok)}"]`)) {
      el.classList.add('baskasi');
      el.style.setProperty('--varlik-renk', v.renk || '#888');
      el.append(h('span', { class: 'varlik-imi', style: { background: v.renk || '#888' }, title: v.ad + ' burada yazıyor', text: basHarf(v.ad) }));
    }
  }
}
olay.addEventListener('canli-varlik', e => varlikCiz(e.detail));
olay.addEventListener('canli-degisti', async e => {
  const o = e.detail;
  if (o.agac || o.bildirim) kenar.yukle();
  for (const x of o.hatirlatici || []) {
    if (x.kime !== benimKimligim()) continue;
    bildir(`⏰ Hatırlatıcı: ${x.metin}`);
    if (window.Notification?.permission === 'granted') try { new Notification('Hatırlatıcı', { body: x.metin }); } catch { }
  }
  await ana.canliGuncelle(o);
  if (peekId) await onizleme.canliGuncelle(o);
  if (o.kim && o.sayfalar.includes(ana.kokId)) { const d = $('#duzenlendi'); if (d) d.textContent = `${o.kim} düzenledi · az önce`; }
  varlikCiz();
});
canliBaslat();
kisileriYukle();

// grafik gorunumu
olay.addEventListener('graf-ac', e => grafAc({ merkezId: ana.kokId, yerel: !!e.detail?.yerel, git: id => git(id) }));

olay.addEventListener('kaydedildi', () => { const d = $('#duzenlendi'); if (d) d.textContent = 'Kaydedildi ✓'; });

// HTML disa aktarma: sayfa tarayicida uretilir, sunucudaki kisa omurlu depodan indirilir
async function htmlDisaAktar(b) {
  try {
    await hepsiniGonder();
    bildir('HTML hazırlanıyor…');
    const { sayfaHtml } = await import('./disahtml.js');
    const icerik = await sayfaHtml(b.id);
    const ad = (baslikMetni(b) || 'Adsız').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80) + '.html';
    const r = await istek('/disa-aktar/gecici', { method: 'POST', govde: { ad, icerik } });
    indir(r.url);
  } catch (e) { bildir('HTML dışa aktarılamadı: ' + e.message, 'hata'); }
}

function paylasMenusu(hedef) {
  const b = ana.kok;
  menu(hedef, [
    { baslik: 'Dışa aktar' },
    { ad: 'Markdown (.md)', ikon: '⬇', tik: () => indir(`/api/disa-aktar/${b.id}.md`) },
    { ad: 'HTML (.html)', ikon: '⬇', aciklama: 'Resimler ve denklemler dahil', tik: () => htmlDisaAktar(b) },
    b.collection_id ? { ad: 'CSV (veritabanı)', ikon: '⬇', tik: () => indir(`/api/disa-aktar/collection/${b.collection_id}.csv`) } : null,
    { ad: 'Tüm çalışma alanı (ZIP)', ikon: '🗜', tik: () => indir(`/api/disa-aktar/${durum.spaceId}.zip`) },
    { ad: 'Yazdır / PDF', ikon: '🖨', tik: () => print() },
    { ayirici: true },
    { ad: 'Bağlantıyı kopyala', ikon: '🔗', tik: () => panoyaKopyala('potion://' + b.id) },
    { ad: 'Yerel ağda birlikte çalış...', ikon: '👥', tik: () => ortakPenceresi() },
    { ad: 'Markdown olarak kopyala', ikon: '📋', tik: () => panoyaKopyala('# ' + baslikMetni(b) + '\n\n' + sayfaMarkdown(b.id)) },
  ].filter(Boolean), { genislik: 260 });
}

function sayfaMenusu(hedef) {
  const b = ana.kok;
  const f = b.format || {};
  const yaz = (k, v) => ana.formatYaz(k, v);
  const metin = sayfaMarkdown(b.id);
  const kelime = (metin.match(/\S+/g) || []).length;
  menu(hedef, [
    { ad: 'Yorumlar', ikon: '💬', secili: panel === 'yorum', tik: () => panelDegistir('yorum') },
    { ad: 'Sayfa geçmişi', ikon: '🕘', secili: panel === 'gecmis', tik: () => panelDegistir('gecmis') },
    { ad: 'Sürüm geçmişi', ikon: '⏱', aciklama: 'Eski bir hale dön', tik: () => zamanMakinesi(ana.kokId) },
    { ad: 'Yeni sekmede aç', ikon: '⧉', kisayol: 'Ctrl+T', tik: () => yeniSekme(b.id) },
    { ayirici: true },
    { ad: 'Sayfa analizi', ikon: '📈', tik: () => sayfaAnalizi(b.id, baslikMetni(b)) },
    { ad: 'Yerel grafik', ikon: '🕸', tik: () => yay('graf-ac', { yerel: true }) },
    { baslik: 'Yazı stili' },
    { ad: 'Varsayılan', ikon: 'Ag', secili: !f.page_font || f.page_font === 'varsayilan', tik: () => yaz('page_font', null) },
    { ad: 'Serif', ikon: 'Ag', secili: f.page_font === 'serif', tik: () => yaz('page_font', 'serif') },
    { ad: 'Mono', ikon: 'Ag', secili: f.page_font === 'mono', tik: () => yaz('page_font', 'mono') },
    { ayirici: true },
    { ad: 'Küçük metin', ikon: 'ᴀ', secili: !!f.page_small_text, tik: () => yaz('page_small_text', !f.page_small_text || null) },
    { ad: 'Tam genişlik', ikon: '↔', secili: !!f.page_full_width, tik: () => yaz('page_full_width', !f.page_full_width || null) },
    { ad: 'Sayfayı kilitle', ikon: '🔒', secili: !!f.block_locked, tik: () => { yaz('block_locked', !f.block_locked || null); setTimeout(ustCubuk, 50); } },
    { ad: 'Şablon olarak işaretle', ikon: '📋', secili: !!b.is_template, tik: async () => { b.is_template = !b.is_template; await tx([op.set('block', b.id, ['is_template'], b.is_template ? 1 : 0)]); kenar.yukle(); ustCubuk(); } },
    { ad: 'Odak modu', ikon: '🎯', kisayol: 'Ctrl+Shift+F', tik: () => odakModu() },
    { ayirici: true },
    { ad: 'Çoğalt', ikon: '⧉', tik: () => sayfaCogalt(b.id) },
    { ad: 'Taşı', ikon: '↪', tik: () => sayfaTasi(hedef) },
    { ad: 'İçeri aktar (md/csv)', ikon: '📥', tik: () => iceriAktar({ sayfaId: b.id }) },
    { ad: 'Çöpe taşı', ikon: '🗑', tehlike: true, tik: () => sayfaSil(b.id) },
    { ayirici: true },
    { ad: `${kelime} kelime · ${metin.length} karakter`, ikon: 'ℹ', pasif: true },
    { ad: 'Oluşturuldu ' + zamanFark(b.created_time), ikon: '🕘', pasif: true },
  ], { genislik: 260 });
}

async function sayfaTasi(hedef) {
  const id = ana.kokId;
  const liste = await sayfaAdlariniYukle();
  const altMi = sid => { let p = B[sid]?.parent_id; while (p) { if (p === id) return true; p = B[p]?.parent_id; } return false; };
  menu(hedef, [
    { ad: 'Çalışma alanı (en üst seviye)', ikon: '📒', tik: () => tasi(durum.spaceId, 'space') },
    ...liste.filter(s => s.id !== id && !s.koleksiyon && !altMi(s.id)).map(s => ({ ad: s.baslik, ikon: s.ikon || '📄', tik: () => tasi(s.id, 'block') })),
  ], { filtre: true, genislik: 300 });
  async function tasi(hedefId, tablo) {
    await hepsiniGonder();
    const b = B[id];
    if (b.parent_table !== 'space' && !B[b.parent_id]?.content) await sayfaYukle(b.parent_id);
    if (tablo === 'block' && !B[hedefId]?.content) await sayfaYukle(hedefId);
    await tx(tasimaOps(id, hedefId, tablo, {}));
    bildir('Sayfa taşındı');
    kenar.yukle();
    sayfaAc(id);
  }
}

// yan panel
function panelDegistir(tur, secenek) {
  panel = panel === tur && !secenek ? null : tur;
  panelCiz(secenek);
  ustCubuk();
}

function panelCiz(secenek = {}) {
  const kap = $('#yan-panel');
  document.body.classList.toggle('panel-acik', !!panel);
  if (!panel) { kap.innerHTML = ''; return; }
  const sayfa = peekId && secenek.peek ? onizleme : ana;
  if (panel === 'yorum') yorumPaneli(kap, sayfa, secenek);
  else gecmisPaneli(kap, sayfa, { geriAl, yinele });
}

olay.addEventListener('yorumlar-ac', async e => {
  const { blokId, git: gitmeli } = e.detail || {};
  if (gitmeli && blokId && !B[blokId]) {
    const v = await istek('/block/' + blokId).catch(() => null);
    let p = v, n = 0;
    while (p && p.type !== 'page' && p.type !== 'collection_view_page' && n++ < 20) p = await istek('/block/' + p.parent_id).catch(() => null);
    if (p) { git(p.id); setTimeout(() => panelDegistir('yorum', { odakBlok: blokId }), 300); }
    return;
  }
  panelDegistir('yorum', { odakBlok: blokId, peek: peekId && onizleme.kap.querySelector(`[data-id="${blokId}"]`) });
});
olay.addEventListener('yorum-baslat', e => panelDegistir('yorum', { yeniBlok: e.detail.blokId }));

// onizleme (veritabani satiri yan panelde)
async function peekAc(id) {
  await hepsiniGonder();
  peekId = id;
  document.body.classList.add('peek-acik');
  try { await onizleme.ac(id); } catch (e) { bildir(e.message, 'hata'); peekKapat(); return; }
  $('#peek-baslik').textContent = baslikMetni(B[id]) || 'Adsız';
  aktifSayfa = onizleme;
}

function peekKapat(yenile = true) {
  if (!peekId) return;
  peekId = null;
  document.body.classList.remove('peek-acik');
  aktifSayfa = ana;
  if (yenile) hepsiniGonder().then(() => ana.dbler.forEach(v => v.yenile()));
}

$('#peek-kapat').addEventListener('click', () => peekKapat());
$('#peek-tam').addEventListener('click', () => { const id = peekId; peekKapat(false); git(id); });
olay.addEventListener('satir-ac', e => peekAc(e.detail));

// genel olaylar
let agacZaman;
olay.addEventListener('agac', () => { clearTimeout(agacZaman); agacZaman = setTimeout(async () => { await Promise.all([kenar.yukle(), sayfaAdlariniYukle()]); sekmeleriYenile(); }, 150); });
olay.addEventListener('sekme-yeni', e => yeniSekme(e.detail || 'ana-sayfa'));
olay.addEventListener('toplanti-notu', e => yeniToplantiNotu(e.detail || {}).catch(err => bildir(err.message, 'hata')));
olay.addEventListener('toplanti-ac', () => toplantiNotlariniAc().catch(err => bildir(err.message, 'hata')));
olay.addEventListener('ekip-degisti', () => setTimeout(ustCubuk, 250));
olay.addEventListener('kenar-yuklendi', () => { if (!ozelRota && ana.kok) ustCubuk(); });
olay.addEventListener('baslik', () => sekmeleriYenile());
olay.addEventListener('git', e => git(e.detail));
olay.addEventListener('bloga-git', e => ana.blogaGit(e.detail));
olay.addEventListener('hata', e => bildir(e.detail, 'hata'));
olay.addEventListener('odak', e => { aktifSayfa = e.detail.sayfa; });
olay.addEventListener('yenile', () => yenileHepsi());
olay.addEventListener('silindi', e => {
  sayfaSekmeleriniKapat(e.detail);
  if (e.detail === ana.kokId && !ozelRota) { const r = aktifRota(); rotayaGit(r && r.split('?')[0] !== e.detail ? r : 'ana-sayfa'); }
});
olay.addEventListener('sablon-sec', e => sablonSecMenusu(e.detail.hedef, e.detail.sayfaId, kenar));
olay.addEventListener('iceri-aktar', e => iceriAktar(e.detail));
olay.addEventListener('kenar-degistir', () => kenarDegistir());
olay.addEventListener('odak-modu', () => odakModu());
olay.addEventListener('sayfa-cizildi', e => { if (e.detail.sayfa === ana && !ozelRota) ustCubuk(); });

async function yenileHepsi() {
  await Promise.all([kenar.yukle(), sayfaAdlariniYukle()]);
  sekmeleriYenile();
  if (ozelRota) { await ozelAc(ozelRota); return; }
  try { await ana.yenile(); } catch { /* sayfa silinmis olabilir */ }
  if (!B[ana.kokId] || B[ana.kokId].alive === false) { git('ana-sayfa'); return; }
  if (peekId) await onizleme.yenile();
  ustCubuk();
  if (panel) panelCiz();
}

async function geriAl() {
  await hepsiniGonder();
  try { await istek('/geri-al', { method: 'POST' }); bildir('Geri alındı'); }
  catch (e) { bildir(e.message, 'hata'); return; }
  await yenileHepsi();
}

async function yinele() {
  await hepsiniGonder();
  try { await istek('/yinele', { method: 'POST' }); bildir('Yinelendi'); }
  catch (e) { bildir(e.message, 'hata'); return; }
  await yenileHepsi();
}

function kenarDegistir() {
  document.body.classList.toggle('kenar-kapali');
  localStorage.setItem('kenar-kapali', document.body.classList.contains('kenar-kapali') ? '1' : '0');
  ustCubuk();
}

// odak modu
let odakZamanlayici = null;
function odakModu() {
  const acik = document.body.classList.toggle('odak-modu');
  $('#odak-sayac')?.remove();
  clearInterval(odakZamanlayici);
  if (!acik) return;
  let kalan = 25 * 60, calisiyor = false;
  const yazi = h('span', { class: 'sayac-yazi', text: '25:00' });
  const dugme = h('button', { class: 'kucuk-dugme', text: '▶ Başla' });
  const guncelle = () => { yazi.textContent = `${String(Math.floor(kalan / 60)).padStart(2, '0')}:${String(kalan % 60).padStart(2, '0')}`; };
  dugme.addEventListener('click', () => {
    calisiyor = !calisiyor;
    dugme.textContent = calisiyor ? '⏸ Duraklat' : '▶ Devam';
    clearInterval(odakZamanlayici);
    if (calisiyor) odakZamanlayici = setInterval(() => {
      kalan--;
      guncelle();
      if (kalan <= 0) { clearInterval(odakZamanlayici); bildir('Pomodoro bitti, 5 dakika mola!', 'bilgi', 6000); kalan = 25 * 60; calisiyor = false; dugme.textContent = '▶ Başla'; guncelle(); }
    }, 1000);
  });
  document.body.append(h('div', { id: 'odak-sayac' }, h('span', { text: '🎯' }), yazi, dugme,
    h('button', { class: 'kucuk-dugme', text: '↺', title: 'Sıfırla', onclick: () => { kalan = 25 * 60; guncelle(); } }),
    h('button', { class: 'kucuk-dugme', text: '✕', title: 'Odak modundan çık (Esc)', onclick: () => odakModu() })));
}

// klavye
document.addEventListener('keydown', e => {
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (ctrl && !e.shiftKey && k === 'g') { e.preventDefault(); yay('graf-ac', {}); return; }
  if (ctrl && !e.shiftKey && !e.altKey && k === 't') { e.preventDefault(); yeniSekme(); return; }
  if (ctrl && !e.shiftKey && !e.altKey && k === 'w') { e.preventDefault(); sekmeKapat(); return; }
  if (ctrl && e.key === 'Tab') { e.preventDefault(); sonrakiSekme(e.shiftKey ? -1 : 1); return; }
  if (ctrl && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key)) { e.preventDefault(); sekmeSec(e.key === '9' ? 1e9 : +e.key - 1); return; }
  if (ctrl && !e.shiftKey && !e.altKey && k === 'n') { e.preventDefault(); sayfaOlustur(); return; }
  if (ctrl && !e.altKey && e.key === '[') { e.preventDefault(); history.back(); return; }
  if (ctrl && !e.altKey && e.key === ']') { e.preventDefault(); history.forward(); return; }
  if (ctrl && e.shiftKey && k === 'u') { e.preventDefault(); const y = ana.veri?.breadcrumb; if (!ozelRota && y?.length) git(y[y.length - 1].id); return; }
  const yaziAlani = e.target.closest?.('input, textarea, select');
  const metinde = e.target.closest?.('[contenteditable="true"]');
  if (ctrl && k === 'p') { e.preventDefault(); hepsiniKapat(); aramaAc(); return; }
  if (ctrl && !e.altKey && !e.shiftKey && (k === 'f' || k === 'h')) { e.preventDefault(); if (!ozelRota || aktifSayfa.peek) bulAc(aktifSayfa, { degistirme: k === 'h' }); return; }
  if (ctrl && k === 'k' && !metinde) { e.preventDefault(); aramaAc(); return; }
  if (ctrl && k === 's') { e.preventDefault(); hepsiniGonder().then(() => bildir('Tüm değişiklikler kaydedildi')); return; }
  if (ctrl && e.key === '\\') { e.preventDefault(); kenarDegistir(); return; }
  if (ctrl && e.shiftKey && k === 'l') { e.preventDefault(); const koyu = document.documentElement.classList.contains('koyu'); localStorage.setItem('tema', koyu ? 'acik' : 'koyu'); temaUygula(); return; }
  if (ctrl && e.shiftKey && k === 'f') { e.preventDefault(); odakModu(); return; }
  if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); history.back(); return; }
  if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); history.forward(); return; }
  if (yaziAlani) return;
  if (ctrl && !e.shiftKey && k === 'z') { e.preventDefault(); geriAl(); return; }
  if (ctrl && ((e.shiftKey && k === 'z') || k === 'y')) { e.preventDefault(); yinele(); return; }
  if (katmanAcikMi()) return;
  if (!metinde && aktifSayfa.seciliTus(e)) return;
  if (e.key === 'Escape') {
    if (peekId) { peekKapat(); return; }
    if (document.body.classList.contains('odak-modu')) { odakModu(); return; }
    if (panel) { panelDegistir(panel); }
  }
});

// sayfa disindan cikarken bekleyen yazimlari gonder
addEventListener('beforeunload', () => { hepsiniGonder(); });
setInterval(() => { const b = ana.kok; const d = $('#duzenlendi'); if (b && d && !d.textContent.includes('✓')) d.textContent = 'Düzenlendi ' + zamanFark(b.last_edited_time); }, 30000);

// baslangic
(async function baslat() {
  if (localStorage.getItem('kenar-kapali') === '1') document.body.classList.add('kenar-kapali');
  try {
    const spaces = await istek('/space');
    durum.space = spaces[0];
    durum.spaceId = spaces[0].id;
    await Promise.all([kenar.yukle(), sayfaAdlariniYukle()]);
  } catch (e) {
    document.body.innerHTML = `<div class="bulunamadi"><h2>Sunucuya bağlanılamadı</h2><p>${e.message}</p></div>`;
    return;
  }
  $('#sekme-gezinti').append(
    h('button', { class: 'ust-ikon', title: 'Geri (Ctrl+[)', html: IKON.geri, onclick: () => history.back() }),
    h('button', { class: 'ust-ikon', title: 'İleri (Ctrl+])', html: IKON.ileri, onclick: () => history.forward() }));
  sekmeKur($('#sekmeler'), { git: rotayaGit });
  yardimDugmesi(tanilamaPenceresi);
  toplantiAlgilamaBaslat();
  const r = hashOku();
  const gecerli = x => x && (OZEL_ROTALAR[x.split('?')[0]] || durum.sayfalar.has(x.split('?')[0]));
  const son = localStorage.getItem('son-sayfa');
  if (r) sayfaAc(r.id, r.blok);
  else rotayaGit([aktifRota(), son].find(gecerli) || 'ana-sayfa');
})();
