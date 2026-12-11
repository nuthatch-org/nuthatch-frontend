import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { extractHealth, loadNests, run, updateNest } from './nest-ready-alert.mjs';

const nest = { id: 'fixture', endpoint: 'http://fixture.test', stallWindowMs: 900_000 };
const ready = { last_block: 100, freshness: { poll_interval_secs: 300 } };

function fetchReady(response = { status: 200, body: ready }) {
  return async () => ({
    status: response.status,
    ok: response.status >= 200 && response.status < 300,
    text: async () => JSON.stringify(response.body),
  });
}

test('nest list comes from public-nests.ts and /ready health uses last_block', async () => {
  const source = await readFile(new URL('../src/data/public-nests.ts', import.meta.url), 'utf8');
  const nests = loadNests(source);
  assert.equal(nests.length, 6);
  assert.equal(nests.some((item) => ['irmarket', 'rotki-demo', 'gmechain-exchange', 'arc-usdc', 'base-usdc', 'gooddollar-xdc', 'ens-registrar', 'pharos-eth', 'beefy-hyperevm', 'poh-registry', 'base-history'].includes(item.id)), false);
  assert.equal(nests.find((item) => item.id === 'sablier-xdc').endpoint, 'https://nuthatch-indexer.com/nests/sablier-xdc');
  assert.deepEqual(extractHealth(ready), { block: 100, pollIntervalSecs: 300 });
  assert.deepEqual(extractHealth({ ...ready, tip: 100 }), { block: 100, tip: 100, pollIntervalSecs: 300 });
});

test('nests stopped on purpose are skipped even if the list still names them', () => {
  const stopped = ['base-history', 'gnosis-history', 'alter-gnosis'];
  const source = [...stopped, 'fixture']
    .map((id) => `{ id: '${id}', endpoint: 'http://${id}.test' },`)
    .join('\n');
  assert.deepEqual(loadNests(source).map((item) => item.id), ['fixture']);
});

test('one bad reading is quiet; the second alerts once, and recovery alerts once', () => {
  const state = { nests: {} };
  let next = updateNest(state, nest, { ok: false, reason: '/ready returned HTTP 503' }, 0);
  assert.equal(next.lastChange, null);
  state.nests.fixture = next;
  next = updateNest(state, nest, { ok: false, reason: '/ready returned HTTP 503' }, 1_000);
  assert.deepEqual(next.lastChange, { kind: 'bad', reason: '/ready returned HTTP 503' });
  state.nests.fixture = next;
  next = updateNest(state, nest, { ok: false, reason: '/ready returned HTTP 503' }, 2_000);
  assert.equal(next.lastChange, null);
  state.nests.fixture = next;
  next = updateNest(state, nest, { ok: true, block: 101, pollIntervalSecs: 300 }, 3_000);
  assert.deepEqual(next.lastChange, { kind: 'recovered' });
  state.nests.fixture = next;
  next = updateNest(state, nest, { ok: true, block: 102, pollIntervalSecs: 300 }, 4_000);
  assert.equal(next.lastChange, null);
});

test('200 response with an unchanged block behind tip stalls only after three poll intervals and two readings', () => {
  const state = { nests: {} };
  let next = updateNest(state, nest, { ok: true, block: 100, tip: 101, pollIntervalSecs: 300 }, 0);
  assert.equal(next.lastChange, null);
  state.nests.fixture = next;
  next = updateNest(state, nest, { ok: true, block: 100, tip: 101, pollIntervalSecs: 300 }, 900_000);
  assert.equal(next.lastChange, null);
  state.nests.fixture = next;
  next = updateNest(state, nest, { ok: true, block: 100, tip: 101, pollIntervalSecs: 300 }, 901_000);
  assert.equal(next.lastChange.kind, 'bad');
  assert.match(next.lastChange.reason, /stalled: \/ready is 200/);
});

test('an unchanged block at a moving-chain head is quiet, not stalled', () => {
  const state = { nests: {} };
  const quiet = { ok: true, block: 100, tip: 100, pollIntervalSecs: 300 };
  let next = updateNest(state, nest, quiet, 0);
  state.nests.fixture = next;
  next = updateNest(state, nest, quiet, 900_000);
  state.nests.fixture = next;
  next = updateNest(state, nest, quiet, 901_000);
  assert.equal(next.badReadings, 0);
  assert.equal(next.badReason, null);
  assert.equal(next.lastChange, null);
});

test('an unchanged block without tip retains the last_block-only stall fallback', () => {
  const state = { nests: {} };
  const withoutTip = { ok: true, block: 100, pollIntervalSecs: 300 };
  let next = updateNest(state, nest, withoutTip, 0);
  state.nests.fixture = next;
  next = updateNest(state, nest, withoutTip, 900_000);
  state.nests.fixture = next;
  next = updateNest(state, nest, withoutTip, 901_000);
  assert.equal(next.lastChange.kind, 'bad');
  assert.match(next.lastChange.reason, /stalled: \/ready is 200/);
});

