// Sol kenar cubugu: calisma alani, arama, gelen kutusu, ayarlar, favoriler, sayfa agaci,
// sablonlar, iceri aktarma, cop kutusu.
import { varlikGonder } from './canli.js';
import { IKON, ikonEl } from './ikonlar.js';
import { denetimKaydi } from './analiz.js';
import { kenarOzel, kenarOzellestir, KENAR_OGELERI, yardimMenusu, KISAYOLLAR, toplantiAlgilamaBaslat } from './ozel.js';
import { B, durum, op, tx, istek, yeniId, kisaId, yay, olay, sayfaAdlariniYukle, hepsiniGonder, kullaniciRengi, sayfaAdi } from './api.js';
import { esc } from './zengin.js';
import { h, menu, popover, modal, bildir, onayla, sor, emojiSec, zamanFark, indir, panoyaKopyala, icerir } from './ui.js';
import { blokOlusturOps, tasimaOps, copeTasiOps, kopyalaOps, sayfaYukle, mdBloklar, bloklarEkleOps } from './editor.js';
import { dbOlusturOps } from './veritabani.js';
import { htmlBloklar } from './yapistir.js';

export async function sayfaOlustur(ebeveynId = null, { ac = true, tip = 'page', baslik = '', ekip = null } = {}) {
  let r;
  if (!ebeveynId) r = blokOlusturOps(durum.spaceId, { tip, ebeveynTablo: 'space', rt: baslik ? [[baslik]] : [], format: ekip ? { ekip_alani: ekip } : {} });
  else {
    if (!B[ebeveynId] || !B[ebeveynId].content) await sayfaYukle(ebeveynId);
    r = blokOlusturOps(ebeveynId, { tip, rt: baslik ? [[baslik]] : [] });
  }
  await tx(r.ops);
  if (ebeveynId) localStorage.setItem('acik:' + ebeveynId, '1');
  yay('agac', null);
  if (ac) yay('git', r.id);
  return r.id;
}

export class Kenar {
  constructor(el, ustEl) {
    this.el = el;
    this.ustEl = ustEl;      // pencerenin ust satirinin kenar genisligindeki sol parcasi
    this.veri = null;
    this.aktifId = null;
    olay.addEventListener('baslik', e => {
      this.el.querySelectorAll(`[data-sayfa="${CSS.escape(e.detail.id)}"] > .agac-satir .agac-ad, .kenar-oge[data-sayfa="${CSS.escape(e.detail.id)}"] .agac-ad`)
        .forEach(x => { x.textContent = e.detail.metin || 'Adsız'; });
    });
    this.boyutlandirici();
  }

  async yukle() {
    const [spaces, veri] = await Promise.all([istek('/space'), istek('/kenar/' + durum.spaceId)]);
    durum.space = spaces.find(s => s.id === durum.spaceId) || spaces[0];
    this.veri = veri;
    this.ciz();
    yay('kenar-yuklendi');
  }

  aktif(id) {
    this.aktifId = id;
    this.el.querySelectorAll('.agac-satir.aktif').forEach(x => x.classList.remove('aktif'));
    this.el.querySelectorAll(`[data-sayfa="${CSS.escape(id)}"] > .agac-satir`).forEach(x => x.classList.add('aktif'));
    this.el.querySelectorAll('.kenar-hap').forEach(x => x.classList.toggle('aktif', !!x.dataset.rota && x.dataset.rota === id));
  }

  // calisma alani ikonu, kenar cubugu ac/kapa | gelen kutusu, yeni sayfa
  ustCiz() {
    if (!this.ustEl || !this.veri) return;
    const s = durum.space, v = this.veri;
    const ib = (ikon, baslik, f, ek) => h('button', { class: 'ust-ikon', title: baslik, onclick: e => f(e.currentTarget) }, h('span', { class: 'ust-ikon-svg', html: IKON[ikon] }), ek || null);
    this.ustEl.innerHTML = '';
    this.ustEl.append(
      h('button', { class: 'ust-ikon ust-alan', title: (s.name || 'Çalışma alanı') + ' menüsü', text: s.icon || '📒', onclick: e => this.alanMenusu(e.currentTarget) }),
      ib('kenarAc', 'Kenar çubuğunu aç / kapat (Ctrl+\\)', () => yay('kenar-degistir')),
      h('span', { class: 'bosluk' }),
      ib('gelen', 'Gelen kutusu', el => this.gelenKutusu(el), v.okunmamis ? h('span', { class: 'ust-rozet', text: v.okunmamis > 9 ? '9+' : String(v.okunmamis) }) : null),
      ib('yeni', 'Yeni sayfa (Ctrl+N)', () => sayfaOlustur()));
  }

  ciz() {
    const s = durum.space;
    const v = this.veri;
    const oz = kenarOzel();
    this.ustCiz();
    this.el.innerHTML = '';
    const oge = (ikon, ad, f, ek, sinif = '') => h('div', { class: 'kenar-oge ' + sinif, onclick: f }, IKON[ikon] ? ikonEl(ikon) : h('span', { class: 'kenar-ikon', text: ikon }), h('span', { class: 'agac-ad', text: ad }), ek || null);
    const hap = (ikon, ad, rota, f, etiketli) => h('button', { class: 'kenar-hap' + (etiketli ? ' etiketli' : ''), title: ad, dataset: { rota: rota || '' }, onclick: f },
      h('span', { class: 'hap-ikon', html: IKON[ikon] }), etiketli ? h('span', { text: ad }) : null);
    this.el.append(
      h('button', { class: 'kenar-ara', title: 'Ara (Ctrl+K)', onclick: () => aramaAc() },
        h('span', { class: 'hap-ikon', html: IKON.ara }), h('span', { class: 'kenar-ara-yazi', text: 'Ara veya git' }), h('kbd', { text: 'Ctrl+K' })),
      h('div', { class: 'kenar-haplar' },
        hap('ev', 'Ana sayfa', 'ana-sayfa', () => yay('git', 'ana-sayfa'), true),
        hap('mikrofon', 'Toplantı notları', s.settings?.toplanti_db, () => yay('toplanti-ac')),
        hap('takvim', 'Takvim', 'takvim', () => yay('git', 'takvim'))),
      oge('yeni', 'Yeni sayfa', () => sayfaOlustur()),
      oge('mikrofon', 'Toplantı notu', () => yay('toplanti-notu', {})),
      ...KENAR_OGELERI.filter(([k]) => oz.ogeler.includes(k)).map(([k, ad]) => oge(k, ad, e => this.ogeCalistir(k, e.currentTarget),
        k === 'gelen' && v.okunmamis ? h('span', { class: 'rozet mavi', text: v.okunmamis }) : null)));

    const kaydirma = h('div', { class: 'kenar-kaydir' });
    if (oz.bolumler.favoriler && v.favoriler.length) {
      kaydirma.append(this.bolum('Favoriler', v.favoriler.map(f => this.dugum({ ...f, cocuklar: [] }, 0, true))));
    }
    const ekipler = s.settings?.ekip_alanlari || [];
    const ekipIdleri = new Set(ekipler.map(e => e.id));
    const ozel = v.agac.filter(d => !d.ekip || !ekipIdleri.has(d.ekip));
    const ozelBolum = this.bolum('Özel', ozel.length ? ozel.map(d => this.dugum(d, 0)) : [h('div', { class: 'agac-bos soluk', style: { paddingLeft: '14px' }, text: 'Özel sayfa yok' })], () => sayfaOlustur(), 'Özel sayfa ekle');
    this.ekipBirakmaBagla(ozelBolum.firstChild, null);
    kaydirma.append(ozelBolum);
    if (oz.bolumler.ekip) {
      kaydirma.append(this.bolum('Ekip alanları', [
        ...ekipler.map(e => this.ekipDugum(e, v.agac.filter(d => d.ekip === e.id))),
        ekipler.length ? null : oge('arti', 'Ekip alanı oluştur', () => this.ekipOlustur(), null, 'soluk-oge'),
      ].filter(Boolean), () => this.ekipOlustur(), 'Yeni ekip alanı'));
    }
    if (oz.bolumler.paylasilan) {
      kaydirma.append(this.bolum('Paylaşılan', [
        ...(v.paylasilan || []).map(p => this.dugum({ ...p, cocuklar: [] }, 0, true, p.kim)),
        oge('arti', v.ortak?.acik ? 'Paylaşım açık · davet bağlantısı' : 'Birlikte çalışmaya başla', () => ortakPenceresi(), null, 'soluk-oge'),
      ]));
    }
    if (oz.bolumler.sablonlar) {
      const sablonlar = v.sablonlar.map(sb => h('div', { class: 'kenar-oge sablon', dataset: { sayfa: sb.id }, onclick: () => yay('git', sb.id) },
        h('span', { class: 'kenar-ikon', text: sb.ikon || '📋' }), h('span', { class: 'agac-ad', text: sb.baslik }),
        h('button', { class: 'agac-dugme', text: 'Kullan', title: 'Bu şablondan yeni sayfa', onclick: e => { e.stopPropagation(); sablondanSayfa(sb.id); } })));
      kaydirma.append(this.bolum('Şablonlar', [...sablonlar, oge('arti', 'Yeni şablon', () => sablonOlustur(), null, 'soluk-oge')]));
    }
    this.el.append(kaydirma);

    const alt = h('div', { class: 'kenar-alt' }, oge('ozellestir', 'Kenar çubuğunu özelleştir', () => kenarOzellestir(() => this.ciz()), null, 'soluk-oge'));
    if (oz.bolumler.davet && localStorage.getItem('davet-karti-kapali') !== '1') {
      alt.append(h('div', { class: 'davet-karti', onclick: () => ortakPenceresi() },
        h('span', { class: 'davet-ikon', html: IKON.davet }),
        h('div', { class: 'davet-yazi' }, h('b', { text: 'Üye davet et' }), h('div', { text: 'Yerel ağda ekibinle birlikte çalış.' })),
        h('button', { class: 'davet-kapat', title: 'Kapat', html: IKON.kapat, onclick: e => { e.stopPropagation(); localStorage.setItem('davet-karti-kapali', '1'); this.ciz(); } })));
    }
    alt.append(h('div', { class: 'kenar-taban' },
      h('button', { class: 'taban-alan', title: 'Çalışma alanı menüsü', onclick: e => this.alanMenusu(e.currentTarget) },
        h('span', { class: 'alan-ikon', text: s.icon || '📒' }), h('span', { class: 'alan-ad', text: s.name || 'Çalışma alanı' }), h('span', { class: 'hap-ikon kucuk', html: IKON.asagi })),
      h('button', { class: 'ust-ikon', title: 'Yardım ve kısayollar', html: IKON.yardim, onclick: e => yardimMenusu(e.currentTarget, { tanilama: tanilamaPenceresi }) }),
      h('button', { class: 'ust-ikon', title: 'Araçlar', html: IKON.uygulamalar, onclick: e => this.araclarMenusu(e.currentTarget) })));
    this.el.append(alt);
    if (this.aktifId) this.aktif(this.aktifId);
  }

