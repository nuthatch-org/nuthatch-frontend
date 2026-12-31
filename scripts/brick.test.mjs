import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = path => readFileSync(path, 'utf8');
const css = read('docs/brick-tokens.css');

test('Showcase serves the same tokens as Astro', () => {
  assert.equal(read('public/brick-tokens.css'), css);
});

test('UI colours come from the shared tokens', () => {
  const violations = [];
  for (const dir of ['src', 'public', 'scripts/og']) {
    for (const file of readdirSync(dir, { recursive: true })) {
      if (!/\.(astro|css|html|[cm]?[jt]sx?|svg|webmanifest)$/.test(file) || file === 'brick-tokens.css') continue;
      const path = dir + '/' + file;
      read(path).split('\n').forEach((line, i) => {
        // Numeric issue links and HTML entities in prose are not CSS.
        const source = line.replace(/(?:&#\d+;|[>/(\w]#\d+\b|(?:issues?|PRs?) #\d+\b)/gi, '');
        if (/#[\da-f]{3,4}\b|#[\da-f]{6}(?:[\da-f]{2})?\b/i.test(source)) {
          violations.push(path + ':' + (i + 1));
        }
      });
    }
  }
  assert.deepEqual(violations, []);
});

function luminance(hex) {
  const [r, g, b] = hex.match(/../g).map(pair => {
    const n = parseInt(pair, 16) / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

for (const [index, section] of css.split('[data-olive-theme="day"],').entries()) {
  test(['dark', 'light'][index] + ' palette meets AA for text and control edges', () => {
    const colors = Object.fromEntries([...section.matchAll(/--([\w-]+): #([\da-f]{6});/gi)]
      .map(([, name, hex]) => [name, luminance(hex)]));
    function check(a, b, min = 4.5) {
      const [lo, hi] = [colors[a], colors[b]].sort((x, y) => x - y);
      assert.ok((hi + 0.05) / (lo + 0.05) >= min, a + ' on ' + b);
    }
    for (const surface of ['bg', 'bg-elev', 'bg-inset', 'bg-code']) {
      for (const ink of ['text', 'text-muted', 'text-faint', 'accent', 'gold']) check(ink, surface);
      check('border-hi', surface, 3);
    }
    check('on-accent', 'accent');
    check('on-accent', 'gold');
    check('accent-ink', 'pale-accent-bg');
    check('bad-ink', 'pale-bad-bg');
    check('ok', 'pale-green-bg');
    check('warn', 'pale-warn-bg');
  });
}
