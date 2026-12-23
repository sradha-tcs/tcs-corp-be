/*
 * The site's published paths (the frontend's utils/site.js, paths.json): the root of a page (a review root
 * or a locale), its query index and its sheets, and AEM content paths as published paths. Pure.
 */

/** the review roots, each a site of its own with its own index and sheets (KB-D-068) */
export const REVIEW_ROOTS = ['/language-master/en', '/language-masters/en', '/design-block-master/en'];

/** the locales: AEM folder and published code (paths.json) */
export const LOCALES = [
  ['us/en', 'en'], ['de/de-de', 'de-de'], ['fr/fr-fr', 'fr-fr'], ['ca/fr-ca', 'fr-ca'], ['es/es-es', 'es-es'],
  ['pt/pt-pt', 'pt-pt'], ['nl/nl-nl', 'nl-nl'], ['se/sv-se', 'sv-se'], ['dk/da-dk', 'da-dk'], ['no/no-no', 'no-no'],
  ['cn/zh-cn', 'zh-cn'], ['jp/ja-jp', 'ja-jp'], ['kr/ko-kr', 'ko-kr'],
];

const within = (path, root) => path === root || path.startsWith(`${root}/`);

/** a path without its query, fragment, .html and trailing slash */
export const normalizePath = (path) => String(path || '').trim().replace(/[?#].*$/, '').replace(/\.html$/, '')
  .replace(/(.)\/$/, '$1');

/**
 * A published path of an authored value: /content/<site>/us/en/x -> /en/x, review roots unchanged,
 * full URLs of the site kept as their path.
 */
export function toPublishedPath(value, origin = '') {
  let path = normalizePath(value);
  if (origin && path.startsWith(origin)) path = path.slice(origin.length) || '/';
  if (/^https?:/i.test(path)) {
    try { path = new URL(path).pathname; } catch { return ''; }
  }
  // any site folder (/content/tcs-corp, /content/tcs-corporate, ...), not the DAM
  const site = path.match(/^\/content\/(?!dam\/)[^/]+(?=\/|$)/)?.[0];
  if (!site) return path;
  const rest = path.slice(site.length);
  const locale = LOCALES.find(([aem]) => within(rest, `/${aem}`));
  return locale ? `/${locale[1]}${rest.slice(locale[0].length + 1)}` : rest;
}

/** the root of a published page: its review root, else its locale root (default /en) */
export function rootOf(path) {
  const review = REVIEW_ROOTS.find((root) => within(path, root));
  if (review) return review;
  const locale = LOCALES.find(([, code]) => within(path, `/${code}`));
  return `/${locale ? locale[1] : 'en'}`;
}

/** the query index of a root: the review roots have their own, the locales share /query-index.json */
export const indexUrlOf = (root) => (REVIEW_ROOTS.includes(root) ? `${root}/query-index.json` : '/query-index.json');

/** a sheet of a root, e.g. data/authors -> /language-masters/en/data/authors.json */
export const sheetUrlOf = (root, name) => `${root}/${name.replace(/^\//, '')}.json`;

/** the pages the function renders: published HTML pages (no files, no AEM paths, no fragments' plain HTML) */
export function isPagePath(pathname) {
  if (pathname.startsWith('/content/') || pathname.startsWith('/.') || pathname.includes('/.')) return false;
  const last = pathname.split('/').pop();
  return !last.includes('.') || last.endsWith('.html');
}
