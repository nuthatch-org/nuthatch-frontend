#!/usr/bin/env node
// Public-nest health only: GET /ready, never RPC or an admin endpoint.

import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

export const DEFAULT_STALL_WINDOW_MS = 15 * 60 * 1000;
const STALL_OVERRIDES = new Map(
  Object.entries({
    // Explicit defaults document the per-nest knob; edit this map for exceptions.
    'beefy-hyperevm': DEFAULT_STALL_WINDOW_MS,
    'pharos-eth': DEFAULT_STALL_WINDOW_MS,
    'poh-registry': DEFAULT_STALL_WINDOW_MS,
    'ens-registrar': DEFAULT_STALL_WINDOW_MS,
  }),
);
// Stopped on purpose (5 Nov; the unused ones 2 Dec and 31 Dec); delete an entry if that nest is started again.
const EXCLUDED = new Set([
  'irmarket', 'rotki-demo', 'gmechain-exchange', 'arc-usdc', 'base-usdc', 'gooddollar-xdc',
  'ens-registrar', 'pharos-eth', 'beefy-hyperevm', 'poh-registry', 'base-history',
  'mpamm-monad', 'ponsfamily-v3', 'sablier-xdc', 'spendshield-aevum', 'maverick-v1-bsc',
  // The same nest under its site id and its other name, alter-gnosis.
  'gnosis-history', 'alter-gnosis',
]);
const TRANSIENT_STATUS = new Set([408, 425, 429]);

export function loadNests(source) {
  const endpoints = new Map();
  for (const match of source.matchAll(/id:\s*'([^']+)'[\s\S]*?endpoint:\s*'([^']+)'/g)) {
    endpoints.set(match[1], match[2]);
  }
  const nests = [...endpoints].filter(([id]) => !EXCLUDED.has(id)).map(([id, endpoint]) => ({
    id,
    endpoint,
    stallWindowMs:
      STALL_OVERRIDES.get(id) ?? Number(process.env.NUTHATCH_STALL_WINDOW_MS ?? DEFAULT_STALL_WINDOW_MS),
  }));
  if (!nests.length) throw new Error('No nests found in src/data/public-nests.ts');
  return nests;
}

function validHttpUrl(value, name) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error(`${name} must be HTTP(S)`);
  return url;
}

// Address-history nests answer with `head` and their own `stalled` verdict instead of `last_block`.
function addressHistoryHealth(body) {
  const { head, stalled, stalled_backfill: backfill, poll_interval_secs: seconds } = body;
  if (!Number.isSafeInteger(head) || typeof stalled !== 'boolean' || !Array.isArray(backfill)) {
    throw new Error('invalid JSON: address_history needs head, stalled and stalled_backfill');
  }
  if (!Number.isSafeInteger(seconds) || seconds <= 0) {
    throw new Error('invalid JSON: poll_interval_secs must be a positive integer');
  }
  // The nest's error strings quote RPC URLs, so they stay out of the alert.
  const fault = stalled || backfill.length
    ? `address history stalled at head ${head} (${backfill.length} address backfill(s) failing)`
    : null;
  return { block: head, pollIntervalSecs: seconds, ...(fault && { fault }) };
}

export function extractHealth(body) {
  if (body?.mode === 'address_history') return addressHistoryHealth(body);
  if (!body || typeof body !== 'object' || !Number.isSafeInteger(body.last_block)) {
    throw new Error('invalid JSON: last_block must be a safe integer');
  }
  if (body.tip !== undefined && !Number.isSafeInteger(body.tip)) {
    throw new Error('invalid JSON: tip must be a safe integer');
  }
  const seconds = body.freshness?.poll_interval_secs;
  if (seconds !== undefined && (!Number.isSafeInteger(seconds) || seconds <= 0)) {
    throw new Error('invalid JSON: freshness.poll_interval_secs must be a positive integer');
  }
  const faults = ['stalled', 'wedged'].filter((name) => body[name] === true);
  return {
    block: body.last_block,
    ...(body.tip !== undefined && { tip: body.tip }),
    pollIntervalSecs: seconds ?? null,
    ...(faults.length && { fault: `runtime reported ${faults.join('=true, ')}=true at block ${body.last_block}` }),
  };
}

