// Sag panel: yorumlar (discussion + comment + reaction) ve sayfa gecmisi (transaction_log).
import { B, op, tx, istek, yeniId, yay } from './api.js';
import { rtHtml, rtMetin, esc } from './zengin.js';
import { h, bildir, onayla, zamanFark } from './ui.js';
import { zamanMakinesi } from './zaman.js';

const TEPKILER = ['👍', '❤️', '🎉', '😄', '👀', '🚀', '✅', '🤔'];
const kullanici = () => localStorage.getItem('kullanici-adi') || 'Ben';

export async function yorumPaneli(kap, sayfa, { yeniBlok, odakBlok } = {}) {
  const kokId = sayfa.kokId;
  kap.innerHTML = '';
  const cozulenleriGoster = localStorage.getItem('cozulenler') === '1';
  const ust = h('div', { class: 'panel-ust' }, h('strong', { text: 'Yorumlar' }), h('span', { class: 'bosluk' }),
    h('label', { class: 'kucuk-yazi soluk' }, h('input', { type: 'checkbox', checked: cozulenleriGoster, onchange: e => { localStorage.setItem('cozulenler', e.target.checked ? '1' : '0'); yorumPaneli(kap, sayfa); } }), ' Çözülenler'));
  kap.append(ust);

  // yeni tartisma
  const hedefBlok = yeniBlok || kokId;
  kap.append(yorumYazici(hedefBlok === kokId ? 'Sayfaya yorum ekle...' : 'Bu bloğa yorum ekle...', async metin => {
    const did = yeniId(), cid = yeniId();
    const b = B[hedefBlok];
    if (b) b.discussions = [...(b.discussions || []), did];
    await tx([
      op.set('discussion', did, [], { parent_id: hedefBlok, parent_table: 'block', comments: [cid] }),
      op.set('comment', cid, [], { parent_id: did, parent_table: 'discussion', text: [[metin]] }),
      op.listAfter('block', hedefBlok, ['discussions'], did),
    ]);
    if (hedefBlok !== kokId) sayfa.blokYenile(hedefBlok);
    yorumPaneli(kap, sayfa, { odakBlok: hedefBlok });
  }, yeniBlok && yeniBlok !== kokId ? rtMetin(B[yeniBlok]?.properties?.title).slice(0, 80) : null, !!yeniBlok));

  const idler = [kokId, ...Object.values(B).filter(b => b.alive !== false && (b.discussions || []).length && b.id !== kokId && sayfaninIcinde(b.id, kokId)).map(b => b.id)];
  const sonuclar = await Promise.all(idler.map(id => istek('/yorum/' + id).then(t => t.map(x => ({ ...x, blokId: id }))).catch(() => [])));
  const tartismalar = sonuclar.flat().filter(t => t.yorumlar.length && (cozulenleriGoster || !t.cozuldu));
  if (!tartismalar.length) kap.append(h('div', { class: 'soluk panel-bos', text: 'Henüz yorum yok.' }));
  for (const t of tartismalar) {
    const kart = h('div', { class: 'tartisma' + (t.cozuldu ? ' cozuldu' : '') + (t.blokId === odakBlok ? ' odakta' : '') });
    if (t.blokId !== kokId) {
      kart.append(h('div', { class: 'tartisma-baglam', onclick: () => sayfa.blogaGit(t.blokId) },
        t.baglam ? `"${t.baglam}"` : rtMetin(B[t.blokId]?.properties?.title).slice(0, 90) || '(blok)'));
    }
    for (const y of t.yorumlar) kart.append(yorumCiz(y, t, kap, sayfa));
    kart.append(h('div', { class: 'tartisma-arac' },
      h('button', { class: 'kucuk-dugme', text: t.cozuldu ? 'Yeniden aç' : '✓ Çözüldü', onclick: async () => { await tx([op.set('discussion', t.id, ['resolved'], t.cozuldu ? 0 : 1)]); yorumPaneli(kap, sayfa); } })));
    kart.append(yorumYazici('Yanıtla...', async metin => {
      const cid = yeniId();
      await tx([op.set('comment', cid, [], { parent_id: t.id, parent_table: 'discussion', text: [[metin]] }), op.listAfter('discussion', t.id, ['comments'], cid)]);
      yorumPaneli(kap, sayfa, { odakBlok: t.blokId });
    }));
    kap.append(kart);
  }
  kap.querySelector('.tartisma.odakta')?.scrollIntoView({ block: 'nearest' });
}

function sayfaninIcinde(id, kokId) {
  let p = B[id]?.parent_id, n = 0;
  while (p && n++ < 30) { if (p === kokId) return true; const b = B[p]; if (!b || b.type === 'page') return false; p = b.parent_id; }
  return false;
}

function yorumCiz(y, t, kap, sayfa) {
  const tepkiler = h('div', { class: 'tepkiler' },
    ...Object.entries(y.tepkiler || {}).map(([em, n]) => h('button', { class: 'tepki', text: `${em} ${n}`, onclick: () => tepki(y.id, em, kap, sayfa, t.blokId) })),
    h('button', { class: 'tepki ekle', text: '☺+', onclick: e => {
      const secici = h('div', { class: 'tepki-secici' }, ...TEPKILER.map(em => h('button', { text: em, onclick: () => tepki(y.id, em, kap, sayfa, t.blokId) })));
      e.currentTarget.replaceWith(secici);
    } }));
  const metin = h('div', { class: 'yorum-metin', html: rtHtml(y.metin) });
  return h('div', { class: 'yorum' },
    h('div', { class: 'yorum-ust' }, h('span', { class: 'avatar', text: kullanici()[0] }), h('strong', { text: kullanici() }),
      h('span', { class: 'soluk kucuk-yazi', text: ' ' + zamanFark(y.zaman) }), h('span', { class: 'bosluk' }),
      h('button', { class: 'kucuk-dugme gizli-dugme', text: '✎', title: 'Düzenle', onclick: () => yorumDuzenle(y, metin, kap, sayfa) }),
      h('button', { class: 'kucuk-dugme gizli-dugme', text: '🗑', title: 'Sil', onclick: () => yorumSil(y, t, kap, sayfa) })),
    metin, tepkiler);
}

