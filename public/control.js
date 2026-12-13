'use strict';

const feedList = document.getElementById('feeds');
const headlineList = document.getElementById('headlines');
const separatorInput = document.getElementById('separator');
const presetsEl = document.getElementById('presets');
const filesEl = document.getElementById('files');
const networkNote = document.getElementById('network-note');
const networkLinks = document.getElementById('network-links');
const stylesEl = document.getElementById('styles');
const keyInput = document.getElementById('key-input');
const lockedCard = document.getElementById('locked');
const KEY_STORAGE = 'ticker-access-key';
const accessHeader = 'x-access-key';
let accessKey = sessionStorage.getItem(KEY_STORAGE) || '';
const maxItemsInput = document.getElementById('max-items');
const refreshInput = document.getElementById('refresh-seconds');
const previewEl = document.getElementById('preview');
const statusEl = document.getElementById('status');
const messageEl = document.getElementById('message');

const PRESETS = [
  { label: '•', value: ' • ' },
  { label: '|', value: ' | ' },
  { label: '///', value: ' /// ' },
  { label: '—', value: ' — ' },
  { label: '+', value: ' + ' },
  { label: '::', value: ' :: ' },
  { label: '★', value: ' ★ ' },
  { label: 'space', value: ' ' },
];

let liveItems = [];
let lastReports = [];
let selectedStyle = 'ticker';
let messageTimer = 0;

function api(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (accessKey) headers.set(accessHeader, accessKey);
  return fetch(url, { ...options, headers, cache: 'no-store' });
}

function lock(message) {
  accessKey = '';
  sessionStorage.removeItem(KEY_STORAGE);
  document.body.classList.add('locked');
  lockedCard.hidden = false;
  statusEl.textContent = 'Locked. Enter the access key.';
  keyInput.value = '';
  keyInput.focus();
  if (message) setMessage(message, true);
}

function unlockView() {
  document.body.classList.remove('locked');
  lockedCard.hidden = true;
}

async function unlock() {
  const value = keyInput.value.trim();
  if (!value) return;

  accessKey = value;
  try {
    const response = await api('/api/config');
    if (response.status === 401) {
      setMessage('Wrong key. Try again.', true);
      return;
    }
    sessionStorage.setItem(KEY_STORAGE, value);
    await start();
    setMessage('Unlocked.');
  } catch (error) {
    setMessage(`Cannot check the key: ${error.message}`, true);
  }
}

function makeRow(html) {
  const template = document.createElement('template');
  template.innerHTML = html.trim();
  return template.content.firstElementChild;
}

function feedRow(feed) {
  const block = makeRow(`
    <div class="feed-block">
      <div class="row feed">
        <input class="feed-name" placeholder="Name" spellcheck="false" />
        <input class="feed-url" placeholder="https://example.com/feed.xml" spellcheck="false" />
        <input class="feed-limit" type="number" min="1" max="50" title="Most items from this feed" />
        <button class="remove" type="button" aria-label="Remove feed">×</button>
      </div>
      <p class="feed-state" hidden></p>
    </div>
  `);

  const row = block.querySelector('.row');
  row.querySelector('.feed-name').value = feed.name || '';
  row.querySelector('.feed-url').value = feed.url || '';
  row.querySelector('.feed-limit').value = feed.limit || 5;
  row.querySelector('.remove').addEventListener('click', () => {
    block.remove();
    updatePreview();
  });
  row.querySelector('.feed-name').addEventListener('input', updatePreview);
  row.querySelector('.feed-url').addEventListener('input', () => renderFeedStates(lastReports));
  return block;
}

function feedStateText(report) {
  if (report.ok) return `Loaded · ${report.count} ${report.count === 1 ? 'item' : 'items'}`;

  const parts = ['Failed'];
  if (report.savedCount > 0) {
    parts.push(`showing ${report.savedCount} saved ${report.savedCount === 1 ? 'item' : 'items'}`);
  }
  if (report.error) parts.push(report.error);
  return parts.join(' · ');
}

function renderFeedStates(reports) {
  lastReports = Array.isArray(reports) ? reports : [];

  for (const block of feedList.querySelectorAll('.feed-block')) {
    const url = block.querySelector('.feed-url').value.trim();
    const report = lastReports.find((entry) => entry.url === url);
    const line = block.querySelector('.feed-state');

    if (!report) {
      line.hidden = true;
      line.textContent = '';
      line.className = 'feed-state';
      continue;
    }

    line.hidden = false;
    line.textContent = feedStateText(report);
    line.className = `feed-state ${report.ok ? 'ok' : report.savedCount > 0 ? 'warn' : 'bad'}`;
    line.title = report.savedAt ? `Saved list from ${new Date(report.savedAt).toLocaleString()}` : '';
  }
}