  ogeCalistir(k, el) {
    if (k === 'gelen') this.gelenKutusu(el);
    else if (k === 'graf') yay('graf-ac', {});
    else if (k === 'ayar') ayarlar();
    else if (k === 'iceri') iceriAktar({});
    else if (k === 'denetim') denetimKaydi();
    else if (k === 'odak') yay('odak-modu');
    else if (k === 'cop') copKutusu(el);
  }

  // uygulama izgarasi: kenar cubugundan gizlenen araclar burada
  araclarMenusu(hedef) {
    menu(hedef, [
      { ad: 'Gelen kutusu', ikon: '📥', tik: () => this.gelenKutusu(hedef) },
      { ad: 'Grafik görünümü', ikon: '🕸', kisayol: 'Ctrl+G', tik: () => yay('graf-ac', {}) },
      { ad: 'Takvim', ikon: '📅', tik: () => yay('git', 'takvim') },
      { ad: 'Toplantı notları', ikon: '🎙', tik: () => yay('toplanti-ac') },
      { ayirici: true },
      { ad: 'İçeri aktar', ikon: '⬆', tik: () => iceriAktar({}) },
      { ad: 'Şablonlar', ikon: '📋', tik: () => { const o = kenarOzel(); o.bolumler.sablonlar = true; localStorage.setItem('kenar-ozel', JSON.stringify(o)); this.ciz(); } },
      { ad: 'Denetim kaydı', ikon: '🧾', tik: () => denetimKaydi() },
      { ad: 'Odak modu', ikon: '🎯', kisayol: 'Ctrl+Shift+F', tik: () => yay('odak-modu') },
      { ad: 'Çöp kutusu', ikon: '🗑', tik: () => copKutusu(hedef) },
      { ayirici: true },
      { ad: 'Tanılama', ikon: '🩺', tik: () => tanilamaPenceresi() },
      { ad: 'Ayarlar', ikon: '⚙️', tik: () => ayarlar() },
    ], { genislik: 250, yon: 'ust' });
  }

  bolum(ad, ogeler, ekle, ekleBaslik = 'Sayfa ekle') {
    const kapali = localStorage.getItem('bolum:' + ad) === '1';
    const govde = h('div', { class: 'bolum-govde', hidden: kapali }, ...ogeler);
    return h('div', { class: 'bolum' },
      h('div', { class: 'bolum-baslik', onclick: () => { localStorage.setItem('bolum:' + ad, govde.hidden ? '0' : '1'); govde.hidden = !govde.hidden; } },
        h('span', { text: ad }), ekle ? h('button', { class: 'agac-dugme', html: IKON.arti, title: ekleBaslik, onclick: e => { e.stopPropagation(); ekle(); } }) : null),
      govde);
  }

  // ekip alanlari
  ekipler() { return durum.space.settings?.ekip_alanlari || []; }

  async ekipleriYaz(liste) {
    await tx([op.set('space', durum.spaceId, ['settings', 'ekip_alanlari'], liste)]);
    durum.space.settings = { ...(durum.space.settings || {}), ekip_alanlari: liste };
    this.yukle();
  }

  async ekipOlustur() {
    const ad = await sor('Ekip alanı adı', this.ekipler().length ? '' : 'Genel', { aciklama: 'Ekip alanları sayfaları konuya ya da ekibe göre gruplar.' });
    if (!ad) return;
    await this.ekipleriYaz([...this.ekipler(), { id: kisaId() + kisaId(), ad, ikon: ['🏠', '📚', '🚀', '🎓', '💼'][this.ekipler().length % 5] }]);
  }

  async sayfaEkibi(id, ekipId) {
    await hepsiniGonder();
    if (!B[id]) await sayfaYukle(id);
    const ops = [];
    if (B[id].parent_table !== 'space') {
      if (!B[B[id].parent_id]?.content) await sayfaYukle(B[id].parent_id);
      ops.push(...tasimaOps(id, durum.spaceId, 'space', {}));
    }
    ops.push(op.set('block', id, ['format', 'ekip_alani'], ekipId || null));
    B[id].format = { ...B[id].format, ekip_alani: ekipId || undefined };
    await tx(ops);
    const e = this.ekipler().find(x => x.id === ekipId);
    bildir(e ? `${e.ad} ekip alanına taşındı` : 'Özel sayfalara taşındı');
    yay('agac', null);
    yay('ekip-degisti');
  }

