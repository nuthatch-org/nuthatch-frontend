import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepFlags } from './keep-flags.mjs';

const nw = (s) => `<span class="nw">${s}</span>`;

test('a flag stays whole in prose and in inline code', () => {
  assert.equal(keepFlags('<p>pass --flight now</p>'), `<p>pass ${nw('--flight')} now</p>`);
  assert.equal(keepFlags('<code>nuthatch dev --hot-store</code>'), `<code>nuthatch dev ${nw('--hot-store')}</code>`);
});

test('short hyphenated words are kept only inside code', () => {
  assert.equal(keepFlags('<p>self-hosted <code>port-emit</code></p>'), `<p>self-hosted <code>${nw('port-emit')}</code></p>`);
});

test('a long token stays breakable, apart from its flag', () => {
  const url = 'nuthatch-x86_64-unknown-linux-gnu.tar.gz';
  assert.equal(keepFlags(`<code>${url}</code>`), `<code>${url}</code>`);
  assert.equal(keepFlags('<code>--rpc=https://example.org/a/long/path</code>'), `<code>${nw('--rpc')}=https://<wbr>example.org/<wbr>a/<wbr>long/<wbr>path</code>`);
});

test('attributes, pre blocks, scripts and comments are left alone', () => {
  const html = '<button data-copy="x --chain <y>">a</button><pre><code>--chain</code></pre><script>i--;"--a"</script><!-- --b -->';
  assert.equal(keepFlags(html), html);
});

test('highlighted blocks keep hyphenated words whole and may break after a slash', () => {
  const out = keepFlags('<pre class="astro-code" style="a:b"><code><span style="c:d">curl --dry-run https://nuthatch-indexer.com/x</span></code></pre>');
  assert.equal(out, '<pre class="astro-code" style="a:b"><code><span style="c:d">curl <span class="nw">--dry-run</span> https:/' +
    '/<wbr><span class="nw">nuthatch-indexer.com</span>/<wbr>x</span></code></pre>');
});

test('a long path in inline code breaks after a slash, not inside release.yml', () => {
  assert.equal(keepFlags('<code>nuthatch-org/nuthatch/.github/workflows/release.yml</code>'),
    `<code>${nw('nuthatch-org')}/<wbr>nuthatch/<wbr>.github/<wbr>workflows/<wbr>release.yml</code>`);
});
