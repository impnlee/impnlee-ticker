'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const os = require('node:os');
const { collectHeadlines } = require('./lib/headlines');
const { collectMarkets } = require('./lib/markets');
const { collectWeather } = require('./lib/weather');
const { checkForUpdate, installUpdate, RELEASES_PAGE } = require('./lib/update');
const { runSupervisor, RESTART_EXIT_CODE, SETTINGS_EXIT_CODE } = require('./lib/supervisor');
const VERSION = require('./package.json').version;

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const CONFIG_PATH = path.join(ROOT, 'config.json');
// The shipped default. A fresh clone has no config.json, so it starts from this.
const EXAMPLE_CONFIG_PATH = path.join(ROOT, 'config.example.json');
const LOG_PATH = path.join(ROOT, 'out', 'server.log');
const LOG_MAX_BYTES = 5 * 1024 * 1024;
// Keep an update check for 5 minutes, and check for updates every 6 hours.
const UPDATE_CHECK_CACHE_MS = 5 * 60 * 1000;
const AUTO_UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const AUTO_UPDATE_START_DELAY_MS = 60 * 1000;

// Add one line to out/server.log. Above 5 MB, keep the old file as server.log.old.
function appendLog(line) {
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    const size = fs.statSync(LOG_PATH, { throwIfNoEntry: false })?.size || 0;
    if (size > LOG_MAX_BYTES) {
      fs.rmSync(LOG_PATH + '.old', { force: true });
      fs.renameSync(LOG_PATH, LOG_PATH + '.old');
    }
    fs.appendFileSync(LOG_PATH, line + '\n');
  } catch {
    // A log problem must not stop the ticker.
  }
}

// The autostart launcher sets TICKER_LOG, so the same lines also go to the file.
if (process.env.TICKER_LOG) {
  for (const method of ['log', 'error']) {
    const print = console[method].bind(console);
    console[method] = (...args) => {
      print(...args);
      appendLog(args.join(' '));
    };
  }
}

// With no TICKER_WORKER, this process is the monitor. It starts the server as a
// child process and starts it again if it crashes or stops answering.
if (!process.env.TICKER_WORKER) {
  runSupervisor(__filename);
  return;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

// The image types the control page can upload as a separator.
const SEPARATOR_IMAGE_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
};
const SEPARATOR_IMAGE_DIR = path.join(PUBLIC_DIR, 'separator');
const SEPARATOR_FILE_NAME = /^[a-z0-9-]+\.(png|jpe?g|gif|webp|svg)$/i;
// The config field and file prefix for each separator image upload.
const SEPARATOR_IMAGE_KINDS = {
  '': { key: 'separatorImage', prefix: 'sep' },
  breaking: { key: 'breakingSeparatorImage', prefix: 'breaking-sep' },
  manual: { key: 'manualSeparatorImage', prefix: 'manual-sep' },
  markets: { key: 'marketsSeparatorImage', prefix: 'markets-sep' },
  weather: { key: 'weatherSeparatorImage', prefix: 'weather-sep' },
};
const SEPARATOR_IMAGE_KEYS = Object.values(SEPARATOR_IMAGE_KINDS).map((entry) => entry.key);
// A custom headline has its own image. The id keeps its file name apart from the others.
const CUSTOM_HEADLINE_ID = /^[a-z0-9-]{1,40}$/;
const CUSTOM_HEADLINE_PREFIX = 'custom-headline-';

let state = { items: [], generatedAt: null, error: null, separator: ' • ', feedReports: [], sourceReports: [] };
// The port and address the server really got. They differ from config.json after a fallback.
let activePort = 0;
let boundAddress = '';
let refreshing = null;
let hasRefreshed = false;
let lastRefresh = 0;
// The ticker pages that listen on /api/events.
const listeners = new Set();
// A new value on each start. The control page uses it to see that a restart worked.
const BOOT_ID = `${Date.now().toString(36)}-${process.pid}`;

// Write one line to a page. A closed page leaves the list here and then.
function writeEvent(response, line) {
  if (response.writableEnded || response.destroyed) {
    listeners.delete(response);
    return;
  }
  try {
    response.write(line);
  } catch {
    listeners.delete(response);
  }
}

// Tell every open page to fetch the new list.
function notifyClients() {
  for (const response of listeners) writeEvent(response, 'data: update\n\n');
}

// A comment line keeps idle connections open through proxies.
setInterval(() => {
  for (const response of listeners) writeEvent(response, ': ping\n\n');
}, 25000).unref();

function loadConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
}

// The one list of output files. The writer, the /out links and the control page use it.
const OUTPUT_FILES = [
  { key: 'text', file: 'ticker.txt', label: 'Ticker text (vMix, CasparCG)' },
  { key: 'json', file: 'ticker.json', label: 'Ticker list (vMix JSON source)' },
  { key: 'csv', file: 'ticker.csv', label: 'Ticker table (vMix CSV source)' },
  { key: 'cache', file: 'cache.json', label: 'Saved list (cache)' },
];

function outputDir(config) {
  const name = config && typeof config.outputDir === 'string' && config.outputDir ? config.outputDir : 'out';
  return path.join(ROOT, name);
}

function outputPaths(config) {
  const dir = outputDir(config);
  fs.mkdirSync(dir, { recursive: true });
  const paths = { dir };
  for (const entry of OUTPUT_FILES) paths[entry.key] = path.join(dir, entry.file);
  return paths;
}

function writeOutputs(config) {
  const separator = typeof config.separator === 'string' ? config.separator : ' • ';
  const files = outputPaths(config);
  const titles = state.items.map((item) => item.title);

  fs.writeFileSync(files.text, titles.length ? `${titles.join(separator)}\n` : '', 'utf8');
  fs.writeFileSync(files.json, `${JSON.stringify(state.items, null, 2)}\n`, 'utf8');
  // Some tools read the BOM as part of the first title, so it is off by default.
  const bom = config.csvByteOrderMark === true ? '\ufeff' : '';
  fs.writeFileSync(files.csv, `${bom}${toCsv(state.items)}`, 'utf8');
}

