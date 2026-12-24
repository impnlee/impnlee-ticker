'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const REPO = 'impnlee/impnlee-ticker';
const RELEASES_PAGE = `https://github.com/${REPO}/releases`;
// TICKER_RELEASES_URL is only for local tests. It points at a fake release API.
const RELEASES_URL = process.env.TICKER_RELEASES_URL || `https://api.github.com/repos/${REPO}/releases/latest`;
const MAX_ZIP_BYTES = 20 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15000;
const DOWNLOAD_TIMEOUT_MS = 120000;

// Paths in the project folder that an update never overwrites.
const PROTECTED = [
  'config.json',
  'out',
  'dist',
  'node_modules',
  'public/separator',
  '.git',
  '.freebuff',
  'autostart-node.txt',
];

// "v1.7.0" or "1.7.0" gives [1, 7, 0]. Anything else gives null.
function parseVersion(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(text || '').trim());
  if (!match) return null;
  return match.slice(1, 4).map(Number);
}

// 1 when a is newer, -1 when b is newer, 0 when they are the same or not valid.
function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': 'TickerPrototype',
      },
    });
    const text = await response.text();
    if (!response.ok) {
      const hint = response.status === 403 ? ' (rate limit or blocked)' : '';
      throw new Error(`HTTP ${response.status}${hint}`);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new Error('The answer is not JSON.');
    }
  } catch (error) {
    if (error && error.name === 'AbortError') throw new Error('The request timed out.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// Ask GitHub for the newest release. The zip name is ticker-v<tag>.zip.
async function checkForUpdate(currentVersion) {
  const release = await fetchJson(RELEASES_URL);
  const tag = String((release && release.tag_name) || '');
  const latestVersion = tag.replace(/^v/i, '');
  const asset = ((release && release.assets) || []).find(
    (item) => item && /^ticker-v.+\.zip$/i.test(item.name || '') && item.browser_download_url,
  );
  const newer = compareVersions(tag, currentVersion) > 0;

  return {
    currentVersion,
    latestVersion: latestVersion || null,
    tag: tag || null,
    // A new version with no zip yet is not offered for install.
    available: newer && Boolean(asset),
    url: (release && release.html_url) || RELEASES_PAGE,
    publishedAt: (release && release.published_at) || null,
    asset: asset ? { name: asset.name, size: asset.size || 0, url: asset.browser_download_url } : null,
    checkedAt: new Date().toISOString(),
  };
}

async function downloadToFile(url, dest) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { accept: 'application/octet-stream', 'user-agent': 'TickerPrototype' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const declared = Number(response.headers.get('content-length') || 0);
    if (declared > MAX_ZIP_BYTES) throw new Error('The update file is too large.');
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length === 0) throw new Error('The update file is empty.');
    if (buffer.length > MAX_ZIP_BYTES) throw new Error('The update file is too large.');
    fs.writeFileSync(dest, buffer);
  } catch (error) {
    if (error && error.name === 'AbortError') throw new Error('The download timed out.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(`${command} failed: ${String(stderr || error.message).trim().slice(0, 200)}`));
        return;
      }
      resolve();
    });
  });
}

// Unpack a zip with a tool the system already has. No dependency is needed.
async function extractZip(zipFile, targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  const attempts = [];

  if (process.platform === 'win32') {
    const tarExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    const quote = (text) => text.replace(/'/g, "''");
    attempts.push([tarExe, ['-xf', zipFile, '-C', targetDir]]);
    attempts.push([
      'powershell.exe',
      ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${quote(zipFile)}' -DestinationPath '${quote(targetDir)}' -Force`],
    ]);
  } else {
    attempts.push(['unzip', ['-q', '-o', zipFile, '-d', targetDir]]);
    attempts.push(['tar', ['-xf', zipFile, '-C', targetDir]]);
  }

  let lastError = null;
  for (const [command, args] of attempts) {
    try {
      await run(command, args);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`Could not unpack the update file: ${lastError ? lastError.message : 'no tool found'}`);
}

// Top folders that hold program files. An update can remove old files in them.
const MANAGED_DIRS = ['lib', 'public'];

function isProtected(relative) {
  const name = relative.split(path.sep).join('/');
  return PROTECTED.some((entry) => name === entry || name.startsWith(`${entry}/`));
}

// The zip holds the files at the top level. Some tools add one folder around them.
function findRoot(sourceDir) {
  const entries = fs.readdirSync(sourceDir, { withFileTypes: true });
  const hasFiles = entries.some((entry) => entry.isFile());
  if (!hasFiles && entries.length === 1 && entries[0].isDirectory()) {
    return path.join(sourceDir, entries[0].name);
  }
  return sourceDir;
}

function copyTree(source, target, relative, state, added) {
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const child = relative ? `${relative}/${entry.name}` : entry.name;
    if (isProtected(child)) continue;
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(to, { recursive: true });
      copyTree(from, to, child, state, added);
    } else if (entry.isFile()) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
      state.files += 1;
      if (added) added.add(child);
    }
  }
}

