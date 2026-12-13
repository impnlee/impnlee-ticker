'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const os = require('node:os');
const { collectHeadlines } = require('./lib/headlines');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const CONFIG_PATH = path.join(ROOT, 'config.json');
const LOG_PATH = path.join(ROOT, 'out', 'server.log');
const LOG_MAX_BYTES = 5 * 1024 * 1024;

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

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml',
};

let state = { items: [], generatedAt: null, error: null, separator: ' • ', feedReports: [] };
// The port and address the server really got. They differ from config.json after a fallback.
let activePort = 0;
let boundAddress = '';
let refreshing = null;
let lastRefresh = 0;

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
  fs.writeFileSync(files.csv, toCsv(state.items), 'utf8');
}

function csvField(value) {
  const text = String(value === null || value === undefined ? '' : value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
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
    const items = parsed.items.filter((item) => item && typeof item.title === 'string' && item.title);
    const feeds = Array.isArray(parsed.feeds)
      ? parsed.feeds.filter((feed) => feed && feed.url && Array.isArray(feed.items))
      : [];
    if (items.length === 0 && feeds.length === 0) return null;
    return { items, feeds, generatedAt: parsed.generatedAt || null };
  } catch {
    return null;
  }
}

function writeCache(config, feeds) {
  const file = outputPaths(config).cache;
  const body = { generatedAt: state.generatedAt, items: state.items, feeds };
  fs.writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
}

function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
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

  const manualHeadlines = (Array.isArray(input.manualHeadlines) ? input.manualHeadlines : [])
    .map((headline) => String(headline || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  return {
    port: current.port,
    host: current.host || '127.0.0.1',
    accessKey: typeof current.accessKey === 'string' ? current.accessKey.trim() : '',
    style: input.style === 'list' ? 'list' : 'ticker',
    separator: typeof input.separator === 'string' ? input.separator.slice(0, 12) : ' • ',
    maxItems: clampInt(input.maxItems, 1, 50, 12),
    refreshSeconds: clampInt(input.refreshSeconds, 15, 3600, 120),
    manualSource: current.manualSource || 'Studio',
    manualHeadlines,
    feeds: cleanFeeds,
    outputDir: current.outputDir || 'out',
  };
}

function saveConfig(config) {
  fs.writeFileSync(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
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
      refreshing = null;
      return state;
    }

    try {
      const separator = typeof config.separator === 'string' ? config.separator : ' • ';
      const limit = Number(config.maxItems) > 0 ? Number(config.maxItems) : 12;
      const cached = loadCache(config);
      const savedFeeds = (cached && cached.feeds) || [];
      const { manual, feeds } = await collectHeadlines(config);

      const seen = new Set();
      const items = [];
      const reports = [];
      const cacheFeeds = [];

      const add = (list) => {
        for (const item of list) {
          const key = item.title.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          items.push(item);
        }
      };

      add(manual);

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

      const failedFeeds = reports.filter((report) => !report.ok).length;
      const savedTotal = reports.reduce((sum, report) => sum + report.savedCount, 0);
      const offlineNote = savedTotal > 0 ? 'Showing the last good headlines.' : 'Showing the manual headlines only.';
      const error = failedFeeds === 0
        ? null
        : failedFeeds === feeds.length
          ? `All feeds failed. ${offlineNote}`
          : `${failedFeeds} of ${feeds.length} feeds failed. ${offlineNote}`;

      if (items.length === 0) {
        state = {
          items: [],
          generatedAt: state.generatedAt,
          error: feeds.length ? 'No headlines. Check the feed URLs and the manual list.' : null,
          separator,
          feedReports: reports,
        };
        console.error(`[ticker] ${state.error || 'No headlines.'}`);
      } else {
        state = {
          items: items.slice(0, limit),
          generatedAt: failedFeeds === feeds.length && feeds.length > 0
            ? (cached && cached.generatedAt) || state.generatedAt
            : new Date().toISOString(),
          error,
          separator,
          feedReports: reports,
        };
        writeOutputs(config);
        writeCache(config, cacheFeeds);
        console.log(`[ticker] ${state.items.length} headlines at ${state.generatedAt}${error ? ` (${error})` : ''}`);
      }
    } catch (error) {
      state.error = String((error && error.message) || error);
      console.error(`[ticker] refresh failed: ${state.error}`);
    } finally {
      refreshing = null;
    }

    return state;
  })();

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
  const configuredPort = Number(config.port) || 8080;
  const port = activePort || configuredPort;
  const local = `http://127.0.0.1:${port}/control`;
  const links = boundAddress && boundAddress !== '127.0.0.1'
    ? lanAddresses().map((address) => `http://${address}:${port}/control`)
    : [];
  return { port, configuredPort, links: links.concat(local) };
}

