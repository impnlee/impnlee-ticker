'use strict';

const { fetchFeed, sourceNameFromUrl } = require('./feed');

function tidy(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

// Read every feed. One failed feed does not stop the others.
async function collectHeadlines(config) {
  const manualSource = config.manualSource || 'Studio';

  // A manual headline can be plain text or { title, image }.
  const manual = (Array.isArray(config.manualHeadlines) ? config.manualHeadlines : [])
    .map((entry) => (typeof entry === 'string' ? { title: entry } : entry || {}))
    .map((entry) => ({
      title: tidy(entry.title),
      image: typeof entry.image === 'string' ? entry.image : '',
    }))
    .filter((entry) => entry.title)
    .map((entry) => ({
      title: entry.title,
      source: manualSource,
      link: '',
      published: '',
      separatorImage: entry.image,
    }));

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

  return { manual, feeds: feedResults };
}

module.exports = { collectHeadlines };
