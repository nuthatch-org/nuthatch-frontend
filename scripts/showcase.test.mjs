import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import vm from 'node:vm';

const file = (name) => readFile(new URL(`../public/showcase/${name}`, import.meta.url), 'utf8');

test('showcase assets resolve from /showcase as well as /showcase/', async () => {
  const html = await file('index.html');
  for (const [, ref] of html.matchAll(/(?:src|href)="([^"#]+\.(?:css|js))"/g)) {
    assert.equal(new URL(ref, 'https://x.test/showcase').pathname, new URL(ref, 'https://x.test/showcase/').pathname, ref);
  }
  assert.match(await file('app.js'), /fetch\("\/showcase\/configs\//);
});

test('the MCP command gets break points after / . - and its text stays exact', async () => {
  const js = await file('app.js');
  const body = js.match(/function breakable\(text\) \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(body, 'breakable() exists');
  const wbr = Symbol('wbr');
  const fn = new Function('document', `return function breakable(text) {${body}\n}`)({ createElement: () => wbr });
  const cmd = 'claude mcp add --transport http sablier-xdc https://nests.nuthatch-indexer.com/sablier/mcp';
  const parts = fn(cmd);
  assert.equal(parts.filter((p) => p !== wbr).join(''), cmd);
  for (let i = 0; i < parts.length; i++) if (parts[i] === wbr) assert.match(parts[i - 1], /[/.-]$/);
  assert.match(js, /\$\("#mcp-cmd"\)\.replaceChildren\(\.\.\.breakable\(/);
});

// the page boots on load; a DOM that never answers is enough to reach its helpers
async function load() {
  const node = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : node), apply: () => node, set: () => true });
  const context = vm.createContext({
    document: node, location: { search: '', href: 'https://x.test/showcase' }, localStorage: {},
    matchMedia: () => ({}), fetch: () => new Promise(() => {}), URL, URLSearchParams,
  });
  vm.runInContext(await file('app.js'), context);
  return context;
}

test('the MCP command wraps between tokens on phones without enabling mid-word breaks', async () => {
  const css = await file('style.css');
  const phone = css.match(/@media\(max-width:540px\)\{([^}]*)\}/)?.[1];
  assert.match(phone, /\.codebox pre\{[^}]*white-space:pre-wrap/);
  assert.match(phone, /\.codebox pre\{[^}]*overflow-wrap:normal/);
  assert.doesNotMatch(phone, /overflow-wrap:(break-word|anywhere)|word-break:(break-all|break-word)/);
  assert.match(css, /\.codebox pre\{word-break:normal\}/);
});

test('only columns wider than 64 bits are read through *_dec', async () => {
  const columns = [
    { name: 'streamId', sol_type: 'uint256', storage: 'word32' },
    { name: 'rate', sol_type: 'uint128', storage: 'word16' },
    { name: 'cliffTime', sol_type: 'uint40', storage: 'u64' },
    { name: 'tick', sol_type: 'int24', storage: 'i64' },
  ];
  const context = await load();
  const picked = columns.map((c) => vm.runInContext('numCol', context)(columns, c.name));
  assert.deepEqual(picked, ['"streamId_dec"', '"rate_dec"', '"cliffTime"', '"tick"']);
});

test('a time column is never inferred as the amount', async () => {
  const infer = vm.runInContext('infer', await load());
  const column = (name, sol_type, storage, indexed = false) => ({ name, sol_type, storage, indexed });
  const amountOf = (cfg, columns) => infer(cfg, [{ table: 't', columns }]).amount;
  const sablier = JSON.parse(await file('configs/sablier-xdc.json'));
  const stream = [column('streamId', 'uint256', 'word32', true), column('cliffTime', 'uint40', 'u64')];
  assert.equal(amountOf(sablier, stream), undefined);
  assert.equal(amountOf({}, [...stream, column('deposit', 'uint128', 'word16')]), 'deposit');
  assert.equal(amountOf({}, [column('value', 'uint256', 'word32')]), 'value');
});

// the page boots on load, so run it against a stand-in DOM and nest, then read what it wrote
async function boot(reply, sql) {
  const seen = new Map();
  const node = (tag = '') => new Proxy({ tag, kids: [], replaceChildren(...k) { this.kids = k; }, append(...k) { this.kids.push(...k); this.lastChild = this.kids.at(-1); } },
    { get: (t, k) => (k in t ? t[k] : (t[k] = k === 'dataset' ? {} : () => {})) });
  const $ = (s) => seen.get(s) ?? seen.set(s, node()).get(s);
  const context = vm.createContext({
    document: Object.assign(node(), { querySelector: $, querySelectorAll: () => [], documentElement: node(), createElement: node, createElementNS: (_, tag) => Object.assign(node(tag), { setAttribute() {} }) }),
    location: { search: '', href: 'https://x.test/showcase' }, localStorage: {},
    matchMedia: () => ({}), URL, URLSearchParams, performance, setInterval: () => {},
    fetch: async (url) => {
      if (sql && url.includes('/sql?q=')) return { ok: true, json: async () => ({ rows: sql(new URL(url, 'https://x.test').searchParams.get('q')) }) };
      return { ok: url.endsWith('/tables'), json: async () => reply };
    },
  });
  const script = await readFile(new URL('../public/showcase/app.js', import.meta.url), 'utf8');
  await vm.runInContext(script, context);
  await new Promise(setImmediate); // the panels render after boot returns
  return $;
}

const nest = (...ints) => ({ tables: [{ table: 'transfer', columns: [{ name: 'from', sol_type: 'address' }, ...ints] }] });
const times = { name: 'block_timestamp', sol_type: 'implicit' };
const sender = (a, extra) => ({ a: '0x' + a.repeat(40), n: 3, ...extra });

// the text of every bar label and value in the top-senders chart
async function topSenders(columns, rows) {
  const $ = await boot(nest(...columns, times), (q) => (q.includes(' AS a, ') ? rows : []));
  const [chart] = $('#chart-top').kids;
  assert.equal(chart?.tag, 'svg', $('#chart-activity').kids[0]?.textContent);
  return chart.kids.filter((k) => k.tag === 'text').map((k) => k.textContent);
}

test('top senders are counted when a table has no amount column', async () => {
  const text = await topSenders([{ name: 'cliffTime', sol_type: 'uint40', storage: 'int64' }], [sender('a')]);
  assert.deepEqual(text, ['0xaaaaaa...aaaaaa', '3']);
});

test('a null sum draws as n/a beside the other senders', async () => {
  const text = await topSenders([{ name: 'value', sol_type: 'uint256', storage: 'word32' }], [sender('a', { v: null }), sender('b', { v: '7' })]);
  assert.deepEqual(text, ['0xaaaaaa...aaaaaa', 'n/a', '0xbbbbbb...bbbbbb', '7 ']);
});

for (const [name, reply] of [['empty', { tables: [] }], ['non-array', { tables: {} }], ['missing', {}]]) {
  test(`/tables reply (${name}) says there are no tables yet`, async () => {
    const $ = await boot(reply);
    assert.equal($('#title').textContent, 'No tables yet');
    assert.match($('#tagline').textContent, /no tables from \/tables/);
  });
}
