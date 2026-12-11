import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import * as source from '../src/data/transcript.ts';

test('every figure in the home caption is one the terminal shows', async () => {
  const page = await readFile(new URL('../src/pages/index.astro', import.meta.url), 'utf8');
  const caption = page.match(/<p class="demo-caption">([\s\S]*?)<\/p>/)[1].replace(/\{run\.(\w+)\}/g, (_, k) => source.run[k]);
  const shown = source.transcript.map((l) => l.text).join('\n');
  for (const [figure] of caption.matchAll(/\d+(?:[.,]\d+)*/g)) {
    assert.match(shown, new RegExp(`(?<![\\w.])${figure.replaceAll('.', '\\.')}(?![\\w.])`), `caption says ${figure}`);
  }
  assert.ok(caption.includes(`${source.transcript.find((l) => /^ *\d+ *$/.test(l.text)).text.trim()} transfers`));
});
