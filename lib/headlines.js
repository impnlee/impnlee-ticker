'use strict';

const { fetchFeed, sourceNameFromUrl } = require('./feed');

function tidy(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

// Read every feed. One failed feed does not stop the others.
async function collectHeadlines(config) {
  const manualSource = config.manualSource || 'Studio';

  // A local headline is text. An older { title, image } entry still loads.
  const localHeadlines = (entries, group, upper) => (Array.isArray(entries) ? entries : [])
    .map((entry) => (typeof entry === 'string' ? { title: entry } : entry || {}))
    .map((entry) => tidy(entry.title))
    .filter((title) => title)
    .map((title) => ({
      title: upper ? title.toUpperCase() : title,
      source: manualSource,
      link: '',
      published: '',
      group,
    }));

  // Breaking headlines stay saved when breakingEnabled is false, but do not show.
  const breaking = config.breakingEnabled === false
    ? []
    : localHeadlines(config.breakingHeadlines, 'breaking', true);
  const manual = localHeadlines(config.manualHeadlines, 'manual', false);

  const feeds = (Array.isArray(config.feeds) ? config.feeds : []).filter((feed) => feed && feed.url);
  const results = await Promise.allSettled(feeds.map((feed) => fetchFeed(feed)));

  const feedResults = feeds.map((feed, index) => {
    const result = results[index];
    const name = feed.name || sourceNameFromUrl(feed.url);

    if (result.status === 'fulfilled') {
      return { url: feed.url, name, ok: true, count: result.value.length, error: null, items: result.value };
    }

    const message = String((result.reason && result.reason.message) || result.reason || 'Unknown error');
    console.error(`[ticker] feed failed (${feed.url}): ${message}`);
    return { url: feed.url, name, ok: false, count: 0, error: message, items: [] };
  });

  return { breaking, manual, feeds: feedResults };
}

module.exports = { collectHeadlines };