  ekipBirakmaBagla(el, ekipId) {
    el.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('text/x-sayfa')) { e.preventDefault(); el.classList.add('birak-hedef'); } });
    el.addEventListener('dragleave', () => el.classList.remove('birak-hedef'));
    el.addEventListener('drop', e => {
      el.classList.remove('birak-hedef');
      const id = e.dataTransfer.getData('text/x-sayfa');
      if (!id) return;
      e.preventDefault();
      this.sayfaEkibi(id, ekipId).catch(err => bildir(err.message, 'hata'));
    });
  }

  ekipDugum(e, sayfalar) {
    const acik = localStorage.getItem('acik:ekip:' + e.id) !== '0';
    const satir = h('div', { class: 'agac-satir ekip-satir' },
      h('span', { class: 'ekip-ikon', text: e.ikon || '🏠' }),
      h('span', { class: 'agac-ad', text: e.ad }),
      h('span', { class: 'agac-araclar' },
        h('button', { class: 'agac-dugme', html: IKON.daha, title: 'Ekip alanı ayarları', onclick: ev => { ev.stopPropagation(); this.ekipMenusu(e, ev.currentTarget); } }),
        h('button', { class: 'agac-dugme', html: IKON.arti, title: 'Bu ekip alanına sayfa ekle', onclick: ev => { ev.stopPropagation(); localStorage.setItem('acik:ekip:' + e.id, '1'); sayfaOlustur(null, { ekip: e.id }); } })));
    satir.addEventListener('click', () => { localStorage.setItem('acik:ekip:' + e.id, acik ? '0' : '1'); this.ciz(); });
    satir.addEventListener('contextmenu', ev => { ev.preventDefault(); this.ekipMenusu(e, { left: ev.clientX, top: ev.clientY, bottom: ev.clientY, right: ev.clientX }); });
    this.ekipBirakmaBagla(satir, e.id);
    const kap = h('div', { class: 'agac-dugum ekip-dugum' }, satir);
    if (acik) kap.append(h('div', { class: 'agac-cocuklar' }, ...(sayfalar.length ? sayfalar.map(d => this.dugum(d, 1)) : [h('div', { class: 'agac-bos soluk', style: { paddingLeft: '36px' }, text: 'Sayfa yok · sayfaları buraya sürükleyin' })])));
    return kap;
  }

  ekipMenusu(e, hedef) {
    menu(hedef, [
      { ad: 'Yeniden adlandır', ikon: '✎', tik: async () => { const ad = await sor('Ekip alanı adı', e.ad); if (ad) await this.ekipleriYaz(this.ekipler().map(x => x.id === e.id ? { ...x, ad } : x)); } },
      { ad: 'İkonu değiştir', ikon: '😀', tik: async () => { const em = await emojiSec(hedef, { kaldirilabilir: false }); if (em) await this.ekipleriYaz(this.ekipler().map(x => x.id === e.id ? { ...x, ikon: em } : x)); } },
      { ad: 'Sayfa ekle', ikon: '+', tik: () => sayfaOlustur(null, { ekip: e.id }) },
      { ayirici: true },
      { ad: 'Ekip alanını kaldır', ikon: '🗑', tehlike: true, tik: async () => {
        if (!await onayla(`"${e.ad}" kaldırılsın mı? İçindeki sayfalar silinmez, Özel bölümüne döner.`, { evet: 'Kaldır', tehlike: true })) return;
        const ops = this.veri.agac.filter(d => d.ekip === e.id).map(d => op.set('block', d.id, ['format', 'ekip_alani'], null));
        if (ops.length) await tx(ops);
        await this.ekipleriYaz(this.ekipler().filter(x => x.id !== e.id));
      } },
    ], { genislik: 240 });
  }

  dugum(d, derinlik, favori = false, not = null) {
    const acik = !favori && localStorage.getItem('acik:' + d.id) === '1';
    const kap = h('div', { class: 'agac-dugum', dataset: { sayfa: d.id } });
    const ikon = d.ikon ? h('span', { class: 'kenar-ikon', text: d.ikon }) : h('span', { class: 'kenar-ikon svg', html: d.tip === 'collection_view_page' ? IKON.tablo : IKON.sayfa });
    const ok = favori ? null : h('button', { class: 'agac-ok' + (acik ? ' acik' : ''), title: acik ? 'Daralt' : 'Genişlet', html: IKON.asagi,
      onclick: e => { e.stopPropagation(); localStorage.setItem('acik:' + d.id, acik ? '0' : '1'); this.ciz(); } });
    const satir = h('div', { class: 'agac-satir', style: { paddingLeft: 8 + derinlik * 14 + 'px' }, draggable: favori ? 'false' : 'true', title: not ? `${d.baslik} · ${not} düzenledi` : '' },
      h('span', { class: 'agac-ikon-kap' + (ok ? '' : ' oksuz') }, ikon, ok),
      h('span', { class: 'agac-ad', text: d.baslik }),
      not ? h('span', { class: 'agac-not', text: not }) : null,
      h('span', { class: 'agac-araclar' },
        h('button', { class: 'agac-dugme', html: IKON.daha, title: 'Sil, çoğalt, yeniden adlandır...', onclick: e => { e.stopPropagation(); this.dugumMenusu(d, e.currentTarget); } }),
        d.tip === 'page' ? h('button', { class: 'agac-dugme', html: IKON.arti, title: 'İçine sayfa ekle', onclick: e => { e.stopPropagation(); sayfaOlustur(d.id); } }) : null));
    // Ctrl+tik ya da orta tik: yeni sekmede ac
    satir.addEventListener('click', e => yay((e.ctrlKey || e.metaKey) ? 'sekme-yeni' : 'git', d.id));
    satir.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); });
    satir.addEventListener('auxclick', e => { if (e.button === 1) { e.preventDefault(); yay('sekme-yeni', d.id); } });
    satir.addEventListener('contextmenu', e => { e.preventDefault(); this.dugumMenusu(d, { left: e.clientX, top: e.clientY, bottom: e.clientY, right: e.clientX }); });
    if (!favori) this.surukleBagla(satir, d);
    kap.append(satir);
    if (acik) {
      const c = h('div', { class: 'agac-cocuklar' });
      if (d.cocuklar.length) d.cocuklar.forEach(x => c.append(this.dugum(x, derinlik + 1)));
      else c.append(h('div', { class: 'agac-bos soluk', style: { paddingLeft: 36 + derinlik * 14 + 'px' }, text: d.tip === 'page' ? 'İçinde sayfa yok' : 'Veritabanı' }));
      kap.append(c);
    }
    return kap;
  }

  surukleBagla(satir, d) {
    satir.addEventListener('dragstart', e => { e.dataTransfer.setData('text/x-sayfa', d.id); e.dataTransfer.effectAllowed = 'move'; });
    satir.addEventListener('dragover', e => {
      if (!e.dataTransfer.types.includes('text/x-sayfa')) return;
      e.preventDefault();
      const r = satir.getBoundingClientRect();
      const y = (e.clientY - r.top) / r.height;
      satir.dataset.birak = y < 0.25 ? 'ust' : y > 0.75 ? 'alt' : (d.tip === 'page' ? 'ic' : 'alt');
    });
    satir.addEventListener('dragleave', () => { delete satir.dataset.birak; });
    satir.addEventListener('drop', async e => {
      const kaynak = e.dataTransfer.getData('text/x-sayfa');
      const yer = satir.dataset.birak;
      delete satir.dataset.birak;
      if (!kaynak || kaynak === d.id) return;
      e.preventDefault();
      try {
        await hepsiniGonder();
        await sayfaYukle(kaynak);
        if (!B[d.id]?.content) await sayfaYukle(d.id);
        // kendi alt sayfasinin icine tasinamaz
        let p = B[d.id]?.parent_id;
        while (p) { if (p === kaynak) { bildir('Sayfa kendi alt sayfasına taşınamaz', 'hata'); return; } p = B[p]?.parent_id; }
        let ops;
        if (yer === 'ic') ops = tasimaOps(kaynak, d.id, 'block', {});
        else {
          const hedef = B[d.id];
          if (hedef.parent_table !== 'space' && !B[hedef.parent_id]?.content) await sayfaYukle(hedef.parent_id);
          ops = tasimaOps(kaynak, hedef.parent_id, hedef.parent_table || 'block', yer === 'ust' ? { before: d.id } : { after: d.id });
          if (hedef.parent_table === 'space') ops.push(op.set('block', kaynak, ['format', 'ekip_alani'], d.ekip || null));
        }
        await tx(ops);
        if (yer === 'ic') localStorage.setItem('acik:' + d.id, '1');
        yay('agac', null);
        yay('yenile');
      } catch (err) { bildir(err.message, 'hata'); }
    });
  }

  async dugumMenusu(d, hedef) {
    const favori = this.veri.favoriler.some(f => f.id === d.id);
    menu(hedef, [
      { ad: favori ? 'Favorilerden çıkar' : 'Favorilere ekle', ikon: '⭐', tik: async () => { await istek('/favori/' + d.id, { method: 'POST' }); this.yukle(); } },
      { ad: 'Yeniden adlandır', ikon: '✎', tik: async () => {
        const ad = await sor('Sayfa adı', /^Ads[iı]z$/.test(d.baslik) ? '' : d.baslik);
        if (ad === null) return;
        if (B[d.id]) B[d.id].properties = { ...B[d.id].properties, title: ad ? [[ad]] : [] };
        await tx([op.set('block', d.id, ['properties', 'title'], ad ? [[ad]] : [])]);
        yay('baslik', { id: d.id, metin: ad });
        this.yukle();
      } },
      { ad: 'İkonu değiştir', ikon: '😀', tik: async () => {
        const em = await emojiSec(hedef);
        if (em === undefined) return;
        await tx([op.set('block', d.id, ['format', 'page_icon'], em)]);
        if (B[d.id]) B[d.id].format = { ...B[d.id].format, page_icon: em || undefined };
        this.yukle();
        yay('yenile');
      } },
      { ad: 'Yeni sekmede aç', ikon: '⧉', kisayol: 'Ctrl+tik', tik: () => yay('sekme-yeni', d.id) },
      { ad: 'Çoğalt', ikon: '⧉', tik: () => sayfaCogalt(d.id) },
      { ad: 'Bağlantıyı kopyala', ikon: '🔗', tik: () => panoyaKopyala('potion://' + d.id) },
      ...(this.veri.agac.some(x => x.id === d.id) || B[d.id]?.parent_table !== 'space' ? [{ baslik: 'Taşı' },
        { ad: 'Özel', ikon: '🔒', secili: !d.ekip && this.veri.agac.some(x => x.id === d.id), tik: () => this.sayfaEkibi(d.id, null) },
        ...this.ekipler().map(e => ({ ad: e.ad, ikon: e.ikon || '🏠', secili: d.ekip === e.id, tik: () => this.sayfaEkibi(d.id, e.id) }))] : []),
      { ad: 'Markdown indir', ikon: '⬇', tik: () => indir(`/api/disa-aktar/${d.id}.md`) },
      { ayirici: true },
      { ad: 'Çöpe taşı', ikon: '🗑', tehlike: true, tik: () => sayfaSil(d.id) },
    ]);
  }

  alanMenusu(hedef) {
    menu(hedef, [
      { ad: 'Çalışma alanını yeniden adlandır', ikon: '✎', tik: async () => {
        const ad = await sor('Çalışma alanı adı', durum.space.name);
        if (!ad) return;
        await tx([op.set('space', durum.spaceId, ['name'], ad)]);
        this.yukle();
      } },
      { ad: 'İkonu değiştir', ikon: '😀', tik: async () => {
        const em = await emojiSec(hedef, { kaldirilabilir: false });
        if (!em) return;
        await tx([op.set('space', durum.spaceId, ['icon'], em)]);
        this.yukle();
      } },
      { ad: 'Tüm çalışma alanını dışa aktar (ZIP)', ikon: '⬇', tik: () => indir(`/api/disa-aktar/${durum.spaceId}.zip`) },
      { ayirici: true },
      { ad: 'Ekip alanı oluştur', ikon: '👥', tik: () => this.ekipOlustur() },
      { ad: 'Üye davet et (yerel ağ)', ikon: '✉', tik: () => ortakPenceresi() },
      { ad: 'Kenar çubuğunu özelleştir', ikon: '☰', tik: () => kenarOzellestir(() => this.ciz()) },
      { ad: 'Ayarlar', ikon: '⚙️', tik: () => ayarlar() },
    ], { genislik: 280 });
  }

  // gelen kutusu: Tumu / Bahsetmeler / Hatirlaticilar / Yorumlar / Etkinlik sekmeleri
  async gelenKutusu(hedef) {
    const liste = await istek('/bildirim');
    const TUR = {
      bahsetme: ['@', b => `${b.veri.kim || 'Biri'} sizden bahsetti`],
      atama: ['👤', b => `${b.veri.kim || 'Biri'} sizi “${b.veri.ozellik || 'Kişi'}” alanına ekledi`],
      hatirlatici: ['⏰', () => 'Hatırlatıcı'],
      yorum: ['💬', () => 'Yeni yorum'],
      duzenleme: ['✏️', b => `${b.veri.kim || 'Biri'} takip ettiğiniz sayfayı düzenledi`],
      otomasyon: ['⚡', () => 'Otomasyon'],
    };
    const SEKME = [['hepsi', 'Tümü', null], ['bahsetme', 'Bahsetmeler', ['bahsetme', 'atama']], ['hatirlatici', 'Hatırlatıcılar', ['hatirlatici']],
      ['yorum', 'Yorumlar', ['yorum']], ['etkinlik', 'Etkinlik', ['duzenleme', 'otomasyon']]];
    let sekme = localStorage.getItem('gelen-sekme') || 'hepsi';
    const govde = h('div', { class: 'gelen-liste' });
    const cubuk = h('div', { class: 'gelen-sekmeler' });
    const git = b => {
      p.kapat();
      if (b.tip === 'yorum' && b.veri.block_id) { yay('yorumlar-ac', { blokId: b.veri.block_id, git: true }); return; }
      if (b.tip === 'otomasyon' || b.tip === 'atama') { if (b.veri.block_id) yay('satir-ac', b.veri.block_id); return; }
      const s = b.veri.sayfa_id || b.veri.block_id;
      if (!s) return;
      yay('git', s);
      if (b.veri.block_id && b.veri.block_id !== s) setTimeout(() => yay('bloga-git', b.veri.block_id), 400);
    };
    const ciz = () => {
      cubuk.replaceChildren(...SEKME.map(([k, ad, tipler]) => {
        const n = liste.filter(b => !b.okundu && (!tipler || tipler.includes(b.tip))).length;
        return h('button', { class: 'gelen-sekme' + (k === sekme ? ' aktif' : ''), onclick: () => { sekme = k; localStorage.setItem('gelen-sekme', k); ciz(); } },
          ad, n ? h('span', { class: 'gelen-sayi', text: n }) : null);
      }));
      const tipler = SEKME.find(x => x[0] === sekme)?.[2];
      const secili = liste.filter(b => !tipler || tipler.includes(b.tip));
      govde.replaceChildren(...(secili.length ? secili.map(b => {
        const [ikon, baslik] = TUR[b.tip] || ['🔔', () => b.tip];
        return h('div', { class: 'bildirim-satir' + (b.okundu ? '' : ' yeni'), onclick: () => git(b) },
          h('span', { class: 'bildirim-ikon', text: ikon }),
          h('div', { class: 'bildirim-metin' },
            h('div', {}, h('strong', { text: baslik(b) }), h('span', { class: 'soluk kucuk-yazi', text: ' · ' + zamanFark(b.zaman) })),
            b.veri.sayfa ? h('div', { class: 'soluk kucuk-yazi kisalt', text: '📄 ' + b.veri.sayfa }) : null,
            h('div', { class: 'kisalt', text: (b.veri.metin || '') + (b.tip === 'hatirlatici' && b.veri.tarih ? ` · ${String(b.veri.tarih).replace('T', ' ')}` : '') })));
      }) : [h('div', { class: 'soluk panel-bos', text: sekme === 'hepsi' ? 'Bildirim yok. Biri sizden bahsettiğinde, bir hatırlatıcının zamanı geldiğinde ya da yorum yazıldığında burada görünür.' : 'Bu sekmede bildirim yok.' })]));
    };
    const kap = h('div', { class: 'gelen-kutusu' }, h('div', { class: 'menu-baslik', text: 'Gelen kutusu' }), cubuk, govde);
    ciz();
    const p = popover(hedef, kap, { genislik: 380, yon: 'sag' });
    if (liste.some(b => !b.okundu)) { await istek('/bildirim/okundu', { method: 'POST' }); this.veri.okunmamis = 0; }
  }

  boyutlandirici() {
    const g = localStorage.getItem('kenar-genislik');
    if (g) document.documentElement.style.setProperty('--kenar', g + 'px');
    const tutamak = h('div', { class: 'kenar-boyut' });
    this.el.after(tutamak);
    tutamak.addEventListener('mousedown', e => {
      e.preventDefault();
      const hareket = ev => {
        const w = Math.max(200, Math.min(480, ev.clientX));
        document.documentElement.style.setProperty('--kenar', w + 'px');
        localStorage.setItem('kenar-genislik', w);
      };
      const birak = () => { removeEventListener('mousemove', hareket); removeEventListener('mouseup', birak); };
      addEventListener('mousemove', hareket);
      addEventListener('mouseup', birak);
    });
  }
}