function csvField(value) {
  const text = String(value === null || value === undefined ? '' : value);
  const needsQuotes = text.includes('"') || text.includes(',') || text.includes('\r') || text.includes('\n');
  return needsQuotes ? `"${text.replace(/"/g, '""')}"` : text;
}

// A plain table for vMix and spreadsheets: one row per headline.
function toCsv(items) {
  const rows = [['title', 'source', 'link', 'published']];
  for (const item of items) rows.push([item.title, item.source, item.link, item.published]);
  return `${rows.map((row) => row.map(csvField).join(',')).join('\r\n')}\r\n`;
}

// The saved list on disk. It keeps the ticker alive across a restart with no network.
function loadCache(config) {
  try {
    const parsed = JSON.parse(fs.readFileSync(outputPaths(config).cache, 'utf8'));
    if (!parsed || !Array.isArray(parsed.items)) return null;
    const items = parsed.items
      .filter((item) => item && typeof item.title === 'string' && item.title)
      .map((item) => ({ ...item, title: item.title.toUpperCase() }));
    const feeds = Array.isArray(parsed.feeds)
      ? parsed.feeds.filter((feed) => feed && feed.url && Array.isArray(feed.items))
      : [];
    const sources = Array.isArray(parsed.sources)
      ? parsed.sources.filter((source) => source && source.key && Array.isArray(source.items))
      : [];
    if (items.length === 0 && feeds.length === 0 && sources.length === 0) return null;
    return { items, feeds, sources, generatedAt: parsed.generatedAt || null };
  } catch {
    return null;
  }
}

function writeCache(config, feeds, sources) {
  const file = outputPaths(config).cache;
  const body = { generatedAt: state.generatedAt, items: state.items, feeds, sources };
  fs.writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
}

function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

