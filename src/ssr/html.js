/*
 * HTML helpers for the edge-side rendering (no DOM at the edge): escaping, and reading the block markup
 * Edge Delivery delivers (<div class="block-name …"><div><div>key</div><div>value</div></div>…</div>).
 * Pure functions, unit tested in test/html-test.js.
 */

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** text for HTML content and attribute values */
export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]);

const DECODE = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };

/** the text of an HTML fragment: tags removed, entities decoded, white space collapsed */
export function textOf(html) {
  return String(html ?? '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z0-9]+);/gi, (m, e) => {
      if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
      return DECODE[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/** the end index of the element that starts with the tag at start (nested tags of the same name counted) */
function elementEnd(html, start, tag) {
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
  re.lastIndex = start;
  let depth = 0;
  let m;
  while ((m = re.exec(html))) {
    if (m[1]) {
      depth -= 1;
      if (depth === 0) return re.lastIndex;
    } else if (!m[0].endsWith('/>')) depth += 1;
  }
  return html.length;
}

/**
 * The blocks of a name in a page: their position, opening tag and inner HTML.
 * @param {string} html
 * @param {string} name the block name (the first class)
 * @returns {{ start: number, end: number, open: string, inner: string, classes: string[] }[]}
 */
export function findBlocks(html, name) {
  const out = [];
  const re = /<div\s+class="([^"]*)"[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const classes = m[1].trim().split(/\s+/);
    if (classes[0] !== name) continue;
    const start = m.index;
    const end = elementEnd(html, start, 'div');
    out.push({ start, end, open: m[0], inner: html.slice(start + m[0].length, end - '</div>'.length), classes });
    re.lastIndex = end;
  }
  return out;
}

/** the direct child <div>s of an HTML fragment (the rows of a block, the cells of a row) */
export function childDivs(html) {
  const out = [];
  const re = /<div\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const end = elementEnd(html, m.index, 'div');
    out.push(html.slice(m.index + m[0].length, end - '</div>'.length));
    re.lastIndex = end;
  }
  return out;
}

/** a property name as the frontend reads it (utils/properties.js normalizeKey): lowercase, no separators */
export const normalizeKey = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * The properties of a key-value block (rows of two cells: name, value).
 * @param {string} inner the block's inner HTML
 * @returns {Object<string, { text: string, html: string, links: string[] }>}
 */
export function readProperties(inner) {
  const props = {};
  childDivs(inner).forEach((row) => {
    const cells = childDivs(row);
    if (cells.length !== 2) return;
    props[normalizeKey(textOf(cells[0]))] = { text: textOf(cells[1]), html: cells[1], links: linksOf(cells[1]) };
  });
  return props;
}

/** the href values of the links in an HTML fragment */
export const linksOf = (html) => [...String(html || '').matchAll(/<a\b[^>]*\bhref="([^"]*)"/gi)].map((m) => m[1]);

/** the content of a <meta name / property> of the page head */
export function metaOf(html, name) {
  const re = new RegExp(`<meta\\s+(?:name|property)="${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s+content="([^"]*)"`, 'i');
  const m = String(html).match(re);
  return m ? textOf(m[1]) : '';
}

/** a link that can be rendered: http(s), mailto, tel or a path (never javascript: or data:) */
export function isSafeUrl(href) {
  const value = String(href ?? '').trim();
  if (!value) return false;
  if (/^(https?:|mailto:|tel:)/i.test(value)) return true;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return false;
  return /^(\/|\.\.?\/|#|\?|[\w-])/.test(value);
}