export function updateNest(state, nest, observation, nowMs) {
  const previous = state.nests[nest.id] ?? {};
  const next = {
    badReadings: 0,
    notified: previous.notified ?? false,
    lastBlock: observation.block ?? previous.lastBlock ?? null,
    unchangedSince: previous.unchangedSince ?? null,
    lastChange: null,
  };
  if (observation.ok) {
    if (previous.lastBlock !== observation.block) {
      next.lastBlock = observation.block;
      next.unchangedSince = nowMs;
    } else {
      next.lastBlock = previous.lastBlock;
      next.unchangedSince = previous.unchangedSince ?? nowMs;
    }
    const windowMs = Math.max(nest.stallWindowMs, 3 * (observation.pollIntervalSecs ?? 0) * 1000);
    // A quiet chain produces no new blocks. Only falling behind its head is a stall.
    // Without a reported tip, retain the conservative last_block-only behaviour.
    const behindTip = observation.tip === undefined || observation.block < observation.tip;
    const stalled = behindTip && nowMs - next.unchangedSince >= windowMs;
    next.badReadings = stalled ? (previous.badReadings ?? 0) + 1 : 0;
    next.badReason = stalled ? `stalled: /ready is 200 but last_block stayed at ${observation.block} for ${Math.round(windowMs / 1000)} seconds` : null;
  } else {
    next.badReadings = (previous.badReadings ?? 0) + 1;
    next.badReason = observation.reason;
  }
  if (next.badReadings < 2) next.badReason = null;
  if (next.badReason && !next.notified) next.lastChange = { kind: 'bad', reason: next.badReason };
  else if (!next.badReason && next.notified) next.lastChange = { kind: 'recovered' };
  next.notified = next.lastChange ? true : next.notified;
  if (next.lastChange?.kind === 'recovered') next.notified = false;
  return next;
}

export function alertMessage(id, change) {
  return change.kind === 'bad'
    ? `🔴 ${id}: ${change.reason}`
    : `🟢 ${id}: recovered; /ready is 200 and indexing is progressing`;
}

export async function deliverAlert(webhook, message, fetchImpl) {
  const response = await fetchImpl(webhook, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'Nuthatch Alerter', content: message }),
  });
  if (!response.ok) throw new Error(`Discord webhook returned HTTP ${response.status}`);
}

async function readState(filename) {
  try {
    const state = JSON.parse(await readFile(filename, 'utf8'));
    if (!state.nests || typeof state.nests !== 'object') throw new Error('state.nests is missing');
    return state;
  } catch (error) {
    if (error.code === 'ENOENT') return { nests: {} };
    throw new Error(`Cannot read state ${filename}: ${error.message}`);
  }
}

