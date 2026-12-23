/*
 * The page head as the frontend's decorators/seo-decorator.js sets it in the browser, set on the server: the
 * title and description from meta-title / meta-description, keywords as keyword-action says, Open Graph,
 * X (Twitter) and the canonical URL. Crawlers that don't run JavaScript read these tags. The browser sets the
 * same values again (no change for visitors). Pure, unit tested in test/ssr-test.js.
 */
import { escapeHtml as e, metaOf } from './html.js';

const keywordsOf = (value) => String(value || '').split(',').map((k) => k.trim()).filter(Boolean);

/** utils/keywords.js resolveKeywords: default (the dialog's win), override (the sheet's win), merge (both) */
export function resolveKeywords(dialog, sheet, action) {
  const fromDialog = keywordsOf(dialog);
  const fromSheet = keywordsOf(sheet);
  const mode = ['override', 'merge'].includes(String(action || '').trim().toLowerCase()) ? action.trim().toLowerCase() : 'default';
  if (mode === 'override') return (fromSheet.length ? fromSheet : fromDialog).join(', ');
  if (mode === 'merge') {
    const seen = new Set();
    return [...fromDialog, ...fromSheet].filter((k) => !seen.has(k.toLowerCase()) && seen.add(k.toLowerCase())).join(', ');
  }
  return (fromDialog.length ? fromDialog : fromSheet).join(', ');
}

const absolute = (value, base) => {
  if (!value) return '';
  try {
    const url = new URL(value, base);
    return /^https?:$/.test(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
};

/** sets (replaces or adds) a <meta> of the head */
function setMeta(html, name, content) {
  if (!content) return html;
  const attr = name.startsWith('og:') ? 'property' : 'name';
  const tag = `<meta ${attr}="${e(name)}" content="${e(content)}">`;
  const re = new RegExp(`<meta\\s+${attr}="${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>`, 'i');
  return re.test(html) ? html.replace(re, tag) : html.replace(/<\/head>/i, `${tag}</head>`);
}

/**
 * @param {string} html the page
 * @param {string} pageUrl the page's URL (for absolute image and canonical URLs)
 * @returns {{ html: string, changed: boolean }}
 */
export function decorateHead(html, pageUrl) {
  const m = (name) => metaOf(html, name);
  const first = (...names) => names.map(m).find(Boolean) || '';
  let out = html;
  const title = m('meta-title');
  if (title) out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${e(title)}</title>`);
  out = setMeta(out, 'description', m('meta-description'));
  out = setMeta(out, 'keywords', resolveKeywords(m('keywords'), m('meta-keywords'), m('keyword-action')));
  out = setMeta(out, 'og:title', first('og-title', 'meta-title'));
  out = setMeta(out, 'og:description', first('og-description', 'meta-description'));
  out = setMeta(out, 'og:image', absolute(m('og-image'), pageUrl));
  out = setMeta(out, 'og:type', m('og-type'));
  out = setMeta(out, 'twitter:card', m('twitter-card'));
  out = setMeta(out, 'twitter:title', first('twitter-title', 'og-title', 'meta-title'));
  out = setMeta(out, 'twitter:description', first('twitter-description', 'og-description', 'meta-description'));
  out = setMeta(out, 'twitter:image', absolute(first('twitter-image', 'og-image'), pageUrl));
  const canonical = absolute(m('canonical-url'), pageUrl);
  if (canonical) {
    const link = `<link rel="canonical" href="${e(canonical)}">`;
    out = /<link\s+rel="canonical"[^>]*>/i.test(out) ? out.replace(/<link\s+rel="canonical"[^>]*>/i, link) : out.replace(/<\/head>/i, `${link}</head>`);
    out = setMeta(out, 'og:url', canonical);
  }
  return { html: out, changed: out !== html };
}
