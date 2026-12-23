'use strict';

const feedList = document.getElementById('feeds');
const headlineList = document.getElementById('headlines');
const separatorInput = document.getElementById('separator');
const separatorImageInput = document.getElementById('separator-image');
const separatorImageRow = document.getElementById('separator-image-row');
const separatorImagePreview = document.getElementById('separator-image-preview');
const fontColorInput = document.getElementById('font-color');
const separatorColorInput = document.getElementById('separator-color');
const fontSizeInput = document.getElementById('font-size');
const separatorSizeInput = document.getElementById('separator-size');
const separatorGapInput = document.getElementById('separator-gap');
const transparentInput = document.getElementById('transparent-background');
const csvBomInput = document.getElementById('csv-bom');
const presetsEl = document.getElementById('presets');
const filesEl = document.getElementById('files');
const networkNote = document.getElementById('network-note');
const networkLinks = document.getElementById('network-links');
const stylesEl = document.getElementById('styles');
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
let separatorImage = '';
let messageTimer = 0;
// The page is dirty after an edit, and while this page saves or uploads.
let dirty = false;
let syncing = false;
// A change came while this page was reading the settings. Read them once more.
let syncPending = false;
// The settings the form shows now. A refresh that keeps them can leave the form alone.
let shownSettings = '';
// The time of this page's own save or upload, so its own event is ignored.
let ownChangeAt = 0;
let ownChangeTimer = 0;

const look = {
  fontColor: '#f4f6fb',
  separatorColor: '#ff4d4d',
  fontSize: 26,
  separatorSize: 26,
  separatorGap: 32,
  transparentBackground: false,
};