// sayfa islemleri

export async function sayfaSil(id) {
  await hepsiniGonder();
  if (!B[id]) await sayfaYukle(id);
  await tx(copeTasiOps(id));
  bildir('Çöpe taşındı. Ctrl+Z ile geri alabilirsiniz.');
  yay('agac', null);
  yay('silindi', id);
}

export async function sayfaCogalt(id) {
  await hepsiniGonder();
  await sayfaYukle(id);
  const b = B[id];
  const r = await kopyalaOps(id, b.parent_id, b.parent_table || 'block', { after: id });
  if (B[b.parent_id] === undefined && b.parent_table !== 'space') await sayfaYukle(b.parent_id);
  await tx(r.ops);
  yay('agac', null);
  yay('git', r.id);
}

export async function sablondanSayfa(sablonId, hedefSayfa = null) {
  await sayfaYukle(sablonId);
  const s = B[sablonId];
  if (hedefSayfa) {
    // mevcut (bos) sayfaya sablonun icerigini kopyala
    const ops = [];
    let son = null;
    for (const c of s.content || []) {
      if (!B[c] || B[c].alive === false) continue;
      const r = await kopyalaOps(c, hedefSayfa, 'block', son ? { after: son } : {});
      ops.push(...r.ops);
      son = r.id;
    }
    if (s.format?.page_icon && !B[hedefSayfa].format?.page_icon) ops.push(op.set('block', hedefSayfa, ['format', 'page_icon'], s.format.page_icon));
    await tx(ops);
    yay('yenile');
    return;
  }
  const r = await kopyalaOps(sablonId, durum.spaceId, 'space', {});
  r.ops[0].args.is_template = 0;
  await tx(r.ops);
  yay('agac', null);
  yay('git', r.id);
}

