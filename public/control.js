'use strict';

const feedList = document.getElementById('feeds');
const headlineList = document.getElementById('headlines');
const customHeadlineList = document.getElementById('custom-headlines');
const breakingList = document.getElementById('breaking-headlines');
const breakingEnabledInput = document.getElementById('breaking-enabled');
const symbolList = document.getElementById('symbols');
const locationList = document.getElementById('locations');
const marketsEnabledInput = document.getElementById('markets-enabled');
const marketsProviderInput = document.getElementById('markets-provider');
const marketsKeyField = document.getElementById('markets-key-field');
const marketsKeyInput = document.getElementById('markets-api-key');
const marketsKeyStatus = document.getElementById('markets-key-status');
const marketsClearKeyField = document.getElementById('markets-clear-key-field');
const marketsClearKeyInput = document.getElementById('markets-clear-key');
const marketsProviderHint = document.getElementById('markets-provider-hint');
const marketsCustomFields = document.getElementById('markets-custom-fields');
const marketsCustomUrlInput = document.getElementById('markets-custom-url');
const marketsCustomFormatInput = document.getElementById('markets-custom-format');
const marketsStateEl = document.getElementById('markets-state');
const weatherEnabledInput = document.getElementById('weather-enabled');
const weatherProviderInput = document.getElementById('weather-provider');
const weatherProviderHint = document.getElementById('weather-provider-hint');
const weatherModeField = document.getElementById('weather-mode-field');
const weatherModeInput = document.getElementById('weather-mode');
const weatherDaysField = document.getElementById('weather-days-field');
const weatherDaysInput = document.getElementById('weather-days');
const weatherUnitsField = document.getElementById('weather-units-field');
const weatherUnitsInput = document.getElementById('weather-units');
const weatherKeyField = document.getElementById('weather-key-field');
const weatherKeyInput = document.getElementById('weather-api-key');
const weatherKeyStatus = document.getElementById('weather-key-status');
const weatherClearKeyField = document.getElementById('weather-clear-key-field');
const weatherClearKeyInput = document.getElementById('weather-clear-key');
const weatherCustomFields = document.getElementById('weather-custom-fields');
const weatherCustomUrlInput = document.getElementById('weather-custom-url');
const weatherCustomFormatInput = document.getElementById('weather-custom-format');
const weatherStateEl = document.getElementById('weather-state');
const separatorInput = document.getElementById('separator');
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
const autoUpdateInput = document.getElementById('auto-update');
const currentVersionEl = document.getElementById('current-version');
const updateStateEl = document.getElementById('update-state');
const updateErrorEl = document.getElementById('update-error');
const checkUpdateButton = document.getElementById('check-update');
const installUpdateButton = document.getElementById('install-update');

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
let marketsKeySaved = false;
let weatherKeySaved = false;
let selectedStyle = 'ticker';
function separatorField(inputId, configKey, label) {
  const input = document.getElementById(inputId);
  return {
    input,
    row: document.getElementById(`${inputId}-row`),
    preview: document.getElementById(`${inputId}-preview`),
    remove: document.getElementById(`remove-${inputId}`),
    configKey,
    value: '',
    saved: `${label} separator image saved.`,
    removed: `${label} separator image removed.`,
  };
}
const separatorImageFields = {
  '': separatorField('separator-image', 'separatorImage', 'Shared'),
  breaking: separatorField('breaking-separator-image', 'breakingSeparatorImage', 'Breaking news'),
  manual: separatorField('manual-separator-image', 'manualSeparatorImage', 'Local headline'),
  markets: separatorField('markets-separator-image', 'marketsSeparatorImage', 'Stock market'),
  weather: separatorField('weather-separator-image', 'weatherSeparatorImage', 'Weather'),
};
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

function showStateLine(line, report) {
  if (!report) {
    line.hidden = true;
    line.textContent = '';
    line.className = 'feed-state';
    line.title = '';
    return;
  }

  line.hidden = false;
  line.textContent = feedStateText(report);
  line.className = `feed-state ${report.ok ? 'ok' : report.savedCount > 0 ? 'warn' : 'bad'}`;
  line.title = report.savedAt ? `Saved list from ${new Date(report.savedAt).toLocaleString()}` : '';
}

function renderFeedStates(reports) {
  lastReports = Array.isArray(reports) ? reports : [];

  for (const block of feedList.querySelectorAll('.feed-block')) {
    const url = block.querySelector('.feed-url').value.trim();
    showStateLine(block.querySelector('.feed-state'), lastReports.find((entry) => entry.url === url));
  }
}

