// Real-time collaboration.
// After each transaction the server sends a "records changed" event; this module
// waits with long polling and emits 'live-changed' when an event arrives. Who-is-where info
// (presence) is sent every 10 seconds and when focus changes.
import { CLIENT_ID, userName, userColor, emit } from './api.js';

let lastItem = -1;
let running = false;
let presenceTime = null;
export let assets = [];

const wait = ms => new Promise(r => setTimeout(r, ms));

function currentPage() {
  const m = /^#\/([\w-]+)/.exec(location.hash);
  return m ? m[1] : null;
}

function focusedBlock() {
  const el = document.activeElement?.closest?.('.block[data-id]');
  return el ? el.dataset.id : null;
}

export function presenceSend() {
  clearTimeout(presenceTime);
  presenceTime = setTimeout(() => {
    fetch('/api/presence', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client: CLIENT_ID, name: userName(), color: userColor(), page: currentPage(), block: focusedBlock() }),
    }).catch(() => {});
  }, 250);
}

async function loop() {
  let error = 0;
  while (running) {
    try {
      const y = await fetch('/api/live?last_time=' + lastItem, { cache: 'no-store' });
      if (!y.ok) throw new Error(y.status);
      const r = await y.json();
      const first = lastItem < 0;
      lastItem = r.seq;
      error = 0;
      assets = (r.assets || []).filter(v => v.client !== CLIENT_ID);
      emit('live-presence', assets);
      if (r.reload && !first) { emit('live-changed', { full: true, bloklar: [], pages: [], collections: [], view_list: [], tree: true }); continue; }
      for (const o of r.events || []) {
        if (o.type === 'changed' && o.client !== CLIENT_ID) emit('live-changed', o);
      }
    } catch {
      error++;
      await wait(Math.min(15000, 1000 * 2 ** error));
    }
  }
}

export function startLive() {
  if (running) return;
  running = true;
  loop();
  presenceSend();
  setInterval(presenceSend, 10000);
  addEventListener('hashchange', presenceSend);
  document.addEventListener('focusin', presenceSend);
  addEventListener('pagehide', () => navigator.sendBeacon('/api/presence/leave', JSON.stringify({ client: CLIENT_ID })));
}