async function sablonOlustur() {
  const id = yeniId();
  B[id] = { id, type: 'page', properties: { title: [['Yeni şablon']] }, content: [], format: { page_icon: '📋' }, parent_id: durum.spaceId, parent_table: 'space', is_template: true, alive: true };
  await tx([op.set('block', id, [], { type: 'page', properties: { title: [['Yeni şablon']] }, format: { page_icon: '📋' }, parent_id: durum.spaceId, parent_table: 'space', is_template: 1 })]);
  yay('agac', null);
  yay('git', id);
}

export function sablonSecMenusu(hedef, sayfaId, kenar) {
  const liste = kenar.veri?.sablonlar || [];
  menu(hedef, liste.length ? liste.map(s => ({ ad: s.baslik, ikon: s.ikon || '📋', tik: () => sablondanSayfa(s.id, sayfaId) }))
    : [{ ad: 'Henüz şablon yok. Bir sayfayı ⋯ menüsünden şablon yapabilirsiniz.', ikon: 'ℹ', pasif: true }], { genislik: 300 });
}

// arama (Ctrl+P)

// arama filtreleri: ata sayfa, olusturan, tarih, yalniz basliklar, cop
const ARAMA_TARIH = [['', 'Her zaman'], ['today', 'Bugün'], ['the_past_week', 'Son 7 gün'], ['the_past_month', 'Son 30 gün'], ['the_past_year', 'Son bir yıl']];
const ARAMA_SIRA = [['alaka', 'En iyi eşleşme'], ['yeni', 'Son düzenlenen'], ['eski', 'En eski düzenlenen'], ['olusturma', 'Son oluşturulan']];
let aramaFiltresi = { baslik: false, cop: false, ata: '', kim: '', duzenleme: '', olusturma: '', sira: 'alaka' };

export function aramaAc() {
  const giris = h('input', { class: 'arama-giris', placeholder: 'Sayfa ve içerik ara...' });
  const sonuc = h('div', { class: 'arama-sonuc' });
  const cipler = h('div', { class: 'arama-filtreler' });
  const F = aramaFiltresi;
  let secili = 0, ogeler = [], zaman, kisiler = null;
  const filtreVar = () => F.baslik || F.cop || F.ata || F.kim || F.duzenleme || F.olusturma;
  const degis = (anahtar, deger) => { F[anahtar] = deger; ciplerCiz(); ara(); };
  const ad = (liste, k) => (liste.find(x => x[0] === k) || [])[1];
  const cip = (metin, aktif, tik, sil) => h('button', {
    class: 'arama-cip' + (aktif ? ' aktif' : ''), onclick: e => tik(e.currentTarget),
  }, metin, aktif && sil ? h('span', { class: 'cip-sil', text: '×', onclick: e => { e.stopPropagation(); sil(); } }) : null);
  const ciplerCiz = () => {
    cipler.innerHTML = '';
    cipler.append(
      cip(ad(ARAMA_SIRA, F.sira) + ' ▾', F.sira !== 'alaka', el => menu(el, ARAMA_SIRA.map(([k, a]) => ({ ad: a, secili: F.sira === k, tik: () => degis('sira', k) }))), () => degis('sira', 'alaka')),
      cip('Sadece başlıklar', F.baslik, () => degis('baslik', !F.baslik), () => degis('baslik', false)),
      cip(F.kim ? 'Oluşturan: ' + ((kisiler || []).find(k => k.id === F.kim)?.ad || '…') : 'Oluşturan ▾', !!F.kim, async el => {
        kisiler ||= await istek('/ara/kisiler');
        menu(el, kisiler.length ? kisiler.map(k => ({ ad: k.ad, secili: F.kim === k.id, tik: () => degis('kim', F.kim === k.id ? '' : k.id) })) : [{ ad: 'Kimse yok', pasif: true }]);
      }, () => degis('kim', '')),
      cip(F.ata ? 'İçinde: ' + sayfaAdi(F.ata).baslik : 'Sayfanın içinde ▾', !!F.ata, el => {
        const sayfalar = [...durum.sayfalar.values()].filter(x => !x.cop).slice(0, 400);
        menu(el, sayfalar.map(x => ({ ad: x.baslik || 'Adsız', ikon: x.ikon || '📄', secili: F.ata === x.id, tik: () => degis('ata', x.id) })), { filtre: true, genislik: 300 });
      }, () => degis('ata', '')),
      cip(F.duzenleme ? 'Düzenleme: ' + ad(ARAMA_TARIH, F.duzenleme) : 'Düzenleme tarihi ▾', !!F.duzenleme,
        el => menu(el, ARAMA_TARIH.map(([k, a]) => ({ ad: a, secili: F.duzenleme === k, tik: () => degis('duzenleme', k) }))), () => degis('duzenleme', '')),
      cip(F.olusturma ? 'Oluşturma: ' + ad(ARAMA_TARIH, F.olusturma) : 'Oluşturma tarihi ▾', !!F.olusturma,
        el => menu(el, ARAMA_TARIH.map(([k, a]) => ({ ad: a, secili: F.olusturma === k, tik: () => degis('olusturma', k) }))), () => degis('olusturma', '')),
      cip('Çöptekiler', F.cop, () => degis('cop', !F.cop), () => degis('cop', false)));
    if (filtreVar() || F.sira !== 'alaka') {
      cipler.append(h('button', { class: 'arama-cip temizle', text: 'Temizle', onclick: () => { aramaFiltresi = Object.assign(F, { baslik: false, cop: false, ata: '', kim: '', duzenleme: '', olusturma: '', sira: 'alaka' }); ciplerCiz(); ara(); } }));
    }
  };
  const isaretle = i => {
    secili = Math.max(0, Math.min(i, ogeler.length - 1));
    ogeler.forEach((o, j) => o.el.classList.toggle('aktif', j === secili));
    ogeler[secili]?.el.scrollIntoView({ block: 'nearest' });
  };
  const ac = o => { m.kapat(); yay('git', o.sayfa, { blok: o.blok }); if (o.blok && o.blok !== o.sayfa) setTimeout(() => yay('bloga-git', o.blok), 300); };
  const goster = (liste, baslik) => {
    sonuc.innerHTML = '';
    ogeler = [];
    if (baslik) sonuc.append(h('div', { class: 'menu-baslik', text: baslik }));
    for (const x of liste) {
      const el = h('div', { class: 'arama-oge' }, h('span', { class: 'kenar-ikon', text: x.ikon || '📄' }),
        h('div', { class: 'arama-metin' }, h('div', { class: 'arama-baslik', text: x.baslik }), x.parca ? h('div', { class: 'arama-parca', html: x.parca }) : null));
      const o = { el, sayfa: x.sayfa, blok: x.blok };
      el.addEventListener('click', () => ac(o));
      el.addEventListener('mousemove', () => isaretle(ogeler.indexOf(o)));
      sonuc.append(el);
      ogeler.push(o);
    }
    if (!liste.length) sonuc.append(h('div', { class: 'soluk panel-bos', text: 'Sonuç yok' }));
    isaretle(0);
  };
  const ara = async () => {
    const q = giris.value.trim();
    if (!q && !filtreVar()) {
      const v = await istek('/kenar/' + durum.spaceId);
      goster(v.son.map(s => ({ ...s, sayfa: s.id })), 'Son ziyaret edilenler');
      return;
    }
    const prm = new URLSearchParams({ q });
    for (const k of ['ata', 'kim', 'duzenleme', 'olusturma', 'sira']) if (F[k]) prm.set(k, F[k]);
    if (F.baslik) prm.set('baslik', '1');
    if (F.cop) prm.set('cop', '1');
    const liste = await istek('/ara?' + prm);
    goster(liste.map(x => ({
      sayfa: x.sayfa_id, blok: x.id, ikon: x.tip === 'page' ? x.ikon : null,
      baslik: x.sayfa_id === x.id ? x.baslik : x.sayfa_baslik,
      parca: esc(x.parca || '').replace(/&lt;mark&gt;/g, '<mark>').replace(/&lt;\/mark&gt;/g, '</mark>'),
    })), `${liste.length} sonuç` + (F.cop ? ' · çöp kutusunda' : ''));
  };
  giris.addEventListener('input', () => { clearTimeout(zaman); zaman = setTimeout(ara, 120); });
  giris.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); isaretle(secili + 1); }
    if (e.key === 'ArrowUp') { e.preventDefault(); isaretle(secili - 1); }
    if (e.key === 'Enter' && ogeler[secili]) { e.preventDefault(); ac(ogeler[secili]); }
  });
  ciplerCiz();
  const m = modal(h('div', { class: 'arama' }, giris, cipler, sonuc,
    h('div', { class: 'arama-alt soluk kucuk-yazi', text: '↑↓ gez · Enter aç · Esc kapat · SQLite FTS5 tam metin arama' })), { genislik: 640, sinif: 'ust' });
  setTimeout(() => giris.focus(), 0);
  ara();
}