function clampSize(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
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

function showHeadlineImage(row) {
  const image = row.dataset.image || '';
  const preview = row.querySelector('.headline-image-preview');
  preview.hidden = !image;
  preview.querySelector('img').src = image;
  row.querySelector('.headline-image-button').textContent = image ? 'Change' : 'Image';
}

async function deleteSeparatorFile(image) {
  if (!image) return;
  try {
    const response = await fetch(`/api/separator-image?image=${encodeURIComponent(image)}`, {
      method: 'DELETE',
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      setMessage(data.error || 'Could not delete the image file.', true);
    }
  } catch (error) {
    setMessage(`Could not delete the image file: ${error.message}`, true);
  }
}

function clearHeadlineImage(row) {
  const image = row.dataset.image || '';
  row.dataset.image = '';
  showHeadlineImage(row);
  updatePreview();
  deleteSeparatorFile(image);
}

function headlineRow(entry) {
  const headline = typeof entry === 'string' ? { title: entry } : entry || {};
  const row = makeRow(`
    <div class="row headline">
      <input class="headline-text" placeholder="Write a headline" />
      <button class="headline-image-button" type="button" title="Image after this headline">Image</button>
      <button class="remove" type="button" aria-label="Remove headline">×</button>
      <div class="headline-image-preview" hidden>
        <img alt="" />
        <button class="clear-image" type="button">Remove image</button>
      </div>
      <input class="headline-image-input" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" hidden />
    </div>
  `);

  row.querySelector('.headline-text').value = headline.title || '';
  row.dataset.image = headline.image || '';
  showHeadlineImage(row);

  row.querySelector('.remove').addEventListener('click', () => {
    const image = row.dataset.image || '';
    row.remove();
    updatePreview();
    deleteSeparatorFile(image);
  });
  row.querySelector('.headline-text').addEventListener('input', updatePreview);
  row.querySelector('.headline-image-button').addEventListener('click', () => {
    row.querySelector('.headline-image-input').click();
  });
  row.querySelector('.headline-image-input').addEventListener('change', () => uploadHeadlineImage(row));
  row.querySelector('.clear-image').addEventListener('click', () => clearHeadlineImage(row));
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

function escapeHtml(text) {
  const node = document.createElement('div');
  node.textContent = String(text);
  return node.innerHTML;
}

function renderSeparatorImage(url) {
  separatorImage = typeof url === 'string' ? url : '';
  separatorImageRow.hidden = !separatorImage;
  separatorImagePreview.src = separatorImage;
}

function updatePreview() {
  const separator = separatorInput.value;
  const manual = [...headlineList.querySelectorAll('.row.headline')]
    .map((row) => ({
      title: row.querySelector('.headline-text').value.trim(),
      separatorImage: row.dataset.image || '',
    }))
    .filter((entry) => entry.title);
  const manualTitles = new Set(manual.map((entry) => entry.title.toLowerCase()));
  const feedItems = liveItems.filter((item) => !manualTitles.has(item.title.toLowerCase()));
  const items = manual.concat(feedItems).slice(0, 6);

  if (items.length === 0) {
    previewEl.textContent = 'No headlines yet.';
  } else {
    const titleSize = Math.min(look.fontSize, 20);
    const separatorSize = Math.min(look.separatorSize, 20);
    previewEl.style.fontSize = `${titleSize}px`;
    // The ticker puts the same gap on both sides of the separator.
    const gap = look.separatorGap;

    previewEl.innerHTML = items.map((item) => {
      const image = item.separatorImage || separatorImage;
      const divider = image
        ? `<img class="preview-sep" style="margin:0 ${gap}px" src="${escapeHtml(image).replace(/"/g, '&quot;')}" alt="" />`
        : `<span style="margin:0 ${gap}px;color:${look.separatorColor};font-size:${separatorSize}px">${escapeHtml(separator)}</span>`;
      return `<span style="color:${look.fontColor}">${escapeHtml(item.title)}</span>${divider}`;
    }).join('');
  }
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
  const port = Number(config.port) || 8789;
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

  const manualHeadlines = [...headlineList.querySelectorAll('.row.headline')]
    .map((row) => ({
      title: row.querySelector('.headline-text').value.trim(),
      image: row.dataset.image || '',
    }))
    .filter((entry) => entry.title);

  return {
    feeds,
    manualHeadlines,
    style: selectedStyle,
    separator: separatorInput.value,
    separatorImage,
    fontColor: look.fontColor,
    separatorColor: look.separatorColor,
    fontSize: look.fontSize,
    separatorSize: look.separatorSize,
    separatorGap: look.separatorGap,
    transparentBackground: look.transparentBackground,
    csvByteOrderMark: csvBomInput.checked,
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

  // The event for this save can come before the answer. Ignore it.
  ownChangeAt = Date.now();
  setMessage('Saving…');
  try {
    const response = await fetch('/api/config', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
    });

    const data = await response.json();

    if (!response.ok) {
      setMessage(data.error || 'Save failed.', true);
      return;
    }

    // Show the values as saved, without moving the caret in the fields.
    applySavedSettings(data.config);
    ownChangeAt = Date.now();
    liveItems = data.state.items || [];
    setStatus(data.state);
    renderFeedStates(data.state.feeds);
    renderFiles(data.state.paths);
    dirty = false;
    setMessage(`Saved. ${liveItems.length} headlines.`);
  } catch (error) {
    setMessage(`Save failed: ${error.message}`, true);
  }
}

async function uploadSeparatorImage() {
  const file = separatorImageInput.files && separatorImageInput.files[0];
  if (!file) return;

  ownChangeAt = Date.now();
  const image = await sendImage(file, '');
  separatorImageInput.value = '';
  if (!image) return;

  renderSeparatorImage(image);
  updatePreview();
  await rememberSavedSettings();
  setMessage('Separator image saved.');
}

// Send one image. No name is the shared separator. A name keeps the file apart.
// Returns the saved path, or '' when the upload fails.
async function sendImage(file, name) {
  if (file.size > 5 * 1024 * 1024) {
    setMessage('The image must be under 5 MB.', true);
    return '';
  }

  setMessage('Uploading the image…');
  try {
    const query = name ? `?name=${name}` : '';
    const response = await fetch(`/api/separator-image${query}`, {
      method: 'POST',
      headers: { 'content-type': file.type || 'application/octet-stream' },
      body: file,
    });
    const data = await response.json();

    if (!response.ok) {
      setMessage(data.error || 'The upload failed.', true);
      return '';
    }
    return data.separatorImage;
  } catch (error) {
    setMessage(`The upload failed: ${error.message}`, true);
    return '';
  }
}

async function uploadHeadlineImage(row) {
  const input = row.querySelector('.headline-image-input');
  const file = input.files && input.files[0];
  if (!file) return;

  ownChangeAt = Date.now();
  const image = await sendImage(file, `headline-${Date.now().toString(36)}`);
  input.value = '';
  if (!image) return;

  row.dataset.image = image;
  showHeadlineImage(row);
  updatePreview();
  ownChangeAt = Date.now();
  setMessage('Image added. Press Save to keep it.');
}

async function removeSeparatorImage() {
  ownChangeAt = Date.now();
  setMessage('Removing the image…');
  try {
    const response = await fetch('/api/separator-image', { method: 'DELETE' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The server said no.');
    renderSeparatorImage('');
    updatePreview();
    await rememberSavedSettings();
    setMessage('Separator image removed.');
  } catch (error) {
    setMessage(`Could not remove the image: ${error.message}`, true);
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

function lookFromConfig(config) {
  return {
    fontColor: /^#[0-9a-f]{6}$/i.test(config.fontColor || '') ? config.fontColor : '#f4f6fb',
    separatorColor: /^#[0-9a-f]{6}$/i.test(config.separatorColor || '') ? config.separatorColor : '#ff4d4d',
    fontSize: Number(config.fontSize) > 0 ? Number(config.fontSize) : 26,
    separatorSize: Number(config.separatorSize) > 0 ? Number(config.separatorSize) : 26,
    separatorGap: clampSize(config.separatorGap, 0, 200, 32),
    transparentBackground: config.transparentBackground === true,
  };
}

function showLookInputs() {
  fontColorInput.value = look.fontColor;
  separatorColorInput.value = look.separatorColor;
  fontSizeInput.value = look.fontSize;
  separatorSizeInput.value = look.separatorSize;
  separatorGapInput.value = look.separatorGap;
  transparentInput.checked = look.transparentBackground;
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
  renderSeparatorImage(config.separatorImage);

  Object.assign(look, lookFromConfig(config));
  showLookInputs();

  maxItemsInput.value = config.maxItems || 12;
  refreshInput.value = config.refreshSeconds || 120;
  csvBomInput.checked = config.csvByteOrderMark === true;
  updatePresetState();
  updatePreview();
  shownSettings = settingsSignature(config);
  dirty = false;
}

// Put a saved value in a field. When the caret is in it, the caret stays put.
function setSavedValue(input, value) {
  const next = String(value);
  if (input.value === next) return;

  let caret = null;
  if (document.activeElement === input) {
    try {
      caret = input.selectionStart;
    } catch {
      caret = null;
    }
  }

  input.value = next;
  if (caret === null) return;

  try {
    const at = Math.min(caret, next.length);
    input.setSelectionRange(at, at);
  } catch {
    // A number field has no caret to place.
  }
}

// Show the values the server saved, without rebuilding the form.
// Clamped and trimmed values go in, so the page shows what was saved.
function applySavedSettings(config) {
  const feeds = Array.isArray(config.feeds) ? config.feeds : [];
  const feedRows = [...feedList.querySelectorAll('.row.feed')].filter(
    (row) => row.querySelector('.feed-name').value.trim() || row.querySelector('.feed-url').value.trim(),
  );
  feedRows.forEach((row, index) => {
    const feed = feeds[index];
    if (!feed) return;
    setSavedValue(row.querySelector('.feed-name'), feed.name || '');
    setSavedValue(row.querySelector('.feed-url'), feed.url || '');
    setSavedValue(row.querySelector('.feed-limit'), feed.limit || 5);
  });

  const headlines = Array.isArray(config.manualHeadlines) ? config.manualHeadlines : [];
  const headlineRows = [...headlineList.querySelectorAll('.row.headline')].filter(
    (row) => row.querySelector('.headline-text').value.trim(),
  );
  headlineRows.forEach((row, index) => {
    const entry = headlines[index];
    if (!entry) return;
    const headline = typeof entry === 'string' ? { title: entry } : entry;
    setSavedValue(row.querySelector('.headline-text'), headline.title || '');
    row.dataset.image = headline.image || '';
    showHeadlineImage(row);
  });

  selectedStyle = config.style === 'list' ? 'list' : 'ticker';
  updateStyleButtons();
  setSavedValue(separatorInput, typeof config.separator === 'string' ? config.separator : ' • ');
  renderSeparatorImage(config.separatorImage);

  Object.assign(look, lookFromConfig(config));
  showLookInputs();
  setSavedValue(maxItemsInput, config.maxItems || 12);
  setSavedValue(refreshInput, config.refreshSeconds || 120);
  csvBomInput.checked = config.csvByteOrderMark === true;

  updatePresetState();
  updatePreview();
  shownSettings = settingsSignature(config);
}

async function loadAddress() {
  try {
    const response = await fetch('/api/address', { cache: 'no-store' });
    if (response.ok) renderNetwork(await response.json());
  } catch {
    networkNote.textContent = 'Cannot read the address from the server.';
  }
}

// The settings the form shows, as one string. Only these fields show on the page.
// Empty feeds and empty headlines are dropped, as the server does.
function settingsSignature(config) {
  const text = (value) => (typeof value === 'string' ? value : '');
  const number = (value) => Number(value) || 0;
  const feed = (entry) => {
    const source = entry || {};
    return [text(source.name).trim(), text(source.url).trim(), number(source.limit)];
  };
  const headline = (entry) => {
    const source = typeof entry === 'string' ? { title: entry } : entry || {};
    return [text(source.title).replace(/\s+/g, ' ').trim(), text(source.image)];
  };

  return JSON.stringify([
    (config.feeds || []).map(feed).filter(([name, url]) => name || url),
    (config.manualHeadlines || []).map(headline).filter(([title]) => title),
    text(config.style),
    text(config.separator),
    text(config.separatorImage),
    text(config.fontColor),
    text(config.separatorColor),
    number(config.fontSize),
    number(config.separatorSize),
    number(config.separatorGap),
    config.transparentBackground === true,
    config.csvByteOrderMark === true,
    number(config.maxItems),
    number(config.refreshSeconds),
  ]);
}

// An image saves the settings at once, so the page is clean again.
// Edits of other fields still count as unsaved.
async function rememberSavedSettings() {
  ownChangeAt = Date.now();
  try {
    const response = await fetch('/api/config', { cache: 'no-store' });
    if (!response.ok) return;
    const config = await response.json();
    shownSettings = settingsSignature(config);
    dirty = settingsSignature(collect()) !== shownSettings;
  } catch {
    // The save still happened. The next event compares again.
  }
}

async function syncSettings() {
  if (syncing) {
    syncPending = true;
    return;
  }
  // This page just saved or uploaded. Check again after that event has passed,
  // so a save from another page in that window is not lost.
  const wait = 2000 - (Date.now() - ownChangeAt);
  if (wait > 0) {
    clearTimeout(ownChangeTimer);
    ownChangeTimer = setTimeout(syncSettings, wait);
    return;
  }

  syncing = true;
  try {
    const [configResponse, stateResponse] = await Promise.all([
      fetch('/api/config', { cache: 'no-store' }),
      fetch('/api/headlines', { cache: 'no-store' }),
    ]);
    if (!configResponse.ok || !stateResponse.ok) return;

    const config = await configResponse.json();
    const state = await stateResponse.json();
    liveItems = state.items || [];

    // A plain refresh keeps the settings, so the form stays as it is.
    const changed = settingsSignature(config) !== shownSettings;
    // Never refill over typing. A field that only has the caret is safe.
    if (changed && (dirty || settingsSignature(collect()) !== shownSettings)) {
      setMessage('Another page saved new settings. Reload this page to see them.');
      return;
    }
    if (changed) fill(config);

    setStatus(state);
    renderFeedStates(state.feeds);
    renderFiles(state.paths);
  } catch {
    // Keep the old values. The next change tries again.
  } finally {
    syncing = false;
    // A change arrived during this read, so read once more.
    if (syncPending) {
      syncPending = false;
      syncSettings();
    }
  }
}

async function start() {
  renderPresets();
  initStyles();
  loadAddress();
  try {
    const [configResponse, stateResponse] = await Promise.all([
      fetch('/api/config', { cache: 'no-store' }),
      fetch('/api/headlines', { cache: 'no-store' }),
    ]);

    const config = await configResponse.json();
    const state = await stateResponse.json();
    liveItems = state.items || [];
    fill(config);
    setStatus(state);
    renderFeedStates(state.feeds);
    renderFiles(state.paths);
  } catch (error) {
    setMessage(`Cannot read the settings: ${error.message}`, true);
  }
}

separatorInput.addEventListener('input', updatePreview);
separatorImageInput.addEventListener('change', uploadSeparatorImage);
fontColorInput.addEventListener('input', () => {
  look.fontColor = fontColorInput.value;
  updatePreview();
});
separatorColorInput.addEventListener('input', () => {
  look.separatorColor = separatorColorInput.value;
  updatePreview();
});
fontSizeInput.addEventListener('input', () => {
  look.fontSize = clampSize(fontSizeInput.value, 10, 120, 26);
  updatePreview();
});
separatorSizeInput.addEventListener('input', () => {
  look.separatorSize = clampSize(separatorSizeInput.value, 8, 120, 26);
  updatePreview();
});
separatorGapInput.addEventListener('input', () => {
  look.separatorGap = clampSize(separatorGapInput.value, 0, 200, 32);
  updatePreview();
});
transparentInput.addEventListener('change', () => {
  look.transparentBackground = transparentInput.checked;
});
document.getElementById('remove-separator-image').addEventListener('click', removeSeparatorImage);
document.getElementById('add-feed').addEventListener('click', () => {
  feedList.append(feedRow({}));
  renderFeedStates(lastReports);
});
document.getElementById('add-headline').addEventListener('click', () => {
  headlineList.append(headlineRow(''));
});
document.getElementById('save').addEventListener('click', save);
document.getElementById('refresh').addEventListener('click', refreshNow);
document.getElementById('open-folder').addEventListener('click', async () => {
  try {
    const response = await fetch('/api/open-folder', { method: 'POST' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The server said no.');
    setMessage('Opened the folder.');
  } catch (error) {
    setMessage(`Could not open the folder: ${error.message}`, true);
  }
});

// The server says when the list or the settings change on any page.
document.addEventListener('input', () => {
  dirty = true;
});
document.addEventListener('change', () => {
  dirty = true;
});

const events = new EventSource('/api/events');
events.addEventListener('message', syncSettings);

start();
