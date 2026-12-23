/*
 * The server-side HTML of the dynamic blocks: semantic, escaped HTML of the content the browser builds
 * from the query index and the sheets, inside <div data-ssr="…">. The frontend removes every [data-ssr]
 * element before it decorates the page (scripts/scripts.js), so visitors with JavaScript see exactly the
 * client-rendered blocks; crawlers and visitors without JavaScript get the content in the initial HTML.
 * Pure functions, unit tested in test/render-test.js.
 */
import { escapeHtml as e, isSafeUrl, linksOf, normalizeKey, readProperties, textOf, childDivs } from './html.js';
import { normalizePath, toPublishedPath } from './paths.js';

const YES = ['yes', 'true', '1', 'on', 'y'];
const isYes = (v) => YES.includes(String(v ?? '').trim().toLowerCase());
const text = (v) => String(v ?? '').trim();
const listOf = (v) => (Array.isArray(v) ? v : String(v ?? '').split(',')).map(text).filter(Boolean);
const DEFAULT_IMAGE = /default-meta-image/;

/** a card of an index row (the frontend's PAGE_MAPPING order: card fields first, then page metadata) */
export function cardOf(row) {
  const first = (...keys) => keys.map((k) => text(row[k])).find(Boolean) || '';
  const image = first('cardImage', 'thumbnailImage', 'featuredImage', 'image');
  return {
    path: normalizePath(row.path),
    title: first('cardTitle', 'metaTitle', 'title') || normalizePath(row.path).split('/').pop().replace(/-/g, ' '),
    description: first('cardDescription', 'metaDescription', 'description'),
    eyebrow: first('eyebrow', 'category', 'contentType'),
    image: DEFAULT_IMAGE.test(image) ? '' : image,
    imageAlt: first('cardImageAlt', 'imageAlt'),
    date: /^\d{4}-\d{2}-\d{2}/.test(text(row.publishDate)) ? text(row.publishDate).slice(0, 10) : '',
    lastModified: Number(row.lastModified) || 0,
    contentType: text(row.contentType),
    pageType: text(row.sheetPageType) || text(row.pageType),
    tags: listOf(row.tags),
    featured: isYes(row.featured) || isYes(row.featureCard),
    priority: Number.parseFloat(row.priority || row.featuredPriority),
    hidden: isYes(row.hideInNav),
  };
}

/** the HTML of a list of cards */
export function cardsHtml(cards, heading = 'h3') {
  if (!cards.length) return '';
  return `<ul>${cards.map((c) => `<li><article>${
    c.eyebrow ? `<p>${e(c.eyebrow)}</p>` : ''}<${heading}><a href="${e(c.path)}">${e(c.title)}</a></${heading}>${
    c.description ? `<p>${e(c.description)}</p>` : ''}${
    c.date ? `<p><time datetime="${e(c.date)}">${e(c.date)}</time></p>` : ''}${
    c.image && isSafeUrl(c.image) ? `<img src="${e(c.image)}" alt="${e(c.imageAlt)}" loading="lazy" width="750" height="422">` : ''
  }</article></li>`).join('')}</ul>`;
}

const flag = (prop, fallback) => (prop ? isYes(prop.text) : fallback);
const intOf = (prop, fallback) => {
  const n = Number.parseInt(prop?.text, 10);
  return Number.isFinite(n) ? n : fallback;
};
const isBelow = (path, root) => (root === '/' ? path !== '/' : path.startsWith(`${root}/`));
const depthBelow = (path, root) => {
  const rest = root === '/' ? path.slice(1) : path.slice(root.length + 1);
  return rest ? rest.split('/').length : 0;
};
const hasTag = (tags, tag) => tags.some((id) => id === tag || id.startsWith(`${tag}/`));

/**
 * The List block (blocks/list): child pages, tagged pages or a fixed list, ordered and limited as the
 * frontend's blocks/list/list-data.js does (the same properties and defaults).
 * @param {string} inner the block's inner HTML
 * @param {Object[]} rows the root's query index rows
 * @param {string} currentPath the page's published path
 * @returns {string} the server-side HTML ('' when there is nothing to list)
 */
