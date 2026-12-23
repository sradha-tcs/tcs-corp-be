/*
 * Tests of the edge-side rendering (src/ssr/): HTML helpers, paths, the data loader, the block renderers
 * and the page composition with real Edge Delivery pages and data (test/fixtures/site, captured by
 * test/fixtures/capture.mjs). Run with npm test (mocha).
 */
import assert from 'assert';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  childDivs, escapeHtml, findBlocks, isSafeUrl, metaOf, readProperties, textOf,
} from '../src/ssr/html.js';
import {
  indexUrlOf, isPagePath, rootOf, sheetUrlOf, toPublishedPath,
} from '../src/ssr/paths.js';
import { createLoader, sheetRows } from '../src/ssr/data.js';
import {
  cardOf, renderChromeLinks, renderConfMedCont, renderFilterList, renderList, renderPageHeader, renderArticleJsonLd,
} from '../src/ssr/render.js';
import { composePage } from '../src/ssr/compose.js';

const SITE = new URL('./fixtures/site/', import.meta.url).pathname;
const fixtureFile = (path) => join(SITE, `${path.replace(/\?/g, '__').replace(/&/g, '_')}${/\.(json|html)(\?|$)/.test(path) ? '' : '.html'}`);
const fixture = (path) => readFileSync(fixtureFile(path), 'utf8');
/** a fetch of the captured site: 404 for what wasn't captured */
const fixtureFetch = async (path) => (existsSync(fixtureFile(path))
  ? new Response(fixture(path), { status: 200 }) : new Response('', { status: 404 }));
const indexRows = JSON.parse(fixture('/design-block-master/en/query-index.json?offset=0&limit=1000')).data;

describe('html helpers', () => {
  it('escapes text for HTML and attributes', () => {
    assert.equal(escapeHtml('<a href="x">Tom & Jerry\'s</a>'), '&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;');
  });
  it('reads the text of HTML, entities decoded, scripts left out', () => {
    assert.equal(textOf('<p>A&amp;B <b>c</b><script>x()</script> &#8211; d</p>'), 'A&B c – d');
  });
  it('finds the blocks of a name with nested divs', () => {
    const html = '<div class="section"><div class="list dividers"><div><div>source</div><div>parent</div></div></div><div class="listing"></div></div>';
    const [block] = findBlocks(html, 'list');
    assert.deepEqual(block.classes, ['list', 'dividers']);
    assert.equal(html.slice(block.start, block.end), '<div class="list dividers"><div><div>source</div><div>parent</div></div></div>');
    assert.equal(findBlocks(html, 'listing').length, 1);
  });
  it('reads key-value properties with normalized names', () => {
    const props = readProperties('<div><div>parent-Path</div><div><a href="/en/insights">Insights</a></div></div><div><div>only one cell</div></div>');
    assert.equal(props.parentpath.text, 'Insights');
    assert.deepEqual(props.parentpath.links, ['/en/insights']);
    assert.equal(childDivs('<div>a</div><div><div>b</div></div>').length, 2);
  });
  it('reads metadata and rejects unsafe URLs', () => {
    assert.equal(metaOf('<meta name="page-type" content="press-release">', 'page-type'), 'press-release');
    assert.equal(metaOf('<meta property="og:title" content="A &amp; B">', 'og:title'), 'A & B');
    assert.equal(isSafeUrl(['javascript', 'alert(1)'].join(':')), false);
    assert.equal(isSafeUrl('/en/a'), true);
  });
});

