// Zaman makinesi: sayfa geçmişi ve eski bir sürüme geri dönme.
// Sunucu transaction_log'daki ters işlemlerle sayfanın geçmişteki halini kurar (app/surum.py);
// burada sürümler listelenir, seçilen an salt okunur gösterilir ve istenirse geri yüklenir.
import { B, istek, yay } from './api.js';
import { rtHtml, rtMetin } from './zengin.js';
import { h, modal, bildir, onayla } from './ui.js';

const TIP_SINIFI = {
  header: 'h1', sub_header: 'h2', sub_sub_header: 'h3', heading1: 'h1', heading2: 'h2', heading3: 'h3', heading4: 'h4',
  quote: 'alinti', callout: 'not', code: 'kod', page: 'sayfa', collection_view_page: 'sayfa', divider: 'ayirici',
};
const ONEK = { bulleted_list: '•  ', numbered_list: '1.  ', toggle: '▸  ' };

const saat = t => new Date(t).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
function gunAdi(t) {
  const g = new Date(t), b = new Date();
  const fark = Math.round((new Date(b.toDateString()) - new Date(g.toDateString())) / 864e5);
  if (fark === 0) return 'Bugün';
  if (fark === 1) return 'Dün';
  return g.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: g.getFullYear() === b.getFullYear() ? undefined : 'numeric' });
}

function blokCiz(b, bloklar, derinlik = 0) {
  const kap = h('div', { class: derinlik ? 'zm-girinti' : '' });
  const simdiki = B[b.id];
  const farkli = !simdiki || simdiki.alive === false || JSON.stringify(simdiki.properties?.title || []) !== JSON.stringify(b.properties?.title || []);
  if (b.type === 'divider') kap.append(h('div', { class: 'zm-blok ayirici' }));
  else if (b.type === 'image' && b.format?.display_source) kap.append(h('img', { src: b.format.display_source, style: { maxWidth: '100%', borderRadius: '4px' } }));
  else if (b.type === 'collection_view' || b.type === 'collection_view_page') kap.append(h('div', { class: 'zm-blok sayfa', text: '🗃 ' + (rtMetin(b.properties?.title) || 'Veritabanı') }));
  else {
    let onek = ONEK[b.type] || '';
    if (b.type === 'todo') onek = (b.properties?.checked?.[0]?.[0] === 'Yes' || b.format?.checked ? '☑' : '☐') + '  ';
    if (b.type === 'page') onek = (b.format?.page_icon || '📄') + ' ';
    if (b.type === 'callout') onek = (b.format?.page_icon || '💡') + '  ';
    const el = h('div', { class: `zm-blok ${TIP_SINIFI[b.type] || ''}${farkli ? ' farkli' : ''}` });
    el.innerHTML = (onek ? `<span>${onek}</span>` : '') + rtHtml(b.properties?.title || []);
    kap.append(el);
  }
  if (!['page', 'collection_view_page', 'collection_view'].includes(b.type)) {
    for (const c of b.content || []) if (bloklar[c]) kap.append(blokCiz(bloklar[c], bloklar, derinlik + 1));
  }
  return kap;
}