export function renderList(inner, rows, currentPath) {
  const p = readProperties(inner);
  const source = ['parent', 'fixed', 'tags'].includes(normalizeKey(p.source?.text)) ? normalizeKey(p.source.text) : 'fixed';
  const cards = rows.map(cardOf).filter((c) => c.path && !c.hidden);
  const byPath = new Map(cards.map((c) => [c.path, c]));
  let list = [];
  if (source === 'parent') {
    const parent = toPublishedPath(p.parentpath?.links[0] || p.parentpath?.text) || (flag(p.parentusecurrentpage, true) ? normalizePath(currentPath) : '');
    const depth = flag(p.directchildrenonly, true) ? 1 : Math.min(Math.max(intOf(p.childdepth, 2), 1), 10);
    list = parent ? cards.filter((c) => isBelow(c.path, parent) && depthBelow(c.path, parent) <= depth) : [];
  } else if (source === 'tags') {
    const root = toPublishedPath(p.rootpath?.links[0] || p.rootpath?.text) || (flag(p.tagsusecurrentpage, true) ? normalizePath(currentPath) : '');
    const tags = listOf(p.tags?.text);
    const depth = flag(p.includedescendants, true) ? (intOf(p.maxdepth, 0) || Infinity) : 1;
    const all = normalizeKey(p.tagmatch?.text) === 'all';
    list = root && tags.length ? cards.filter((c) => c.path !== normalizePath(currentPath) && isBelow(c.path, root)
      && depthBelow(c.path, root) <= depth
      && (all ? tags.every((t) => hasTag(c.tags, t)) : tags.some((t) => hasTag(c.tags, t)))) : [];
  } else {
    // the fixed pages: the Pages property, then the List Items' links, in their order
    const paths = [...(p.pageitems?.links || []), ...(p.pages?.links || []),
      ...childDivs(inner).filter((row) => childDivs(row).length !== 2).flatMap(linksOf)];
    const seen = new Set();
    list = paths.map((href) => toPublishedPath(href)).filter((path) => path && !seen.has(path) && seen.add(path))
      .map((path) => byPath.get(path)).filter(Boolean);
  }
  const orderBy = normalizeKey(p.orderby?.text);
  const sign = normalizeKey(p.sortorder?.text) === 'descending' ? -1 : 1;
  if (orderBy === 'title') list.sort((a, b) => sign * (a.title.localeCompare(b.title) || a.path.localeCompare(b.path)));
  else if (orderBy === 'lastmodified') list.sort((a, b) => sign * ((a.lastModified - b.lastModified) || a.path.localeCompare(b.path)));
  else if (source !== 'fixed') list.sort((a, b) => sign * a.path.localeCompare(b.path));
  const max = intOf(p.maxitems, 0);
  if (max > 0) list = list.slice(0, max);
  if (!list.length) return '';
  const label = text(p.listlabel?.text);
  return `${label ? `<h2>${e(label)}</h2>` : ''}${cardsHtml(list)}`;
}

/**
 * The Filter List block (blocks/filter-list): the pages below its root of its page types and content
 * types (or its manual pages), latest first, one page of cards, with crawlable page links (?page=N).
 * @param {string} inner
 * @param {Object[]} rows
 * @param {{ page?: number, pagePath?: string }} [options]
 */