// cop kutusu

export async function copKutusu(hedef) {
  const giris = h('input', { class: 'giris', placeholder: 'Çöpte ara...' });
  const liste = h('div', { class: 'cop-liste' });
  const ciz = async () => {
    const veri = await istek('/cop');
    const q = giris.value.toLocaleLowerCase('tr');
    liste.innerHTML = '';
    const suzulmus = veri.filter(x => !q || icerir(x.baslik, q));
    if (!suzulmus.length) liste.append(h('div', { class: 'soluk panel-bos', text: 'Çöp kutusu boş.' }));
    for (const x of suzulmus) {
      liste.append(h('div', { class: 'cop-satir' },
        h('span', { class: 'kenar-ikon', text: x.ikon || '📄' }),
        h('div', { class: 'arama-metin' }, h('div', { text: x.baslik }), h('div', { class: 'soluk kucuk-yazi', text: 'Silinme: ' + zamanFark(x.silinme) })),
        h('button', { class: 'kucuk-dugme', text: '↺', title: 'Geri getir', onclick: async () => {
          await tx([op.set('block', x.id, ['moved_to_trash'], 0)]);
          if (B[x.id]) B[x.id].moved_to_trash = false;
          bildir('Geri getirildi');
          yay('agac', null);
          ciz();
        } }),
        h('button', { class: 'kucuk-dugme', text: '🗑', title: 'Kalıcı sil', onclick: async () => {
          if (!(await onayla(`"${x.baslik}" kalıcı olarak silinsin mi? Bu işlem geri alınamaz.`, { evet: 'Kalıcı sil', tehlike: true }))) return;
          await istek('/cop/' + x.id, { method: 'DELETE' });
          ciz();
        } })));
    }
  };
  giris.addEventListener('input', ciz);
  popover(hedef, h('div', { class: 'cop' }, giris, liste), { genislik: 380, yon: 'sag' });
  ciz();
}

// iceri aktarma (Markdown / CSV / HTML)

export function iceriAktar({ sayfaId } = {}) {
  const dosya = h('input', { type: 'file', multiple: true, accept: '.md,.markdown,.txt,.csv,.html,.htm', style: { display: 'none' } });
  document.body.append(dosya);
  dosya.addEventListener('change', async () => {
    const dosyalar = [...dosya.files];
    dosya.remove();
    if (!dosyalar.length) return;
    await sayfaAdlariniYukle();
    let ilk = null;
    for (const d of dosyalar) {
      const metin = await d.text();
      const ad = d.name.replace(/\.[^.]+$/, '');
      try {
        const hedef = sayfaId && dosyalar.length === 1 ? sayfaId : null;
        const id = /\.csv$/i.test(d.name) ? await csvAktar(ad, metin) : /\.html?$/i.test(d.name) ? await htmlAktar(ad, metin, hedef) : await mdAktar(ad, metin, hedef);
        ilk ||= id;
      } catch (e) { bildir(`${d.name}: ${e.message}`, 'hata'); }
    }
    bildir(`${dosyalar.length} dosya içeri aktarıldı`);
    yay('agac', null);
    if (ilk) yay('git', ilk);
  });
  dosya.click();
}

// HTML iceri aktarma: Notion'un HTML ciktisi (h1.page-title) ve Potion'un kendi ciktisi
// (h1.sayfa-baslik) taninir; govde yapistirma ayristiricisiyla bloklara cevrilir.
async function htmlAktar(ad, metin, hedefSayfa) {
  const belge = new DOMParser().parseFromString(metin, 'text/html');
  const baslikEl = belge.querySelector('h1.page-title, h1.sayfa-baslik');
  let baslik = baslikEl?.textContent.trim() || belge.title?.trim() || '';
  baslikEl?.remove();
  belge.querySelectorAll('footer, .sayfa-ikon, script, style, figure.kod > figcaption, .db-not').forEach(x => x.remove());
  // Yapistirma ayristiricisinin tanimadigi bloklar (Potion ve Notion HTML ciktisi):
  // yer imi, denklem, bilgi kutusu. Yerlerine isaret paragrafi konur, ayristirmadan sonra geri yazilir.
  const ozel = [];
  const isaretle = (el, blok) => { const p = belge.createElement('p'); p.textContent = `⟦ozel:${ozel.length}⟧`; ozel.push(blok); el.replaceWith(p); };
  belge.querySelectorAll('a.yer-imi, figure.bookmark a[href], a.bookmark').forEach(a => {
    const kap = a.closest('figure.bookmark') || a;
    isaretle(kap, { tip: 'bookmark', rt: [], format: { display_source: a.getAttribute('href') || '' } });
  });
  belge.querySelectorAll('.denklem, figure.equation').forEach(el => {
    const tex = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim();
    if (tex) isaretle(el, { tip: 'equation', rt: [[tex]], format: {} });
  });
  belge.querySelectorAll('div.callout, figure.callout').forEach(el => {
    const ikonEl = el.querySelector('.callout-ikon, .icon');
    const ikon = ikonEl?.textContent?.trim() || '💡';
    ikonEl?.remove();
    const ic = htmlBloklar(el.innerHTML);
    isaretle(el, { tip: 'callout', rt: ic[0]?.rt || [[el.textContent.trim()]], format: { page_icon: ikon } });
  });
  let bloklar = htmlBloklar(belge.body.innerHTML).map(o => {
    const m = /^⟦ozel:(\d+)⟧$/.exec((o.rt || []).map(p => p[0]).join('').trim());
    return m ? { ...ozel[Number(m[1])], girinti: o.girinti || 0 } : o;
  });
  if (!baslik && bloklar[0]?.tip === 'heading1') { baslik = bloklar[0].rt.map(p => p[0]).join(''); bloklar = bloklar.slice(1); }
  return sayfayaYaz(baslik || ad, bloklar, hedefSayfa);
}

async function mdAktar(ad, metin, hedefSayfa) {
  let bloklar = mdBloklar(metin);
  let baslik = ad;
  if (bloklar[0]?.tip === 'heading1') { baslik = bloklar[0].rt.map(p => p[0]).join(''); bloklar = bloklar.slice(1); }
  return sayfayaYaz(baslik, bloklar, hedefSayfa);
}

async function sayfayaYaz(baslik, bloklar, hedefSayfa) {
  let sayfaId = hedefSayfa;
  const ops = [];
  if (sayfaId && B[sayfaId] && !(B[sayfaId].content || []).length) {
    if (!(B[sayfaId].properties?.title || []).length) ops.push(op.set('block', sayfaId, ['properties', 'title'], [[baslik]]));
  } else {
    const r = blokOlusturOps(durum.spaceId, { ebeveynTablo: 'space', rt: [[baslik]] });
    ops.push(...r.ops);
    sayfaId = r.id;
  }
  ops.push(...bloklarEkleOps(sayfaId, {}, bloklar).ops);
  await tx(ops);
  return sayfaId;
}

