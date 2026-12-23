// Captures the test fixtures from the published site (real pages, query index, sheets and fragments), so the
// tests compose real Edge Delivery HTML offline: test/fixtures/site/<path>. Run again to refresh them.
// Usage: node test/fixtures/capture.mjs [origin]
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const ORIGIN = process.argv[2] || 'https://main--tcs-corp--sradha-tcs.aem.live';
const OUT = new URL('./site/', import.meta.url).pathname;
const FILES = [
  '/design-block-master/en/curated-design-pages/home',
  '/design-block-master/en/block-library/filter-list/filter-list',
  '/design-block-master/en/block-library/templates/press-release-template',
  '/language-master/en/block-library/conf-med-cont/conf-med-cont-variations',
  '/design-block-master/en/query-index.json?offset=0&limit=1000',
  '/language-master/en/data/conf-med-cont/contacts.json?offset=0&limit=1000',
  '/language-master/en/data/conf-med-cont/regions.json?offset=0&limit=1000',
  '/language-master/en/data/conf-med-cont/media-contacts-config.json?offset=0&limit=1000',
  '/design-block-master/en/data/authors.json?offset=0&limit=1000',
  '/design-block-master/en/references/tcs-header.plain.html',
  '/design-block-master/en/references/tcs-footer.plain.html',
  '/language-master/en/references/nav.plain.html',
  '/language-master/en/references/footer.plain.html',
];
const fileOf = (path) => join(OUT, `${path.replace(/\?/g, '__').replace(/&/g, '_')}${/\.(json|html)(\?|$)/.test(path) ? '' : '.html'}`);
for (const path of FILES) {
  const res = await fetch(`${ORIGIN}${path}`);
  const body = res.ok ? await res.text() : '';
  mkdirSync(dirname(fileOf(path)), { recursive: true });
  writeFileSync(fileOf(path), body);
  console.log(res.status, path, body.length);
}
export { fileOf };