export function renderFilterList(inner, rows, { page = 1, pagePath = '' } = {}) {
  const p = readProperties(inner);
  const perPage = Math.min(Math.max(intOf(p.cardsperpage, 9), 1), 48);
  const manual = normalizeKey(p.source?.text) === 'manual';
  const cards = rows.map(cardOf).filter((c) => c.path && !c.hidden);
  let list;
  if (manual) {
    const byPath = new Map(cards.map((c) => [c.path, c]));
    // the Pages property and the Filter List Page items (their links), as the browser reads them
    const items = childDivs(inner).filter((row) => childDivs(row).length !== 2).flatMap(linksOf);
    list = [...(p.pageitems?.links || []), ...(p.pages?.links || []), ...items]
      .map((h) => byPath.get(toPublishedPath(h))).filter(Boolean);
  } else {
    const root = toPublishedPath(p.rootpath?.links[0] || p.rootpath?.text);
    const types = (prop) => listOf(prop?.text).map((t) => normalizeKey(t.split('/').pop()));
    const pageTypes = types(p.pagetypes);
    const contentTypes = types(p.contenttypes);
    // the page itself is never listed
    list = cards.filter((c) => c.path !== normalizePath(pagePath) && (!root || isBelow(c.path, root))
      && (!pageTypes.length || pageTypes.includes(normalizeKey(c.pageType)))
      && (!contentTypes.length || contentTypes.includes(normalizeKey(c.contentType))));
  }
  const sort = normalizeKey(p.sortby?.text) || 'latest';
  if (sort === 'alphabetical') list.sort((a, b) => a.title.localeCompare(b.title));
  else if (sort === 'priority') list.sort((a, b) => (Number.isFinite(a.priority) ? a.priority : 99) - (Number.isFinite(b.priority) ? b.priority : 99));
  else list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.lastModified - a.lastModified));
  if (!list.length) return '';
  const pages = Math.max(1, Math.ceil(list.length / perPage));
  const current = Math.min(Math.max(page, 1), pages);
  const shown = list.slice((current - 1) * perPage, current * perPage);
  const link = (n, label, rel) => `<a href="${e(pagePath)}${n > 1 ? `?page=${n}` : ''}"${rel ? ` rel="${rel}"` : ''}>${e(label)}</a>`;
  const nav = pages > 1 ? `<nav aria-label="Pages"><ul>${
    current > 1 ? `<li>${link(current - 1, 'Previous page', 'prev')}</li>` : ''}${
    Array.from({ length: pages }, (_, i) => i + 1).filter((n) => n === 1 || n === pages || Math.abs(n - current) <= 2)
      .map((n) => `<li>${n === current ? `<span aria-current="page">${n}</span>` : link(n, String(n))}</li>`).join('')}${
    current < pages ? `<li>${link(current + 1, 'Next page', 'next')}</li>` : ''}</ul></nav>` : '';
  return `${cardsHtml(shown)}${nav}`;
}

/** what each region action of the Configurable Media Contacts shows (blocks/conf-med-cont) */
const ACTIONS = {
  mail: ['email'], 'mail-contact': ['email', 'phone'], contact: ['phone'],
  'name-mail-contact': ['name', 'email', 'phone'], 'name-des-mail-contact': ['name', 'description', 'email', 'phone'],
};
const telOf = (phone) => {
  const digits = text(phone).replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
  return /\d/.test(digits) ? `tel:${digits}` : '';
};

/**
 * The Configurable Media Contacts block: the regions of its media-contacts-config row with their contacts.
 * @param {string} inner
 * @param {{ contacts: Object[], regions: Object[], configs: Object[] }} sheets the data/conf-med-cont rows
 */
export function renderConfMedCont(inner, { contacts = [], regions = [], configs = [] }) {
  const p = readProperties(inner);
  const id = text(p.mediacontactsid?.text).toLowerCase();
  const config = configs.find((row) => text(row['media-contacts-id']).toLowerCase() === id);
  if (!id || !config) return '';
  const contactById = new Map(contacts.map((c) => [text(c['contact-id']).toLowerCase(), c]));
  const regionById = new Map(regions.map((r) => [text(r['region-id']).toLowerCase(), r]));
  const title = text(p.mediacontactstitle?.text) || 'Media contacts';
  const groups = Object.keys(config).filter((k) => k !== 'media-contacts-id' && !k.endsWith('-action') && text(config[k]))
    .map((col) => {
      const raw = text(config[`${col}-action`]).toLowerCase();
      const shows = new Set(ACTIONS[raw] || ACTIONS['mail-contact']);
      const people = text(config[col]).split(/[,;]/).map((s) => contactById.get(text(s).toLowerCase())).filter(Boolean)
        .map((c) => {
          const parts = [];
          if (shows.has('name') && text(c['contact-name'])) parts.push(`<p>${e(text(c['contact-name']))}</p>`);
          if (shows.has('description') && text(c['contact-desc'])) parts.push(`<p>${e(text(c['contact-desc']))}</p>`);
          if (shows.has('email')) listOf(c['email-id']).forEach((m) => parts.push(`<p><a href="mailto:${e(m)}">${e(m)}</a></p>`));
          if (shows.has('phone')) listOf(c['contact-number']).filter(telOf).forEach((n) => parts.push(`<p><a href="${e(telOf(n))}">${e(n)}</a></p>`));
          return parts.join('');
        }).filter(Boolean);
      return people.length ? `<li>${text(regionById.get(col.toLowerCase())?.['region-name']) ? `<h3>${e(text(regionById.get(col.toLowerCase())['region-name']))}</h3>` : ''}${people.join('')}</li>` : '';
    }).filter(Boolean);
  return groups.length ? `<h2>${e(title)}</h2><ul>${groups.join('')}</ul>` : '';
}

