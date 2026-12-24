// AI section of the Settings window.
// Shows whether AI is connected and lets this computer save or remove the API key.
// The key is never read back from the server: the status endpoint only says whether one exists.
import { request } from './api.js';
import { h, notify } from './ui.js';

const SOURCE_LABEL = { environment: 'environment variable', settings: 'saved in Settings' };

export function aiSettingsUi() {
  const holder = h('div', { class: 'ai-settings' });
  const statusLine = h('div', { class: 'muted small-text' });
  const keyInput = h('input', { class: 'input', type: 'password', placeholder: 'sk-ant-...', autocomplete: 'off', spellcheck: false });
  const saveButton = h('button', { class: 'button', text: 'Save key' });
  const removeButton = h('button', { class: 'button', text: 'Remove key' });
  const keyRow = h('div', { class: 'setting-row' }, h('label', { text: 'API key' }), keyInput, saveButton, removeButton);

  const paint = state => {
    statusLine.textContent = state.connected
      ? `Connected · ${state.model} · ${SOURCE_LABEL[state.source] || state.source}`
      : 'AI is not connected. Paste an API key below to connect it.';
    statusLine.classList.toggle('ai-connected', !!state.connected);
    removeButton.disabled = state.source !== 'settings';
    keyInput.disabled = state.source === 'environment';
    saveButton.disabled = state.source === 'environment';
    if (state.source === 'environment') {
      statusLine.textContent += ' · the key is set outside Settings and cannot be removed here.';
    }
  };

  const load = async () => {
    try { paint(await request('/ai/status')); }
    catch { statusLine.textContent = 'AI status could not be loaded.'; }
  };

  saveButton.addEventListener('click', async () => {
    const key = keyInput.value.trim();
    if (!key) { notify('Paste an API key first.', 'error'); return; }
    saveButton.disabled = true;
    try {
      paint(await request('/ai/key', { method: 'PUT', body: { key } }));
      keyInput.value = '';
      notify('AI connected.', 'success');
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

  holder.append(statusLine, keyRow);
  load();
  return holder;
}