async function tepki(yorumId, emoji, kap, sayfa, blokId) {
  await istek('/tepki/' + yorumId, { method: 'POST', govde: { emoji } });
  yorumPaneli(kap, sayfa, { odakBlok: blokId });
}

function yorumDuzenle(y, metinEl, kap, sayfa) {
  const alan = h('textarea', { class: 'giris', rows: 2 });
  alan.value = rtMetin(y.metin);
  alan.addEventListener('keydown', async e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      await tx([op.set('comment', y.id, ['text'], [[alan.value]])]);
      yorumPaneli(kap, sayfa);
    }
    if (e.key === 'Escape') yorumPaneli(kap, sayfa);
  });
  metinEl.replaceWith(alan);
  alan.focus();
}

async function yorumSil(y, t, kap, sayfa) {
  if (!(await onayla('Yorum silinsin mi?', { evet: 'Sil', tehlike: true }))) return;
  const ops = [op.set('comment', y.id, ['alive'], 0), op.listRemove('discussion', t.id, ['comments'], y.id)];
  if (t.yorumlar.length === 1) {
    ops.push(op.set('discussion', t.id, ['alive'], 0), op.listRemove('block', t.blokId, ['discussions'], t.id));
    const b = B[t.blokId];
    if (b) {
      b.discussions = (b.discussions || []).filter(x => x !== t.id);
      const temiz = (b.properties?.title || []).map(([m, i]) => {
        const k = (i || []).filter(x => !(x[0] === 'm' && x[1] === t.id));
        return k.length ? [m, k] : [m];
      });
      if (JSON.stringify(temiz) !== JSON.stringify(b.properties?.title || [])) {
        b.properties.title = temiz;
        ops.push(op.set('block', b.id, ['properties', 'title'], temiz));
      }
    }
  }
  await tx(ops);
  if (t.blokId !== sayfa.kokId) sayfa.blokYenile(t.blokId);
  yorumPaneli(kap, sayfa);
}

function yorumYazici(yer, gonder, baglam, odaklan) {
  const alan = h('textarea', { class: 'giris yorum-giris', rows: 1, placeholder: yer });
  const dugme = h('button', { class: 'dugme mavi kucuk', text: 'Gönder', disabled: true });
  const yolla = async () => {
    const m = alan.value.trim();
    if (!m) return;
    dugme.disabled = true;
    try { await gonder(m); } catch (e) { bildir(e.message, 'hata'); dugme.disabled = false; }
  };
  alan.addEventListener('input', () => { dugme.disabled = !alan.value.trim(); alan.style.height = 'auto'; alan.style.height = alan.scrollHeight + 'px'; });
  alan.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); yolla(); } });
  dugme.addEventListener('click', yolla);
  if (odaklan) setTimeout(() => alan.focus(), 50);
  return h('div', { class: 'yorum-kutu' }, baglam ? h('div', { class: 'tartisma-baglam', text: baglam }) : null,
    h('div', { class: 'satir' }, h('span', { class: 'avatar', text: kullanici()[0] }), alan, dugme));
}

// gecmis

export async function gecmisPaneli(kap, sayfa, { geriAl, yinele }) {
  kap.innerHTML = '';
  kap.append(h('div', { class: 'panel-ust' }, h('strong', { text: 'Sayfa geçmişi' }), h('span', { class: 'bosluk' }),
    h('button', { class: 'kucuk-dugme', text: '⏱ Sürümler', title: 'Sayfanın eski bir haline dön', onclick: () => zamanMakinesi(sayfa.kokId) }),
    h('button', { class: 'kucuk-dugme', text: '↶ Geri al', title: 'Ctrl+Z', onclick: geriAl }),
    h('button', { class: 'kucuk-dugme', text: '↷ Yinele', title: 'Ctrl+Y', onclick: yinele })));
  kap.append(h('p', { class: 'soluk kucuk-yazi', text: 'Her satır bir transaction. Geri alma da yeni bir transaction olarak kaydedilir.' }));
  let liste;
  try { liste = await istek('/gecmis?blok=' + encodeURIComponent(sayfa.kokId)); } catch (e) { kap.append(h('div', { class: 'soluk', text: e.message })); return; }
  if (!liste.length) kap.append(h('div', { class: 'soluk panel-bos', text: 'Bu sayfada kayıtlı işlem yok.' }));
  let sonGun = '';
  for (const g of liste) {
    const gun = new Date(g.zaman).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' });
    if (gun !== sonGun) { kap.append(h('div', { class: 'menu-baslik', text: gun })); sonGun = gun; }
    kap.append(h('div', { class: 'gecmis-satir' + (g.geri_alma ? ' geri' : '') },
      h('span', { class: 'gecmis-saat', text: new Date(g.zaman).toTimeString().slice(0, 5) }),
      h('span', { class: 'gecmis-ozet', text: g.ozet || 'islem' }),
      g.geri_alma ? h('span', { class: 'rozet', text: 'geri alma' }) : g.yineleme ? h('span', { class: 'rozet', text: 'yineleme' }) : null,
      h('span', { class: 'soluk kucuk-yazi', text: g.op_sayisi + ' op' })));
  }
}

export { esc };
