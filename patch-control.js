'use strict';

const fs = require('node:fs');
const path = require('node:path');

const file = path.join(__dirname, 'public', 'control.js');
let text = fs.readFileSync(file, 'utf8');

const before = `// The time of this page's own save or upload, so its own event is ignored.
let ownChangeAt = 0;`;
const after = `// The time of this page's own save or upload, so its own event is ignored.
let ownChangeAt = 0;
let ownChangeTimer = 0;`;

const early = `  // This page just saved or uploaded. That event is not news here.
  if (Date.now() - ownChangeAt < 2000) return;`;
const later = `  // This page just saved or uploaded. Check again after that event has passed,
  // so a save from another page in that window is not lost.
  const wait = 2000 - (Date.now() - ownChangeAt);
  if (wait > 0) {
    clearTimeout(ownChangeTimer);
    ownChangeTimer = setTimeout(syncSettings, wait);
    return;
  }`;

if (text.includes(later)) {
  console.log('control.js is already patched.');
  process.exit(0);
}
if (!text.includes(before) || !text.includes(early)) {
  console.error('control.js does not have the expected code.');
  process.exit(1);
}

text = text.replace(before, after).replace(early, later);
fs.writeFileSync(file, text);
console.log('control.js patched.');
