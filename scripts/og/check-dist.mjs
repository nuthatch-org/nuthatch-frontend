#!/usr/bin/env node
// After `npm run build`: every HTML page in dist/ must point og:image and twitter:image at a
// 1200x630 PNG that exists in dist/, and no page may still use the retired /og.png card.
//
//   node scripts/og/check-dist.mjs
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const DIST = resolve(process.argv[2] ?? "dist");
const SITE = "https://nuthatch-indexer.com";

const html = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith(".html")) html.push(p);
  }
};
walk(DIST);

const meta = (src, attr, key) => {
  const re = new RegExp(`<meta[^>]*${attr}="${key}"[^>]*>`, "g");
  return [...src.matchAll(re)].map((m) => m[0].match(/content="([^"]*)"/)?.[1]);
};

const pngSize = (file) => {
  const b = readFileSync(file);
  const sig = b
    .subarray(0, 8)
    .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return sig ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null;
};

const problems = [];
const images = new Map();
let checked = 0;
// Pages copied verbatim from public/ (the standalone showcase app) never had card tags; they are
// listed, not failed. Every page built through Layout.astro must carry exactly one of each.
const bare = [];
for (const file of html) {
  const src = readFileSync(file, "utf8");
  const rel = file.slice(DIST.length);
  const og = meta(src, "property", "og:image");
  const tw = meta(src, "name", "twitter:image");
  if (og.length === 0 && tw.length === 0 && !/property="og:/.test(src)) {
    bare.push(rel);
    continue;
  }
  checked++;
  if (og.length !== 1) problems.push(`${rel}: ${og.length} og:image tags`);
  if (tw.length !== 1) problems.push(`${rel}: ${tw.length} twitter:image tags`);
  if (og[0] !== tw[0])
    problems.push(`${rel}: og:image and twitter:image differ`);
  if (/\/og\.png"/.test(src)) problems.push(`${rel}: still references /og.png`);
  for (const url of new Set([...og, ...tw])) {
    if (!url?.startsWith(`${SITE}/`)) {
      problems.push(`${rel}: image URL not absolute on ${SITE}: ${url}`);
      continue;
    }
    const path = new URL(url).pathname;
    images.set(path, (images.get(path) ?? 0) + 1);
  }
}
for (const path of images.keys()) {
  const file = join(DIST, path);
  if (!existsSync(file)) {
    problems.push(`${path}: missing from dist/`);
    continue;
  }
  const size = pngSize(file);
  if (!size || size[0] !== 1200 || size[1] !== 630)
    problems.push(`${path}: not a 1200x630 PNG (${size})`);
}

const top = [...images.entries()].sort((a, b) => b[1] - a[1]);
console.log(
  `${checked} HTML pages checked (${bare.length} without any card tags: ${bare.join(', ') || 'none'}), ${images.size} distinct card images.`,
);
console.log(
  `most used: ${top
    .slice(0, 3)
    .map(([p, n]) => `${p} x${n}`)
    .join(", ")}`,
);
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(
  "every og:image / twitter:image exists in dist/ as a 1200x630 PNG; no page uses /og.png.",
);