// A separator image is a saved file under /separator, or a full http(s) URL.
function cleanImagePath(value) {
  const text = typeof value === 'string' ? value.trim().slice(0, 500) : '';
  if (/^https?:\/\//i.test(text)) return text;
  return separatorFileName(text) ? text : '';
}

// The file name inside a /separator path, or '' when the path is not one of ours.
function separatorFileName(value) {
  const text = String(value || '').split('?')[0];
  if (!text.startsWith('/separator/')) return '';
  const name = path.basename(text);
  return SEPARATOR_FILE_NAME.test(name) ? name : '';
}

// Every saved image that the settings still point to.
function usedSeparatorFiles(config) {
  const used = new Set();
  for (const key of SEPARATOR_IMAGE_KEYS) {
    const name = separatorFileName(config && config[key]);
    if (name) used.add(name);
  }
  const custom = Array.isArray(config && config.customHeadlines) ? config.customHeadlines : [];
  for (const entry of custom) {
    const name = separatorFileName(entry && entry.image);
    if (name) used.add(name);
  }
  return used;
}

// Remove every image in public/separator that no setting points to.
function deleteUnusedSeparatorFiles(config) {
  if (!fs.existsSync(SEPARATOR_IMAGE_DIR)) return 0;
  const used = usedSeparatorFiles(config);
  let removed = 0;

  for (const name of fs.readdirSync(SEPARATOR_IMAGE_DIR)) {
    if (used.has(name)) continue;
    fs.rmSync(path.join(SEPARATOR_IMAGE_DIR, name), { force: true });
    removed += 1;
  }

  if (removed > 0) console.log(`[ticker] removed ${removed} unused separator image${removed === 1 ? '' : 's'}`);
  return removed;
}

// Only a full #rrggbb color is kept. Anything else gets the default.
function cleanColor(value, fallback) {
  const text = typeof value === 'string' ? value.trim() : '';
  return /^#[0-9a-f]{6}$/i.test(text) ? text.toLowerCase() : fallback;
}

const MARKET_PROVIDERS = new Set(['yahoo', 'custom']);
const WEATHER_PROVIDERS = new Set(['weatherapi', 'open-meteo', 'custom']);

// A typed key replaces the saved key. A blank field keeps it, unless clear is set.
function cleanApiKey(typed, saved, clear) {
  if (clear === true) return '';
  const text = typeof typed === 'string' ? typed.trim().slice(0, 300) : '';
  if (text) return text;
  return typeof saved === 'string' ? saved : '';
}

// Keep a key out of URL and format templates that a page can read.
function hideKeyInText(text, key) {
  if (!text || !key) return text;
  return String(text).split(String(key)).join('{key}');
}

// The key and custom fields shared by the stock market and weather sources.
function cleanCustomSource(source, saved, label) {
  const apiKey = cleanApiKey(source.apiKey, saved.apiKey, source.clearApiKey === true);
  const customUrl = typeof source.customUrl === 'string' ? source.customUrl.trim().slice(0, 500) : '';
  if (customUrl && !/^https?:\/\//i.test(customUrl)) {
    throw new Error(`${label} custom URL must start with http:// or https://.`);
  }
  return {
    apiKey,
    customUrl: hideKeyInText(customUrl, apiKey),
    customFormat: hideKeyInText(
      typeof source.customFormat === 'string' ? source.customFormat.slice(0, 200) : '',
      apiKey,
    ),
  };
}

function normaliseMarkets(input, current) {
  const source = input && typeof input === 'object' ? input : {};
  const saved = current && typeof current === 'object' ? current : {};
  const provider = MARKET_PROVIDERS.has(source.provider) ? source.provider : 'yahoo';
  const symbols = [];

  for (const entry of Array.isArray(source.symbols) ? source.symbols : []) {
    const item = typeof entry === 'string' ? { symbol: entry } : entry || {};
    const symbol = String(item.symbol || '').trim().slice(0, 40);
    const name = String(item.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!symbol) continue;
    symbols.push({ symbol, name });
  }

  const { apiKey, customUrl, customFormat } = cleanCustomSource(source, saved, 'Stock market');

  return {
    enabled: source.enabled === true,
    provider,
    symbols: symbols.slice(0, 20),
    apiKey,
    customUrl,
    customFormat,
  };
}

function normaliseWeather(input, current) {
  const source = input && typeof input === 'object' ? input : {};
  const saved = current && typeof current === 'object' ? current : {};
  const provider = WEATHER_PROVIDERS.has(source.provider) ? source.provider : 'weatherapi';
  const locations = [];

  for (const entry of Array.isArray(source.locations) ? source.locations : []) {
    const item = typeof entry === 'string' ? { query: entry } : entry || {};
    const query = String(item.query || '').trim().slice(0, 80);
    const name = String(item.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!query) continue;
    locations.push({ name, query });
  }

  const { apiKey, customUrl, customFormat } = cleanCustomSource(source, saved, 'Weather');

  return {
    enabled: source.enabled === true,
    provider,
    mode: source.mode === 'forecast' ? 'forecast' : 'realtime',
    forecastDays: clampInt(source.forecastDays, 1, 3, 1),
    units: source.units === 'imperial' ? 'imperial' : 'metric',
    apiKey,
    locations: locations.slice(0, 20),
    customUrl,
    customFormat,
  };
}

// Check the settings from the control page, then keep only the fields we know.
function normaliseConfig(input, current) {
  if (!input || typeof input !== 'object') throw new Error('The settings are empty.');

  const feeds = Array.isArray(input.feeds) ? input.feeds : [];
  const cleanFeeds = [];

  feeds.forEach((feed, index) => {
    const url = String((feed && feed.url) || '').trim();
    const name = String((feed && feed.name) || '').trim();
    if (!url && !name) return;
    if (!/^https?:\/\//i.test(url)) {
      throw new Error(`Feed ${index + 1} needs a URL that starts with http:// or https://`);
    }
    cleanFeeds.push({ name, url, limit: clampInt(feed.limit, 1, 50, 5) });
  });

  // A headline is text. Old configs can hold a plain string or an old { title, image } entry.
  // Every headline is stored in uppercase.
  const cleanHeadlines = (entries) => (Array.isArray(entries) ? entries : [])
    .map((entry) => {
      const source = typeof entry === 'string' ? { title: entry } : entry || {};
      const title = String(source.title || '').replace(/\s+/g, ' ').trim().toUpperCase();
      return { title };
    })
    .filter((entry) => entry.title);
  const manualHeadlines = cleanHeadlines(input.manualHeadlines);
  // Breaking news headlines have the same shape.
  const breakingHeadlines = cleanHeadlines(input.breakingHeadlines);
  // The second manual list: each headline has its own image and a show switch.
  const customHeadlines = (Array.isArray(input.customHeadlines) ? input.customHeadlines : [])
    .map((entry) => {
      const source = entry && typeof entry === 'object' ? entry : {};
      const title = String(source.title || '').replace(/\s+/g, ' ').trim().toUpperCase();
      const id = typeof source.id === 'string' && CUSTOM_HEADLINE_ID.test(source.id)
        ? source.id
        : `h${Math.random().toString(36).slice(2, 10)}`;
      return {
        id,
        title,
        image: typeof source.image === 'string' ? cleanImagePath(source.image) : '',
        enabled: source.enabled !== false,
      };
    })
    .filter((entry) => entry.title);

  const separatorImages = {};
  for (const key of SEPARATOR_IMAGE_KEYS) {
    separatorImages[key] = typeof input[key] === 'string'
      ? cleanImagePath(input[key])
      : current[key] || '';
  }

  return {
    port: current.port,
    host: current.host || '127.0.0.1',
    style: input.style === 'list' ? 'list' : 'ticker',
    separator: typeof input.separator === 'string' ? input.separator.slice(0, 12) : ' • ',
    ...separatorImages,
    fontColor: cleanColor(input.fontColor, '#f4f6fb'),
    separatorColor: cleanColor(input.separatorColor, '#ff4d4d'),
    fontSize: clampInt(input.fontSize, 10, 120, 26),
    separatorSize: clampInt(input.separatorSize, 8, 120, 26),
    separatorGap: clampInt(input.separatorGap, 0, 200, 32),
    transparentBackground: input.transparentBackground === true,
    csvByteOrderMark: input.csvByteOrderMark === true,
    maxItems: clampInt(input.maxItems, 1, 100, 100),
    refreshSeconds: clampInt(input.refreshSeconds, 15, 3600, 300),
    // On unless the setting is false. Older configs have no field yet.
    autoUpdate: input.autoUpdate !== false,
    manualSource: current.manualSource || 'Studio',
    // On unless the setting is false. Older configs have no field yet.
    breakingEnabled: input.breakingEnabled !== false,
    breakingHeadlines,
    manualHeadlines,
    customHeadlines,
    feeds: cleanFeeds,
    markets: normaliseMarkets(input.markets, current.markets),
    weather: normaliseWeather(input.weather, current.weather),
    outputDir: current.outputDir || 'out',
  };
}

function saveConfig(config) {
  fs.writeFileSync(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
}

// The uploaded image comes as raw bytes, so it cannot use readBody().
function readRawBody(request, limitBytes = 5 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        reject(new Error('The image is too large. Use one under 5 MB.'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function readBody(request, limitBytes = 200000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        reject(new Error('The settings are too large.'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

async function refresh() {
  if (refreshing) return refreshing;

  refreshing = (async () => {
    let config;
    try {
      config = loadConfig();
    } catch (error) {
      state.error = `config.json is not valid: ${error.message}`;
      console.error(`[ticker] ${state.error}`);
      notifyClients();
      return state;
    }

    try {
      const separator = typeof config.separator === 'string' ? config.separator : ' • ';
      const limit = Number(config.maxItems) > 0 ? Number(config.maxItems) : 100;
      const cached = loadCache(config);
      const savedFeeds = (cached && cached.feeds) || [];
      const savedSources = (cached && cached.sources) || [];
      const breakingEnabled = config.breakingEnabled === true;
      const [{ breaking, manual, custom, feeds }, marketResult, weatherResult] = await Promise.all([
        collectHeadlines(config),
        collectMarkets(config.markets),
        collectWeather(config.weather),
      ]);

      const seen = new Set();
      const items = [];
      const reports = [];
      const cacheFeeds = [];
      const sourceReports = [];
      const cacheSources = [];

      // Every headline is shown in uppercase, from every source.
      const add = (list) => {
        for (const item of list) {
          const title = String(item.title || '').toUpperCase();
          if (!title) continue;
          const key = title.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          items.push({ ...item, title });
        }
      };

      // Add one market or weather source. On a failed fetch, use its saved items.
      const addSource = (result, key, name) => {
        if (!result.enabled) return;
        const saved = savedSources.find((entry) => entry.key === key) || null;
        const fresh = result.items.length > 0;
        const fallback = !fresh && Boolean(saved && Array.isArray(saved.items) && saved.items.length > 0);
        const withGroup = (list) => list.map((item) => ({ ...item, group: key }));
        const freshItems = withGroup(result.items);
        const savedItems = fallback ? withGroup(saved.items) : [];
        add(fresh ? freshItems : fallback ? savedItems : []);

        if (fresh) {
          cacheSources.push({ key, items: freshItems, generatedAt: new Date().toISOString() });
        } else if (fallback) {
          cacheSources.push({ key, items: savedItems, generatedAt: saved.generatedAt || null });
        }

        sourceReports.push({
          key,
          name,
          ok: fresh && result.errors.length === 0,
          count: fresh ? result.items.length : 0,
          savedCount: fallback ? saved.items.length : 0,
          savedAt: fallback ? saved.generatedAt || null : null,
          error: result.errors.length > 0
            ? result.errors.join('; ')
            : fresh ? null : 'No items.',
        });
      };

      add(breaking);

      if (breakingEnabled === false) {
        add(manual);
        add(custom);

        addSource(weatherResult, 'weather', 'Weather');
        addSource(marketResult, 'markets', 'Stock market');

        for (const feed of feeds) {
          // A feed that fails gives the list it gave before, if there is one.
          const saved = savedFeeds.find((entry) => entry.url === feed.url) ||
            (cached && savedFeeds.length === 0
              ? { items: cached.items.filter((item) => item.source === feed.name), generatedAt: cached.generatedAt }
              : null);

          const fresh = feed.ok && feed.count > 0;
          const fallback = !fresh && Boolean(saved && saved.items.length > 0);
          add(fresh ? feed.items : fallback ? saved.items : []);

          if (fresh) {
            cacheFeeds.push({ url: feed.url, name: feed.name, items: feed.items, generatedAt: new Date().toISOString() });
          } else if (fallback) {
            cacheFeeds.push({ url: feed.url, name: feed.name, items: saved.items, generatedAt: saved.generatedAt || null });
          }

          reports.push({
            url: feed.url,
            name: feed.name,
            ok: fresh,
            count: fresh ? feed.count : 0,
            savedCount: fallback ? saved.items.length : 0,
            savedAt: fallback ? saved.generatedAt || null : null,
            error: fresh ? null : feed.ok ? 'Feed returned no items.' : feed.error,
          });
        }
      }

      const failedFeeds = reports.filter((report) => !report.ok).length;
      const failedSources = sourceReports.filter((report) => !report.ok).length;
      const failedTotal = failedFeeds + failedSources;
      const sourceTotal = feeds.length + sourceReports.length;
      const savedTotal = reports.reduce((sum, report) => sum + report.savedCount, 0) +
        sourceReports.reduce((sum, report) => sum + report.savedCount, 0);
      const offlineNote = savedTotal > 0 ? 'Showing the last good headlines.' : 'Showing the breaking headlines only.';
      const error = failedTotal === 0
        ? null
        : failedTotal === sourceTotal
          ? `All sources failed. ${offlineNote}`
          : `${failedTotal} of ${sourceTotal} sources failed. ${offlineNote}`;

      if (items.length === 0) {
        state = {
          items: [],
          generatedAt: state.generatedAt,
          error: sourceTotal ? 'No headlines. Check the sources and the manual list.' : null,
          separator,
          feedReports: reports,
          sourceReports,
        };
        console.error(`[ticker] ${state.error || 'No headlines.'}`);
      } else {
        state = {
          items: items.slice(0, limit),
          generatedAt: failedTotal > 0 && failedTotal === sourceTotal
            ? (cached && cached.generatedAt) || state.generatedAt
            : new Date().toISOString(),
          error,
          separator,
          feedReports: reports,
          sourceReports,
        };
        writeOutputs(config);
        writeCache(config, cacheFeeds, cacheSources);
        console.log(`[ticker] ${state.items.length} headlines at ${state.generatedAt}${error ? ` (${error})` : ''}`);
      }
    } catch (error) {
      state.error = String((error && error.message) || error);
      console.error(`[ticker] refresh failed: ${state.error}`);
    } finally {
      notifyClients();
    }

    return state;
  })().finally(() => {
    // Clear it here, outside the work itself. A bad settings file returns at once,
    // before the promise is stored, and an early clear would keep the old promise.
    hasRefreshed = true;
    refreshing = null;
  });

  return refreshing;
}

// Show the saved list at once, before the first feed request finishes.
function hydrate() {
  try {
    const config = loadConfig();
    const cached = loadCache(config);
    if (!cached) return;
    state = {
      items: cached.items,
      generatedAt: cached.generatedAt,
      error: null,
      separator: typeof config.separator === 'string' ? config.separator : ' • ',
      feedReports: [],
      sourceReports: [],
    };
    console.log(`[ticker] loaded ${cached.items.length} saved headlines from cache`);
  } catch {
    // First run, or no config yet. Nothing to load.
  }
}

// Where the files live on this computer, and how to open them from a browser.
function currentFiles() {
  let config = null;
  try {
    config = loadConfig();
  } catch {
    // Keep the default when the settings file is broken.
  }

  const paths = outputPaths(config);
  return {
    dir: paths.dir,
    files: OUTPUT_FILES.map((entry) => ({
      name: entry.label,
      path: paths[entry.key],
      url: `/out/${entry.file}`,
    })),
  };
}

// The port the server really uses, and the control links that reach it.
function networkInfo(config) {
  const configuredPort = Number(config.port) || DEFAULT_PORT;
  const port = activePort || configuredPort;
  const local = `http://127.0.0.1:${port}/control`;
  const links = boundAddress && boundAddress !== '127.0.0.1'
    ? lanAddresses().map((address) => `http://${address}:${port}/control`)
    : [];
  return { port, configuredPort, links: links.concat(local), bootId: BOOT_ID };
}

// Settings for a page. A saved API key never leaves the server.
function redactSource(source) {
  const input = source && typeof source === 'object' ? source : {};
  const secret = typeof input.apiKey === 'string' ? input.apiKey : '';
  const copy = { ...input };
  delete copy.apiKey;
  copy.apiKeySet = Boolean(secret);
  if (secret) {
    if (typeof copy.customUrl === 'string') copy.customUrl = hideKeyInText(copy.customUrl, secret);
    if (typeof copy.customFormat === 'string') copy.customFormat = hideKeyInText(copy.customFormat, secret);
  }
  return copy;
}

// The settings for the page. An older config.json may still hold an access key.
function publicConfig(config) {
  const copy = {
    ...config,
    markets: redactSource(config.markets),
    weather: redactSource(config.weather),
  };
  delete copy.accessKey;
  return copy;
}

function lanAddresses() {
  const addresses = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) addresses.push(entry.address);
    }
  }
  return addresses;
}

// Everything the ticker page needs from the settings, in one read.
function pageSettings() {
  let config = {};
  try {
    config = loadConfig();
  } catch {
    // Keep the defaults when the settings file is broken.
  }

  const separatorImages = {};
  for (const key of SEPARATOR_IMAGE_KEYS) {
    separatorImages[key] = typeof config[key] === 'string' ? config[key] : '';
  }

  return {
    style: config.style === 'list' ? 'list' : 'ticker',
    ...separatorImages,
    fontColor: cleanColor(config.fontColor, '#f4f6fb'),
    separatorColor: cleanColor(config.separatorColor, '#ff4d4d'),
    fontSize: clampInt(config.fontSize, 10, 120, 26),
    separatorSize: clampInt(config.separatorSize, 8, 120, 26),
    separatorGap: clampInt(config.separatorGap, 0, 200, 32),
    transparentBackground: config.transparentBackground === true,
  };
}

function payload() {
  return {
    separator: state.separator,
    ...pageSettings(),
    paths: currentFiles(),
    generatedAt: state.generatedAt,
    error: state.error,
    text: state.items.map((item) => item.title).join(state.separator),
    feeds: state.feedReports || [],
    sources: state.sourceReports || [],
    items: state.items,
  };
}

function sendJson(response, status, body) {
  const text = JSON.stringify(body, null, 2);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  });
  response.end(text);
}

function sendText(response, status, body) {
  response.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'access-control-allow-origin': '*',
  });
  response.end(body);
}

function sendFile(response, file) {
  const ext = path.extname(file).toLowerCase();
  const type = MIME_TYPES[ext] || 'application/octet-stream';
  response.writeHead(200, {
    'content-type': type,
    'cache-control': 'no-cache',
    'access-control-allow-origin': '*',
  });
  const stream = fs.createReadStream(file);
  // The file can go away between the check and the read. Do not crash on that.
  stream.on('error', () => response.destroy());
  stream.pipe(response);
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

let restarting = false;
const RESTART_CLOSE_TIMEOUT_MS = 5000;

// The last update check, and the time it was made.
let updateInfo = null;
let updateCheckedAt = 0;
let updateChecking = null;
let updating = false;

// Stop this process and start a new one. The new process starts only after the
// old one closes its port. If the port does not close in time, no new process
// starts and the log says so.
function restartServer() {
  if (restarting) return;
  restarting = true;
  console.log(`[ticker] restart requested on port ${activePort}`);

  let done = false;
  const timer = setTimeout(() => {
    if (done) return;
    done = true;
    console.error(`[ticker] restart failed: the server did not close its port and connections in ${RESTART_CLOSE_TIMEOUT_MS / 1000} seconds. The monitor starts a new server if it is running.`);
    process.exit(1);
  }, RESTART_CLOSE_TIMEOUT_MS);

  const startNew = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    console.log('[ticker] old server closed its port.');
    // The monitor starts the new process, on the same port.
    if (process.connected) process.exit(RESTART_EXIT_CODE);
    console.log('[ticker] starting a new server process.');
    const child = spawn(process.execPath, [__filename], {
      cwd: ROOT,
      // Use the port the old server had, also after a fallback port.
      env: { ...process.env, TICKER_RESTART: '1', ...(activePort ? { PORT: String(activePort) } : {}) },
      detached: true,
      stdio: 'inherit',
    });
    child.once('error', (error) => {
      console.error(`[ticker] could not start the new server: ${error.message}`);
      process.exit(1);
    });
    child.once('spawn', () => {
      child.unref();
      process.exit(0);
    });
  };

  // End the open event streams, so server.close() can free the port at once.
  for (const response of listeners) {
    try {
      response.end();
    } catch {
      // The page has gone away.
    }
  }
  listeners.clear();
  if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
  server.close(startNew);
}

// Ask GitHub for the newest release. A good or bad answer stays for 5 minutes.
async function getUpdateInfo(force) {
  if (!force && updateInfo && Date.now() - updateCheckedAt < UPDATE_CHECK_CACHE_MS) return updateInfo;
  if (updateChecking) return updateChecking;

  updateChecking = (async () => {
    try {
      const info = await checkForUpdate(VERSION);
      updateInfo = { ...info, error: null, updating };
    } catch (error) {
      updateInfo = {
        currentVersion: VERSION,
        latestVersion: null,
        tag: null,
        available: false,
        url: RELEASES_PAGE,
        checkedAt: new Date().toISOString(),
        asset: null,
        updating,
        error: `Cannot check for a new version: ${String((error && error.message) || error)}`,
      };
    } finally {
      updateCheckedAt = Date.now();
      updateChecking = null;
    }
    return updateInfo;
  })();

  return updateChecking;
}

// Download and install the newest release over this folder. The caller restarts the server.
async function runUpdate(reason) {
  if (updating) throw new Error('An update is already in progress.');
  updating = true;
  try {
    const info = await getUpdateInfo(true);
    if (info.error) throw new Error(info.error);
    if (!info.available) throw new Error(`The ticker is already up to date (v${VERSION}).`);
    console.log(`[ticker] ${reason}: installing v${info.latestVersion}`);
    const result = await installUpdate(ROOT, info);
    console.log(`[ticker] installed v${info.latestVersion}: ${result.files} files copied, ${result.removed} old files removed. Restarting.`);
    return info;
  } finally {
    updating = false;
  }
}

// One auto update check. It installs a new version only when autoUpdate is on.
async function autoUpdateTick() {
  if (updating || restarting) return;
  let config;
  try {
    config = loadConfig();
  } catch {
    return;
  }
  if (config.autoUpdate === false) return;

  try {
    const info = await getUpdateInfo(true);
    if (info.error || !info.available || updating || restarting) return;
    console.log(`[ticker] auto update: found v${info.latestVersion}. Current version is v${VERSION}.`);
    await runUpdate('auto update');
    restartServer();
  } catch (error) {
    console.error(`[ticker] auto update failed: ${String((error && error.message) || error)}`);
  }
}

function scheduleAutoUpdate() {
  setTimeout(autoUpdateTick, AUTO_UPDATE_START_DELAY_MS).unref();
  setInterval(autoUpdateTick, AUTO_UPDATE_INTERVAL_MS).unref();
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');

  try {
    if (url.pathname === '/api/headlines') {
      // Wait for the first result when there is no saved list yet. Do not
      // refresh again for an empty list, or the notify wakes the pages in a loop.
      if (!state.generatedAt && !hasRefreshed) await refresh();
      return sendJson(response, 200, payload());
    }

    if (url.pathname === '/api/refresh') {
      lastRefresh = Date.now();
      await refresh();
      return sendJson(response, 200, payload());
    }

    // The newest release on GitHub. force=1 skips the 5 minute cache.
    if (url.pathname === '/api/update') {
      if (request.method !== 'GET') return sendText(response, 405, 'Use GET.');
      const force = url.searchParams.get('force') === '1';
      const info = await getUpdateInfo(force);
      return sendJson(response, 200, { ...info, updating });
    }

    // Install the newest release, then restart the server.
    if (url.pathname === '/api/update/install') {
      if (request.method !== 'POST') return sendText(response, 405, 'Use POST.');
      let info;
      try {
        info = await runUpdate('update requested');
      } catch (error) {
        return sendJson(response, 400, { error: String((error && error.message) || error) });
      }
      // "close" keeps this connection from holding server.close().
      response.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'close',
        'access-control-allow-origin': '*',
      });
      response.end(JSON.stringify({ ok: true, version: info.latestVersion, bootId: BOOT_ID }));
      setImmediate(restartServer);
      return;
    }

    // Start a new server process with the same folder and environment.
    if (url.pathname === '/api/restart') {
      if (request.method !== 'POST') return sendText(response, 405, 'Use POST.');
      // "close" keeps this connection from holding server.close().
      response.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'close',
        'access-control-allow-origin': '*',
      });
      response.end(JSON.stringify({ ok: true, bootId: BOOT_ID }));
      setImmediate(restartServer);
      return;
    }

    // The port and links stay open, so a fresh page can show them.
    if (url.pathname === '/api/address') {
      return sendJson(response, 200, networkInfo(loadConfig()));
    }

    // The monitor asks this to see that the server is still alive.
    if (url.pathname === '/api/health') {
      return sendJson(response, 200, { ok: true, bootId: BOOT_ID, version: VERSION });
    }

    if (url.pathname === '/api/config') {
      const current = loadConfig();
      if (request.method === 'GET') return sendJson(response, 200, publicConfig(current));
      if (request.method !== 'POST') return sendText(response, 405, 'Use GET or POST.');

      let body;
      try {
        body = JSON.parse(await readBody(request));
      } catch (error) {
        return sendJson(response, 400, { error: `Cannot read the settings: ${error.message}` });
      }

      let config;
      try {
        config = normaliseConfig(body, current);
      } catch (error) {
        return sendJson(response, 400, { error: error.message });
      }

      saveConfig(config);
      // Images of removed headlines, and replaced files, go now.
      deleteUnusedSeparatorFiles(config);
      lastRefresh = Date.now();
      await refresh();
      return sendJson(response, 200, { config: publicConfig(config), state: payload() });
    }

    // The ticker page keeps this open and fetches when the server says so.
    if (url.pathname === '/api/events') {
      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        'access-control-allow-origin': '*',
      });
      response.write('retry: 3000\n\n');
      // A write to a page that has gone away must not raise an error here.
      response.on('error', () => listeners.delete(response));
      listeners.add(response);
      request.on('close', () => listeners.delete(response));
      return;
    }

    if (url.pathname === '/control' || url.pathname === '/control/') {
      return sendFile(response, path.join(PUBLIC_DIR, 'control.html'));
    }

    // The control page sends the image file itself as the body.
    if (url.pathname === '/api/separator-image') {
      let current;
      try {
        current = loadConfig();
      } catch (error) {
        return sendJson(response, 500, { error: `Cannot read config.json: ${error.message}` });
      }

      const kind = String(url.searchParams.get('kind') || '');
      if (!Object.prototype.hasOwnProperty.call(SEPARATOR_IMAGE_KINDS, kind)) {
        return sendJson(response, 400, { error: 'Use kind=breaking, manual, markets, weather, or no kind.' });
      }
      const { key, prefix } = SEPARATOR_IMAGE_KINDS[kind];

      if (request.method === 'DELETE') {
        if (fs.existsSync(SEPARATOR_IMAGE_DIR)) {
          for (const old of fs.readdirSync(SEPARATOR_IMAGE_DIR)) {
            if (old.startsWith(`${prefix}.`)) fs.rmSync(path.join(SEPARATOR_IMAGE_DIR, old), { force: true });
          }
        }
        saveConfig({ ...current, [key]: '' });
        deleteUnusedSeparatorFiles({ ...current, [key]: '' });
        notifyClients();
        return sendJson(response, 200, { [key]: '' });
      }

      if (request.method !== 'POST') return sendText(response, 405, 'Use POST or DELETE.');

      const type = String(request.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      const ext = SEPARATOR_IMAGE_TYPES[type];
      if (!ext) return sendJson(response, 400, { error: 'Use a PNG, JPEG, GIF, WebP or SVG image.' });

      let body;
      try {
        body = await readRawBody(request);
      } catch (error) {
        return sendJson(response, 400, { error: error.message });
      }
      if (body.length === 0) return sendJson(response, 400, { error: 'The image is empty.' });

      fs.mkdirSync(SEPARATOR_IMAGE_DIR, { recursive: true });
      for (const old of fs.readdirSync(SEPARATOR_IMAGE_DIR)) {
        if (old.startsWith(`${prefix}.`)) fs.rmSync(path.join(SEPARATOR_IMAGE_DIR, old), { force: true });
      }
      fs.writeFileSync(path.join(SEPARATOR_IMAGE_DIR, `${prefix}.${ext}`), body);

      const image = `/separator/${prefix}.${ext}?v=${Date.now()}`;
      const saved = { ...current, [key]: image };
      saveConfig(saved);
      deleteUnusedSeparatorFiles(saved);
      lastRefresh = Date.now();
      notifyClients();
      return sendJson(response, 200, { [key]: image });
    }

    // The image for one custom headline, set by ?id=. It saves at once.
    if (url.pathname === '/api/headline-image') {
      let current;
      try {
        current = loadConfig();
      } catch (error) {
        return sendJson(response, 500, { error: `Cannot read config.json: ${error.message}` });
      }

      const id = String(url.searchParams.get('id') || '');
      if (!CUSTOM_HEADLINE_ID.test(id)) {
        return sendJson(response, 400, { error: 'Use an id of lowercase letters, numbers and dashes, up to 40 characters.' });
      }
      const prefix = `${CUSTOM_HEADLINE_PREFIX}${id}`;
      const setImage = (saved, image) => {
        const entries = Array.isArray(saved.customHeadlines) ? saved.customHeadlines.slice() : [];
        const at = entries.findIndex((entry) => entry && entry.id === id);
        if (at === -1) {
          if (!image) return saved;
          entries.push({ id, title: '', image, enabled: true });
        } else {
          entries[at] = { ...entries[at], image };
        }
        return { ...saved, customHeadlines: entries };
      };
      const removeFiles = () => {
        if (!fs.existsSync(SEPARATOR_IMAGE_DIR)) return;
        for (const old of fs.readdirSync(SEPARATOR_IMAGE_DIR)) {
          if (old.startsWith(`${prefix}.`)) fs.rmSync(path.join(SEPARATOR_IMAGE_DIR, old), { force: true });
        }
      };

      if (request.method === 'DELETE') {
        removeFiles();
        const saved = setImage(current, '');
        saveConfig(saved);
        deleteUnusedSeparatorFiles(saved);
        lastRefresh = Date.now();
        await refresh();
        return sendJson(response, 200, { image: '' });
      }

      if (request.method !== 'POST') return sendText(response, 405, 'Use POST or DELETE.');

      const type = String(request.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      const ext = SEPARATOR_IMAGE_TYPES[type];
      if (!ext) return sendJson(response, 400, { error: 'Use a PNG, JPEG, GIF, WebP or SVG image.' });

      let body;
      try {
        body = await readRawBody(request);
      } catch (error) {
        return sendJson(response, 400, { error: error.message });
      }
      if (body.length === 0) return sendJson(response, 400, { error: 'The image is empty.' });

      fs.mkdirSync(SEPARATOR_IMAGE_DIR, { recursive: true });
      removeFiles();
      fs.writeFileSync(path.join(SEPARATOR_IMAGE_DIR, `${prefix}.${ext}`), body);

      const image = `/separator/${prefix}.${ext}?v=${Date.now()}`;
      const saved = setImage(current, image);
      saveConfig(saved);
      deleteUnusedSeparatorFiles(saved);
      lastRefresh = Date.now();
      await refresh();
      return sendJson(response, 200, { image });
    }

    if (url.pathname === '/api/open-folder') {
      if (request.method !== 'POST') return sendText(response, 405, 'Use POST.');

      const dir = currentFiles().dir;
      fs.mkdirSync(dir, { recursive: true });
      const command = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';

      execFile(command, [dir], (error) => {
        if (error) console.error(`[ticker] could not open the folder: ${error.message}`);
      });

      return sendJson(response, 200, { ok: true, dir });
    }

    if (url.pathname.startsWith('/out/')) {
      const name = path.basename(url.pathname);
      const entry = OUTPUT_FILES.find((item) => item.file === name);
      if (entry) {
        const file = outputPaths(loadConfig())[entry.key];
        if (isFile(file)) return sendFile(response, file);
        return sendText(response, 404, 'The ticker has not written this file yet. Wait for one refresh.');
      }
    }

    const relative = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    const file = path.resolve(PUBLIC_DIR, relative);
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return sendText(response, 403, 'Forbidden');
    if (isFile(file)) return sendFile(response, file);

    return sendText(response, 404, 'Not found');
  } catch (error) {
    console.error('[ticker] request failed:', error);
    return sendText(response, 500, `Server error: ${error.message}`);
  }
});

