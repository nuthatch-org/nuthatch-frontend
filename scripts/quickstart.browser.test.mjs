// The path to a first query on a narrow, zoomed screen with web fonts blocked. Needs `npm run build`
// and `npx playwright install chromium` first.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
const source = readFileSync(new URL('../src/content/docs/start/quickstart.md', import.meta.url), 'utf8');
const blocks = [...source.matchAll(/^```sh\n([\s\S]*?)\n```$/gm)].map((m) => m[1]);
const firstSql = blocks.join('\n').split('\n').find((l) => l.startsWith('nuthatch sql'));
const restart = blocks.find((b) => b.includes('export NUTHATCH_RPC='));
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };

let server, browser, origin;
before(async () => {
  server = createServer(async (req, res) => {
    let file = req.url.split('?')[0];
    if (!extname(file)) file = join(file, 'index.html');
    try {
      const body = await readFile(join(dist, file));
      res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

async function open(path, theme, width) {
  const context = await browser.newContext({
    viewport: { width, height: width * 2 },
    deviceScaleFactor: 360 / width,
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await context.newPage();
  await page.route(/\.woff2$/, (route) => route.abort());
  await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
  await page.goto(origin + path);
  // Smooth scrolling and the entrance animation make positions race the assertions.
  await page.addStyleTag({ content: 'html{scroll-behavior:auto!important}.rise{animation:none!important}' });
  return page;
}
const clipboard = (page) => page.evaluate(() => navigator.clipboard.readText());

// 180 CSS px is a 360px screen at 200% zoom.
for (const theme of ['dark', 'light']) {
  for (const width of [360, 180]) {
    test(`quickstart commands copy as written (${theme}, ${width}px)`, async () => {
      const page = await open('/docs/start/quickstart/', theme, width);
      await page.evaluate((command) => {
        const line = [...document.querySelectorAll('pre .line')].find((l) => l.textContent === command);
        getSelection().selectAllChildren(line);
      }, firstSql);
      await page.keyboard.press('ControlOrMeta+C');
      assert.equal(await clipboard(page), firstSql);
      assert.equal(await page.locator('pre', { hasText: 'export NUTHATCH_RPC=' }).first().innerText(), restart);
      await page.context().close();
    });
  }

  test(`code cards keep highlighting and copy from the keyboard (${theme})`, async () => {
    const page = await open('/', theme, 360);
    const cards = await page.locator('.codecard').all();
    assert.ok(cards.length > 0);
    for (const card of cards) {
      const colours = await card.locator('pre span').evaluateAll((spans) =>
        new Set(spans.map((s) => getComputedStyle(s).color)).size);
      assert.ok(colours > 3, `${colours} token colour(s)`);
      const button = card.locator('[data-copy]');
      await button.focus();
      await page.keyboard.press('Enter');
      assert.equal(await clipboard(page), await card.locator('pre').textContent());
    }
    await page.context().close();
  });

  test(`quickstart fits 360px and every tab stop shows a ring (${theme})`, async () => {
    const page = await open('/docs/start/quickstart/', theme, 360);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
    let stops = 0;
    for (; stops < 100; stops++) {
      await page.keyboard.press('Tab');
      const stop = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        // The CSS-only menu toggle draws its ring on the label beside it.
        const ok = [el, el.nextElementSibling].some((e) => {
          if (!e || getComputedStyle(e).outlineStyle === 'none') return false;
          const box = e.getBoundingClientRect();
          return box.width > 0 && box.left >= 0 && box.right <= innerWidth;
        });
        return { name: el.outerHTML.slice(0, 80), ok };
      });
      if (!stop) break;
      assert.ok(stop.ok, `no visible ring: ${stop.name}`);
    }
    assert.ok(stops > 10 && stops < 100, `${stops} tab stops`);
    await page.context().close();
  });
}
