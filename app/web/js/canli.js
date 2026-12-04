// Gercek zamanli ortak calisma.
// Sunucu her transaction'dan sonra "su kayitlar degisti" olayini yayinlar; bu modul
// uzun yoklama ile bekler, olay gelince 'canli-degisti' yayar. Kim nerede bilgisi
// (varlik) 10 sn'de bir ve odak degisince gonderilir.
import { ISTEMCI, kullaniciAdi, kullaniciRengi, yay } from './api.js';

let son = -1;
let calisiyor = false;
let varlikZaman = null;
export let varliklar = [];

const bekle = ms => new Promise(r => setTimeout(r, ms));

function suankiSayfa() {
  const m = /^#\/([\w-]+)/.exec(location.hash);
  return m ? m[1] : null;
}

function odaktakiBlok() {
  const el = document.activeElement?.closest?.('.blok[data-id]');
  return el ? el.dataset.id : null;
}

export function varlikGonder() {
  clearTimeout(varlikZaman);
  varlikZaman = setTimeout(() => {
    fetch('/api/varlik', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ istemci: ISTEMCI, ad: kullaniciAdi(), renk: kullaniciRengi(), sayfa: suankiSayfa(), blok: odaktakiBlok() }),
    }).catch(() => {});
  }, 250);
}

async function dongu() {
  let hata = 0;
  while (calisiyor) {
    try {
      const y = await fetch('/api/canli?son=' + son, { cache: 'no-store' });
      if (!y.ok) throw new Error(y.status);
      const r = await y.json();
      const ilk = son < 0;
      son = r.seq;
      hata = 0;
      varliklar = (r.varliklar || []).filter(v => v.istemci !== ISTEMCI);
      yay('canli-varlik', varliklar);
      if (r.yeniden_yukle && !ilk) { yay('canli-degisti', { tam: true, bloklar: [], sayfalar: [], koleksiyonlar: [], gorunumler: [], agac: true }); continue; }
      for (const o of r.olaylar || []) {
        if (o.tur === 'degisti' && o.istemci !== ISTEMCI) yay('canli-degisti', o);
      }
    } catch {
      hata++;
      await bekle(Math.min(15000, 1000 * 2 ** hata));
    }
  }
}

export function canliBaslat() {
  if (calisiyor) return;
  calisiyor = true;
  dongu();
  varlikGonder();
  setInterval(varlikGonder, 10000);
  addEventListener('hashchange', varlikGonder);
  document.addEventListener('focusin', varlikGonder);
  addEventListener('pagehide', () => navigator.sendBeacon('/api/varlik/ayril', JSON.stringify({ istemci: ISTEMCI })));
}
