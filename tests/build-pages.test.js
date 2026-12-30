import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildPages, markdownToHtml } from '../build-pages.mjs';

test('the texts become headings, paragraphs, lists, bold and code, and code in the text stays text', () => {
  assert.equal(markdownToHtml('# A & B\n\nEffective date: 1 May\nContact: me@x.com\n\nTwo\nlines <script>.\n\n- **one**\n  goes on\n- `two`'),
    '<h1>A &amp; B</h1>\n<p>Effective date: 1 May<br>Contact: me@x.com</p>\n<p>Two lines &lt;script&gt;.</p>\n<ul><li><strong>one</strong> goes on</li><li><code>two</code></li></ul>');
  assert.equal(markdownToHtml('You store:\n- a\n- b\n\n1. x\n2. y'), '<p>You store:</p><ul><li>a</li><li>b</li></ul>\n<ol><li>x</li><li>y</li></ol>');
});

test('a text with a gap or "(Draft)" in its title is not published', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'okey-pages-'));
  mkdirSync(path.join(root, 'docs'));
  mkdirSync(path.join(root, 'out'));
  writeFileSync(path.join(root, 'docs/privacy.md'), '# Privacy\n\nDone.');
  writeFileSync(path.join(root, 'docs/terms.md'), '# Terms (Draft)\n\nDone.');
  writeFileSync(path.join(root, 'docs/delete-account.md'), '# Delete\n\nContact: [REPLACE_WITH_SECURITY_EMAIL]');
  assert.deepEqual(await buildPages(root, path.join(root, 'out')), ['terms.html', 'delete-account.html']);
  assert.match(readFileSync(path.join(root, 'out/privacy.html'), 'utf8'), /<title>Privacy<\/title>[\s\S]*<p>Done\.<\/p>/);
  assert.equal(existsSync(path.join(root, 'out/terms.html')), false);
});

test('the three real texts can be turned into pages', () => {
  for (const f of ['privacy', 'terms', 'delete-account']) {
    const html = markdownToHtml(readFileSync(new URL(`../docs/${f}.md`, import.meta.url), 'utf8'));
    assert.match(html, /^<h1>/);
    assert.doesNotMatch(html, /\*\*|`|(^|>)#/m, `${f}: a Markdown sign is left`);
  }
});