function headlineRow(text) {
  const row = makeRow(`
    <div class="row headline">
      <input class="headline-text" placeholder="Write a headline" />
      <button class="remove" type="button" aria-label="Remove headline">×</button>
    </div>
  `);

  row.querySelector('.headline-text').value = text || '';
  row.querySelector('.remove').addEventListener('click', () => {
    row.remove();
    updatePreview();
  });
  row.querySelector('.headline-text').addEventListener('input', updatePreview);
  return row;
}

function initStyles() {
  for (const button of stylesEl.querySelectorAll('button')) {
    button.addEventListener('click', () => {
      selectedStyle = button.dataset.style;
      updateStyleButtons();
    });
  }
  updateStyleButtons();
}

function updateStyleButtons() {
  for (const button of stylesEl.querySelectorAll('button')) {
    button.classList.toggle('active', button.dataset.style === selectedStyle);
  }
}

function renderPresets() {
  presetsEl.innerHTML = '';
  for (const preset of PRESETS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = preset.label;
    button.title = `Use “${preset.value}”`;
    button.dataset.value = preset.value;
    button.addEventListener('click', () => {
      separatorInput.value = preset.value;
      updatePresetState();
      updatePreview();
    });
    presetsEl.append(button);
  }
  updatePresetState();
}

function updatePresetState() {
  for (const button of presetsEl.querySelectorAll('button')) {
    button.classList.toggle('active', button.dataset.value === separatorInput.value);
  }
}

function updatePreview() {
  const separator = separatorInput.value;
  const manual = [...headlineList.querySelectorAll('.headline-text')]
    .map((input) => input.value.trim())
    .filter(Boolean);
  const manualTitles = new Set(manual.map((title) => title.toLowerCase()));
  const feedItems = liveItems.filter((item) => !manualTitles.has(item.title.toLowerCase()));
  const previewItems = manual.map((title) => ({ title })).concat(feedItems);
  const items = previewItems.slice(0, 6);

  previewEl.textContent = items.length
    ? items.map((item) => item.title).join(separator)
    : 'No headlines yet.';
  updatePresetState();
}

function renderFiles(paths) {
  const files = paths && Array.isArray(paths.files) ? paths.files : [];
  filesEl.innerHTML = '';

  for (const file of files) {
    const row = makeRow(`
      <div class="file-row">
        <div class="file-head">
          <span class="file-name"></span>
          <a class="ghost" target="_blank" rel="noreferrer">Open</a>
        </div>
        <code class="file-path"></code>
      </div>
    `);

    row.querySelector('.file-name').textContent = file.name;
    row.querySelector('.file-path').textContent = file.path;
    row.querySelector('a').href = file.url;
    filesEl.append(row);
  }

  if (!files.length) {
    filesEl.innerHTML = '<p class="hint">No files yet. They appear after the first refresh.</p>';
  }
}

function renderNetwork(config) {
  const port = Number(config.port) || 8080;
  const configured = Number(config.configuredPort) || port;

  networkNote.textContent = port === configured
    ? `The server uses port ${port}. Open one of these on the phone:`
    : `Port ${configured} was busy. The server uses port ${port}. Open one of these on the phone:`;

  networkLinks.innerHTML = '';
  for (const link of config.links || []) {
    const row = makeRow(`
      <div class="file-row">
        <div class="file-head">
          <span class="file-name"></span>
          <a class="ghost" target="_blank" rel="noreferrer">Open</a>
        </div>
        <code class="file-path"></code>
      </div>
    `);

    const local = link.includes('127.0.0.1');
    row.querySelector('.file-name').textContent = local ? 'This computer' : new URL(link).host;
    row.querySelector('.file-path').textContent = link;
    row.querySelector('a').href = link;
    networkLinks.append(row);
  }
}

function setStatus(state) {
  const count = Array.isArray(state.items) ? state.items.length : 0;
  const time = state.generatedAt ? new Date(state.generatedAt).toLocaleTimeString() : 'not yet';
  statusEl.textContent = state.error
    ? `${count} headlines · ${state.error}`
    : `${count} headlines · updated ${time}`;
}

function setMessage(text, isError) {
  messageEl.textContent = text;
  messageEl.classList.toggle('error', Boolean(isError));
  messageEl.classList.add('show');
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => messageEl.classList.remove('show'), 4000);
}

