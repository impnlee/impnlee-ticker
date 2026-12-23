'use strict';

// Fill a custom URL template. Only known placeholders are replaced.
function fillUrl(template, values) {
  return String(template || '').replace(/\{(symbol|location|key)\}/g, (match, name) => {
    if (!Object.prototype.hasOwnProperty.call(values, name)) return '';
    return encodeURIComponent(String(values[name] === null || values[name] === undefined ? '' : values[name]));
  });
}

// Read a dot path such as "current.temp_c" from a JSON value.
function readPath(value, path) {
  let current = value;
  for (const part of String(path).split('.')) {
    if (current === null || current === undefined) return undefined;
    current = current[part];
  }
  return current;
}

// Fill a headline format. Plain names come from values, the rest from JSON paths.
function fillFormat(format, values, data) {
  return String(format || '').replace(/\{([A-Za-z0-9_.$-]+)\}/g, (match, key) => {
    if (Object.prototype.hasOwnProperty.call(values, key)) {
      const value = values[key];
      return value === null || value === undefined ? '' : String(value);
    }
    const found = readPath(data, key);
    if (found === null || found === undefined || typeof found === 'object') return '';
    return String(found);
  });
}

module.exports = { fillUrl, fillFormat };
