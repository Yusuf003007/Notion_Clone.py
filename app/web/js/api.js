// Sunucu ile konusma katmani.
// Tum yazmalar /api/transaction'a "operations" dizisi olarak gider.
// Bloklar istemcide tek bir depoda (B) tutulur; ekranlar buradan cizilir.

export const durum = {
  spaceId: null,
  space: null,
  sayfalar: new Map(),   // id -> {baslik, ikon}  (bahsetme ve iliski etiketleri icin)
};

export const B = Object.create(null);   // blok deposu: id -> blok
export const olay = new EventTarget();
export const yay = (ad, detay) => olay.dispatchEvent(new CustomEvent(ad, { detail: detay }));

// Cok kullanicili calisma: her sekmenin kendi kimligi, kullanicinin adi ve rengi
export const ISTEMCI = sessionStorage.getItem('istemci') || (() => {
  const i = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).replace(/[^A-Za-z0-9-]/g, '');
  sessionStorage.setItem('istemci', i);
  return i;
})();
export const kullaniciAdi = () => localStorage.getItem('kullanici-adi') || 'Ben';

// @kisi bahsetmeleri icin rehber. Kimlik: yerel pencere 'yerel-kullanici',
// agdan baglanan 'ag:<ad>'. Sunucu ayni kurali kullanir, bildirim dogru kisiye duser.
let kisiRehberi = new Map();
export async function kisileriYukle() {
  try { kisiRehberi = new Map((await istek('/kisiler')).map(k => [k.id, k])); } catch { }
  return [...kisiRehberi.values()];
}
export const kisiListesi = () => [...kisiRehberi.values()];
export const kisiAdi = id => kisiRehberi.get(id)?.ad || (String(id).startsWith('ag:') ? String(id).slice(3) : kullaniciAdi());
export const benimKimligim = () => ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(location.hostname) ? 'yerel-kullanici' : 'ag:' + kullaniciAdi();
const KISI_RENKLERI = ['#e03e3e', '#d9730d', '#0f7b6c', '#0b6e99', '#6940a5', '#ad1a72', '#64473a', '#2f9e44'];
export function kullaniciRengi(ad = kullaniciAdi()) {
  const kayitli = localStorage.getItem('kullanici-renk');
  if (kayitli && ad === kullaniciAdi()) return kayitli;
  let x = 0;
  for (const c of ad) x = (x * 31 + c.codePointAt(0)) >>> 0;
  return KISI_RENKLERI[x % KISI_RENKLERI.length];
}

export async function istek(yol, { method = 'GET', govde, form } = {}) {
  const secenek = { method, headers: { 'X-Istemci': ISTEMCI, 'X-Kullanici-Adi': encodeURIComponent(kullaniciAdi()) } };
  if (govde !== undefined) {
    secenek.headers['Content-Type'] = 'application/json';
    secenek.body = JSON.stringify(govde);
  }
  if (form) secenek.body = form;
  const yanit = await fetch('/api' + yol, secenek);
  let veri = null;
  try { veri = await yanit.json(); } catch { /* bos govde */ }
  if (!yanit.ok) throw new Error((veri && veri.hata) || yanit.statusText);
  return veri;
}

export function yeniId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 3 | 8)).toString(16);
  });
}
export const kisaId = () => Math.random().toString(36).slice(2, 6).replace(/[^a-z0-9]/g, 'x').padEnd(4, '0');
export const simdi = () => Date.now();

// operation kuruculari

const ptr = (table, id) => ({ table, id, spaceId: durum.spaceId });
export const op = {
  set: (table, id, path, args) => ({ pointer: ptr(table, id), command: 'set', path, args }),
  update: (table, id, path, args) => ({ pointer: ptr(table, id), command: 'update', path, args }),
  listAfter: (table, id, path, oge, after) =>
    ({ pointer: ptr(table, id), command: 'listAfter', path, args: after ? { id: oge, after } : { id: oge } }),
  listBefore: (table, id, path, oge, before) =>
    ({ pointer: ptr(table, id), command: 'listBefore', path, args: before ? { id: oge, before } : { id: oge } }),
  listRemove: (table, id, path, oge) =>
    ({ pointer: ptr(table, id), command: 'listRemove', path, args: { id: oge } }),
};

// transaction kuyrugu

let zincir = Promise.resolve();
const bekleyen = new Map();   // anahtar -> {zaman, op}

export function tx(operations) {
  if (!operations.length) return Promise.resolve();
  const is = zincir.then(() => istek('/transaction', { method: 'POST', govde: { operations } }));
  zincir = is.catch(() => {});
  is.then(() => yay('kaydedildi'), e => yay('hata', 'Kaydedilemedi: ' + e.message));
  return is;
}

// Yazi yazarken her tusa bir transaction atmamak icin: ayni anahtar icin son op bekler.
export function gecikmeli(anahtar, operation, ms = 400) {
  const eski = bekleyen.get(anahtar);
  if (eski) clearTimeout(eski.zaman);
  const zaman = setTimeout(() => { bekleyen.delete(anahtar); tx([operation]); }, ms);
  bekleyen.set(anahtar, { zaman, op: operation });
}

// Bekleyen op'u iptal edip dondurur (ayni transaction'a katmak icin).
export function bekleyeniAl(anahtar) {
  const eski = bekleyen.get(anahtar);
  if (!eski) return null;
  clearTimeout(eski.zaman);
  bekleyen.delete(anahtar);
  return eski.op;
}

export async function hepsiniGonder() {
  const hepsi = [...bekleyen.values()];
  bekleyen.clear();
  hepsi.forEach(b => clearTimeout(b.zaman));
  if (hepsi.length) tx(hepsi.map(b => b.op));
  await zincir;
}

// yardimcilar

export function depola(bloklar) {
  for (const [id, b] of Object.entries(bloklar || {})) B[id] = b;
}

export function baslikMetni(b) {
  const t = b && b.properties && b.properties.title;
  if (!Array.isArray(t)) return '';
  return t.map(p => (Array.isArray(p) && typeof p[0] === 'string') ? p[0] : '').join('');
}

export async function sayfaAdlariniYukle() {
  const liste = await istek('/sayfalar');
  for (const s of liste) durum.sayfalar.set(s.id, s);
  return liste;
}

export function sayfaAdi(id) {
  const b = B[id];
  if (b) return { baslik: baslikMetni(b) || 'Adsız', ikon: b.format && b.format.page_icon };
  const s = durum.sayfalar.get(id);
  return s ? { baslik: s.baslik, ikon: s.ikon } : { baslik: 'Bilinmeyen sayfa', ikon: null };
}
