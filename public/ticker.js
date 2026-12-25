'use strict';

const params = new URLSearchParams(window.location.search);
const speed = Number(params.get('speed')) || 120;
const refreshSeconds = Number(params.get('refresh')) || 300;
const separatorOverride = params.has('sep') ? params.get('sep') : null;
const requestedStyle = params.get('style');
const styleOverride = requestedStyle === 'list' || requestedStyle === 'ticker' ? requestedStyle : null;

const itemsEl = document.getElementById('items');
const cloneEl = document.getElementById('items-clone');
const emptyEl = document.getElementById('empty');

let signature = '';

function escapeHtml(text) {
  const node = document.createElement('div');
  node.textContent = String(text);
  return node.innerHTML;
}

function escapeAttr(text) {
  return escapeHtml(text).replace(/"/g, '&quot;');
}

// A headline can have its own image. Then the group image, then the shared image.
function buildMarkup(items, separator, separatorImage, groupSeparatorImages) {
  return items
    .map((item) => {
      const image = item.image || (item.group && groupSeparatorImages[item.group]) || separatorImage;
      const divider = image
        ? `<img class="sep-img" src="${escapeAttr(image)}" alt="" />`
        : `<span class="sep">${escapeHtml(separator)}</span>`;
      const group = item.group ? ` group-${String(item.group).replace(/[^a-z0-9-]/gi, '')}` : '';
      return `${divider}<span class="item${group}"><span class="title">${escapeHtml(item.title)}</span></span>`;
    })
    .join('');
}

// Colors, text sizes and the background come from the control page.
function applyLook(data) {
  const gap = Number(data.separatorGap);
  const look = {
    fontColor: data.fontColor || '#f4f6fb',
    separatorColor: data.separatorColor || '#ff4d4d',
    fontSize: Number(data.fontSize) || 26,
    separatorSize: Number(data.separatorSize) || 26,
    separatorGap: Number.isFinite(gap) && gap >= 0 ? gap : 32,
    transparentBackground: data.transparentBackground === true,
  };

  const root = document.documentElement;
  root.style.setProperty('--text', look.fontColor);
  root.style.setProperty('--sep', look.separatorColor);
  root.style.setProperty('--item-size', `${look.fontSize}px`);
  root.style.setProperty('--sep-size', `${look.separatorSize}px`);
  root.style.setProperty('--sep-gap', `${look.separatorGap}px`);
  document.body.classList.toggle('transparent', look.transparentBackground);

  return look;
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
  document.documentElement.style.setProperty('--duration', `${seconds}s`);
}

function render(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  const look = applyLook(data);
  const separator = separatorOverride !== null ? separatorOverride : data.separator || ' • ';
  // ?sep= in the URL asks for text, so it wins over the saved image.
  const separatorImage = separatorOverride !== null ? '' : data.separatorImage || '';
  const groupSeparatorImages = separatorOverride !== null ? {} : {
    // Breaking headlines use the built-in badge when no image is set.
    breaking: data.breakingSeparatorImage || '/brand/breaking.svg',
    manual: data.manualSeparatorImage || '',
    custom: '',
    markets: data.marketsSeparatorImage || '',
    weather: data.weatherSeparatorImage || '',
  };
  const style = styleOverride || (data.style === 'list' ? 'list' : 'ticker');
  document.body.dataset.style = style;
  const nextSignature = JSON.stringify([
    items.map((item) => [item.title, item.group || '', item.image || '']),
    separator,
    separatorImage,
    groupSeparatorImages,
    style,
    look,
  ]);

  document.body.classList.toggle('ready', items.length > 0);

  if (items.length === 0) {
    emptyEl.textContent = 'No headlines';
    signature = '';
    return;
  }
  if (nextSignature === signature) return;
  signature = nextSignature;

  const markup = buildMarkup(items, separator, separatorImage, groupSeparatorImages);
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

// A resize fires many times. One read of the page size per frame is enough.
let layoutQueued = false;
function queueLayout() {
  if (layoutQueued) return;
  layoutQueued = true;
  requestAnimationFrame(() => {
    layoutQueued = false;
    layout();
  });
}

window.addEventListener('resize', queueLayout);
load();
setInterval(load, Math.max(10, refreshSeconds) * 1000);

// The server says when the list or the settings change. Then fetch at once.
const events = new EventSource('/api/events');
events.addEventListener('message', load);