test('an unchanged block behind the chain head still stalls', () => {
  const state = { nests: {} };
  const behind = { ok: true, block: 100, tip: 101, pollIntervalSecs: 300 };
  let next = updateNest(state, nest, behind, 0);
  state.nests.fixture = next;
  next = updateNest(state, nest, behind, 900_000);
  state.nests.fixture = next;
  next = updateNest(state, nest, behind, 901_000);
  assert.equal(next.lastChange.kind, 'bad');
  assert.match(next.lastChange.reason, /stalled: \/ready is 200/);
});

test('a runtime-reported stall at the chain head alerts immediately', async () => {
  const body = { ...ready, tip: 100, stalled: true };
  const options = { ...await temporaryFiles(), nests: [nest], dryRun: true, fetchImpl: fetchReady({ status: 200, body }) };
  await capture({ ...options, nowMs: 0 });
  const lines = await capture({ ...options, nowMs: 1_000 });
  assert.match(lines[0], /fixture: runtime reported stalled=true at block 100/);
});

test('a larger configured per-nest window is respected', () => {
  const wideNest = { ...nest, stallWindowMs: 1_000_000 };
  const state = { nests: {} };
  let next = updateNest(state, wideNest, { ok: true, block: 100, tip: 101, pollIntervalSecs: 60 }, 0);
  state.nests.fixture = next;
  next = updateNest(state, wideNest, { ok: true, block: 100, tip: 101, pollIntervalSecs: 60 }, 900_001);
  assert.equal(next.lastChange, null);
  state.nests.fixture = next;
  next = updateNest(state, wideNest, { ok: true, block: 100, tip: 101, pollIntervalSecs: 60 }, 1_000_001);
  assert.equal(next.lastChange, null);
  state.nests.fixture = next;
  next = updateNest(state, wideNest, { ok: true, block: 100, tip: 101, pollIntervalSecs: 60 }, 1_001_001);
  assert.equal(next.lastChange.kind, 'bad');
});

test('progress, 204, and invalid responses follow the required health semantics', () => {
  const state = { nests: {} };
  let next = updateNest(state, nest, { ok: true, block: 100, pollIntervalSecs: 300 }, 0);
  state.nests.fixture = next;
  next = updateNest(state, nest, { ok: true, block: 101, pollIntervalSecs: 300 }, 900_001);
  assert.equal(next.badReason, null);
  assert.throws(() => extractHealth({}), /last_block/);
  assert.throws(() => extractHealth({ ...ready, tip: null }), /tip/);
});

test('end-to-end fixture: no duplicate, recovery once, and state survives runs', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'nest-ready-alert-'));
  const options = {
    stateFile: path.join(directory, 'state.json'),
    lastRunFile: path.join(directory, 'last-run'),
    nests: [nest], dryRun: true, fetchImpl: fetchReady(), nowMs: 0,
  };
  await run(options);
  await run({ ...options, nowMs: 900_000 });
  await run({ ...options, nowMs: 901_000 });
  const delivered = [];
  const deliver = async (_url, request) => {
    if (request.method === 'POST') delivered.push(JSON.parse(request.body));
    return { ok: true, status: 204 };
  };
  await run({ ...options, dryRun: false, webhook: 'https://discord.example/webhook', fetchImpl: deliver, nowMs: 902_000 });
  assert.equal(delivered.length, 0);
  await run({ ...options, fetchImpl: fetchReady({ status: 200, body: { ...ready, last_block: 101 } }), nowMs: 903_000 });
  const state = JSON.parse(await readFile(options.stateFile, 'utf8'));
  assert.equal(state.nests.fixture.notified, false);
  assert.equal(await readFile(options.lastRunFile, 'utf8'), '1970-01-01T00:15:03.000Z\n');
});

test('delivery failure leaves the alert pending', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'nest-ready-alert-'));
  const options = {
    stateFile: path.join(directory, 'state.json'), lastRunFile: path.join(directory, 'last-run'),
    nests: [nest], dryRun: false, webhook: 'https://discord.example/webhook',
    fetchImpl: fetchReady({ status: 503, body: {} }), nowMs: 0,
  };
  await run(options);
  await run({ ...options, fetchImpl: async () => ({ ok: false, status: 500 }), nowMs: 1_000 });
  const state = JSON.parse(await readFile(options.stateFile, 'utf8'));
  assert.equal(state.nests.fixture.notified, false);
  assert.equal(state.nests.fixture.badReadings, 2);
});