function collect() {
  const feeds = [...feedList.querySelectorAll('.feed')].map((row) => ({
    name: row.querySelector('.feed-name').value.trim(),
    url: row.querySelector('.feed-url').value.trim(),
    limit: Number(row.querySelector('.feed-limit').value) || 5,
  }));

  const manualHeadlines = [...headlineList.querySelectorAll('.headline-text')]
    .map((input) => input.value.trim())
    .filter(Boolean);

  return {
    feeds,
    manualHeadlines,
    style: selectedStyle,
    separator: separatorInput.value,
    maxItems: Number(maxItemsInput.value) || 12,
    refreshSeconds: Number(refreshInput.value) || 120,
  };
}

async function save() {
  const body = collect();

  const badIndex = body.feeds.findIndex((feed) => feed.url && !/^https?:\/\//i.test(feed.url));
  if (badIndex !== -1) {
    setMessage(`Feed ${badIndex + 1} needs a URL that starts with http:// or https://`, true);
    return;
  }

  setMessage('Saving…');
  try {
    const response = await api('/api/config', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (response.status === 401) {
      lock('Access key is wrong or missing.');
      return;
    }

    const data = await response.json();

    if (!response.ok) {
      setMessage(data.error || 'Save failed.', true);
      return;
    }

    liveItems = data.state.items || [];
    setStatus(data.state);
    renderFeedStates(data.state.feeds);
    renderFiles(data.state.paths);
    updatePreview();
    setMessage(`Saved. ${liveItems.length} headlines.`);
  } catch (error) {
    setMessage(`Save failed: ${error.message}`, true);
  }
}

async function refreshNow() {
  setMessage('Refreshing…');
  try {
    const response = await fetch('/api/refresh', { cache: 'no-store' });
    const state = await response.json();
    liveItems = state.items || [];
    setStatus(state);
    renderFeedStates(state.feeds);
    renderFiles(state.paths);
    updatePreview();
    setMessage(`Refreshed. ${liveItems.length} headlines.`);
  } catch (error) {
    setMessage(`Refresh failed: ${error.message}`, true);
  }
}

function fill(config) {
  feedList.innerHTML = '';
  headlineList.innerHTML = '';
  for (const feed of config.feeds || []) feedList.append(feedRow(feed));
  for (const headline of config.manualHeadlines || []) headlineList.append(headlineRow(headline));
  if (!feedList.children.length) feedList.append(feedRow({}));

  selectedStyle = config.style === 'list' ? 'list' : 'ticker';
  updateStyleButtons();
  separatorInput.value = typeof config.separator === 'string' ? config.separator : ' • ';
  maxItemsInput.value = config.maxItems || 12;
  refreshInput.value = config.refreshSeconds || 120;
  updatePresetState();
  updatePreview();
}

// The address needs no key, so the locked page can show it too.
async function loadAddress() {
  try {
    const response = await fetch('/api/address', { cache: 'no-store' });
    if (response.ok) renderNetwork(await response.json());
  } catch {
    networkNote.textContent = 'Cannot read the address from the server.';
  }
}

async function start() {
  renderPresets();
  initStyles();
  loadAddress();
  try {
    const [configResponse, stateResponse] = await Promise.all([
      api('/api/config'),
      fetch('/api/headlines', { cache: 'no-store' }),
    ]);

    if (configResponse.status === 401) {
      lock();
      return;
    }

    const config = await configResponse.json();
    const state = await stateResponse.json();
    liveItems = state.items || [];
    unlockView();
    fill(config);
    setStatus(state);
    renderFeedStates(state.feeds);
    renderFiles(state.paths);
  } catch (error) {
    setMessage(`Cannot read the settings: ${error.message}`, true);
  }
}

separatorInput.addEventListener('input', updatePreview);
document.getElementById('add-feed').addEventListener('click', () => {
  feedList.append(feedRow({}));
  renderFeedStates(lastReports);
});
document.getElementById('add-headline').addEventListener('click', () => {
  headlineList.append(headlineRow(''));
});
document.getElementById('save').addEventListener('click', save);
document.getElementById('refresh').addEventListener('click', refreshNow);
document.getElementById('unlock').addEventListener('click', unlock);
keyInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') unlock();
});
document.getElementById('open-folder').addEventListener('click', async () => {
  try {
    const response = await api('/api/open-folder', { method: 'POST' });
    if (response.status === 401) {
      lock('Access key is wrong or missing.');
      return;
    }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The server said no.');
    setMessage('Opened the folder.');
  } catch (error) {
    setMessage(`Could not open the folder: ${error.message}`, true);
  }
});

start();
