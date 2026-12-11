import assert from 'node:assert/strict';
import { test } from 'node:test';
import { breakableRepo } from './breakable-repo.ts';

test('repository IDs wrap after path and name separators without changing their text', () => {
  assert.equal(
    breakableRepo('nuthatch-org/subgraph-availability-oracle'),
    'nuthatch-<wbr>org/<wbr>subgraph-<wbr>availability-<wbr>oracle',
  );
  assert.equal(breakableRepo('nuthatch-indexer.com/nests/sablier-xdc').replaceAll('<wbr>', ''), 'nuthatch-indexer.com/nests/sablier-xdc');
  assert.equal(breakableRepo('nuthatch-indexer.com/x'), 'nuthatch-<wbr>indexer.<wbr>com/<wbr>x');
});

test('repository labels remain escaped when break opportunities are inserted', () => {
  assert.equal(breakableRepo('org/<unsafe>&'), 'org/<wbr>&lt;unsafe&gt;&amp;');
});