function schedule() {
  setInterval(() => {
    let config;
    try {
      config = loadConfig();
    } catch {
      return;
    }
    const interval = (Number(config.refreshSeconds) > 0 ? Number(config.refreshSeconds) : 300) * 1000;
    if (Date.now() - lastRefresh >= interval) {
      lastRefresh = Date.now();
      refresh();
    }
  }, 5000);
}

// A settings problem at start stops the server, but says which file and what to do.
function stopWithSettingsError(problem, fix) {
  console.error(`[ticker] ${problem}`);
  console.error(`[ticker] ${fix}`);
  // The monitor stops too: a new process would stop again on the same settings.
  process.exit(SETTINGS_EXIT_CODE);
}

// A fresh clone has no config.json. Make one from the example, so it starts.
function ensureConfig() {
  if (fs.existsSync(CONFIG_PATH)) return;
  if (!fs.existsSync(EXAMPLE_CONFIG_PATH)) {
    return stopWithSettingsError(
      'There is no config.json, and no config.example.json to make one from.',
      'Get config.example.json from the repo, or copy config.example.json to config.json by hand.',
    );
  }
  try {
    fs.copyFileSync(EXAMPLE_CONFIG_PATH, CONFIG_PATH);
    console.log('[ticker] made config.json from config.example.json');
  } catch (error) {
    stopWithSettingsError(
      `There is no config.json, and it could not be made from config.example.json: ${error.message}`,
      'Check that the project folder can be written to, or copy config.example.json to config.json by hand.',
    );
  }
}