export async function zamanMakinesi(kokId) {
  let surumler;
  try { surumler = await istek('/surumler/' + encodeURIComponent(kokId)); }
  catch (e) { bildir(e.message, 'hata'); return; }
  const liste = h('div', { class: 'zm-liste' });
  const baslik = h('strong', { text: 'Sürüm geçmişi' });
  const bilgi = h('span', { class: 'soluk kucuk-yazi' });
  const geriYukle = h('button', { class: 'dugme mavi kucuk', text: 'Bu sürümü geri yükle', disabled: true });
  const onizleme = h('div', { class: 'zm-onizleme' });
  const kap = h('div', { class: 'zm' }, liste,
    h('div', { class: 'zm-sag' }, h('div', { class: 'zm-ust' }, baslik, bilgi, h('span', { class: 'bosluk' }), geriYukle), onizleme));
  const m = modal(kap, { genislik: 1040, sinif: 'zm-modal' });

  let secili = null;
  async function goster(s, oge) {
    liste.querySelectorAll('.zm-oge').forEach(x => x.classList.toggle('aktif', x === oge));
    secili = s;
    geriYukle.disabled = !s;
    if (!s) {
      bilgi.textContent = 'şu anki hal';
      onizleme.innerHTML = '';
      const kok = B[kokId];
      onizleme.append(h('h1', { class: 'zm-sayfa-baslik', text: rtMetin(kok?.properties?.title) || 'Adsız' }));
      for (const c of kok?.content || []) if (B[c] && B[c].alive !== false) onizleme.append(blokCiz(B[c], B));
      return;
    }
    bilgi.textContent = `${gunAdi(s.zaman)} ${saat(s.zaman)} · ${s.kim} · sarı satırlar bugünkünden farklı`;
    onizleme.innerHTML = '';
    onizleme.append(h('div', { class: 'zm-bos', text: 'Yükleniyor...' }));
    let v;
    try { v = await istek(`/surum/${encodeURIComponent(kokId)}/${encodeURIComponent(s.tx)}`); }
    catch (e) { onizleme.innerHTML = ''; onizleme.append(h('div', { class: 'zm-bos', text: e.message })); geriYukle.disabled = true; return; }
    if (secili !== s) return;
    onizleme.innerHTML = '';
    const kok = v.bloklar[v.kok];
    onizleme.append(h('h1', { class: 'zm-sayfa-baslik', text: rtMetin(kok.properties?.title) || 'Adsız' }));
    if (!(kok.content || []).length) onizleme.append(h('div', { class: 'zm-bos', text: 'Sayfa bu anda boştu.' }));
    for (const c of kok.content || []) if (v.bloklar[c]) onizleme.append(blokCiz(v.bloklar[c], v.bloklar));
  }

  const simdiOge = h('div', { class: 'zm-oge' }, h('b', { text: 'Şimdiki sürüm' }), h('small', { text: 'sayfanın bugünkü hali' }));
  simdiOge.addEventListener('click', () => goster(null, simdiOge));
  liste.append(simdiOge);
  // en yeni grup bugünkü halin kendisi: listede bir önceki ondan başlar
  let sonGun = '';
  surumler.slice(1).forEach(s => {
    const gun = gunAdi(s.zaman);
    if (gun !== sonGun) { liste.append(h('div', { class: 'zm-baslik', text: gun })); sonGun = gun; }
    const ayrinti = `${s.kim} · ${s.islem} işlem` + (s.geri_yukleme ? ' · geri yükleme' : '');
    const oge = h('div', { class: 'zm-oge' }, h('b', { text: saat(s.zaman) }), h('small', { text: ayrinti }));
    oge.addEventListener('click', () => goster(s, oge));
    liste.append(oge);
  });
  if (surumler.length <= 1) liste.append(h('div', { class: 'soluk kucuk-yazi', style: { padding: '10px' }, text: 'Henüz eski bir sürüm yok. Sayfada değişiklik yaptıkça burada birikir.' }));

  geriYukle.addEventListener('click', async () => {
    if (!secili) return;
    if (!await onayla(`Sayfa ${gunAdi(secili.zaman).toLocaleLowerCase('tr')} ${saat(secili.zaman)} haline dönsün mü? Sonradan eklenen alt sayfalar korunur; geri yüklemeyi Ctrl+Z ile geri alabilirsiniz.`, { evet: 'Geri yükle' })) return;
    try {
      const r = await istek(`/surum/${encodeURIComponent(kokId)}/geri-yukle`, { method: 'POST', govde: { tx: secili.tx } });
      bildir(r.degisen ? 'Sürüm geri yüklendi' : 'Sayfa zaten bu haldeydi');
      m.kapat?.();
      yay('yenile');
    } catch (e) { bildir(e.message, 'hata'); }
  });
  goster(surumler.length > 1 ? surumler[1] : null, surumler.length > 1 ? liste.querySelector('.zm-oge:not(:first-child)') : simdiOge);
}