// The settings without the key, plus a flag the page can show.
function publicConfig(config) {
  const copy = { ...config };
  delete copy.accessKey;
  return { ...copy, keyRequired: Boolean(String(config.accessKey || '').trim()) };
}

// An empty key means the settings are open, as they were before.
function hasAccess(request, url, config) {
  const key = String(config.accessKey || '').trim();
  if (!key) return true;
  const given = String(request.headers['x-access-key'] || url.searchParams.get('key') || '').trim();
  return given === key;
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

function currentStyle() {
  try {
    return loadConfig().style === 'list' ? 'list' : 'ticker';
  } catch {
    return 'ticker';
  }
}

function payload() {
  return {
    separator: state.separator,
    style: currentStyle(),
    paths: currentFiles(),
    generatedAt: state.generatedAt,
    error: state.error,
    text: state.items.map((item) => item.title).join(state.separator),
    feeds: state.feedReports || [],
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
  fs.createReadStream(file).pipe(response);
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');

  try {
    if (url.pathname === '/api/headlines') {
      if (!state.generatedAt) await refresh();
      return sendJson(response, 200, payload());
    }

    if (url.pathname === '/api/refresh') {
      lastRefresh = Date.now();
      await refresh();
      return sendJson(response, 200, payload());
    }

    // The port and links stay open. The phone needs them before it has the key.
    if (url.pathname === '/api/address') {
      return sendJson(response, 200, networkInfo(loadConfig()));
    }

    if (url.pathname === '/api/config') {
      const current = loadConfig();
      if (!hasAccess(request, url, current)) {
        return sendJson(response, 401, { error: 'Access key required.' });
      }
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
      lastRefresh = Date.now();
      await refresh();
      return sendJson(response, 200, { config: publicConfig(config), state: payload() });
    }

    if (url.pathname === '/control' || url.pathname === '/control/') {
      return sendFile(response, path.join(PUBLIC_DIR, 'control.html'));
    }

    if (url.pathname === '/api/open-folder') {
      if (request.method !== 'POST') return sendText(response, 405, 'Use POST.');
      if (!hasAccess(request, url, loadConfig())) {
        return sendJson(response, 401, { error: 'Access key required.' });
      }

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
    const interval = (Number(config.refreshSeconds) > 0 ? Number(config.refreshSeconds) : 120) * 1000;
    if (Date.now() - lastRefresh >= interval) {
      lastRefresh = Date.now();
      refresh();
    }
  }, 5000);
}

const startupConfig = loadConfig();
const preferredPort = Number(process.env.PORT) || Number(startupConfig.port) || 8080;
const host = process.env.HOST || startupConfig.host || '127.0.0.1';

// Try the chosen port, then the backup range in random order, then any free port (0).
// The firewall rule opens the backup range, so one rule covers every normal fallback.
const PORT_RANGE_MIN = 8080;
const PORT_RANGE_MAX = 8089;
const backupPorts = [];
for (let p = PORT_RANGE_MIN; p <= PORT_RANGE_MAX; p += 1) {
  if (p !== preferredPort) backupPorts.push(p);
}
for (let i = backupPorts.length - 1; i > 0; i -= 1) {
  const j = Math.floor(Math.random() * (i + 1));
  [backupPorts[i], backupPorts[j]] = [backupPorts[j], backupPorts[i]];
}
const portsToTry = [preferredPort, ...backupPorts, 0];

function onListening() {
  // The address the system really gave us. Some tools and security software move it.
  const bound = server.address();
  const boundPort = bound.port;
  activePort = boundPort;
  boundAddress = bound.address;
  const shown = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  console.log(`[ticker] page:  http://${shown}:${boundPort}/`);
  console.log(`[ticker] control: http://${shown}:${boundPort}/control`);
  console.log(`[ticker] data:  http://${shown}:${boundPort}/api/headlines`);
  if (boundPort !== preferredPort) {
    console.log(`[ticker] port ${preferredPort} was busy. Use the links above, with port ${boundPort}.`);
    if (boundPort < PORT_RANGE_MIN || boundPort > PORT_RANGE_MAX) {
      console.log(`[ticker] warning: port ${boundPort} is outside ${PORT_RANGE_MIN}-${PORT_RANGE_MAX}. The firewall rule does not open it.`);
    }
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

  if (host !== '127.0.0.1' && host !== 'localhost' && !String(startupConfig.accessKey || '').trim()) {
    console.log('[ticker] warning: no access key. Anyone on the network can change the settings.');
  }

  hydrate();
  lastRefresh = Date.now();
  refresh();
  schedule();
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
      const next = portsToTry[i + 1];
      console.log(`[ticker] port ${portToUse} is in use. ${next === 0 ? 'Trying any free port.' : `Trying port ${next}.`}`);
    }
  }
}

startServer();
