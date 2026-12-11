import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const script = fileURLToPath(new URL('./nest-alert-heartbeat.sh', import.meta.url));

async function fixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'heartbeat-'));
  const posts = [];
  const discord = { status: 200 };
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      posts.push(JSON.parse(body).content);
      response.writeHead(discord.status).end('{"id":"42"}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const hook = path.join(dir, 'hook');
  await writeFile(hook, `http://127.0.0.1:${server.address().port}/hook\n`);
  const run = (mode, env = {}) =>
    promisify(execFile)(script, [mode], {
      env: { PATH: process.env.PATH, NEST_HEARTBEAT_DIR: dir, NEST_HEARTBEAT_WEBHOOK_FILE: hook, ...env },
    });
  const age = async (seconds) => {
    const then = new Date(Date.now() - seconds * 1000);
    await utimes(path.join(dir, 'last'), then, then);
  };
  return { dir, posts, discord, run, age };
}

test('a heartbeat older than 45 minutes alerts once, and its return recovers once', async (t) => {
  const { posts, run, age } = await fixture(t);
  await run('record');
  await age(2640);
  await run('check');
  assert.deepEqual(posts, []);
  await age(2760);
  assert.match((await run('check')).stdout, /sent message 42/);
  await run('check');
  assert.equal(posts.length, 1);
  assert.match(posts[0], /^🔴 nest alert host: no completed check for 46 minutes/);
  await run('record');
  await run('check');
  await run('check');
  assert.equal(posts.length, 2);
  assert.match(posts[1], /^🟢 nest alert host: heartbeat is back/);
});

test('a missing heartbeat is lost, and a test marker prefixes the message', async (t) => {
  const { dir, posts, run } = await fixture(t);
  await writeFile(path.join(dir, 'test'), '');
  await run('check');
  assert.match(posts[0], /^TEST 🔴 nest alert host: no heartbeat recorded/);
});

test('a refused delivery is retried on the next run', async (t) => {
  const { posts, discord, run } = await fixture(t);
  discord.status = 500;
  await assert.rejects(run('check'));
  discord.status = 200;
  await run('check');
  await run('check');
  assert.equal(posts.length, 2);
});

test('the forced record ignores whatever command the client asked for', async (t) => {
  const { dir, posts, run } = await fixture(t);
  const marker = path.join(dir, 'pwned');
  await run('record', { SSH_ORIGINAL_COMMAND: `touch ${marker}` });
  assert.equal(existsSync(marker), false);
  assert.equal(existsSync(path.join(dir, 'last')), true);
  assert.deepEqual(posts, []);
  await assert.rejects(run('anything-else'), { code: 2 });
});
