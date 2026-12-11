// Browsers break lines after a hyphen, which splits `--flight` in two. CSS cannot turn that off,
// so the built HTML gets a nowrap span around each flag, and around short hyphenated words in <code>.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Longer tokens (URLs, tarball names) must stay breakable or they overflow a 390px screen.
const MAX = 28;
const PARTS = /<(script|style|pre|svg|textarea|title)\b(?:"[^"]*"|'[^']*'|[^'">])*>[\s\S]*?<\/\1>|<!--[\s\S]*?-->|<\/?[a-zA-Z!](?:"[^"]*"|'[^']*'|[^'">])*>|[^<]+|</g;
const FLAG = /(?<![\w-])--[A-Za-z][A-Za-z0-9-]*/g;
const wrap = (s) => `<span class="nw">${s}</span>`;

const length = (s) => s.replace(/&#?\w+;/g, '_').length;

// A path or list too long to keep whole breaks after a slash or comma, never inside a name that fits.
const atSlashes = (word, max) => word.split(/([/,]+)/).map((s, i, all) => {
  if (i % 2) return all[i + 1] ? `${s}<wbr>` : s;
  return s.includes('-') && !s.includes('=') && length(s) <= max ? wrap(s) : s.replace(FLAG, wrap);
}).join('');

// Highlighted blocks wrap too; 38 characters is about what one holds on a phone.
const keepPre = (block) => block.replace(/(<[^>]*>)|[^<\s]+/g, (word, tag) => tag ?? atSlashes(word, 38));

export function keepFlags(html) {
  let code = 0;
  return html.replace(PARTS, (part) => {
    if (/^<code\b/.test(part)) code++;
    else if (part === '</code>') code--;
    if (/^<pre\b[^>]*\bastro-code\b/.test(part)) return keepPre(part);
    if (part.startsWith('<')) return part;
    if (!code) return part.replace(FLAG, wrap);
    return part.replace(/\S+/g, (word) =>
      length(word) > MAX ? atSlashes(word, MAX) : word.includes('-') ? wrap(word) : word);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dist = 'dist';
  let changed = 0;
  for (const file of readdirSync(dist, { recursive: true })) {
    if (!file.endsWith('.html') || file.startsWith('showcase')) continue;
    const path = join(dist, file);
    const html = readFileSync(path, 'utf8');
    const at = html.indexOf('<body');
    if (at < 0) continue;
    const out = html.slice(0, at) + keepFlags(html.slice(at));
    if (out !== html) { writeFileSync(path, out); changed++; }
  }
  console.log(`Kept flags unbroken on ${changed} pages.`);
}
