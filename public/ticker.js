'use strict';

const params = new URLSearchParams(window.location.search);
const speed = Number(params.get('speed')) || 120;
const refreshSeconds = Number(params.get('refresh')) || 120;
const separatorOverride = params.has('sep') ? params.get('sep') : null;
const requestedStyle = params.get('style');
const styleOverride = requestedStyle === 'list' || requestedStyle === 'ticker' ? requestedStyle : null;

const trackEl = document.getElementById('track');
const itemsEl = document.getElementById('items');
const cloneEl = document.getElementById('items-clone');

let signature = '';

function escapeHtml(text) {
  const node = document.createElement('div');
  node.textContent = String(text);
  return node.innerHTML;
}

function buildMarkup(items, separator) {
  return items
    .map((item) => {
      const source = item.source
        ? `<span class="source">${escapeHtml(item.source)}</span>`
        : '';
      const title = `<span class="title">${escapeHtml(item.title)}</span>`;
      return `<span class="item">${source}${title}</span><span class="sep">${escapeHtml(separator)}</span>`;
    })
    .join('');
}

function layout() {
  if (document.body.dataset.style === 'list') {
    document.body.classList.remove('scroll');
    return;
  }

  const width = itemsEl.scrollWidth;
  const scrolling = width > window.innerWidth;
  const seconds = Math.max(6, width / speed);

  document.body.classList.toggle('scroll', scrolling);
  trackEl.style.setProperty('--duration', `${seconds}s`);
  document.documentElement.style.setProperty('--duration', `${seconds}s`);
}

function render(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  const separator = separatorOverride !== null ? separatorOverride : data.separator || ' • ';
  const style = styleOverride || (data.style === 'list' ? 'list' : 'ticker');
  document.body.dataset.style = style;
  const nextSignature = JSON.stringify([items.map((item) => item.title), separator, style]);

  document.body.classList.toggle('ready', items.length > 0);

  if (items.length === 0) {
    signature = '';
    return;
  }
  if (nextSignature === signature) return;
  signature = nextSignature;

  const markup = buildMarkup(items, separator);
  itemsEl.innerHTML = markup;
  cloneEl.innerHTML = markup;
  requestAnimationFrame(layout);
}

async function load() {
  try {
    const response = await fetch('/api/headlines', { cache: 'no-store' });
    if (!response.ok) throw new Error(`API answered HTTP ${response.status}`);
    render(await response.json());
  } catch (error) {
    console.warn('[ticker] load failed:', error.message);
  }
}

window.addEventListener('resize', layout);
load();
setInterval(load, Math.max(10, refreshSeconds) * 1000);