describe('paths', () => {
  it('maps AEM paths of any site folder to published paths', () => {
    assert.equal(toPublishedPath('/content/tcs-corp/us/en/insights.html'), '/en/insights');
    assert.equal(toPublishedPath('/content/tcs-corp/de/de-de'), '/de-de');
    assert.equal(toPublishedPath('/content/tcs-corporate/design-block-master/en/references/tcs-header'), '/design-block-master/en/references/tcs-header');
    assert.equal(toPublishedPath('/content/dam/tcs-corp/a.jpg'), '/content/dam/tcs-corp/a.jpg');
    assert.equal(toPublishedPath('https://main--tcs-corp--sradha-tcs.aem.live/en/a?x=1'), '/en/a');
  });
  it('finds the root, its index and its sheets', () => {
    assert.equal(rootOf('/language-masters/en/careers'), '/language-masters/en');
    assert.equal(rootOf('/de-de/news'), '/de-de');
    assert.equal(rootOf('/other'), '/en');
    assert.equal(indexUrlOf('/design-block-master/en'), '/design-block-master/en/query-index.json');
    assert.equal(indexUrlOf('/de-de'), '/query-index.json');
    assert.equal(sheetUrlOf('/en', 'data/authors'), '/en/data/authors.json');
  });
  it('renders only page requests', () => {
    assert.equal(isPagePath('/en/insights'), true);
    assert.equal(isPagePath('/en/a.html'), true);
    assert.equal(isPagePath('/scripts/scripts.js'), false);
    assert.equal(isPagePath('/en/query-index.json'), false);
    assert.equal(isPagePath('/content/tcs-corp/us/en.html'), false);
  });
});

describe('data loader', () => {
  it('reads a paged index once per request and survives a missing sheet', async () => {
    let calls = 0;
    const load = createLoader(async (path) => { calls += 1; return fixtureFetch(path); });
    const rows = await load.index('/design-block-master/en');
    await load.index('/design-block-master/en');
    assert.equal(rows.length, indexRows.length);
    assert.equal(calls, 1);
    assert.deepEqual(await load.sheet('/en', 'data/missing'), []);
    assert.equal(await load.fragment('/nowhere'), '');
  });
  it('reads multi-sheet JSON', () => {
    assert.deepEqual(sheetRows({ ':type': 'multi-sheet', ':names': ['a'], a: { data: [1] } }), [1]);
  });
});

describe('renderers', () => {
  it('maps an index row to a card (card fields first, default image left out)', () => {
    const card = cardOf({ path: '/en/a/', title: 'Page', cardTitle: 'Card', image: '/default-meta-image.png', publishDate: '2026-11-20T00:00:00Z', hideInNav: 'yes' });
    assert.equal(card.path, '/en/a');
    assert.equal(card.title, 'Card');
    assert.equal(card.image, '');
    assert.equal(card.date, '2026-11-20');
    assert.equal(card.hidden, true);
  });
  it('lists child pages as the List does (depth, order, limit, hidden pages left out)', () => {
    const rows = [
      { path: '/en/insights/b', title: 'B' }, { path: '/en/insights/a', title: 'A' },
      { path: '/en/insights/a/deep', title: 'Deep' }, { path: '/en/insights/c', title: 'C', hideInNav: 'yes' },
    ];
    const inner = '<div><div>source</div><div>parent</div></div><div><div>parentPath</div><div><a href="/content/tcs-corp/us/en/insights">x</a></div></div><div><div>maxItems</div><div>1</div></div>';
    const html = renderList(inner, rows, '/en');
    assert.match(html, /href="\/en\/insights\/a">A</);
    assert.doesNotMatch(html, /Deep|>B<|>C</);
  });
  it('lists tagged pages and fixed pages', () => {
    const rows = [{ path: '/en/x', title: 'X', tags: ['tcs:topic/ai/genai'] }, { path: '/en/y', title: 'Y', tags: ['tcs:topic/cloud'] }];
    assert.match(renderList('<div><div>source</div><div>tags</div></div><div><div>rootPath</div><div>/en</div></div><div><div>tags</div><div>tcs:topic/ai</div></div>', rows, '/en/page'), />X</);
    const fixed = renderList('<div><div>source</div><div>fixed</div></div><div><div>pageItems</div><div><a href="/en/y">y</a></div></div>', rows, '/en');
    assert.match(fixed, />Y</);
    assert.doesNotMatch(fixed, />X</);
  });
  it('renders a Filter List page with crawlable page links', () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ path: `/en/news/n${i}`, title: `News ${i}`, publishDate: `2026-01-${String(i + 1).padStart(2, '0')}`, contentType: 'News' }));
    const inner = '<div><div>rootPath</div><div>/en/news</div></div><div><div>cardsPerPage</div><div>5</div></div><div><div>contentTypes</div><div>tcs-corp:content-type/news</div></div>';
    const first = renderFilterList(inner, rows, { page: 1, pagePath: '/en/newsroom' });
    assert.match(first, /News 11/);
    assert.doesNotMatch(first, /News 0</);
    assert.match(first, /href="\/en\/newsroom\?page=2" rel="next"/);
    const third = renderFilterList(inner, rows, { page: 3, pagePath: '/en/newsroom' });
    assert.match(third, /News 0</);
    assert.match(third, /rel="prev"/);
  });
  it('renders Configurable Media Contacts from its sheets as each action says', () => {
    const sheets = {
      contacts: sheetRows(JSON.parse(fixture('/language-master/en/data/conf-med-cont/contacts.json?offset=0&limit=1000'))),
      regions: sheetRows(JSON.parse(fixture('/language-master/en/data/conf-med-cont/regions.json?offset=0&limit=1000'))),
      configs: sheetRows(JSON.parse(fixture('/language-master/en/data/conf-med-cont/media-contacts-config.json?offset=0&limit=1000'))),
    };
    const html = renderConfMedCont('<div><div>media-contacts-title</div><div>TCS media contacts</div></div><div><div>media-contacts-id</div><div>media-contact-01</div></div>', sheets);
    assert.match(html, /<h2>TCS media contacts<\/h2>/);
    assert.match(html, /mailto:/);
    assert.match(html, /<h3>Europe<\/h3>/);
    assert.equal(renderConfMedCont('<div><div>media-contacts-id</div><div>none</div></div>', sheets), '');
  });
  it('renders the page header, chrome links and JSON-LD safely', () => {
    assert.equal(renderPageHeader({ title: '' }), '');
    assert.match(renderPageHeader({ title: 'A <b>', date: '2026-11-20' }), /<h1>A &lt;b&gt;<\/h1>/);
    const nav = renderChromeLinks('<a href="/content/tcs-corp/us/en/about">About</a><a href="javascript:x">Bad</a><a href="/en/about">About</a><a href="https://www.tata.com/">https://www.tata.com/</a>', 'Main');
    assert.equal(nav, '<nav aria-label="Main"><ul><li><a href="/en/about">About</a></li></ul></nav>');
    const ld = renderArticleJsonLd({ type: 'NewsArticle', url: 'https://x/en/a', title: '</script><b>' });
    assert.doesNotMatch(ld.slice(0, -9), /<\/script><b>/);
  });
});

