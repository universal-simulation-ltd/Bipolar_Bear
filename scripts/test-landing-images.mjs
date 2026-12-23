#!/usr/bin/env node
// Every picture the two welcome pages name is in the repo, and outside
// store-assets/out (those files get renamed when the store pictures change).
//   node scripts/test-landing-images.mjs
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let bad = 0;
let seen = 0;
for (const page of ['welcome.html', 'welcome-anonymous.html']) {
  const html = readFileSync(join(ROOT, page), 'utf8');
  for (const [, src] of html.matchAll(/<(?:img|source|video)\b[^>]*?\b(?:src|poster)="([^"]+)"/g)) {
    if (/^(https?:|data:)/.test(src)) continue;
    seen++;
    const path = src.split(/[?#]/)[0].replace(/^\//, '');
    if (path.startsWith('store-assets/out/')) { bad++; console.error(`${page}: ${src} can be renamed; copy it to images/landing/`); }
    else if (!existsSync(join(ROOT, path))) { bad++; console.error(`${page}: ${src} is missing`); }
  }
}
console.log(`${seen} pictures checked, ${bad} problem(s)`);
process.exit(bad || !seen ? 1 : 0);