test('failed recovery delivery is retried on the next healthy run', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'nest-ready-alert-'));
  const options = {
    stateFile: path.join(directory, 'state.json'), lastRunFile: path.join(directory, 'last-run'),
    nests: [nest], dryRun: false, webhook: 'https://discord.example/webhook',
    fetchImpl: fetchReady({ status: 503, body: {} }), nowMs: 0,
  };
  const delivered = [];
  const failRecovery = async (_url, request) => {
    if (request.method === 'POST') delivered.push(JSON.parse(request.body).content);
    return { ok: false, status: 500 };
  };
  const deliverBad = async (url, request) => request.method === 'POST'
    ? { ok: true, status: 204 }
    : fetchReady({ status: 503, body: {} })(url, request);
  await run(options);
  await run({ ...options, fetchImpl: deliverBad, nowMs: 1_000 });
  const healthyButUndeliverable = async (url, request) => request.method === 'POST'
    ? failRecovery(url, request)
    : fetchReady({ status: 200, body: { ...ready, last_block: 101 } })(url, request);
  await run({ ...options, fetchImpl: healthyButUndeliverable, nowMs: 2_000 });
  assert.equal(JSON.parse(await readFile(options.stateFile, 'utf8')).nests.fixture.notified, true);
  await run({ ...options, dryRun: false, webhook: 'https://discord.example/webhook', fetchImpl: failRecovery, nowMs: 4_000 });
  assert.equal(delivered.length, 2);
  assert.match(delivered[0], /recovered/);
  assert.match(delivered[1], /recovered/);
});

test('--test sends a TEST message without any nest transition', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'nest-ready-alert-'));
  const delivered = [];
  const fetchImpl = async (_url, request) => {
    if (request.method === 'POST') delivered.push(JSON.parse(request.body));
    return { ok: true, status: 204, text: async () => JSON.stringify(ready) };
  };
  await run({
    stateFile: path.join(directory, 'state.json'), lastRunFile: path.join(directory, 'last-run'),
    nests: [nest], test: true, webhook: 'https://discord.example/webhook', fetchImpl, nowMs: 0,
  });
  assert.equal(delivered.length, 1);
  assert.match(delivered[0].content, /^TEST /);
});

// Shapes read from the public nests on 2 December 2026 (nuthatch 5.17.0).
const history = {
  mode: 'address_history', ready: true, head: 49578602, poll_interval_secs: 60, stalled: false, stalled_backfill: [],
};

async function capture(options) {
  const lines = [];
  const original = console.log;
  console.log = (line) => lines.push(line);
  try {
    await run(options);
  } finally {
    console.log = original;
  }
  return lines;
}

async function temporaryFiles() {
  const directory = await mkdtemp(path.join(tmpdir(), 'nest-ready-alert-'));
  return { stateFile: path.join(directory, 'state.json'), lastRunFile: path.join(directory, 'last-run') };
}

test('a healthy address-history nest is read from head', () => {
  assert.deepEqual(extractHealth(history), { block: 49578602, pollIntervalSecs: 60 });
  assert.throws(() => extractHealth({ ...history, head: null }), /address_history/);
  assert.throws(() => extractHealth({ ...history, stalled: undefined }), /address_history/);
});

test('a stalled or failing address-history nest alerts without quoting its RPC error', async () => {
  const failing = [{ address: '0x1', error: 'at https://rpc.example/secret: HTTP 401' }];
  for (const body of [{ ...history, stalled: true, stalled_backfill: failing }, { ...history, stalled: true }, { ...history, stalled_backfill: failing }]) {
    const options = { ...await temporaryFiles(), nests: [nest], dryRun: true, fetchImpl: fetchReady({ status: 200, body }) };
    await capture({ ...options, nowMs: 0 });
    const lines = await capture({ ...options, nowMs: 1_000 });
    assert.match(lines[0], /fixture: address history stalled at head 49578602/);
    assert.doesNotMatch(lines.join('\n'), /rpc\.example/);
  }
});

test('every run ends with one summary line, including a quiet one', async () => {
  const options = { ...await temporaryFiles(), nests: [nest], webhook: 'https://discord.example/webhook', fetchImpl: fetchReady() };
  assert.deepEqual(await capture({ ...options, nowMs: 0 }), ['1970-01-01T00:00:00.000Z checked=1 bad=0 alerts_sent=0']);
});

test('the summary counts bad nests and only the alerts actually delivered', async () => {
  const down = fetchReady({ status: 503, body: {} });
  for (const [status, sent] of [[204, 1], [500, 0]]) {
    const fetchImpl = async (url, request) => (request.method === 'POST' ? { ok: status === 204, status } : down(url, request));
    const options = { ...await temporaryFiles(), nests: [nest], webhook: 'https://discord.example/webhook', fetchImpl };
    assert.deepEqual(await capture({ ...options, nowMs: 0 }), ['1970-01-01T00:00:00.000Z checked=1 bad=1 (fixture) alerts_sent=0']);
    const original = console.error;
    console.error = () => {};
    const lines = await capture({ ...options, nowMs: 1_000 });
    console.error = original;
    assert.equal(lines.at(-1), `1970-01-01T00:00:01.000Z checked=1 bad=1 (fixture) alerts_sent=${sent}`);
  }
});
