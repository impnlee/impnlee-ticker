'use strict';

// Small JSON client with a timeout. The error text never holds the request URL.
async function fetchJson(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        accept: 'application/json',
        'user-agent': 'impnleeBroadcastTicker/0.1',
        ...(options.headers || {}),
      },
    });

    const text = await response.text();
    let body = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }

    if (!response.ok) {
      let detail = '';
      if (body && typeof body === 'object') {
        if (typeof body.error === 'string') detail = body.error;
        else if (body.error && typeof body.error.message === 'string') detail = body.error.message;
        else if (typeof body.reason === 'string') detail = body.reason;
        else if (typeof body.message === 'string') detail = body.message;
      }
      const note = detail ? `: ${String(detail).replace(/\s+/g, ' ').trim().slice(0, 180)}` : '';
      throw new Error(`HTTP ${response.status}${note}`);
    }

    if (body === null) throw new Error('The answer is not JSON.');
    return body;
  } catch (error) {
    if (error && error.name === 'AbortError') throw new Error('The request timed out.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { fetchJson };
