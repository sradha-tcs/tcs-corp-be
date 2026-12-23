// End-to-end check of the edge-side rendering with the compiled function (fastly compute serve / viceroy):
// for each page, (1) with JavaScript disabled, the server-rendered content is in the page (what crawlers
// and visitors without JavaScript get); (2) with JavaScript, the page through the function looks and
// behaves as the page without it (no [data-ssr] left, same blocks, no console errors, screenshots).
// Usage: SSR=http://127.0.0.1:7677 DIRECT=http://localhost:3000 PLAYWRIGHT_CORE=<playwright-core>
//        CHROME=<chromium> node test/e2e/ssr-e2e.mjs <out dir> <path> [path ...]
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const { SSR, DIRECT, CHROME } = process.env;
const [out, ...paths] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
const results = [];
const slug = (p) => p.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');

async function visit(base, path, { js = true, width = 1440 } = {}) {
  const context = await browser.newContext({ javaScriptEnabled: js, viewport: { width, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
  const res = await page.goto(base + path, { waitUntil: 'load', timeout: 60000 });
  if (js) {
    await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 700) { window.scrollTo(0, y); await new Promise((r) => { setTimeout(r, 120); }); } window.scrollTo(0, 0); });
    await page.waitForTimeout(2500);
  }
  const info = await page.evaluate(() => ({
    ssr: document.querySelectorAll('[data-ssr]').length,
    ssrText: [...document.querySelectorAll('[data-ssr]')].map((el) => `${el.dataset.ssr}: ${el.innerText.replace(/\s+/g, ' ').slice(0, 140)}`),
    h1: [...document.querySelectorAll('h1')].map((h) => h.innerText.trim()).slice(0, 3),
    links: document.querySelectorAll('a[href]').length,
    blocks: [...document.querySelectorAll('.block[data-block-name]')].map((b) => b.dataset.blockName).join(','),
    jsonLd: document.querySelectorAll('script[type="application/ld+json"]').length,
    text: document.body.innerText.replace(/\s+/g, ' ').length,
  }));
  const shot = `${out}/${slug(path)}-${js ? 'js' : 'nojs'}-${base === SSR ? 'ssr' : 'direct'}.png`;
  await page.screenshot({ path: shot, fullPage: false });
  await context.close();
  return { status: res?.status(), xSsr: res?.headers()['x-ssr'] || '', errors, shot, ...info };
}

/** the share of pixels (0-1) that differ between two screenshots of the same size (visual regression) */
async function pixelDiff(a, b) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const share = await page.evaluate(async ([x, y]) => {
    const load = (src) => new Promise((resolve) => { const img = new Image(); img.onload = () => resolve(img); img.src = src; });
    const [i, j] = await Promise.all([load(x), load(y)]);
    if (i.width !== j.width || i.height !== j.height) return 1;
    const data = (img) => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
    const [p, q] = [data(i), data(j)];
    let diff = 0;
    for (let k = 0; k < p.length; k += 4) if (Math.abs(p[k] - q[k]) + Math.abs(p[k + 1] - q[k + 1]) + Math.abs(p[k + 2] - q[k + 2]) > 30) diff += 1;
    return diff / (p.length / 4);
  }, [a, b].map((f) => `data:image/png;base64,${readFileSync(f).toString('base64')}`));
  await context.close();
  return share;
}

for (const path of paths) {
  const noJs = await visit(SSR, path, { js: false });
  const noJsDirect = await visit(DIRECT, path, { js: false });
  const viaSsr = await visit(SSR, path);
  const direct = await visit(DIRECT, path);
  const visual = await pixelDiff(viaSsr.shot, direct.shot);
  const checks = {
    'same rendering with JavaScript (under 1% of pixels differ)': visual < 0.01,
    'content without JavaScript': noJs.ssr > 0,
    'more links without JavaScript than the page alone': noJs.links > noJsDirect.links,
    'no server content left with JavaScript': viaSsr.ssr === 0,
    'same blocks with and without the function': viaSsr.blocks === direct.blocks,
    'no new console errors': viaSsr.errors.length <= direct.errors.length,
    'one JSON-LD at most': viaSsr.jsonLd <= 1,
  };
  results.push({ path, checks, visual, passed: Object.values(checks).every(Boolean), noJs, noJsDirect, viaSsr, direct });
  console.log(path, Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', JSON.stringify(checks));
}
await browser.close();
writeFileSync(`${out}/ssr-e2e.json`, JSON.stringify(results, null, 1));
process.exit(results.every((r) => r.passed) ? 0 : 1);