function csvAyristir(metin) {
  const satirlar = [];
  let satir = [], hucre = '', tirnak = false;
  for (let i = 0; i < metin.length; i++) {
    const c = metin[i];
    if (tirnak) {
      if (c === '"' && metin[i + 1] === '"') { hucre += '"'; i++; }
      else if (c === '"') tirnak = false;
      else hucre += c;
    } else if (c === '"') tirnak = true;
    else if (c === ',' || c === ';') { satir.push(hucre); hucre = ''; }
    else if (c === '\n') { satir.push(hucre); satirlar.push(satir); satir = []; hucre = ''; }
    else if (c !== '\r') hucre += c;
  }
  if (hucre || satir.length) { satir.push(hucre); satirlar.push(satir); }
  return satirlar.filter(s => s.some(x => x.trim()));
}

async function csvAktar(ad, metin) {
  const satirlar = csvAyristir(metin);
  if (!satirlar.length) throw new Error('bos CSV');
  const [basliklar, ...veri] = satirlar;
  const r = blokOlusturOps(durum.spaceId, { tip: 'collection_view_page', ebeveynTablo: 'space', rt: [[ad]] });
  const d = dbOlusturOps(r.id, 'table', ad);
  const ops = [...r.ops, ...d.ops.filter(o => !(o.pointer.table === 'block' && o.pointer.id !== r.id))];
  const anahtarlar = basliklar.map((_, i) => i === 0 ? 'title' : 'c' + i);
  const sema = {};
  basliklar.forEach((b, i) => {
    const sayisal = i > 0 && veri.length && veri.every(s => s[i] === undefined || s[i] === '' || !Number.isNaN(Number(s[i].replace(',', '.'))));
    sema[anahtarlar[i]] = { name: b || `Sütun ${i + 1}`, type: i === 0 ? 'title' : sayisal ? 'number' : 'text', ...(sayisal ? { number_format: 'number' } : {}) };
  });
  ops[2].args.schema = sema;
  for (const s of veri.slice(0, 2000)) {
    const rid = yeniId();
    ops.push(op.set('block', rid, [], { type: 'page', properties: { title: s[0] ? [[s[0]]] : [] }, parent_id: r.id, parent_table: 'block', collection_id: d.kid }));
    for (let i = 1; i < anahtarlar.length; i++) {
      if (s[i] === undefined || s[i] === '') continue;
      ops.push(op.set('block', rid, ['prop', anahtarlar[i]], sema[anahtarlar[i]].type === 'number' ? Number(s[i].replace(',', '.')) : s[i]));
    }
  }
  await tx(ops);
  return r.id;
}

// ortak calisma (yerel ag)
function ortakAyarlari() {
  const kap = h('div', { class: 'masaustu-ayar' });
  const ciz = d => {
    kap.innerHTML = '';
    const anahtar = h('input', { type: 'checkbox', checked: !!d.acik });
    anahtar.addEventListener('change', async () => {
      anahtar.disabled = true;
      try { ciz(await istek('/ortak', { method: 'POST', govde: { acik: anahtar.checked } })); bildir(anahtar.checked ? 'Yerel ağda paylaşılıyor' : 'Paylaşım kapatıldı, davet bağlantısı geçersiz'); }
      catch (e) { bildir(e.message, 'hata'); anahtar.checked = !anahtar.checked; anahtar.disabled = false; }
    });
    kap.append(h('label', { class: 'ayar-anahtar' }, anahtar, h('span', { text: 'Aynı ağdaki kişilerle birlikte düzenle' })),
      h('div', { class: 'soluk kucuk-yazi', text: 'Açınca bu çalışma alanı yerel ağda bir davet bağlantısıyla açılır. Bağlantıyı alan herkes sayfaları görüp düzenleyebilir; kapatınca bağlantı geçersiz olur. Windows güvenlik duvarı ilk seferde izin isteyebilir.' }));
    if (d.acik && d.baglanti) {
      const giris = h('input', { class: 'giris', value: d.baglanti, readonly: 'true' });
      kap.append(h('div', { class: 'satir' }, giris, h('button', { class: 'dugme kucuk', text: 'Kopyala', onclick: () => panoyaKopyala(d.baglanti) })));
    }
    const kisiler = (d.cevrimici || []);
    kap.append(h('div', { class: 'kucuk-yazi', text: kisiler.length ? 'Şu an çevrimiçi: ' + kisiler.map(v => v.ad + (v.yerel ? '' : ' (ağ)')).join(', ') : 'Şu an başka kimse bağlı değil.' }));
  };
  istek('/ortak').then(ciz, () => { kap.append(h('div', { class: 'soluk kucuk-yazi', text: 'Bu çalışma alanına ağ üzerinden bağlısınız; paylaşım ayarları yalnızca ana bilgisayardan değiştirilir.' })); });
  return kap;
}

// ayarlar

export async function ayarlar() {
  const d = await istek('/durum');
  const tema = localStorage.getItem('tema') || 'sistem';
  const temaSec = h('select', { class: 'giris' }, ...[['sistem', 'Sistem'], ['acik', 'Açık'], ['koyu', 'Koyu']].map(([k, ad]) => h('option', { value: k, text: ad, selected: k === tema })));
  temaSec.addEventListener('change', () => { localStorage.setItem('tema', temaSec.value); yay('tema'); });
  const ad = h('input', { class: 'giris', value: localStorage.getItem('kullanici-adi') || 'Ben' });
  ad.addEventListener('change', () => { localStorage.setItem('kullanici-adi', ad.value.trim() || 'Ben'); varlikGonder(); });
  const renkler = h('div', { class: 'renk-secici' }, ...['#e03e3e', '#d9730d', '#0f7b6c', '#0b6e99', '#6940a5', '#ad1a72', '#64473a', '#2f9e44'].map(r => h('button', {
    class: 'renk-nokta' + (kullaniciRengi() === r ? ' secili' : ''), style: { background: r }, title: 'Ortak çalışmada rengin',
    onclick: e => { localStorage.setItem('kullanici-renk', r); e.currentTarget.parentElement.querySelectorAll('.renk-nokta').forEach(x => x.classList.toggle('secili', x === e.currentTarget)); varlikGonder(); } })));
  const kisayollar = KISAYOLLAR;
  modal(h('div', { class: 'ayarlar' },
    h('h2', { text: 'Ayarlar' }),
    h('div', { class: 'ayar-satir' }, h('label', { text: 'Tema' }), temaSec),
    h('div', { class: 'ayar-satir' }, h('label', { text: 'Görünen ad' }), ad),
    h('div', { class: 'ayar-satir' }, h('label', { text: 'Rengin' }), renkler),
    h('h3', { text: 'Ortak çalışma' }),
    ortakAyarlari(),
    h('h3', { text: 'Masaüstü' }),
    masaustuAyarlari(),
    pencereAyari(),
    h('h3', { text: 'Toplantı algılama' }),
    toplantiAyari(),
    h('h3', { text: 'Tanılama' }),
    tanilamaBolumu(),
    h('h3', { text: 'Klavye kısayolları' }),
    h('table', { class: 'kisayol-tablo' }, ...kisayollar.map(([k, a]) => h('tr', {}, h('td', {}, h('kbd', { text: k })), h('td', { text: a })))),
    h('h3', { text: 'Hakkında' }),
    h('table', { class: 'kisayol-tablo' }, ...[
      ['Sürüm', d.surum], ['SQLite', d.sqlite + (d.fts5 ? ' · FTS5 açık' : '')], ['Şema sürümü', d.sema_surumu],
      ['Bloklar', d.blok], ['Veritabanları', `${d.koleksiyon} koleksiyon, ${d.gorunum} görünüm`], ['Yorumlar', d.yorum],
      ['Transaction kaydı', d.transaction], ['Çöp kutusu', d.cop], ['Veri dosyası', d.veritabani],
    ].map(([k, v]) => h('tr', {}, h('td', { class: 'soluk', text: k }), h('td', { text: String(v) })))),
    h('p', { class: 'soluk kucuk-yazi', text: 'Backend tamamen Python: Flask + waitress + sqlite3 (WAL, FTS5). Masaüstü penceresi pywebview.' })),
  { genislik: 620 });
}

