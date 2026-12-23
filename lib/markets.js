'use strict';

const { fetchJson } = require('./http');
const { fillUrl, fillFormat } = require('./template');

const YAHOO_BASE = 'https://query1.finance.yahoo.com/v8/finance/chart/';
const YAHOO_HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
};

function tidy(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function scrub(text, secret) {
  let out = String(text || '');
  if (secret) out = out.split(String(secret)).join('***');
  return out.slice(0, 500);
}

function redact(text, secret) {
  return scrub(text, secret) || 'Unknown error';
}

function formatPrice(value) {
  return Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Build one headline from a Yahoo chart answer. The meta block has the last price.
function buildYahooItem(entry, meta) {
  const price = Number(meta && meta.regularMarketPrice);
  if (!Number.isFinite(price)) throw new Error('No price in the answer.');

  const previous = Number(meta.chartPreviousClose || meta.previousClose);
  const label = entry.name || meta.shortName || meta.longName || meta.symbol || entry.symbol;
  let title = `${label} ${formatPrice(price)}`;
  if (Number.isFinite(previous) && previous > 0) {
    const percent = ((price - previous) / previous) * 100;
    const sign = percent >= 0 ? '+' : '';
    title += ` ${sign}${percent.toFixed(2)}%`;
  }

  return {
    title,
    source: 'Markets',
    link: `https://finance.yahoo.com/quote/${encodeURIComponent(entry.symbol)}`,
    published: new Date().toISOString(),
  };
}

async function fetchYahooQuote(entry) {
  const url = `${YAHOO_BASE}${encodeURIComponent(entry.symbol)}?range=1d&interval=1d`;
  const data = await fetchJson(url, { headers: YAHOO_HEADERS });
  const chart = data && data.chart;
  const result = chart && Array.isArray(chart.result) ? chart.result[0] : null;
  if (!result || !result.meta) {
    const description = chart && chart.error && chart.error.description;
    throw new Error(description ? String(description) : 'No quote data.');
  }
  return buildYahooItem(entry, result.meta);
}

async function fetchCustomQuote(entry, markets) {
  const url = fillUrl(markets.customUrl, { symbol: entry.symbol, key: markets.apiKey || '' });
  if (!/^https?:\/\//i.test(url)) throw new Error('The custom URL must start with http:// or https://.');
  const data = await fetchJson(url);
  const format = markets.customFormat || '{name} {symbol}';
  const title = tidy(fillFormat(format, { name: entry.name || entry.symbol, symbol: entry.symbol }, data));
  if (!title) throw new Error('The format gave no text.');
  return { title, source: 'Markets', link: '', published: new Date().toISOString() };
}

// Read every stock symbol. One failed symbol does not stop the others.
async function collectMarkets(markets) {
  if (!markets || markets.enabled !== true) return { enabled: false, items: [], errors: [] };

  const entries = (Array.isArray(markets.symbols) ? markets.symbols : []).filter((entry) => entry && entry.symbol);
  if (entries.length === 0) return { enabled: true, items: [], errors: ['No stock symbols are set.'] };

  const provider = markets.provider === 'custom' ? 'custom' : 'yahoo';
  if (provider === 'custom' && !markets.customUrl) {
    return { enabled: true, items: [], errors: ['Add a custom URL for the stock market source.'] };
  }

  const results = await Promise.allSettled(entries.map((entry) => (
    provider === 'custom' ? fetchCustomQuote(entry, markets) : fetchYahooQuote(entry)
  )));

  const items = [];
  const errors = [];
  const secret = markets.apiKey || '';
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      const item = result.value;
      if (secret) {
        item.title = scrub(item.title, secret);
        item.link = scrub(item.link, secret);
      }
      items.push(item);
      return;
    }
    const label = entries[index].name || entries[index].symbol;
    const message = redact((result.reason && result.reason.message) || result.reason, secret);
    errors.push(`${label}: ${message}`);
    console.error(`[ticker] market quote failed (${entries[index].symbol}): ${message}`);
  });

  return { enabled: true, items, errors };
}

module.exports = { collectMarkets, buildYahooItem };
