/*
Copyright 2025 Adobe. All rights reserved.
This file is licensed to you under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License. You may obtain a copy
of the License at http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software distributed under
the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
OF ANY KIND, either express or implied. See the License for the specific language
governing permissions and limitations under the License.
*/

/// <reference types="@fastly/js-compute" />

/*
 * TCS.com edge-side rendering (EMA SSR): the CDN routes the site's HTML page requests here
 * (config/cdn.yaml); the function fetches the page from the Edge Delivery origin, adds the server-rendered
 * HTML of the dynamic blocks (src/ssr/compose.js) and returns it. Everything else passes through. A
 * failure never breaks the page: the origin's response is returned unchanged (x-ssr: bypass / error).
 */
import { CacheOverride } from 'fastly:cache-override';
import * as response from './lib/response.js';
import { log } from './lib/log.js';
import { setting } from './lib/settings.js';
import { weatherHandler } from './weather.js';
import { createLoader } from './ssr/data.js';
import { composePage } from './ssr/compose.js';
import { isPagePath } from './ssr/paths.js';

/** the Edge Delivery origin (config/edgeFunctions.yaml origins) */
const BACKEND = 'eds';

addEventListener('fetch', (event) => event.respondWith(handleRequest(event)));

async function handleRequest(event) {
  const req = event.request;
  const url = new URL(req.url);
  let finalResponse;
  try {
    if (url.pathname === '/ssr-health' && req.method === 'GET') {
      finalResponse = new Response('ok', { status: 200, headers: { 'cache-control': 'no-store' } });
    } else if (url.pathname === '/hello-world' && req.method === 'GET') {
      // the boilerplate's examples, kept (config/cdn.yaml routes them)
      finalResponse = new Response('Hello World from the edge!', { status: 200 });
    } else if (url.pathname === '/weather' && req.method === 'GET') {
      finalResponse = await weatherHandler(req, event.client);
    } else if (['GET', 'HEAD'].includes(req.method)) {
      finalResponse = await renderPage(req, url);
    } else {
      finalResponse = await fetch(req, { backend: BACKEND });
    }
  } catch (err) {
    console.log(err);
    finalResponse = response.error();
  }
  log(req, finalResponse);
  return finalResponse;
}

async function renderPage(req, url) {
  const origin = setting('EDS_ORIGIN');
  const ttl = Number.parseInt(setting('DATA_TTL'), 10) || 300;
  const target = origin ? new URL(url.pathname + url.search, origin) : url;
  // the visitor's headers without host (the origin's own) and accept-encoding (the body is rewritten)
  const forward = new Headers(req.headers);
  forward.delete('host');
  forward.delete('accept-encoding');
  const page = await fetch(new Request(target, { headers: forward }), { backend: BACKEND });
  const type = page.headers.get('content-type') || '';
  if (!isPagePath(url.pathname) || page.status !== 200 || !type.includes('text/html')) return page;
  // the data: the same origin, cached at the edge for DATA_TTL seconds
  const load = createLoader((path) => fetch(new Request(new URL(path, target.origin)), {
    backend: BACKEND, cacheOverride: new CacheOverride('override', { ttl }),
  }));
  const html = await page.text();
  const headers = new Headers(page.headers);
  headers.delete('content-length');
  try {
    const result = await composePage(html, {
      path: url.pathname, origin: `${url.protocol}//${url.host}`, query: url.searchParams, load,
    });
    headers.set('x-ssr', result.applied.length ? `rendered: ${[...new Set(result.applied)].join(', ')}` : 'none');
    if (result.errors.length) headers.set('x-ssr-errors', String(result.errors.length));
    return new Response(req.method === 'HEAD' ? null : result.html, { status: 200, headers });
  } catch (err) {
    console.log(err);
    headers.set('x-ssr', 'error');
    return new Response(req.method === 'HEAD' ? null : html, { status: 200, headers });
  }
}