// oturum acilisinda baslatma ve potion:// baglanti ayarlari
function masaustuAyarlari() {
  const kap = h('div', { class: 'masaustu-ayar soluk kucuk-yazi', text: 'Yükleniyor...' });
  const ciz = d => {
    kap.innerHTML = '';
    if (!d.windows || !d.exe) { kap.textContent = 'Bu ayarlar yalnızca Windows üzerinde paketlenmiş exe ile çalışır.'; return; }
    const anahtar = (etiket, aciklama, deger, alan) => {
      const kutu = h('input', { type: 'checkbox', checked: deger });
      kutu.addEventListener('change', async () => {
        kutu.disabled = true;
        try { ciz(await istek('/masaustu', { method: 'POST', govde: { [alan]: kutu.checked } })); bildir('Ayar kaydedildi'); }
        catch (e) { bildir(e.message, 'hata'); kutu.checked = !kutu.checked; kutu.disabled = false; }
      });
      return h('label', { class: 'ayar-anahtar' }, kutu, h('span', {}, h('b', { text: etiket }), h('small', { class: 'soluk', text: aciklama })));
    };
    kap.append(
      anahtar('Windows açılışında başlat', 'Oturum açınca uygulama kendiliğinden açılır.', d.baslangicta_ac, 'baslangicta_ac'),
      anahtar(`${d.protokol_adi}:// bağlantılarını bu uygulamada aç`, `Örnek: ${d.protokol_adi}://<sayfa-id> tarayıcıdan ya da başka uygulamadan sayfayı açar.`, d.protokol, 'protokol'),
      h('p', { class: 'soluk kucuk-yazi', text: 'Uygulama tek örnek çalışır: ikinci kez açarsanız mevcut pencere öne gelir.' }));
  };
  istek('/masaustu').then(ciz).catch(e => { kap.textContent = e.message; });
  return kap;
}


// pencere, toplanti, tanilama, ortak calisma

// pencere gorunumu: Mica ya da uygulama renginde baslik cubugu
function pencereAyari() {
  const sec = h('select', { class: 'giris' }, h('option', { value: 'mica', text: 'Mica (Windows 11)' }), h('option', { value: 'renk', text: 'Uygulama rengi' }));
  istek('/tanilama').then(d => { sec.value = d.pencere?.zemin || 'mica'; }).catch(() => {});
  sec.addEventListener('change', async () => {
    try { await istek('/masaustu/pencere', { method: 'POST', govde: { zemin: sec.value, koyu: document.documentElement.classList.contains('koyu') } }); bildir('Başlık çubuğu güncellendi'); }
    catch (e) { bildir(e.message, 'hata'); }
  });
  return h('div', { class: 'ayar-satir' }, h('label', { text: 'Başlık çubuğu' }), sec);
}

function toplantiAyari() {
  const kutu = h('input', { type: 'checkbox', checked: localStorage.getItem('toplanti-algila') !== '0' });
  kutu.addEventListener('change', () => { localStorage.setItem('toplanti-algila', kutu.checked ? '1' : '0'); toplantiAlgilamaBaslat(); bildir(kutu.checked ? 'Toplantı algılama açık' : 'Toplantı algılama kapalı'); });
  return h('label', { class: 'ayar-anahtar' }, kutu, h('span', {},
    h('b', { text: 'Toplantı başlayınca haber ver' }),
    h('small', { class: 'soluk', text: 'Zoom, Teams, Meet (tarayıcıda), Discord, Slack... mikrofonu kullanınca sağ altta "Not almaya başla" kartı çıkar. Windows gizlilik kaydı ve UDP soketleri okunur; ses kaydedilmez, hiçbir şey dışarı gönderilmez.' })));
}

export function tanilamaBolumu() {
  const kap = h('div', { class: 'tanilama soluk kucuk-yazi', text: 'Yükleniyor...' });
  const sure = sn => sn < 60 ? sn + ' sn' : sn < 3600 ? Math.floor(sn / 60) + ' dk' : Math.floor(sn / 3600) + ' sa ' + Math.floor(sn % 3600 / 60) + ' dk';
  const ciz = d => {
    kap.innerHTML = '';
    kap.classList.remove('soluk');
    const b = d.bellek || {};
    const satirlar = [
      ['Sürüm', `${d.surum} · Python ${d.python} · SQLite ${d.sqlite}`],
      ['İşletim sistemi', d.isletim],
      ['Çalışma', `${d.exe ? 'paketlenmiş exe' : 'kaynak kod'} · pid ${d.pid} · ${sure(d.calisma_suresi_sn)}`],
      b.calisan_set_mb != null ? ['Bellek', `${b.calisan_set_mb} MB çalışan set · ${b.ozel_mb} MB özel · ${b.is_parcacigi} iş parçacığı · ${b.cocuk_surecler} alt süreç · ${b.cpu_saniye} sn CPU`] : null,
      ['Veri', `${d.veritabani_mb} MB · ${d.sayilar.sayfa} sayfa · ${d.sayilar.blok} blok · ${d.sayilar.veritabani} veritabanı · ${d.sayilar.islem} işlem · ${d.sayilar.cop} çöpte`],
      ['Veri klasörü', d.veri_klasoru],
      ['Pencere', d.pencere?.hwnd ? `pywebview ${d.pywebview} · ${d.pencere.koyu ? 'koyu' : 'açık'} başlık · ${d.pencere.zemin === 'renk' ? 'uygulama rengi' : 'Mica'}` : 'tarayıcı modu'],
      ['Çökünce yeniden açılma', d.yeniden_baslatma ? 'Kayıtlı (RegisterApplicationRestart)' : 'Kayıtlı değil'],
      ['Ortak çalışma', d.ortak?.acik ? `Açık · port ${d.ortak.port}` : 'Kapalı'],
    ].filter(Boolean);
    const uyari = d.gunluk.filter(g => g.seviye === 'ERROR' || g.seviye === 'WARNING').length;
    const metin = satirlar.map(([k, v]) => `${k}: ${v}`).join('\n') + '\n\n' + d.gunluk.map(g => `${new Date(g.zaman).toLocaleTimeString('tr-TR')} ${g.seviye} ${g.mesaj}`).join('\n');
    kap.append(
      h('table', { class: 'kisayol-tablo' }, ...satirlar.map(([k, v]) => h('tr', {}, h('td', { class: 'soluk', text: k }), h('td', { text: String(v) })))),
      h('div', { class: 'tanilama-baslik' }, h('b', { text: 'Günlük' }), h('span', { class: 'soluk', text: ` · ${d.gunluk.length} kayıt · ${uyari} uyarı/hata` })),
      h('pre', { class: 'tanilama-gunluk', text: d.gunluk.slice(-14).map(g => `${new Date(g.zaman).toLocaleTimeString('tr-TR')}  ${g.seviye.padEnd(7)} ${g.mesaj}`).join('\n') || 'Kayıt yok' }),
      h('div', { class: 'satir tanilama-dugmeler' },
        h('button', { class: 'dugme kucuk', text: 'Bilgileri kopyala', onclick: () => panoyaKopyala(metin) }),
        h('button', { class: 'dugme kucuk', text: 'Günlüğü indir', onclick: () => indir('/api/tanilama/gunluk.txt') }),
        h('button', { class: 'dugme kucuk', text: 'Yenile', onclick: () => yukle() }),
        h('span', { class: 'bosluk' }),
        d.pencere?.hwnd ? h('button', { class: 'dugme kucuk mavi', text: 'Yeniden başlat', onclick: async () => {
          if (!await onayla('Uygulama kapanıp yeniden açılacak. Kaydedilmemiş bir şey kalmaz.', { evet: 'Yeniden başlat' })) return;
          await hepsiniGonder();
          try { await istek('/masaustu/yeniden-baslat', { method: 'POST' }); bildir('Yeniden başlatılıyor...'); } catch (e) { bildir(e.message, 'hata'); }
        } }) : null));
  };
  const yukle = () => istek('/tanilama').then(ciz).catch(e => { kap.textContent = e.message; });
  yukle();
  return kap;
}

export function tanilamaPenceresi() {
  modal(h('div', { class: 'ayarlar' }, h('h2', { text: 'Tanılama' }),
    h('p', { class: 'soluk kucuk-yazi', text: 'Hata bildirirken bu bilgileri kopyalayın.' }),
    tanilamaBolumu()), { genislik: 640 });
}

export function ortakPenceresi() {
  modal(h('div', { class: 'ayarlar' }, h('h2', { text: 'Birlikte çalış' }),
    h('p', { class: 'soluk kucuk-yazi', text: 'Aynı ağdaki arkadaşların davet bağlantısıyla bu çalışma alanına tarayıcıdan bağlanır; yazdıkları anında herkeste görünür. Bağlananların düzenlediği sayfalar kenar çubuğunda "Paylaşılan" altında listelenir.' }),
    ortakAyarlari()), { genislik: 560, kapaninca: () => yay('agac', null) });
}
