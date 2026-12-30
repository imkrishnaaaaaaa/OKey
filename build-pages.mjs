/**
 * Public pages of the web app, made from the texts in docs/.
 *
 * The stores and Google's brand check ask for a public privacy page, and Google Play also for a page about
 * deleting an account. A text with an open [REPLACE_WITH_...] or the word "(Draft)" in its title is left out,
 * so an unfinished legal text never goes online.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const PAGES = { 'privacy.html': 'docs/privacy.md', 'terms.html': 'docs/terms.md', 'delete-account.html': 'docs/delete-account.md' };

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (s) => escapeHtml(s)
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  .replace(/`(.+?)`/g, '<code>$1</code>');

/** The few Markdown forms these texts use: headings, paragraphs, lists, bold and code. */
export function markdownToHtml(md) {
  return md.trim().split(/\n\s*\n/).map((block) => {
    const heading = block.match(/^(#{1,3}) (.+)$/);
    if (heading) return `<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`;
    const lines = block.split('\n');
    // A paragraph may be followed by its list without an empty line.
    const first = lines.findIndex((l) => /^(- |\d+\. )/.test(l));
    const text = first < 0 ? lines : lines.slice(0, first);
    // "Effective date: ..." and "Contact: ..." stay on lines of their own.
    const facts = text.length > 1 && text.every((l) => /^[A-Z][A-Za-z ]+: /.test(l));
    const p = text.length ? `<p>${text.map(inline).join(facts ? '<br>' : ' ')}</p>` : '';
    if (first < 0) return p;
    const items = [];
    for (const l of lines.slice(first)) {
      if (/^(- |\d+\. )/.test(l)) items.push(l.replace(/^(- |\d+\. )/, ''));
      else items[items.length - 1] += ` ${l.trim()}`;
    }
    const tag = lines[first].startsWith('- ') ? 'ul' : 'ol';
    return `${p}<${tag}>${items.map((i) => `<li>${inline(i)}</li>`).join('')}</${tag}>`;
  }).join('\n');
}

const page = (title, body) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)}</title>
    <link rel="icon" href="icons/icon-192.png" type="image/png" />
    <style>
      body { max-width: 680px; margin: 0 auto; padding: 32px 20px 64px; font: 16px/1.6 system-ui, sans-serif; color: #1c1c1e; background: #fff; overflow-wrap: anywhere; }
      h1, h2 { line-height: 1.25; }
      a { color: #5a48c8; }
    </style>
  </head>
  <body>
    <p><a href="./">Open OKey</a></p>
    ${body}
  </body>
</html>
`;

/** @returns {Promise<string[]>} the pages that were left out */
export async function buildPages(root, out) {
  const left = [];
  for (const [file, source] of Object.entries(PAGES)) {
    const md = await readFile(path.join(root, source), 'utf8');
    const title = md.match(/^# (.+)$/m)?.[1] || 'OKey';
    if (md.includes('[REPLACE_WITH_') || /\(draft\)/i.test(title)) { left.push(file); continue; }
    await writeFile(path.join(out, file), page(title, markdownToHtml(md)));
  }
  return left;
}
