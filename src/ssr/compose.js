/*
 * Edge-side composition of a page (EMA SSR): the Edge Delivery page HTML with the content of its dynamic
 * blocks, its header and footer links, its page header and its structured data added as server-rendered
 * HTML, so they are in the initial HTML for browsers, search engines and AI crawlers. Each addition is
 * a <div data-ssr="…"> (or a <script data-structured-data>) the frontend removes or reuses; a failing data
 * source leaves its block as delivered (fail open). Pure: the data loader is injected.
 */
import { findBlocks, linksOf, metaOf, readProperties, textOf } from './html.js';
import { normalizePath, rootOf, toPublishedPath } from './paths.js';
import {
  renderArticleJsonLd, renderChromeLinks, renderConfMedCont, renderFilterList, renderList, renderMenu, renderPageHeader,
} from './render.js';
import { LOCALES } from './paths.js';
import { decorateHead } from './head.js';

const ARTICLE_TYPES = { article: 'Article', blog: 'BlogPosting', 'press-release': 'NewsArticle' };

/** inserts html before the closing tag of the block that ends at end */
const insertIntoBlock = (html, block, content) => {
  const at = block.end - '</div>'.length;
  return html.slice(0, at) + content + html.slice(at);
};

const ssr = (kind, content) => (content ? `<div data-ssr="${kind}">${content}</div>` : '');

/**
 * @param {string} html the page as Edge Delivery delivers it
 * @param {Object} context
 * @param {string} context.path the published path
 * @param {string} context.origin the site origin, e.g. https://www.tcs.com
 * @param {URLSearchParams} [context.query]
 * @param {ReturnType<import('./data.js').createLoader>} context.load
 * @returns {Promise<{ html: string, applied: string[], errors: string[] }>}
 */
export async function composePage(html, { path, origin = '', query = new URLSearchParams(), load }) {
  const applied = [];
  const errors = [];
  if (!/<main\b/i.test(html) || /data-ssr="/.test(html)) return { html, applied, errors };
  const pagePath = normalizePath(path) || '/';
  const root = rootOf(pagePath);
  let out = html;

  // a block type at a time, last block first so the earlier positions stay valid
  const each = async (name, render) => {
    const blocks = findBlocks(out, name).reverse();
    for (const block of blocks) {
      try {
        const content = await render(block);
        if (content) {
          out = insertIntoBlock(out, block, ssr(name, content));
          applied.push(name);
        }
      } catch (err) {
        errors.push(`${name}: ${err.message}`);
      }
    }
  };
  const index = () => load.index(root);
  await each('list', async (b) => renderList(b.inner, await index(), pagePath));
  await each('filter-list', async (b) => renderFilterList(b.inner, await index(), {
    page: Number.parseInt(query.get('page'), 10) || 1, pagePath,
  }));
  await each('conf-med-cont', async (b) => {
    const [contacts, regions, configs] = await Promise.all(['contacts', 'regions', 'media-contacts-config']
      .map((s) => load.sheet(root, `data/conf-med-cont/${s}`)));
    return renderConfMedCont(b.inner, { contacts, regions, configs });
  });
  await each('fragment', async (b) => {
    const target = toPublishedPath(linksOf(b.inner)[0] || textOf(b.inner));
    if (!target || !target.startsWith('/') || target === pagePath) return '';
    return (await load.fragment(target)).replace(/<script[\s\S]*?<\/script>/gi, '');
  });

  // the page header and structured data of the article-like templates
  const template = (metaOf(out, 'sheet-page-type') || metaOf(out, 'page-type') || metaOf(out, 'template')).toLowerCase();
  if (ARTICLE_TYPES[template]) {
    const title = metaOf(out, 'meta-title') || metaOf(out, 'og:title') || textOf(out.match(/<title>([\s\S]*?)<\/title>/i)?.[1]);
    const description = metaOf(out, 'meta-description') || metaOf(out, 'description');
    const date = (metaOf(out, 'publish-date') || metaOf(out, 'publication-date')).slice(0, 10);
    let author = metaOf(out, 'author');
    const authorId = metaOf(out, 'author-id');
    if (authorId) {
      try {
        const row = (await load.sheet(root, 'data/authors')).find((r) => String(r['author-id'] || '').toLowerCase() === authorId.toLowerCase());
        author = textOf(row?.name) || author;
      } catch (err) {
        errors.push(`authors: ${err.message}`);
      }
    }
    if (!findBlocks(out, 'page-header').length) {
      const header = ssr('page-header', renderPageHeader({ title, description, date, author }));
      const at = out.search(/<main\b[^>]*>/i);
      if (header && at >= 0) {
        const open = out.slice(at).match(/<main\b[^>]*>/i)[0];
        out = `${out.slice(0, at + open.length)}${header}${out.slice(at + open.length)}`;
        applied.push('page-header');
      }
    }
    if (!/application\/ld\+json/.test(out)) {
      const canonical = out.match(/<link\s+rel="canonical"\s+href="([^"]*)"/i)?.[1] || `${origin}${pagePath}`;
      const jsonLd = renderArticleJsonLd({
        type: ARTICLE_TYPES[template], url: canonical, title, description, image: metaOf(out, 'og:image'),
        date, modified: metaOf(out, 'modified-date').slice(0, 10), author, language: metaOf(out, 'language'),
      });
      if (jsonLd) {
        out = out.replace(/<\/head>/i, `${jsonLd}</head>`);
        applied.push('structured-data');
      }
    }
  }

  // the header and footer links (their fragments load in the browser; crawlers get the links here)
  for (const [part, label] of [['nav', 'Main navigation'], ['footer', 'Footer']]) {
    const tag = part === 'nav' ? 'header' : 'footer';
    if (!new RegExp(`<${tag}\\b[^>]*>\\s*</${tag}>`, 'i').test(out)) continue;
    const own = toPublishedPath(metaOf(out, part));
    const fragmentPath = own || `${root}/references/${part}`;
    try {
      const fragment = await load.fragment(fragmentPath);
      let links = renderChromeLinks(fragment, label);
      // a TCS Header builds its menu from the query index (blocks/tcs-header): the same tree here
      const [bar] = part === 'nav' ? findBlocks(fragment, 'tcs-header') : [];
      if (bar) {
        const props = readProperties(bar.inner);
        const depth = Math.max(1, Number.parseInt(props.menudepth?.text, 10) || 3);
        let menuRoot = toPublishedPath(props.menurootpath?.links[0] || props.menurootpath?.text);
        if (!menuRoot) {
          const at = pagePath.indexOf('/curated-design-pages');
          const locale = LOCALES.find(([, code]) => pagePath === `/${code}` || pagePath.startsWith(`/${code}/`));
          menuRoot = at >= 0 ? pagePath.slice(0, at + '/curated-design-pages'.length) : `/${locale ? locale[1] : 'en'}`;
        }
        const menu = renderMenu(await index(), menuRoot, depth, label);
        links = menu || links;
      }
      if (links) {
        out = out.replace(new RegExp(`(<${tag}\\b[^>]*>)\\s*(</${tag}>)`, 'i'), `$1${ssr(tag, links)}$2`);
        applied.push(tag);
      }
    } catch (err) {
      errors.push(`${tag}: ${err.message}`);
    }
  }
  // the head's SEO and social tags from the page metadata (the browser's decorators/seo-decorator.js)
  const head = decorateHead(out, `${origin}${pagePath}`);
  if (head.changed) {
    out = head.html;
    applied.push('head');
  }
  return { html: out, applied, errors };
}

export { readProperties };