// Read the settings at start. A raw error would not say what to fix.
function loadStartupConfig() {
  let text;
  try {
    text = fs.readFileSync(CONFIG_PATH, 'utf8');
  } catch (error) {
    return stopWithSettingsError(
      `Cannot read ${CONFIG_PATH}: ${error.message}`,
      'Copy config.example.json to config.json, or restore the file from a backup.',
    );
  }
  try {
    return JSON.parse(text);
  } catch {
    // Node adds its own text about JSON, so keep this line short.
    return stopWithSettingsError(
      `${path.basename(CONFIG_PATH)} is not valid JSON: a comma or bracket is wrong.`,
      'Fix the file, or delete it. The next start makes a new one from config.example.json.',
    );
  }
}

ensureConfig();
const startupConfig = loadStartupConfig();
// The fixed port order: the chosen port (8789 by default), then 5678, then any
// free port, so a busy machine still starts.
const DEFAULT_PORT = 8789;
const FALLBACK_PORT = 5678;
const preferredPort = Number(process.env.PORT) || Number(startupConfig.port) || DEFAULT_PORT;
const host = process.env.HOST || startupConfig.host || '127.0.0.1';

const portsToTry = [preferredPort];
if (preferredPort !== FALLBACK_PORT) portsToTry.push(FALLBACK_PORT);
if (!portsToTry.includes(0)) portsToTry.push(0);