async function saveState(filename, state) {
  const temporary = `${filename}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, filename);
}

async function fetchWithTimeout(url, options, timeoutMs, fetchImpl) {
  const response = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  return response;
}

export async function checkNest(nest, state, options) {
  const { fetchImpl, nowMs, timeoutMs, dryRun, test, webhook } = options;
  let observation;
  try {
    const response = await fetchWithTimeout(`${nest.endpoint}/ready`, {}, timeoutMs, fetchImpl);
    const text = await response.text();
    if (response.status !== 200) {
      if (response.ok || TRANSIENT_STATUS.has(response.status)) {
        throw new Error(`/ready returned HTTP ${response.status}`);
      }
      observation = { ok: false, reason: `/ready returned HTTP ${response.status}` };
    } else {
      const { fault, ...health } = extractHealth(JSON.parse(text));
      observation = fault ? { ok: false, reason: fault } : { ok: true, ...health };
    }
  } catch (error) {
    observation = { ok: false, reason: `unreachable or invalid /ready response: ${error.message}` };
  }
  const next = updateNest(state, nest, observation, nowMs);
  let sent = false;
  state.nests[nest.id] = next;
  if (next.lastChange) {
    const message = alertMessage(nest.id, next.lastChange);
    try {
      if (!dryRun) {
        if (!webhook) throw new Error('NUTHATCH_ALERT_WEBHOOK is not set');
        await deliverAlert(webhook, test ? `TEST ${message}` : message, fetchImpl);
        sent = true;
      }
      console.log(`${test ? 'TEST ' : ''}${message}${dryRun ? ' (dry-run; not sent)' : ' (sent)'}`);
    } catch (error) {
      // A failed bad alert remains unacknowledged; a failed recovery remains
      // acknowledged-bad so the next healthy run retries the recovery.
      state.nests[nest.id] = {
        ...next,
        notified: next.lastChange.kind === 'recovered',
        lastChange: next.lastChange,
      };
      console.error(`${nest.id}: alert delivery failed: ${error.message}`);
    }
  }
  return { ...observation, id: nest.id, bad: next.badReadings > 0, sent, notified: Boolean(next.lastChange), message: next.lastChange ? alertMessage(nest.id, next.lastChange) : null };
}

export async function run(options) {
  const { stateFile, lastRunFile, nests, fetchImpl = fetch, nowMs = Date.now(), dryRun = false, test = false,
    heartbeatUrl = process.env.NUTHATCH_ALERT_HEARTBEAT_URL, webhook = process.env.NUTHATCH_ALERT_WEBHOOK,
    timeoutMs = 15_000 } = options;
  const state = await readState(stateFile);
  const results = [];
  if (test && !dryRun) {
    if (!webhook) throw new Error('NUTHATCH_ALERT_WEBHOOK is not set');
    await deliverAlert(webhook, 'TEST Nuthatch public-nest readiness checker', fetchImpl);
    console.log('TEST Nuthatch public-nest readiness checker (sent)');
  }
  for (const nest of nests) {
    results.push(await checkNest(nest, state, { fetchImpl, nowMs, timeoutMs, dryRun, test, webhook }));
  }
  await saveState(stateFile, state);
  await writeFile(lastRunFile, `${new Date(nowMs).toISOString()}\n`);
  const bad = results.filter((result) => result.bad).map((result) => result.id);
  console.log(`${new Date(nowMs).toISOString()} checked=${results.length} bad=${bad.length}`
    + `${bad.length ? ` (${bad.join(',')})` : ''} alerts_sent=${results.filter((result) => result.sent).length}`);
  if (heartbeatUrl) {
    try {
      const response = await fetchWithTimeout(validHttpUrl(heartbeatUrl, 'Heartbeat URL'), {}, timeoutMs, fetchImpl);
      if (!response.ok) throw new Error(`heartbeat returned HTTP ${response.status}`);
    } catch (error) {
      console.error(`Heartbeat failed: ${error.message}`);
    }
  }
  return results;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  if ([...args].some((arg) => !['--dry-run', '--test'].includes(arg))) {
    throw new Error('Usage: node scripts/nest-ready-alert.mjs [--dry-run | --test]');
  }
  const source = await readFile(new URL('../src/data/public-nests.ts', import.meta.url), 'utf8');
  const stateFile = process.env.NUTHATCH_ALERT_STATE_FILE ?? path.resolve('.nest-ready-alert-state.json');
  const lastRunFile = process.env.NUTHATCH_ALERT_LAST_RUN_FILE ?? `${stateFile}.last-run`;
  await run({
    stateFile,
    lastRunFile,
    nests: loadNests(source),
    dryRun: args.has('--dry-run'),
    test: args.has('--test'),
  });
}

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
