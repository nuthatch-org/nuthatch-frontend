import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

const adapter = new URL('./saved-nest.browser.mjs', import.meta.url);

test('burrmill-wasm#32: a checkpoint alone cannot certify missing Builder rows',
  { timeout: 90_000 }, async () => {
    assert.ok(existsSync(adapter),
      'Missing saved-nest.browser.mjs: local Builder persistence and loopback RPC adapter (see README.md)');
    const { launch } = await import(adapter.href);
    const browser = await launch({ network: 'loopback-only' });
    try {
      const expected = browser.fixture.identities.toSorted();
      assert.ok(expected.length > 1);
      assert.equal(new Set(expected).size, expected.length);
      const nest = await browser.createSavedNest();
      const writer = await browser.openTab(nest);
      assert.equal(await writer.resume(), 'started');
      await writer.waitForFixtureEnd();
      assert.deepEqual((await writer.queryIdentities()).toSorted(), expected);
      await writer.close();

      // Keep the worker stopped until the damage and checkpoint are verified.
      const storage = await browser.openStorageInspector(nest);
      const before = await browser.readDurableSnapshot(nest);
      assert.deepEqual(before.identities.toSorted(), expected);
      await storage.evaluate(async () => {
        const { rowFiles, checkpoint } = await window.fixtureFiles();
        if (!rowFiles.length) throw Error('No synthetic row files');
        const read = async file => new Uint8Array(await (await file.getFile()).arrayBuffer());
        const original = await read(checkpoint);
        if (!original.length) throw Error('Empty checkpoint');
        for (const file of rowFiles) {
          if (await file.isSameEntry(checkpoint) || !(await file.getFile()).size)
            throw Error('Expected separate, populated row files');
        }
        for (const file of rowFiles) {
          const stream = await file.createWritable({ keepExistingData: true });
          await stream.truncate(0);
          await stream.close();
          if ((await file.getFile()).size !== 0) throw Error('Truncation failed');
        }
        const retained = await read(checkpoint);
        if (retained.length !== original.length || original.some((b, i) => retained[i] !== b))
          throw Error('Checkpoint changed');
      });

      await browser.rpc.setAvailable(false);
      const reader = await browser.openTab(nest);
      await reader.page.reload();
      await reader.waitForRestoreSettled();
      const offline = await reader.observeTable();
      assert.equal(typeof offline.fullyIndexed, 'boolean');

      await browser.rpc.setAvailable(true);
      await reader.resume();
      await reader.waitForFixtureEnd();
      assert.deepEqual((await reader.queryIdentities()).toSorted(), expected);
      const recovered = await browser.readDurableSnapshot(nest);
      assert.equal(recovered.cursor, before.cursor);
      assert.deepEqual(recovered.identities.toSorted(), expected);
      if (offline.fullyIndexed) {
        assert.deepEqual(offline.identities.toSorted(), expected,
          'Builder marked missing or incomplete rows fully indexed offline');
      }
    } finally {
      await browser.close();
    }
  });