// The program files in the project folder: files in the top folder that are not
// protected, and the files under lib/ and public/ that are not protected.
// Other folders and files stay, so user files are not touched.
function collectManagedFiles(projectDir) {
  const files = [];

  for (const entry of fs.readdirSync(projectDir, { withFileTypes: true })) {
    if (entry.isFile()) {
      if (!isProtected(entry.name)) files.push(entry.name);
      continue;
    }
    if (!entry.isDirectory() || !MANAGED_DIRS.includes(entry.name)) continue;
    const folder = path.join(projectDir, entry.name);
    for (const child of fs.readdirSync(folder, { withFileTypes: true })) {
      collectFolderFiles(folder, `${entry.name}/${child.name}`, child, files);
    }
  }

  return files;
}

function collectFolderFiles(dir, relative, entry, files) {
  if (isProtected(relative)) return;
  if (entry.isDirectory()) {
    for (const child of fs.readdirSync(path.join(dir, entry.name), { withFileTypes: true })) {
      collectFolderFiles(path.join(dir, entry.name), `${relative}/${child.name}`, child, files);
    }
  } else if (entry.isFile()) {
    files.push(relative);
  }
}

// Remove a folder that is now empty, then its parent, up to the project folder.
function removeEmptyParents(projectDir, relativeDir) {
  let dir = relativeDir;
  while (dir && dir !== '.' && !isProtected(dir)) {
    const full = path.join(projectDir, ...dir.split('/'));
    try {
      if (fs.readdirSync(full).length > 0) return;
      fs.rmdirSync(full);
    } catch {
      return;
    }
    dir = path.posix.dirname(dir);
  }
}

// Copy the unpacked files over the project. Settings and user data stay.
function applyUpdate(sourceDir, projectDir, expectedVersion) {
  const root = findRoot(sourceDir);
  const packageFile = path.join(root, 'package.json');
  if (!fs.existsSync(path.join(root, 'server.js')) || !fs.existsSync(packageFile)) {
    throw new Error('The update file is not a ticker update.');
  }

  if (expectedVersion) {
    let version = '';
    try {
      version = JSON.parse(fs.readFileSync(packageFile, 'utf8')).version || '';
    } catch {
      version = '';
    }
    if (compareVersions(version, expectedVersion) !== 0) {
      throw new Error(`The update file is version ${version || 'unknown'}, not ${expectedVersion}. No files were changed.`);
    }
  }

  const state = { files: 0, removed: 0 };
  const newFiles = new Set();
  copyTree(root, projectDir, '', state, newFiles);

  // Remove the old program files that the new version does not have.
  // Protected paths, other folders and user files are not in this list.
  for (const file of collectManagedFiles(projectDir)) {
    if (newFiles.has(file)) continue;
    fs.rmSync(path.join(projectDir, ...file.split('/')), { force: true });
    removeEmptyParents(projectDir, path.posix.dirname(file));
    state.removed += 1;
  }

  return state;
}

// Download the release zip, unpack it, and copy it over the project folder.
async function installUpdate(projectDir, release) {
  if (!release || !release.asset || !release.asset.url) {
    throw new Error('The release has no update zip file yet. Try again later.');
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ticker-update-'));
  try {
    const zipFile = path.join(workDir, 'update.zip');
    const unpackDir = path.join(workDir, 'unpacked');
    await downloadToFile(release.asset.url, zipFile);
    await extractZip(zipFile, unpackDir);
    return applyUpdate(unpackDir, projectDir, release.latestVersion);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

module.exports = {
  RELEASES_PAGE,
  parseVersion,
  compareVersions,
  checkForUpdate,
  extractZip,
  collectManagedFiles,
  applyUpdate,
  installUpdate,
};
