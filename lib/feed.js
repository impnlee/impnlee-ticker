'use strict';

// Small RSS and Atom reader. No dependencies. It reads the fields a ticker needs:
// title, link and date.

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(text) {
  return String(text).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, code) => {
    if (code[0] === '#') {
      const isHex = code[1] === 'x' || code[1] === 'X';
      const value = isHex ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (!Number.isFinite(value) || value < 0 || value > 0x10ffff) return match;
      try {
        return String.fromCodePoint(value);
      } catch {
        return match;
      }
    }
    const named = NAMED_ENTITIES[code.toLowerCase()];
    return named === undefined ? match : named;
  });
}

function cleanText(value) {
  return decodeEntities(String(value || '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function innerText(block, tag) {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'));
  if (!match) return '';
  return match[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1');
}

function atomLink(block) {
  const alternate = block.match(/<link\b[^>]*\brel=["']alternate["'][^>]*\bhref=["']([^"']+)["']/i);
  if (alternate) return alternate[1];
  const anyLink = block.match(/<link\b[^>]*\bhref=["']([^"']+)["']/i);
  return anyLink ? anyLink[1] : '';
}

function parseDate(value) {
  if (!value) return '';
  const time = Date.parse(cleanText(value));
  return Number.isNaN(time) ? '' : new Date(time).toISOString();
}

function parseFeed(xml, sourceName) {
  const text = String(xml || '');
  const isAtom = /<entry[\s>]/i.test(text);
  const blockTag = isAtom ? 'entry' : 'item';
  const blocks = text.match(new RegExp(`<${blockTag}(?:\\s[^>]*)?>[\\s\\S]*?</${blockTag}>`, 'gi')) || [];

  const items = [];
  for (const block of blocks) {
    const title = cleanText(innerText(block, 'title'));
    if (!title) continue;

    const link = isAtom ? atomLink(block) : cleanText(innerText(block, 'link'));
    const dateRaw = innerText(block, 'pubDate') || innerText(block, 'published') || innerText(block, 'updated');

    items.push({
      title,
      source: sourceName,
      link: link || '',
      published: parseDate(dateRaw),
    });
  }
  return items;
}

function sourceNameFromUrl(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'Feed';
  }
}

async function fetchFeed(feed, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(feed.url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
        'user-agent': 'TickerPrototype/0.1',
      },
    });

    if (!response.ok) throw new Error(`feed answered HTTP ${response.status}`);

    const xml = await response.text();
    const items = parseFeed(xml, feed.name || sourceNameFromUrl(feed.url));
    const limit = Number(feed.limit) > 0 ? Number(feed.limit) : 5;
    return items.slice(0, limit);
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { fetchFeed, parseFeed, decodeEntities, cleanText, sourceNameFromUrl };
