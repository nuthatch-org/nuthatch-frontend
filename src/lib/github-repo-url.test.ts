import assert from 'node:assert/strict';
import test from 'node:test';
import { repoSchema } from './github-repo-url.ts';

test('accepts https GitHub repository URLs', () => {
  for (const repo of [
    'https://github.com/nuthatch-org/horizon-nest',
    'https://github.com/owner_1/repo.name',
    'https://github.com/nuthatch-org/horizon-nest/',
  ]) {
    assert.equal(repoSchema.safeParse(repo).success, true, repo);
  }
});

test('rejects repository URLs that are unsafe as links or command arguments', () => {
  for (const repo of [
    'javascript:alert(1)',
    'http://github.com/nuthatch-org/horizon-nest',
    'https://github.com.evil.example/nuthatch-org/horizon-nest',
    'https://evil.example@github.com/nuthatch-org/horizon-nest',
    'https://github.com:8443/nuthatch-org/horizon-nest',
    'https://github.com/nuthatch-org/horizon-nest;touch${IFS}/tmp/pwned',
    'https://github.com/nuthatch-org/$(touch${IFS}/tmp/pwned)',
    'https://github.com/nuthatch-\norg/horizon-nest',
    'https://github.com/nuthatch-org/horizon-nest?next=https://evil.example',
    'https://github.com/nuthatch-org/horizon-nest#fragment',
    'https://github.com/nuthatch-org/horizon-nest/extra',
    'https://github.com/nuthatch-org',
  ]) {
    assert.equal(repoSchema.safeParse(repo).success, false, repo);
  }
});