/**
 * The page header the article, blog and press release templates build from metadata
 * (decorators/template-decorator.js ensurePageHeader): its H1, description, date and author.
 * @param {{ title: string, description?: string, date?: string, author?: string }} meta
 */
export function renderPageHeader({ title, description, date, author }) {
  if (!text(title)) return '';
  return `<h1>${e(title)}</h1>${description ? `<p>${e(description)}</p>` : ''}${
    date ? `<p><time datetime="${e(date)}">${e(date)}</time></p>` : ''}${author ? `<p>${e(author)}</p>` : ''}`;
}

/**
 * The crawlable links of a header or footer fragment (its .plain.html): every safe link, with its text.
 * @param {string} fragmentHtml
 * @param {string} label the navigation's name
 */
export function renderChromeLinks(fragmentHtml, label) {
  const seen = new Set();
  const links = [...String(fragmentHtml).matchAll(/<a\b[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)]
    .map((m) => ({ href: toPublishedPath(m[1]) || m[1], label: textOf(m[2]) }))
    // links whose text is an address (a logo, a fragment reference) aren't navigation
    .filter((l) => l.label && !/^(https?:\/\/|\/)/i.test(l.label) && isSafeUrl(l.href)
      && !seen.has(`${l.href}|${l.label}`) && seen.add(`${l.href}|${l.label}`));
  if (!links.length) return '';
  return `<nav aria-label="${e(label)}"><ul>${links.map((l) => `<li><a href="${e(l.href)}">${e(l.label)}</a></li>`).join('')}</ul></nav>`;
}

/**
 * The TCS Header's tablet / mobile menu (blocks/tcs-header loadMenuTree): the pages below the menu root
 * from the query index, up to the menu depth, in the header's order, as nested lists of links.
 * @param {Object[]} rows query index rows
 * @param {string} root the menu root (published path)
 * @param {number} depth
 * @param {string} label the navigation's name
 */
export function renderMenu(rows, root, depth, label) {
  const base = root === '/' ? '' : root.replace(/\/$/, '');
  const levelOf = (path) => path.slice(base.length).split('/').filter(Boolean).length;
  const tree = { path: base || '/', children: [] };
  const nodes = new Map([[tree.path, tree]]);
  rows.map((r) => ({ path: normalizePath(r.path), title: text(r.title) }))
    .filter(({ path }) => path.startsWith(`${base}/`) && levelOf(path) >= 1 && levelOf(path) <= depth)
    .sort((x, y) => levelOf(x.path) - levelOf(y.path) || y.path.localeCompare(x.path))
    .forEach(({ path, title }) => {
      const parent = nodes.get(path.slice(0, path.lastIndexOf('/')) || '/');
      if (!parent) return;
      const node = { path, title: title || path.split('/').pop().replace(/-/g, ' '), children: [] };
      parent.children.push(node);
      nodes.set(path, node);
    });
  const list = (items) => (items.length ? `<ul>${items.map((n) => `<li><a href="${e(n.path)}">${e(n.title)}</a>${list(n.children)}</li>`).join('')}</ul>` : '');
  const html = list(tree.children);
  return html ? `<nav aria-label="${e(label)}">${html}</nav>` : '';
}

/**
 * schema.org Article JSON-LD of an article-like page (the frontend's decorators/structured-data-decorator.js
 * builds the same object; data-structured-data marks it so the browser doesn't add a second one).
 */
export function renderArticleJsonLd({ type, url, title, description, image, date, modified, author, language }) {
  if (!text(title) || !text(url)) return '';
  const data = {
    '@context': 'https://schema.org',
    '@type': type,
    headline: text(title).slice(0, 110),
    ...(text(description) ? { description: text(description) } : {}),
    ...(image && /^https?:/.test(image) && !DEFAULT_IMAGE.test(image) ? { image: [image] } : {}),
    ...(date ? { datePublished: date, dateModified: modified || date } : {}),
    ...(author ? { author: [{ '@type': 'Person', name: author }] } : {}),
    ...(language ? { inLanguage: language } : {}),
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
  };
  return `<script type="application/ld+json" data-structured-data="article">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}