function renderSourceStates(reports) {
  const list = Array.isArray(reports) ? reports : [];
  showStateLine(marketsStateEl, list.find((entry) => entry.key === 'markets'));
  showStateLine(weatherStateEl, list.find((entry) => entry.key === 'weather'));
}

function headlineRow(entry) {
  const headline = typeof entry === 'string' ? { title: entry } : entry || {};
  const row = makeRow(`
    <div class="row headline">
      <input class="headline-text" placeholder="Write a headline" />
      <button class="remove" type="button" aria-label="Remove headline">×</button>
    </div>
  `);

  row.querySelector('.headline-text').value = headline.title || '';

  row.querySelector('.remove').addEventListener('click', () => {
    row.remove();
    updatePreview();
  });
  row.querySelector('.headline-text').addEventListener('input', updatePreview);
  return row;
}

// The text of each headline row in a list, in page order. All headlines are uppercase.
function headlineRows(list) {
  return [...list.querySelectorAll('.row.headline')]
    .map((row) => row.querySelector('.headline-text').value.trim().toUpperCase())
    .filter(Boolean);
}

function newHeadlineId() {
  return `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function setCustomHeadlineImage(row, url) {
  const image = typeof url === 'string' ? url : '';
  row.dataset.image = image;
  row.querySelector('.sep-image-row').hidden = !image;
  row.querySelector('.sep-image-preview').src = image;
}

// One row in the OTHERS list: a show switch, the text and its own image.
function customHeadlineRow(entry) {
  const source = entry && typeof entry === 'object' ? entry : {};
  const row = makeRow(`
    <div class="custom-headline">
      <div class="row headline custom">
        <label class="switch small-switch">
          <input class="headline-enabled" type="checkbox" aria-label="Show this headline" checked />
          <span class="switch-track" aria-hidden="true"></span>
        </label>
        <input class="headline-text" placeholder="Write a headline" />
        <button class="remove" type="button" aria-label="Remove headline">×</button>
      </div>
      <label class="field custom-image-field">
        <span>Separator image for this headline (PNG, JPEG, GIF, WebP, SVG · up to 5 MB)</span>
        <input class="headline-image" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" />
      </label>
      <div class="sep-image-row" hidden>
        <img class="sep-image-preview" alt="Headline separator image" />
        <button class="ghost remove-headline-image" type="button">Remove image</button>
      </div>
    </div>
  `);

  row.dataset.id = typeof source.id === 'string' && /^[a-z0-9-]{1,40}$/.test(source.id)
    ? source.id
    : newHeadlineId();
  row.querySelector('.headline-text').value = source.title || '';
  row.querySelector('.headline-enabled').checked = source.enabled !== false;
  setCustomHeadlineImage(row, source.image || '');

  row.querySelector('.remove').addEventListener('click', () => {
    row.remove();
    updatePreview();
  });
  row.querySelector('.headline-text').addEventListener('input', updatePreview);
  row.querySelector('.headline-enabled').addEventListener('change', updatePreview);
  row.querySelector('.headline-image').addEventListener('change', () => uploadHeadlineImage(row));
  row.querySelector('.remove-headline-image').addEventListener('click', () => removeHeadlineImage(row));
  return row;
}

// The rows in the OTHERS list, in page order.
function customHeadlineEntries() {
  return [...customHeadlineList.querySelectorAll('.custom-headline')].map((row) => ({
    id: row.dataset.id,
    title: row.querySelector('.headline-text').value.trim().toUpperCase(),
    image: row.dataset.image || '',
    enabled: row.querySelector('.headline-enabled').checked,
  }));
}

async function uploadHeadlineImage(row) {
  const input = row.querySelector('.headline-image');
  const file = input.files && input.files[0];
  if (!file) return;

  if (file.size > 5 * 1024 * 1024) {
    setMessage('The image must be under 5 MB.', true);
    input.value = '';
    return;
  }

  ownChangeAt = Date.now();
  setMessage('Uploading the image…');
  try {
    const response = await fetch(`/api/headline-image?id=${encodeURIComponent(row.dataset.id)}`, {
      method: 'POST',
      headers: { 'content-type': file.type || 'application/octet-stream' },
      body: file,
    });
    const data = await response.json();
    input.value = '';
    if (!response.ok) {
      setMessage(data.error || 'The upload failed.', true);
      return;
    }
    setCustomHeadlineImage(row, data.image);
    updatePreview();
    await rememberSavedSettings();
    setMessage('Headline separator image saved.');
  } catch (error) {
    input.value = '';
    setMessage(`The upload failed: ${error.message}`, true);
  }
}

async function removeHeadlineImage(row) {
  ownChangeAt = Date.now();
  setMessage('Removing the image…');
  try {
    const response = await fetch(`/api/headline-image?id=${encodeURIComponent(row.dataset.id)}`, { method: 'DELETE' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The server said no.');
    setCustomHeadlineImage(row, '');
    updatePreview();
    await rememberSavedSettings();
    setMessage('Headline separator image removed.');
  } catch (error) {
    setMessage(`Could not remove the image: ${error.message}`, true);
  }
}

function symbolRow(entry) {
  const symbol = entry || {};
  const row = makeRow(`
    <div class="row symbol">
      <input class="symbol-name" placeholder="Label (optional)" spellcheck="false" />
      <input class="symbol-code" placeholder="^GSPC" spellcheck="false" />
      <button class="remove" type="button" aria-label="Remove symbol">×</button>
    </div>
  `);

  row.querySelector('.symbol-name').value = symbol.name || '';
  row.querySelector('.symbol-code').value = symbol.symbol || '';
  row.querySelector('.remove').addEventListener('click', () => row.remove());
  return row;
}

function locationRow(entry) {
  const location = typeof entry === 'string' ? { query: entry } : entry || {};
  const row = makeRow(`
    <div class="row location">
      <input class="location-name" placeholder="Label (optional)" spellcheck="false" />
      <input class="location-query" placeholder="London or 51.51,-0.13" spellcheck="false" />
      <button class="remove" type="button" aria-label="Remove location">×</button>
    </div>
  `);

  row.querySelector('.location-name').value = location.name || '';
  row.querySelector('.location-query').value = location.query || '';
  row.querySelector('.remove').addEventListener('click', () => row.remove());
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

function setSeparatorImage(field, url) {
  field.value = typeof url === 'string' ? url : '';
  field.row.hidden = !field.value;
  field.preview.src = field.value;
}

function renderSeparatorImages(config) {
  for (const field of Object.values(separatorImageFields)) {
    setSeparatorImage(field, config[field.configKey]);
  }
}

function separatorImageFor(item) {
  if (item.image) return item.image;
  const field = item.group ? separatorImageFields[item.group] : null;
  if (field && field.value) return field.value;
  // Breaking headlines use the built-in badge when no image is set.
  if (item.group === 'breaking') return '/brand/breaking.svg';
  return separatorImageFields[''].value;
}

function updateMarketFields() {
  const custom = marketsProviderInput.value === 'custom';
  marketsCustomFields.hidden = !custom;
  marketsKeyField.hidden = !custom;
  marketsProviderHint.textContent = custom
    ? 'Use the URL template and headline format below. The server sends the API key for you.'
    : 'Yahoo Finance is free and needs no key. Its quote service is unofficial and can change.';
  marketsClearKeyField.hidden = !marketsKeySaved;
  marketsKeyStatus.textContent = marketsKeySaved
    ? 'A key is saved. Type a new key to replace it, or leave the field empty.'
    : 'No key saved.';
}

function updateWeatherFields() {
  const provider = weatherProviderInput.value;
  const custom = provider === 'custom';
  weatherCustomFields.hidden = !custom;
  weatherModeField.hidden = custom;
  weatherUnitsField.hidden = custom;
  weatherDaysField.hidden = custom || weatherModeInput.value !== 'forecast';
  weatherKeyField.hidden = !(provider === 'weatherapi' || custom);
  weatherClearKeyField.hidden = !weatherKeySaved;
  weatherKeyStatus.textContent = weatherKeySaved
    ? 'A key is saved. Type a new key to replace it, or leave the field empty.'
    : 'No key saved.';

  if (provider === 'weatherapi') {
    weatherProviderHint.textContent = 'WeatherAPI.com needs a free API key. Realtime uses current conditions. Forecast adds up to 3 days on the free plan.';
  } else if (provider === 'open-meteo') {
    weatherProviderHint.textContent = 'Open-Meteo needs no key. Data from Open-Meteo.com (CC BY 4.0).';
  } else {
    weatherProviderHint.textContent = 'Use the URL template and headline format below. The server sends the API key for you.';
  }
}

  function updatePreview() {
    const separator = separatorInput.value;
    const breakingEnabled = breakingEnabledInput.checked;
    const breaking = breakingEnabled
      ? headlineRows(breakingList).map((title) => ({ title, group: 'breaking' }))
      : [];
    const manual = breakingEnabled
      ? []
      : headlineRows(headlineList).map((title) => ({ title, group: 'manual' }));
    const custom = breakingEnabled
      ? []
      : customHeadlineEntries()
        .filter((entry) => entry.title && entry.enabled)
        .map((entry) => ({ title: entry.title, group: 'custom', image: entry.image }));
    const manualTitles = new Set(breaking.concat(manual, custom).map((entry) => entry.title.toLowerCase()));
    const feedItems = breakingEnabled
      ? []
      : liveItems.filter((item) => !manualTitles.has(item.title.toLowerCase()));
    const items = breaking.concat(manual, custom, feedItems).slice(0, 6);

  if (items.length === 0) {
    previewEl.textContent = 'No headlines yet.';
  } else {
    const titleSize = Math.min(look.fontSize, 20);
    const separatorSize = Math.min(look.separatorSize, 20);
    previewEl.style.fontSize = `${titleSize}px`;
    // The ticker puts the same gap on both sides of the separator.
    const gap = look.separatorGap;

    previewEl.innerHTML = items.map((item) => {
      const image = separatorImageFor(item);
      const divider = image
        ? `<img class="preview-sep" style="margin:0 ${gap}px" src="${escapeHtml(image).replace(/"/g, '&quot;')}" alt="" />`
        : `<span style="margin:0 ${gap}px;color:${look.separatorColor};font-size:${separatorSize}px">${escapeHtml(separator)}</span>`;
      const title = item.group === 'breaking'
        ? `<span class="breaking-title">${escapeHtml(item.title)}</span>`
        : `<span style="color:${look.fontColor}">${escapeHtml(item.title)}</span>`;
      return `${divider}${title}`;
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

  const breakingHeadlines = headlineRows(breakingList).map((title) => ({ title }));
  const manualHeadlines = headlineRows(headlineList).map((title) => ({ title }));
  const customHeadlines = customHeadlineEntries().filter((entry) => entry.title);

  const separatorImages = {};
  for (const field of Object.values(separatorImageFields)) separatorImages[field.configKey] = field.value;

  return {
    feeds,
    breakingEnabled: breakingEnabledInput.checked,
    breakingHeadlines,
    manualHeadlines,
    customHeadlines,
    style: selectedStyle,
    separator: separatorInput.value,
    ...separatorImages,
    fontColor: look.fontColor,
    separatorColor: look.separatorColor,
    fontSize: look.fontSize,
    separatorSize: look.separatorSize,
    separatorGap: look.separatorGap,
    transparentBackground: look.transparentBackground,
    csvByteOrderMark: csvBomInput.checked,
    maxItems: Number(maxItemsInput.value) || 100,
    refreshSeconds: Number(refreshInput.value) || 300,
    autoUpdate: autoUpdateInput.checked,
    markets: {
      enabled: marketsEnabledInput.checked,
      provider: marketsProviderInput.value,
      symbols: [...symbolList.querySelectorAll('.row.symbol')]
        .map((row) => ({
          name: row.querySelector('.symbol-name').value.trim(),
          symbol: row.querySelector('.symbol-code').value.trim(),
        }))
        .filter((entry) => entry.symbol),
      apiKey: marketsKeyInput.value.trim(),
      clearApiKey: marketsClearKeyInput.checked,
      customUrl: marketsCustomUrlInput.value.trim(),
      customFormat: marketsCustomFormatInput.value,
    },
    weather: {
      enabled: weatherEnabledInput.checked,
      provider: weatherProviderInput.value,
      mode: weatherModeInput.value,
      forecastDays: clampSize(weatherDaysInput.value, 1, 3, 1),
      units: weatherUnitsInput.value,
      locations: [...locationList.querySelectorAll('.row.location')]
        .map((row) => ({
          name: row.querySelector('.location-name').value.trim(),
          query: row.querySelector('.location-query').value.trim(),
        }))
        .filter((entry) => entry.query),
      apiKey: weatherKeyInput.value.trim(),
      clearApiKey: weatherClearKeyInput.checked,
      customUrl: weatherCustomUrlInput.value.trim(),
      customFormat: weatherCustomFormatInput.value,
    },
  };
}

