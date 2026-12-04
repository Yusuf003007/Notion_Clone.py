// Iki ekran:
//  - Sayfa analizi: goruntulenme grafigi, kimler duzenledi
//  - Denetim kaydi: calisma alanindaki tum islemler, filtre ve CSV
import { istek } from './api.js';
import { h, modal, zamanFark, indir } from './ui.js';

const sayi = v => Number(v || 0).toLocaleString('tr-TR');
const tarih = ms => ms ? new Date(ms).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

export async function sayfaAnalizi(id, baslik) {
  const d = await istek('/analiz/' + id);
  const enCok = Math.max(1, ...d.gunluk.map(g => g.adet));
  const son7 = d.gunluk.slice(-7).reduce((t, g) => t + g.adet, 0);
  const cubuklar = h('div', { class: 'analiz-grafik' }, ...d.gunluk.map(g => h('div', { class: 'analiz-sutun', title: `${g.gun}: ${g.adet} görüntülenme` },
    h('div', { class: 'analiz-dolgu', style: { height: Math.max(g.adet ? 6 : 2, g.adet / enCok * 100) + '%' } }))));
  modal(h('div', { class: 'analiz' },
    h('h2', { text: '📈 Sayfa analizi' }),
    h('div', { class: 'soluk', text: baslik || '' }),
    h('div', { class: 'analiz-kartlar' },
      ...[['Toplam görüntülenme', sayi(d.goruntulenme)], ['Son 7 gün', sayi(son7)], ['Farklı kişi', sayi(d.tekil)], ['Düzenleme', sayi(d.duzenleme)]]
        .map(([ad, v]) => h('div', { class: 'analiz-kart' }, h('div', { class: 'analiz-sayi', text: v }), h('div', { class: 'soluk kucuk-yazi', text: ad })))),
    h('div', { class: 'analiz-baslik', text: 'Son 30 gün' }), cubuklar,
    h('div', { class: 'analiz-eksen soluk kucuk-yazi' }, h('span', { text: d.gunluk[0]?.gun.slice(5) }), h('span', { text: 'bugun' })),
    h('div', { class: 'analiz-baslik', text: 'Düzenleyenler' }),
    d.duzenleyenler.length ? h('div', { class: 'analiz-liste' }, ...d.duzenleyenler.map(k => h('div', { class: 'analiz-satir' },
      h('span', { class: 'analiz-kisi', text: k.kullanici }), h('span', { class: 'soluk', text: `${k.adet} işlem · son ${zamanFark(k.son)}` })))) : h('div', { class: 'soluk', text: 'Kayıt yok' }),
    h('div', { class: 'soluk kucuk-yazi analiz-dip', text: `Oluşturan: ${d.olusturan} · ${tarih(d.olusturma)} · son düzenleme ${tarih(d.son_duzenleme)} · ${d.blok_sayisi} blok` })),
  { genislik: 620 });
}

export async function denetimKaydi() {
  const durum = { kullanici: '', q: '' };
  const tablo = h('div', { class: 'denetim-liste' });
  const kisi = h('select', { class: 'giris kucuk' });
  const ara = h('input', { class: 'giris kucuk', placeholder: 'Sayfa ya da işlem ara...' });
  const yukle = async () => {
    const p = new URLSearchParams({ limit: '300' });
    if (durum.kullanici) p.set('kullanici', durum.kullanici);
    if (durum.q) p.set('q', durum.q);
    const d = await istek('/denetim?' + p);
    if (!kisi.options.length) {
      kisi.append(h('option', { value: '', text: 'Tüm kullanıcılar' }), ...d.kullanicilar.map(k => h('option', { value: k, text: k })));
    }
    tablo.innerHTML = '';
    if (!d.kayitlar.length) tablo.append(h('div', { class: 'soluk panel-bos', text: 'Kayıt yok' }));
    for (const r of d.kayitlar) {
      tablo.append(h('div', { class: 'denetim-satir' },
        h('span', { class: 'denetim-zaman soluk', title: tarih(r.zaman), text: zamanFark(r.zaman) }),
        h('span', { class: 'denetim-kisi', text: r.kullanici }),
        h('span', { class: 'denetim-ozet' }, r.geri_alma ? h('span', { class: 'rozet', text: 'geri alma' }) : null,
          r.aciklama === 'otomasyon' ? h('span', { class: 'rozet', text: '⚡' }) : null, r.ozet || `${r.islem} işlem`),
        h('span', { class: 'denetim-sayfalar soluk', text: r.sayfalar.map(s => s.baslik).join(', ') })));
    }
  };
  let zaman;
  kisi.addEventListener('change', () => { durum.kullanici = kisi.value; yukle(); });
  ara.addEventListener('input', () => { clearTimeout(zaman); zaman = setTimeout(() => { durum.q = ara.value.trim(); yukle(); }, 300); });
  modal(h('div', { class: 'denetim' },
    h('h2', { text: '🛡 Denetim kaydı' }),
    h('div', { class: 'soluk kucuk-yazi', text: 'Çalışma alanında yapılan her değişiklik: kim, ne zaman, hangi sayfada.' }),
    h('div', { class: 'satir' }, kisi, ara, h('span', { class: 'bosluk' }),
      h('button', { class: 'dugme kucuk', text: '⬇ CSV', onclick: () => indir('/api/denetim.csv?' + new URLSearchParams(durum)) })),
    tablo), { genislik: 820 });
  await yukle();
}
