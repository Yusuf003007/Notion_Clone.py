// AI section of the Settings window.
// Shows whether AI is connected, lets this computer save or remove the API key,
// and offers a small text tool that runs the AI features on pasted text.
// The key is never read back from the server: the status endpoint only says whether one exists.
import { request } from './api.js';
import { h, notify, modal } from './ui.js';

const SOURCE_LABEL = { environment: 'environment variable', settings: 'saved in Settings' };
const FEATURE_LABEL = { summarize: 'Summarize', tasks: 'Extract tasks', rewrite: 'Rewrite', grammar: 'Fix grammar' };

// Text tool: paste text, run one feature, read the result. Only shown while AI is connected.
function aiTextTool(initialText = '', onInsert = null) {
  const holder = h('div', { class: 'ai-tool', style: { display: 'none' } });
  const input = h('textarea', { class: 'input', rows: 5, placeholder: 'Paste text here…', spellcheck: false });
  input.value = initialText;
  const resultBox = h('pre', { class: 'ai-result', style: { whiteSpace: 'pre-wrap' } });
  const copyButton = h('button', { class: 'button small', text: 'Copy result', disabled: true });
  const buttons = Object.entries(FEATURE_LABEL).map(([feature, label]) => h('button', {
    class: 'button small', text: label, dataset: { feature },
    onclick: () => run(feature, buttons),
  }));
  const insertButton = h('button', { class: 'button small', text: 'Insert below', disabled: true });
  if (onInsert) insertButton.addEventListener('click', () => onInsert(resultBox.textContent));
  const busy = (list, on) => list.forEach(b => { b.disabled = on; });

  const run = async (feature, list) => {
    const text = input.value.trim();
    if (!text) { notify('Paste some text first.', 'error'); return; }
    busy(list, true);
    resultBox.textContent = 'Working…';
    copyButton.disabled = true;
    insertButton.disabled = true;
    try {
      const data = await request(`/ai/${feature}`, { method: 'POST', body: { text } });
      resultBox.textContent = data.result || '';
      copyButton.disabled = !data.result;
      insertButton.disabled = !data.result;
    } catch (e) {
      resultBox.textContent = '';
      notify(e.message || 'The AI request failed.', 'error');
    } finally { busy(list, false); }
  };

  copyButton.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(resultBox.textContent); notify('Copied.', 'success'); }
    catch { notify('The result could not be copied.', 'error'); }
  });

  holder.append(
    h('div', { class: 'muted small-text', text: 'Run an AI feature on any text. Nothing is saved; the text is sent to the AI provider.' }),
    input,
    h('div', { class: 'ai-tool-actions' }, ...buttons, copyButton, ...(onInsert ? [insertButton] : [])),
    resultBox);
  return { holder, show: on => { holder.style.display = on ? '' : 'none'; } };
}

// Opens the text tool in a dialog with the given text already filled in (used by the block menu).
// onInsert(resultText) is called from "Insert below"; the dialog closes after it.
export function openAiPanel(text, onInsert = null) {
  let dialog = null;
  const tool = aiTextTool(text, onInsert ? result => { onInsert(result); dialog?.close(); } : null);
  tool.show(true);
  dialog = modal(h('div', { class: 'ai-panel' }, h('h3', { text: 'AI' }), tool.holder), { width: 560 });
}

export function aiSettingsUi() {
  const holder = h('div', { class: 'ai-settings' });
  const statusLine = h('div', { class: 'muted small-text' });
  const keyInput = h('input', { class: 'input', type: 'password', placeholder: 'sk-ant-...', autocomplete: 'off', spellcheck: false });
  const saveButton = h('button', { class: 'button', text: 'Save key' });
  const removeButton = h('button', { class: 'button', text: 'Remove key' });
  const keyRow = h('div', { class: 'setting-row' }, h('label', { text: 'API key' }), keyInput, saveButton, removeButton);
  const tool = aiTextTool();

  const paint = state => {
    statusLine.textContent = state.connected
      ? `Connected · ${state.model} · ${SOURCE_LABEL[state.source] || state.source}`
      : 'AI is not connected. Paste an API key below to connect it.';
    if (state.connected && state.verified === true) statusLine.textContent += ' · key works';
    if (state.connected && state.verified === false) statusLine.textContent += ` · key rejected: ${state.error || 'unknown error'}`;
    statusLine.classList.toggle('ai-connected', !!state.connected);
    removeButton.disabled = state.source !== 'settings';
    keyInput.disabled = state.source === 'environment';
    saveButton.disabled = state.source === 'environment';
    if (state.source === 'environment') {
      statusLine.textContent += ' · the key is set outside Settings and cannot be removed here.';
    }
    tool.show(!!state.connected);
  };

  const load = async () => {
    try {
      const state = await request('/ai/status');
      paint(state);
      if (state.connected) paint(await request('/ai/status?verify=1'));   // one tiny test request
    } catch { statusLine.textContent = 'AI status could not be loaded.'; }
  };

  saveButton.addEventListener('click', async () => {
    const key = keyInput.value.trim();
    if (!key) { notify('Paste an API key first.', 'error'); return; }
    saveButton.disabled = true;
    try {
      paint(await request('/ai/key', { method: 'PUT', body: { key } }));
      keyInput.value = '';
      try {
        const check = await request('/ai/check', { method: 'POST' });
        notify(`AI connected and tested (${check.model}).`, 'success');
      } catch (e) {
        notify(`Key saved, but the test request failed: ${e.message || 'unknown error'}`, 'error');
      }
      paint(await request('/ai/status?verify=1'));
    } catch (e) {
      notify(e.message || 'The key could not be saved.', 'error');
    } finally { saveButton.disabled = false; }
  });

  removeButton.addEventListener('click', async () => {
    try {
      paint(await request('/ai/key', { method: 'DELETE' }));
      notify('AI key removed.', 'success');
    } catch (e) { notify(e.message || 'The key could not be removed.', 'error'); }
  });

  holder.append(statusLine, keyRow, tool.holder);
  load();
  return holder;
}