describe('head (SEO and social tags)', () => {
  it('sets the title, description, keywords, Open Graph, X and canonical as the browser does', async () => {
    const { decorateHead, resolveKeywords } = await import('../src/ssr/head.js');
    const html = '<html><head><title>Dialog</title><meta name="description" content="Dialog d"><meta name="keywords" content="a, b"><meta name="meta-title" content="Sheet &amp; title"><meta name="meta-description" content="Sheet d"><meta name="meta-keywords" content="b, c"><meta name="keyword-action" content="merge"><meta name="og-image" content="/media/x.jpg"><meta name="canonical-url" content="/en/original"></head><body></body></html>';
    const { html: out, changed } = decorateHead(html, 'https://www.example.com/en/copy');
    assert.equal(changed, true);
    assert.match(out, /<title>Sheet &amp; title<\/title>/);
    assert.match(out, /<meta name="description" content="Sheet d">/);
    assert.match(out, /<meta name="keywords" content="a, b, c">/);
    assert.match(out, /<meta property="og:title" content="Sheet &amp; title">/);
    assert.match(out, /<meta property="og:image" content="https:\/\/www.example.com\/media\/x.jpg">/);
    assert.match(out, /<meta name="twitter:description" content="Sheet d">/);
    assert.match(out, /<link rel="canonical" href="https:\/\/www.example.com\/en\/original">/);
    assert.equal(resolveKeywords('a', 'b', ''), 'a');
    assert.equal(resolveKeywords('a', 'b', 'override'), 'b');
    assert.equal(decorateHead('<head><title>T</title></head>', 'https://x/').changed, false);
  });
});

