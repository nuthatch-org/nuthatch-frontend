import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

// Deliberately red until the external browser runtime supplies the real adapter.
const adapter = new URL('./saved-nest.browser.mjs', import.meta.url);

test('burrmill-wasm#32: saved nest has one writer and recovers exact event identities', async () => {
  assert.ok(existsSync(adapter),
    'Missing saved-nest.browser.mjs: local browser persistence/Resume adapter, durable snapshot reader, and mid-window barrier (see README.md)');
  const { launch } = await import(adapter.href);
  const browser = await launch({ network: 'loopback-only' });
  try {
    const baseline = await browser.uninterruptedRun();
    assert.ok(baseline.identities.length > 0, 'fixture must contain events');
    const nest = await browser.createSavedNest();
    const writer = await browser.openTab(nest);
    const contender = await browser.openTab(nest);
    await writer.pauseBeforeWindowCommit();
    await writer.resume();
    await writer.waitForWindowBarrier();
    const before = await browser.readDurableSnapshot(nest);
    assert.equal(await contender.resume(), 'writer-busy');
    await contender.waitForResumeSettled();
    assert.deepEqual(await browser.readDurableSnapshot(nest), before,
      'refused Resume must not advance durable storage');
    await writer.close();
    assert.equal(await contender.resume(), 'started');
    await contender.waitForFixtureEnd();
    const recovered = await browser.readDurableSnapshot(nest);
    assert.ok(recovered.cursor > before.cursor, 'recovery must advance storage');
    assert.deepEqual(recovered.identities.toSorted(), baseline.identities.toSorted());
    assert.equal(new Set(recovered.identities).size, recovered.identities.length,
      'replayed windows must not duplicate event identities');
    const commits = await browser.readCommitAudit(nest);
    assert.ok(commits.length > 0, 'observe real durable commits');
    assert.ok(commits.some(c => c.tab === contender.id), 'replacement must commit');
    for (const commit of commits) {
      assert.deepEqual(commit.activeWriters, [commit.tab], 'only the owner may commit');
    }
  } finally {
    await browser.close();
  }
});