function onListening() {
  // The address the system really gave us. Some tools and security software move it.
  const bound = server.address();
  const boundPort = bound.port;
  activePort = boundPort;
  boundAddress = bound.address;
  // Tell the monitor the address and port, so it can check that the server is alive.
  if (typeof process.send === 'function') {
    try {
      process.send({ type: 'listening', port: boundPort, address: bound.address });
    } catch {
      // The monitor is gone. The server keeps running.
    }
  }
  const shown = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  console.log(`[ticker] page:  http://${shown}:${boundPort}/`);
  console.log(`[ticker] control: http://${shown}:${boundPort}/control`);
  console.log(`[ticker] data:  http://${shown}:${boundPort}/api/headlines`);
  if (boundPort !== preferredPort) {
    console.log(`[ticker] port ${preferredPort} was busy. Use the links above, with port ${boundPort}.`);
    console.log(`[ticker] note: a firewall rule must open port ${boundPort} before a phone can reach the controls.`);
  }
  const dir = outputDir(startupConfig);
  const names = OUTPUT_FILES.map((entry) => path.join(path.basename(dir), entry.file)).join(', ');
  console.log(`[ticker] files: ${names}`);
  console.log(`[ticker] bound to ${bound.address}:${boundPort}`);
  if (bound.address === '127.0.0.1' && host !== '127.0.0.1' && host !== 'localhost') {
    console.log(`[ticker] warning: host is ${host}, but the server opened only on 127.0.0.1.`);
    console.log('[ticker] another program changed the address. Start the ticker from start-ticker.cmd.');
  }

  if (bound.address !== '127.0.0.1') {
    for (const address of lanAddresses()) {
      console.log(`[ticker] on the network: http://${address}:${boundPort}/control`);
    }
  }

  hydrate();
  lastRefresh = Date.now();
  refresh();
  schedule();
  scheduleAutoUpdate();
}

