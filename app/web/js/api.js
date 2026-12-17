// Server communication layer.
// All writes go to /api/transaction as an "operations" array.
// Blocks are kept in one client-side store (B); screens are drawn from it.

export const appState = {
  spaceId: null,
  space: null,
  pages: new Map(),   // id -> {title, icon}  (used for mention and relation labels)
};

export const B = Object.create(null);   // block store: id -> block
export const event = new EventTarget();
export const emit = (label, detailView) => event.dispatchEvent(new CustomEvent(label, { detail: detailView }));

// Multi-user work: each tab has its own identity, the user's name and color
export const CLIENT_ID = sessionStorage.getItem('client') || (() => {
  const i = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).replace(/[^A-Za-z0-9-]/g, '');
  sessionStorage.setItem('client', i);
  return i;
})();
export const userName = () => localStorage.getItem('user-name') || 'Me';

// Directory for @person mentions. Identity: local window 'yerel-user',
// network client 'ag:<name>'. The server uses the same rule so notifications reach the right person.
let personDirectory = new Map();
export async function loadPeople() {
  try { personDirectory = new Map((await request('/people')).map(k => [k.id, k])); } catch { }
  return [...personDirectory.values()];
}
export const personList = () => [...personDirectory.values()];
export const personName = id => personDirectory.get(id)?.name || (String(id).startsWith('ag:') ? String(id).slice(3) : userName());
export const myIdentity = () => ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(location.hostname) ? 'yerel-user' : 'ag:' + userName();
const KISI_RENKLERI = ['#e03e3e', '#d9730d', '#0f7b6c', '#0b6e99', '#6940a5', '#ad1a72', '#64473a', '#2f9e44'];
export function userColor(label = userName()) {
  const isSaved = localStorage.getItem('user-color');
  if (isSaved && label === userName()) return isSaved;
  let x = 0;
  for (const c of label) x = (x * 31 + c.codePointAt(0)) >>> 0;
  return KISI_RENKLERI[x % KISI_RENKLERI.length];
}

export async function request(urlPath, { method = 'GET', body: pageBody, form } = {}) {
  const option = { method, headers: { 'X-Client': CLIENT_ID, 'X-User-Name': encodeURIComponent(userName()) } };
  if (pageBody !== undefined) {
    option.headers['Content-Type'] = 'application/json';
    option.body = JSON.stringify(pageBody);
  }
  if (form) option.body = form;
  const response = await fetch('/api' + urlPath, option);
  let data = null;
  try { data = await response.json(); } catch { /* empty body */ }
  if (!response.ok) throw new Error((data && data.error) || response.statusText);
  return data;
}

export function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 3 | 8)).toString(16);
  });
}
export const shortId = () => Math.random().toString(36).slice(2, 6).replace(/[^a-z0-9]/g, 'x').padEnd(4, '0');
export const now = () => Date.now();

// operation creators

const ptr = (table, id) => ({ table, id, spaceId: appState.spaceId });
export const op = {
  set: (table, id, path, args) => ({ pointer: ptr(table, id), command: 'set', path, args }),
  update: (table, id, path, args) => ({ pointer: ptr(table, id), command: 'update', path, args }),
  listAfter: (table, id, path, item, after) =>
    ({ pointer: ptr(table, id), command: 'listAfter', path, args: after ? { id: item, after } : { id: item } }),
  listBefore: (table, id, path, item, before) =>
    ({ pointer: ptr(table, id), command: 'listBefore', path, args: before ? { id: item, before } : { id: item } }),
  listRemove: (table, id, path, item) =>
    ({ pointer: ptr(table, id), command: 'listRemove', path, args: { id: item } }),
};

// transaction queue

let chain = Promise.resolve();
const pendingList = new Map();   // key -> {time, op}

export function tx(operations) {
  if (!operations.length) return Promise.resolve();
  const is = chain.then(() => request('/transaction', { method: 'POST', body: { operations } }));
  chain = is.catch(() => {});
  is.then(() => emit('saved'), e => emit('error', 'Kaydedilemedi: ' + e.message));
  return is;
}

// To avoid one transaction per keystroke, the last op for the same key waits.
export function delayed(keyName, operation, ms = 400) {
  const old = pendingList.get(keyName);
  if (old) clearTimeout(old.time);
  const timestamp = setTimeout(() => { pendingList.delete(keyName); tx([operation]); }, ms);
  pendingList.set(keyName, { time: timestamp, op: operation });
}

// Cancels and returns the pending op (so it can be added to the same transaction).
export function takePending(keyName) {
  const old = pendingList.get(keyName);
  if (!old) return null;
  clearTimeout(old.time);
  pendingList.delete(keyName);
  return old.op;
}

export async function sendAll() {
  const all = [...pendingList.values()];
  pendingList.clear();
  all.forEach(b => clearTimeout(b.time));
  if (all.length) tx(all.map(b => b.op));
  await chain;
}

// helpers

export function storeLocal(blocks) {
  for (const [id, b] of Object.entries(blocks || {})) B[id] = b;
}

export function titleText(b) {
  const t = b && b.properties && b.properties.title;
  if (!Array.isArray(t)) return '';
  return t.map(p => (Array.isArray(p) && typeof p[0] === 'string') ? p[0] : '').join('');
}

export async function loadPageNames() {
  const list = await request('/pages');
  for (const s of list) appState.pages.set(s.id, s);
  return list;
}

export function pageName(id) {
  const b = B[id];
  if (b) return { title: titleText(b) || 'Untitled', icon: b.format && b.format.page_icon };
  const s = appState.pages.get(id);
  return s ? { title: s.title, icon: s.icon } : { title: 'Bilinmeyen page', icon: null };
}