describe('TCS Header menu', () => {
  it('builds the menu tree from the index up to its depth, in the header\'s order', async () => {
    const { renderMenu } = await import('../src/ssr/render.js');
    const rows = [{ path: '/en/a', title: 'A' }, { path: '/en/b', title: 'B' }, { path: '/en/a/x', title: 'X' }, { path: '/en/a/x/deep', title: 'Deep' }];
    assert.equal(renderMenu(rows, '/en', 2, 'Main'), '<nav aria-label="Main"><ul><li><a href="/en/b">B</a></li><li><a href="/en/a">A</a><ul><li><a href="/en/a/x">X</a></li></ul></li></ul></nav>');
    assert.equal(renderMenu(rows, '/de-de', 2, 'Main'), '');
  });
});

describe('page composition (real pages)', () => {
  const load = createLoader(fixtureFetch);
  it('adds the List cards, the header and footer links of the home page', async () => {
    const html = fixture('/design-block-master/en/curated-design-pages/home');
    const result = await composePage(html, { path: '/design-block-master/en/curated-design-pages/home', origin: 'https://www.example.com', load });
    assert.equal(result.applied.filter((a) => a === 'list').length, 4, result.applied.join());
    assert.ok(result.applied.includes('footer'), result.applied.join());
    assert.equal(result.errors.length, 0, result.errors.join());
    // its TCS Header's menu root is /language-master/en/curated-design-pages/home, which has no pages in
    // this root's index: the browser's menu is empty, and so is the server's (no header added)
    assert.equal(result.applied.includes('header'), false);
    // the page is unchanged apart from the additions
    assert.equal(result.html.replace(/<div data-ssr="[a-z-]+">[\s\S]*?<\/div>(?=<\/(header|footer|div)>)/g, '').length <= html.length, true);
    // idempotent: a composed page isn't composed again
    assert.equal((await composePage(result.html, { path: '/x', load })).applied.length, 0);
  });
  it('renders a manual Filter List without pages as the browser does: nothing', async () => {
    // both Filter Lists of this page are manual with no Filter List Page items: the browser lists no card
    const html = fixture('/design-block-master/en/block-library/filter-list/filter-list');
    const result = await composePage(html, { path: '/design-block-master/en/block-library/filter-list/filter-list', load });
    assert.equal(result.applied.includes('filter-list'), false);
    assert.equal(result.errors.length, 0);
  });
  it('adds the Filter List cards of a page below its root', async () => {
    const html = '<html><head></head><body><header></header><main><div><div class="filter-list"><div><div>rootPath</div><div>/design-block-master/en/dummy-pages/newsroom</div></div></div></div></main><footer></footer></body></html>';
    const result = await composePage(html, { path: '/design-block-master/en/dummy-pages/newsroom', load });
    assert.ok(result.applied.includes('filter-list'), result.applied.join());
    assert.match(result.html, /<div data-ssr="filter-list"><ul><li><article>/);
    assert.doesNotMatch(result.html, /href="\/design-block-master\/en\/dummy-pages\/newsroom">/);
  });
  it('adds the media contacts of a Configurable Media Contacts block', async () => {
    const html = fixture('/language-master/en/block-library/conf-med-cont/conf-med-cont-variations');
    const result = await composePage(html, { path: '/language-master/en/block-library/conf-med-cont/conf-med-cont-variations', load });
    assert.ok(result.applied.filter((a) => a === 'conf-med-cont').length >= 3, result.applied.join());
    assert.match(result.html, /data-ssr="conf-med-cont"><h2>/);
  });
  it('adds the page header H1 and the NewsArticle JSON-LD of a press release', async () => {
    const html = fixture('/design-block-master/en/block-library/templates/press-release-template');
    const result = await composePage(html, { path: '/design-block-master/en/block-library/templates/press-release-template', origin: 'https://www.example.com', load });
    assert.ok(result.applied.includes('page-header'));
    assert.ok(result.applied.includes('structured-data'));
    assert.match(result.html, /<main><div data-ssr="page-header"><h1>/);
    const ld = JSON.parse(result.html.match(/<script type="application\/ld\+json" data-structured-data="article">([\s\S]*?)<\/script>/)[1]);
    assert.equal(ld['@type'], 'NewsArticle');
  });
  it('leaves a page as delivered when the data is missing (fail open)', async () => {
    const empty = createLoader(async () => new Response('', { status: 500 }));
    const html = fixture('/design-block-master/en/curated-design-pages/home');
    const result = await composePage(html, { path: '/design-block-master/en/curated-design-pages/home', load: empty });
    assert.equal(result.html, html);
  });
});
