/*
 * Data for the edge-side rendering: the query index and the sheets of a root (in pages of 1,000 rows, as
 * the frontend's utils/query-index.js reads them), fragment pages (.plain.html), each fetched once per
 * request. The fetch function is injected (src/index.js uses the Edge Delivery backend with a cache TTL;
 * the tests use fixtures).
 */
import { indexUrlOf, sheetUrlOf } from './paths.js';

const PAGE_SIZE = 1000;
/** at most this many index rows are read (a guard against very large indexes) */
export const MAX_ROWS = 20000;

/** the rows of a sheet JSON; a multi-sheet JSON's named sheet, else its first */
export function sheetRows(json, sheet) {
  if (!json) return [];
  if (json[':type'] === 'multi-sheet') return (json[sheet] || json[json[':names']?.[0]])?.data || [];
  return json.data || [];
}

/**
 * @param {(path: string) => Promise<Response>} fetchPath fetches a site path from the Edge Delivery origin
 */
export function createLoader(fetchPath) {
  const memo = new Map();
  const once = (key, work) => {
    if (!memo.has(key)) memo.set(key, work().catch(() => null));
    return memo.get(key);
  };
  const json = (path) => once(`json:${path}`, async () => {
    const res = await fetchPath(path);
    if (!res.ok) throw new Error(`${path}: ${res.status}`);
    return res.json();
  });
  /** all rows of a paged JSON (query index or sheet) */
  const allRows = (path) => once(`rows:${path}`, async () => {
    const first = await json(`${path}?offset=0&limit=${PAGE_SIZE}`);
    if (!first) return [];
    const rows = [...sheetRows(first)];
    const total = Math.min(first.total || rows.length, MAX_ROWS);
    const offsets = [];
    for (let offset = PAGE_SIZE; offset < total; offset += PAGE_SIZE) offsets.push(offset);
    const pages = await Promise.all(offsets.map((offset) => json(`${path}?offset=${offset}&limit=${PAGE_SIZE}`)));
    pages.forEach((page) => rows.push(...sheetRows(page)));
    return rows;
  });
  return {
    /** the query index rows of a root */
    index: (root) => allRows(indexUrlOf(root)).then((rows) => rows || []),
    /** the rows of a root's sheet, e.g. data/authors */
    sheet: (root, name) => allRows(sheetUrlOf(root, name)).then((rows) => rows || []),
    /** the main content of a fragment page (its .plain.html) */
    fragment: (path) => once(`frag:${path}`, async () => {
      const res = await fetchPath(`${path.replace(/\.html$/, '')}.plain.html`);
      if (!res.ok) throw new Error(`${path}: ${res.status}`);
      return res.text();
    }).then((html) => html || ''),
  };
}
