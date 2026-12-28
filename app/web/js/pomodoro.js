// Pomodoro page: 25 minutes of focus, 5 minutes of break. The timer runs on timestamps, so it stays
// correct when the tab is in the background. The timer keeps running when the user leaves the page;
// reopening it shows the current state. Finished sessions are counted per day in localStorage.
import { h, notify } from './ui.js';

const MODES = {
  focus: { label: 'Focus', minutes: 25 },
  break: { label: 'Short break', minutes: 5 },
};
const STATS_KEY = 'pomodoro-sessions';
const STATE_KEY = 'pomodoro-state';
const RING_RADIUS = 92;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

// Timer state is kept at module level so it survives navigation within the app.
const timer = { mode: 'focus', remainingMs: MODES.focus.minutes * 60000, endAt: null, view: null, tick: null };

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function readStats() {
  try {
    const s = JSON.parse(localStorage.getItem(STATS_KEY) || 'null');
    return s && s.day === todayKey() ? s : { day: todayKey(), count: 0 };
  } catch {
    return { day: todayKey(), count: 0 };
  }
}

function addFocusSession() {
  const s = readStats();
  s.count += 1;
  localStorage.setItem(STATS_KEY, JSON.stringify(s));
}

function svgEl(tag, attrs = {}, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
}

function format(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function remaining() {
  return timer.endAt ? Math.max(0, timer.endAt - Date.now()) : timer.remainingMs;
}

// Short two-tone chime made with WebAudio. It needs a user gesture first, which Start provides.
let audio = null;
// Browsers keep audio silent until the user clicks, so Start creates and unlocks the context.
function unlockAudio() {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
  } catch { /* no audio support */ }
}

function chime() {
  try {
    unlockAudio();
    [0, 0.25, 0.5].forEach((offset, i) => {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = i === 1 ? 880 : 660;
      gain.gain.setValueAtTime(0.0001, audio.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.2, audio.currentTime + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + offset + 0.2);
      osc.connect(gain).connect(audio.destination);
      osc.start(audio.currentTime + offset);
      osc.stop(audio.currentTime + offset + 0.22);
    });
  } catch { /* audio not available: the notification still shows */ }
}

function notifyDone(finishedMode) {
  const title = finishedMode === 'focus' ? 'Focus session finished' : 'Break is over';
  const body = finishedMode === 'focus' ? 'Time for a 5 minute break.' : 'Ready for the next focus session.';
  chime();
  notify(`${title}. ${body}`, 'success', 6000);
  if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body });
  document.title = `${title} · Potion`;
}

function switchMode(mode) {
  timer.mode = mode;
  timer.remainingMs = MODES[mode].minutes * 60000;
  timer.endAt = null;
  saveState();
  render();
}

function start() {
  if (timer.endAt) return;
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  unlockAudio(); // a click unlocks sound for the alarm at the end
  timer.endAt = Date.now() + timer.remainingMs;
  saveState();
  ensureTicking();
  render();
}

function pause() {
  if (!timer.endAt) return;
  timer.remainingMs = remaining();
  timer.endAt = null;
  saveState();
  render();
}

function reset() {
  timer.remainingMs = MODES[timer.mode].minutes * 60000;
  timer.endAt = null;
  saveState();
  render();
}

function ensureTicking() {
  if (timer.tick) return;
  timer.tick = setInterval(() => {
    if (timer.endAt && Date.now() >= timer.endAt) {
      const finished = timer.mode;
      if (finished === 'focus') addFocusSession();
      timer.mode = finished === 'focus' ? 'break' : 'focus';
      timer.remainingMs = MODES[timer.mode].minutes * 60000;
      timer.endAt = null;
      saveState();
      notifyDone(finished);
      render();
      return;
    }
    if (timer.view) updateDisplay();
  }, 250);
}