async function save() {
  const body = collect();

  const badIndex = body.feeds.findIndex((feed) => feed.url && !/^https?:\/\//i.test(feed.url));
  if (badIndex !== -1) {
    setMessage(`Feed ${badIndex + 1} needs a URL that starts with http:// or https://`, true);
    return;
  }
  if (body.markets.provider === 'custom' && body.markets.customUrl && !/^https?:\/\//i.test(body.markets.customUrl)) {
    setMessage('The stock market custom URL must start with http:// or https://', true);
    return;
  }
  if (body.weather.provider === 'custom' && body.weather.customUrl && !/^https?:\/\//i.test(body.weather.customUrl)) {
    setMessage('The weather custom URL must start with http:// or https://', true);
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
    renderSourceStates(data.state.sources);
    renderFiles(data.state.paths);
    updatePreview();
    dirty = false;
    setMessage(`Saved. ${liveItems.length} headlines.`);
  } catch (error) {
    setMessage(`Save failed: ${error.message}`, true);
  }
}

async function uploadSeparatorImage(kind) {
  const field = separatorImageFields[kind];
  if (!field) return;
  const file = field.input.files && field.input.files[0];
  if (!file) return;

  ownChangeAt = Date.now();
  const image = await sendImage(file, kind);
  field.input.value = '';
  if (!image) return;

  setSeparatorImage(field, image);
  updatePreview();
  await rememberSavedSettings();
  setMessage(field.saved);
}

// Send one image. No kind is the shared separator. A kind is one separator group.
// Returns the saved path, or '' when the upload fails.
async function sendImage(file, kind) {
  if (file.size > 5 * 1024 * 1024) {
    setMessage('The image must be under 5 MB.', true);
    return '';
  }

  setMessage('Uploading the image…');
  try {
    const query = kind ? `?kind=${encodeURIComponent(kind)}` : '';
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
    return data[separatorImageFields[kind].configKey];
  } catch (error) {
    setMessage(`The upload failed: ${error.message}`, true);
    return '';
  }
}

async function removeSeparatorImage(kind) {
  const field = separatorImageFields[kind];
  if (!field) return;
  ownChangeAt = Date.now();
  setMessage('Removing the image…');
  try {
    const query = kind ? `?kind=${encodeURIComponent(kind)}` : '';
    const response = await fetch(`/api/separator-image${query}`, { method: 'DELETE' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The server said no.');
    setSeparatorImage(field, '');
    updatePreview();
    await rememberSavedSettings();
    setMessage(field.removed);
  } catch (error) {
    setMessage(`Could not remove the image: ${error.message}`, true);
  }
}

async function restartTicker() {
  const button = document.getElementById('restart');
  button.disabled = true;
  setMessage('Restarting the ticker server…');
  let oldBootId = '';
  try {
    const response = await fetch('/api/restart', { method: 'POST', cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The server said no.');
    oldBootId = data.bootId || '';
  } catch (error) {
    button.disabled = false;
    setMessage(`Could not restart the ticker server: ${error.message}`, true);
    return;
  }

  // Wait for a new server process. The old one answers with the same boot id.
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 1000 : 500));
    try {
      const response = await fetch('/api/address', { cache: 'no-store' });
      if (!response.ok) continue;
      const info = await response.json();
      if (oldBootId && info.bootId && info.bootId !== oldBootId) {
        button.disabled = false;
        setMessage('Broadcast Ticker server restarted.');
        return;
      }
    } catch {
      // The server is down between the two processes.
    }
  }

  button.disabled = false;
  setMessage('The ticker server did not start again. Check out/server.log.', true);
}

function renderUpdate(info) {
  if (!info) return;
  if (info.currentVersion) currentVersionEl.textContent = `v${info.currentVersion}`;
  updateErrorEl.hidden = !info.error;
  updateErrorEl.textContent = info.error || '';
  installUpdateButton.hidden = !(info.available && !info.updating);

  if (info.error) {
    updateStateEl.textContent = 'Cannot check for a new version.';
  } else if (info.updating) {
    updateStateEl.textContent = `Installing v${info.latestVersion || ''}…`;
  } else if (info.available) {
    updateStateEl.textContent = `New version v${info.latestVersion} is available.`;
  } else {
    updateStateEl.textContent = 'The ticker has the newest version.';
  }
}

async function checkForUpdate(force) {
  checkUpdateButton.disabled = true;
  if (force) updateStateEl.textContent = 'Checking…';
  try {
    const response = await fetch(`/api/update${force ? '?force=1' : ''}`, { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The server said no.');
    renderUpdate(data);
    if (force) {
      const text = data.error
        ? data.error
        : data.available
          ? `New version v${data.latestVersion} is available.`
          : `The ticker is up to date (v${data.currentVersion}).`;
      setMessage(text, Boolean(data.error));
    }
  } catch (error) {
    updateStateEl.textContent = 'Cannot check for a new version.';
    updateErrorEl.hidden = false;
    updateErrorEl.textContent = error.message;
    if (force) setMessage(`Cannot check for a new version: ${error.message}`, true);
  } finally {
    checkUpdateButton.disabled = false;
  }
}

async function installUpdate() {
  checkUpdateButton.disabled = true;
  installUpdateButton.disabled = true;
  setMessage('Downloading the update…');

  let result;
  try {
    const response = await fetch('/api/update/install', { method: 'POST', cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The server said no.');
    result = data;
  } catch (error) {
    checkUpdateButton.disabled = false;
    installUpdateButton.disabled = false;
    setMessage(`Could not update the ticker: ${error.message}`, true);
    return;
  }

  updateStateEl.textContent = `Installed v${result.version}. Restarting…`;
  setMessage('Installed the update. Restarting the ticker server…');

  // Wait for the new server process. The old one answers with the same boot id.
  const oldBootId = result.bootId || '';
  for (let attempt = 0; attempt < 60; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 1000 : 500));
    try {
      const response = await fetch('/api/address', { cache: 'no-store' });
      if (!response.ok) continue;
      const info = await response.json();
      if (oldBootId && info.bootId && info.bootId !== oldBootId) {
        // Load the control page from the new server.
        try {
          sessionStorage.setItem('tickerUpdateMessage', `Updated to v${result.version}.`);
        } catch {
          // Session storage can be off.
        }
        location.reload();
        return;
      }
    } catch {
      // The server is down between the two processes.
    }
  }

  checkUpdateButton.disabled = false;
  installUpdateButton.disabled = false;
  setMessage('The ticker server did not start again after the update. Check out/server.log.', true);
}

async function refreshNow() {
  setMessage('Refreshing…');
  try {
    const response = await fetch('/api/refresh', { cache: 'no-store' });
    const state = await response.json();
    liveItems = state.items || [];
    setStatus(state);
    renderFeedStates(state.feeds);
    renderSourceStates(state.sources);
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
  customHeadlineList.innerHTML = '';
  breakingList.innerHTML = '';
  breakingEnabledInput.checked = config.breakingEnabled !== false;
  for (const feed of config.feeds || []) feedList.append(feedRow(feed));
  for (const headline of config.breakingHeadlines || []) breakingList.append(headlineRow(headline));
  for (const headline of config.manualHeadlines || []) headlineList.append(headlineRow(headline));
  for (const headline of config.customHeadlines || []) customHeadlineList.append(customHeadlineRow(headline));
  if (!feedList.children.length) feedList.append(feedRow({}));

  selectedStyle = config.style === 'list' ? 'list' : 'ticker';
  updateStyleButtons();
  separatorInput.value = typeof config.separator === 'string' ? config.separator : ' • ';
  renderSeparatorImages(config);

  Object.assign(look, lookFromConfig(config));
  showLookInputs();

  const markets = config.markets || {};
  marketsEnabledInput.checked = markets.enabled === true;
  marketsProviderInput.value = markets.provider === 'custom' ? 'custom' : 'yahoo';
  marketsKeyInput.value = '';
  marketsClearKeyInput.checked = false;
  marketsKeySaved = markets.apiKeySet === true;
  marketsCustomUrlInput.value = markets.customUrl || '';
  marketsCustomFormatInput.value = markets.customFormat || '';
  symbolList.innerHTML = '';
  for (const symbol of markets.symbols || []) symbolList.append(symbolRow(symbol));
  if (!symbolList.children.length) symbolList.append(symbolRow({}));

  const weather = config.weather || {};
  weatherEnabledInput.checked = weather.enabled === true;
  weatherProviderInput.value = ['weatherapi', 'open-meteo', 'custom'].includes(weather.provider) ? weather.provider : 'weatherapi';
  weatherModeInput.value = weather.mode === 'forecast' ? 'forecast' : 'realtime';
  weatherDaysInput.value = clampSize(weather.forecastDays, 1, 3, 1);
  weatherUnitsInput.value = weather.units === 'imperial' ? 'imperial' : 'metric';
  weatherKeyInput.value = '';
  weatherClearKeyInput.checked = false;
  weatherKeySaved = weather.apiKeySet === true;
  weatherCustomUrlInput.value = weather.customUrl || '';
  weatherCustomFormatInput.value = weather.customFormat || '';
  locationList.innerHTML = '';
  for (const location of weather.locations || []) locationList.append(locationRow(location));
  if (!locationList.children.length) locationList.append(locationRow({}));
  updateMarketFields();
  updateWeatherFields();

  maxItemsInput.value = config.maxItems || 100;
  refreshInput.value = config.refreshSeconds || 300;
  autoUpdateInput.checked = config.autoUpdate !== false;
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

  // Put saved headline text in the rows that still have text, without a rebuild.
  const showSavedHeadlines = (list, entries) => {
    const rows = [...list.querySelectorAll('.row.headline')].filter(
      (row) => row.querySelector('.headline-text').value.trim(),
    );
    rows.forEach((row, index) => {
      const entry = entries[index];
      if (!entry) return;
      const headline = typeof entry === 'string' ? { title: entry } : entry;
      setSavedValue(row.querySelector('.headline-text'), headline.title || '');
    });
  };
  showSavedHeadlines(headlineList, Array.isArray(config.manualHeadlines) ? config.manualHeadlines : []);
  showSavedHeadlines(breakingList, Array.isArray(config.breakingHeadlines) ? config.breakingHeadlines : []);
  const savedCustom = Array.isArray(config.customHeadlines) ? config.customHeadlines : [];
  [...customHeadlineList.querySelectorAll('.custom-headline')].forEach((row) => {
    const entry = savedCustom.find((item) => item.id === row.dataset.id);
    if (!entry) return;
    if (row.querySelector('.headline-text').value.trim()) {
      setSavedValue(row.querySelector('.headline-text'), entry.title || '');
    }
    if (typeof entry.id === 'string' && /^[a-z0-9-]{1,40}$/.test(entry.id)) row.dataset.id = entry.id;
    row.querySelector('.headline-enabled').checked = entry.enabled !== false;
    setCustomHeadlineImage(row, entry.image || '');
  });
  breakingEnabledInput.checked = config.breakingEnabled !== false;

  selectedStyle = config.style === 'list' ? 'list' : 'ticker';
  updateStyleButtons();
  setSavedValue(separatorInput, typeof config.separator === 'string' ? config.separator : ' • ');
  renderSeparatorImages(config);

  Object.assign(look, lookFromConfig(config));
  showLookInputs();

  const markets = config.markets || {};
  const symbolEntries = Array.isArray(markets.symbols) ? markets.symbols : [];
  const symbolRows = [...symbolList.querySelectorAll('.row.symbol')].filter(
    (row) => row.querySelector('.symbol-name').value.trim() || row.querySelector('.symbol-code').value.trim(),
  );
  symbolRows.forEach((row, index) => {
    const entry = symbolEntries[index];
    if (!entry) return;
    setSavedValue(row.querySelector('.symbol-name'), entry.name || '');
    setSavedValue(row.querySelector('.symbol-code'), entry.symbol || '');
  });
  marketsEnabledInput.checked = markets.enabled === true;
  marketsProviderInput.value = markets.provider === 'custom' ? 'custom' : 'yahoo';
  setSavedValue(marketsCustomUrlInput, markets.customUrl || '');
  setSavedValue(marketsCustomFormatInput, markets.customFormat || '');
  marketsKeyInput.value = '';
  marketsClearKeyInput.checked = false;
  marketsKeySaved = markets.apiKeySet === true;

  const weather = config.weather || {};
  const locationEntries = Array.isArray(weather.locations) ? weather.locations : [];
  const locationRows = [...locationList.querySelectorAll('.row.location')].filter(
    (row) => row.querySelector('.location-name').value.trim() || row.querySelector('.location-query').value.trim(),
  );
  locationRows.forEach((row, index) => {
    const entry = locationEntries[index];
    if (!entry) return;
    setSavedValue(row.querySelector('.location-name'), entry.name || '');
    setSavedValue(row.querySelector('.location-query'), entry.query || '');
  });
  weatherEnabledInput.checked = weather.enabled === true;
  weatherProviderInput.value = ['weatherapi', 'open-meteo', 'custom'].includes(weather.provider) ? weather.provider : 'weatherapi';
  weatherModeInput.value = weather.mode === 'forecast' ? 'forecast' : 'realtime';
  setSavedValue(weatherDaysInput, clampSize(weather.forecastDays, 1, 3, 1));
  weatherUnitsInput.value = weather.units === 'imperial' ? 'imperial' : 'metric';
  setSavedValue(weatherCustomUrlInput, weather.customUrl || '');
  setSavedValue(weatherCustomFormatInput, weather.customFormat || '');
  weatherKeyInput.value = '';
  weatherClearKeyInput.checked = false;
  weatherKeySaved = weather.apiKeySet === true;
  updateMarketFields();
  updateWeatherFields();

  setSavedValue(maxItemsInput, config.maxItems || 100);
  setSavedValue(refreshInput, config.refreshSeconds || 300);
  autoUpdateInput.checked = config.autoUpdate !== false;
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
    return [text(source.title).replace(/\s+/g, ' ').trim()];
  };
  const customHeadline = (entry) => {
    const source = entry && typeof entry === 'object' ? entry : {};
    return [
      text(source.id),
      text(source.title).replace(/\s+/g, ' ').trim(),
      text(source.image),
      source.enabled !== false,
    ];
  };
  const symbol = (entry) => {
    const source = typeof entry === 'string' ? { symbol: entry } : entry || {};
    return [text(source.name).trim(), text(source.symbol).trim()];
  };
  const location = (entry) => {
    const source = typeof entry === 'string' ? { query: entry } : entry || {};
    return [text(source.name).trim(), text(source.query).trim()];
  };
  const markets = config.markets || {};
  const weather = config.weather || {};
  const marketsKeySet = markets.clearApiKey !== true && (
    markets.apiKeySet === true ||
    (markets.apiKeySet === undefined && marketsKeySaved) ||
    text(markets.apiKey).trim() !== ''
  );
  const weatherKeySet = weather.clearApiKey !== true && (
    weather.apiKeySet === true ||
    (weather.apiKeySet === undefined && weatherKeySaved) ||
    text(weather.apiKey).trim() !== ''
  );

  const separatorImages = Object.values(separatorImageFields).map((field) => text(config[field.configKey]));

  return JSON.stringify([
    (config.feeds || []).map(feed).filter(([name, url]) => name || url),
    config.breakingEnabled !== false,
    (config.breakingHeadlines || []).map(headline).filter(([title]) => title),
    (config.manualHeadlines || []).map(headline).filter(([title]) => title),
    (config.customHeadlines || []).map(customHeadline).filter(([id, title]) => title),
    text(config.style),
    text(config.separator),
    ...separatorImages,
    text(config.fontColor),
    text(config.separatorColor),
    number(config.fontSize),
    number(config.separatorSize),
    number(config.separatorGap),
    config.transparentBackground === true,
    config.csvByteOrderMark === true,
    number(config.maxItems),
    number(config.refreshSeconds),
    config.autoUpdate !== false,
    markets.enabled === true,
    text(markets.provider) || 'yahoo',
    (markets.symbols || []).map(symbol).filter(([name, code]) => code),
    text(markets.customUrl).trim(),
    text(markets.customFormat),
    marketsKeySet,
    weather.enabled === true,
    text(weather.provider) || 'weatherapi',
    weather.mode === 'forecast' ? 'forecast' : 'realtime',
    number(weather.forecastDays) || 1,
    text(weather.units) === 'imperial' ? 'imperial' : 'metric',
    (weather.locations || []).map(location).filter(([name, query]) => query),
    text(weather.customUrl).trim(),
    text(weather.customFormat),
    weatherKeySet,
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
    renderSourceStates(state.sources);
    renderFiles(state.paths);
    updatePreview();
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
    const saved = sessionStorage.getItem('tickerUpdateMessage');
    if (saved) {
      sessionStorage.removeItem('tickerUpdateMessage');
      setMessage(saved);
    }
  } catch {
    // Session storage can be off.
  }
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
    renderSourceStates(state.sources);
    renderFiles(state.paths);
  } catch (error) {
    setMessage(`Cannot read the settings: ${error.message}`, true);
  }
  checkForUpdate(false);
}

separatorInput.addEventListener('input', updatePreview);
for (const [kind, field] of Object.entries(separatorImageFields)) {
  field.input.addEventListener('change', () => uploadSeparatorImage(kind));
  field.remove.addEventListener('click', () => removeSeparatorImage(kind));
}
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
  look.separatorSize = clampSize(fontSizeInput.value, 8, 120, 26);
  updatePreview();
});
separatorGapInput.addEventListener('input', () => {
  look.separatorGap = clampSize(separatorGapInput.value, 0, 200, 32);
  updatePreview();
});
transparentInput.addEventListener('change', () => {
  look.transparentBackground = transparentInput.checked;
});
document.getElementById('add-feed').addEventListener('click', () => {
  feedList.append(feedRow({}));
  renderFeedStates(lastReports);
});
document.getElementById('add-breaking').addEventListener('click', () => {
  breakingList.append(headlineRow(''));
});
breakingEnabledInput.addEventListener('change', updatePreview);
document.getElementById('add-headline').addEventListener('click', () => {
  headlineList.append(headlineRow(''));
});
document.getElementById('add-custom-headline').addEventListener('click', () => {
  customHeadlineList.append(customHeadlineRow({}));
});
document.getElementById('add-symbol').addEventListener('click', () => symbolList.append(symbolRow({})));
document.getElementById('add-location').addEventListener('click', () => locationList.append(locationRow({})));
marketsProviderInput.addEventListener('change', updateMarketFields);
weatherProviderInput.addEventListener('change', updateWeatherFields);
weatherModeInput.addEventListener('change', updateWeatherFields);
document.getElementById('save').addEventListener('click', save);
document.getElementById('refresh').addEventListener('click', refreshNow);
document.getElementById('restart').addEventListener('click', restartTicker);
checkUpdateButton.addEventListener('click', () => checkForUpdate(true));
installUpdateButton.addEventListener('click', installUpdate);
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