function listenOn(portToUse) {
  return new Promise((resolve, reject) => {
    const onOk = () => {
      server.removeListener('error', onFailed);
      resolve();
    };
    const onFailed = (err) => {
      server.removeListener('listening', onOk);
      reject(err);
    };
    server.once('listening', onOk);
    server.once('error', onFailed);
    server.listen(portToUse, host);
  });
}

// The last port is 0, which always works, so this loop always ends.
async function startServer() {
  for (let i = 0; i < portsToTry.length; i += 1) {
    const portToUse = portsToTry[i];
    try {
      await listenOn(portToUse);
      onListening();
      return;
    } catch (err) {
      if (err.code !== 'EADDRINUSE') {
        console.error(`[ticker] cannot start on port ${portToUse}: ${err.message}`);
        process.exitCode = 1;
        return;
      }
      // A restart must use the same port. Do not fall back to another one.
      if (process.env.TICKER_RESTART) {
        console.error(`[ticker] restart failed: port ${portToUse} is in use by another program. No new server was started.`);
        process.exitCode = 1;
        return;
      }
      const next = portsToTry[i + 1];
      console.log(`[ticker] port ${portToUse} is in use. ${next === 0 ? 'Trying any free port.' : `Trying port ${next}.`}`);
    }
  }
}

startServer();