function updateDisplay() {
  const v = timer.view;
  if (!v || !v.card.isConnected) return;
  v.time.textContent = format(remaining());
  v.startBtn.textContent = timer.endAt ? 'Pause' : (remaining() < MODES[timer.mode].minutes * 60000 ? 'Resume' : 'Start');
  const total = MODES[timer.mode].minutes * 60000;
  const progress = 1 - remaining() / total; // 0 at start, 1 when the session is over
  v.ring.style.strokeDashoffset = String(RING_LENGTH * (1 - progress));
  v.count.textContent = `${readStats().count} focus sessions completed today`;
  v.tabs.forEach(([mode, el]) => el.classList.toggle('active', mode === timer.mode));
  v.card.classList.toggle('is-break', timer.mode === 'break');
  v.card.classList.toggle('is-running', !!timer.endAt);
}

function render() {
  updateDisplay();
}

export function drawPomodoro(holder) {
  holder.innerHTML = '';
  const tabs = Object.entries(MODES).map(([mode, cfg]) => {
    const el = h('button', { class: 'pomo-tab', text: `${cfg.label} · ${cfg.minutes} min`, onclick: () => switchMode(mode) });
    return [mode, el];
  });
  const time = h('div', { class: 'pomo-time', text: format(remaining()) });
  const ring = h('circle', { class: 'pomo-ring-fill', cx: 100, cy: 100, r: RING_RADIUS });
  ring.setAttribute('stroke-dasharray', String(RING_LENGTH));
  const dial = h('div', { class: 'pomo-dial' },
    svgEl('svg', { class: 'pomo-ring', viewBox: '0 0 200 200', 'aria-hidden': 'true' },
      svgEl('circle', { class: 'pomo-ring-track', cx: 100, cy: 100, r: RING_RADIUS }),
      ring),
    time);
  const startBtn = h('button', { class: 'pomo-primary', text: 'Start' });
  startBtn.addEventListener('click', () => (timer.endAt ? pause() : start()));
  const resetBtn = h('button', { class: 'pomo-secondary', text: 'Reset', onclick: reset });
  const skipBtn = h('button', { class: 'pomo-secondary', text: 'Skip', onclick: () => switchMode(timer.mode === 'focus' ? 'break' : 'focus') });
  const count = h('p', { class: 'pomo-count' });
  const card = h('section', { class: 'pomo-card' },
    h('div', { class: 'pomo-tabs' }, ...tabs.map(([, el]) => el)),
    dial,
    h('div', { class: 'pomo-actions' }, startBtn, resetBtn, skipBtn),
    count);
  const page = h('div', { class: 'pomodoro-page' },
    h('div', { class: 'pomo-head' }, h('h1', { text: 'Pomodoro' }),
      h('p', { class: 'pomo-sub', text: 'Work in 25 minute focus sessions, then take a 5 minute break.' })),
    card);
  holder.append(page);
  timer.view = { time, ring, startBtn, count, tabs, card };
  if (timer.endAt || timer.tick === null) ensureTicking();
  render();
}

// Keeps the timer across page reloads and app restarts. If a running session ended while the app
// was closed, it is counted and the next mode is prepared; the user gets the usual notification.
function saveState() {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify({ mode: timer.mode, remainingMs: timer.remainingMs, endAt: timer.endAt }));
  } catch { /* storage unavailable: the timer simply starts fresh next time */ }
}

function restoreState() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(STATE_KEY) || 'null'); } catch { saved = null; }
  if (!saved || !MODES[saved.mode]) return;
  timer.mode = saved.mode;
  timer.remainingMs = Math.max(0, Number(saved.remainingMs) || MODES[saved.mode].minutes * 60000);
  timer.endAt = Number(saved.endAt) || null;
  if (timer.endAt && timer.endAt <= Date.now()) {
    const finished = timer.mode;
    if (finished === 'focus') addFocusSession();
    timer.mode = finished === 'focus' ? 'break' : 'focus';
    timer.remainingMs = MODES[timer.mode].minutes * 60000;
    timer.endAt = null;
    saveState();
    notifyDone(finished);
  }
}

restoreState();
