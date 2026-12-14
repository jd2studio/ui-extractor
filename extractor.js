// extractor.js — loads a page in headless Chromium, captures every resource,
// rewrites URLs to relative local paths and writes a working offline copy.
const { chromium } = require('playwright');
const cheerio = require('cheerio');
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const mime = require('mime-types');

const MEDIA_EXT = new Set(['.mp4', '.webm', '.mov', '.m4v', '.ogv', '.ogg', '.mp3', '.wav', '.m4a', '.aac', '.flac']);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg', '.ico', '.bmp', '.apng']);
const FONT_EXT = new Set(['.woff', '.woff2', '.ttf', '.otf', '.eot']);
const SKIP_SCHEME = /^(data:|blob:|javascript:|mailto:|tel:|about:|#)/i;

const stripHash = (u) => u.split('#')[0];
const posixRel = (fromFile, toFile) => path.posix.relative(path.posix.dirname(fromFile), toFile) || path.posix.basename(toFile);

function category(ext, type = '') {
  ext = ext.toLowerCase();
  if (ext === '.css' || /text\/css/.test(type)) return 'css';
  if (['.js', '.mjs', '.cjs'].includes(ext) || /javascript|ecmascript/.test(type)) return 'js';
  if (IMAGE_EXT.has(ext) || /^image\//.test(type)) return 'images';
  if (FONT_EXT.has(ext) || /font/.test(type)) return 'fonts';
  if (MEDIA_EXT.has(ext) || /^(video|audio)\//.test(type)) return 'media';
  return 'other';
}

function localPathFor(absUrl, contentType) {
  const u = new URL(absUrl);
  let base = '';
  try { base = decodeURIComponent(path.posix.basename(u.pathname)); } catch { base = path.posix.basename(u.pathname); }
  base = base.replace(/[^\w.\-]+/g, '_') || 'file';
  let ext = path.extname(base);
  let stem = ext ? base.slice(0, -ext.length) : base;
  const ct = (contentType || '').split(';')[0].trim();
  if (!ext || ext.length > 6) {
    const e = mime.extension(ct);
    ext = e ? '.' + (e === 'jpeg' ? 'jpg' : e) : ext;
    if (!path.extname(base)) stem = base;
  }
  stem = stem.slice(0, 50);
  const hash = crypto.createHash('md5').update(absUrl).digest('hex').slice(0, 6);
  return `assets/${category(ext, ct)}/${stem}-${hash}${ext}`;
}

function slugForPage(pageUrl, isStart) {
  if (isStart) return 'index.html';
  const u = new URL(pageUrl);
  let s = (u.pathname + (u.search ? '_' + u.search.slice(1) : '')).replace(/^\/|\/$/g, '').replace(/[^\w\-]+/g, '_').slice(0, 80);
  return `pages/${s || 'page'}.html`;
}

function limiter(max) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= max || !queue.length) return;
    active++;
    const { fn, res, rej } = queue.shift();
    fn().then(res, rej).finally(() => { active--; next(); });
  };
  return (fn) => new Promise((res, rej) => { queue.push({ fn, res, rej }); next(); });
}

function parseCookies(str, url) {
  if (!str) return [];
  const host = new URL(url).hostname;
  return str.split(';').map((p) => p.trim()).filter(Boolean).map((p) => {
    const i = p.indexOf('=');
    return { name: p.slice(0, i), value: p.slice(i + 1), domain: host, path: '/' };
  }).filter((c) => c.name);
}

async function extract(opts, outDir, emit) {
  const progress = (patch) => opts.onProgress?.(patch);
  const checkCancelled = () => { if (opts.isCancelled?.()) { const e = new Error('Extraction cancelled by user.'); e.code = 'CANCELLED'; throw e; } };
  const startUrl = new URL(opts.url).href;
  const origin = new URL(startUrl).origin;
  const mode = opts.mode === 'faithful' ? 'faithful' : 'snapshot';
  const maxPages = Math.min(Math.max(parseInt(opts.maxPages) || 1, 1), 5);
  const maxBytes = Math.max(parseFloat(opts.maxFileMB) || 100, 1) * 1024 * 1024;
  const extractionType = ['screenshots', 'resources', 'source', 'complete'].includes(opts.extractionType) ? opts.extractionType : 'complete';
  const selectedTypes = new Set(Array.isArray(opts.resourceTypes) ? opts.resourceTypes : ['css', 'js', 'images', 'fonts', 'media']);
  const captureResources = extractionType !== 'screenshots';
  const siteDir = path.join(outDir, 'site');
  await fs.mkdir(siteDir, { recursive: true });

  progress({ stage: 'Starting browser', phase: 'browser', completedPages: 0, targetPages: maxPages, discoveredAssets: 0, completedAssets: 0 });
  emit(`Launching browser…`);
  const browser = await chromium.launch({
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
  opts.registerCancel?.(() => browser.close().catch(() => {}));
  checkCancelled();
  const mobile = opts.viewport === 'mobile';
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: mobile,
    deviceScaleFactor: 1,
    ignoreHTTPSErrors: true,
    userAgent: mobile
      ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
      : undefined,
  });
  const cookies = parseCookies(opts.cookies, startUrl);
  if (cookies.length) await context.addCookies(cookies);

  // Body cache from the browser's own network traffic (works for auth'd / dynamic assets)
  const cache = new Map();
  context.on('response', async (r) => {
    try {
      const rt = r.request().resourceType();
      if (rt === 'document' || rt === 'media' || rt === 'websocket' || rt === 'eventsource') return;
      const st = r.status();
      if (st < 200 || st >= 300 || st === 206) return;
      const url = stripHash(r.url());
      if (url.startsWith('data:') || cache.has(url)) return;
      const body = await r.body();
      if (body.length <= maxBytes) cache.set(url, { body, type: r.headers()['content-type'] || '' });
    } catch { /* redirects / aborted */ }
  });

  const net = limiter(8);
  const assets = new Map(); // url -> Promise<{rel}|null>
  const pending = [];
  let completedAssets = 0;
  let discoveredAssets = 0;
  const manifest = { source: startUrl, mode, extractionType, selectedTypes: [...selectedTypes], createdAt: new Date().toISOString(), pages: [], assets: [], skipped: [] };

  async function fetchRemote(url) {
    return net(async () => {
      if (opts.validateRequestUrl) await opts.validateRequestUrl(url);
      const ext = path.extname(new URL(url).pathname).toLowerCase();
      if (MEDIA_EXT.has(ext)) {
        try {
          const h = await context.request.fetch(url, { method: 'HEAD', timeout: 8000 });
          const len = parseInt(h.headers()['content-length'] || '0');
          if (len > maxBytes) throw new Error(`too large (${(len / 1048576).toFixed(0)} MB > limit)`);
        } catch (e) { if (/too large/.test(e.message)) throw e; }
      }
      const r = await context.request.get(url, { timeout: 25000, maxRedirects: 5, headers: { referer: startUrl } });
      if (!r.ok()) throw new Error(`HTTP ${r.status()}`);
      const body = await r.body();
      if (body.length > maxBytes) throw new Error(`too large (${(body.length / 1048576).toFixed(0)} MB)`);
      return { body, type: r.headers()['content-type'] || '' };
    });
  }

  // Download one asset; resolves to {rel} as soon as it's fetched (CSS children processed in background).
  function ensure(url) {
    const key = stripHash(url);
    if (!captureResources) return Promise.resolve(null);
    const parsed = (() => { try { return new URL(key); } catch { return null; } })();
    const guessedExt = parsed ? path.extname(parsed.pathname).toLowerCase() : '';
    const guessedCategory = category(guessedExt);
    if (guessedCategory !== 'other' && !selectedTypes.has(guessedCategory)) return Promise.resolve(null);
    if (assets.has(key)) return assets.get(key);
    const p = (async () => {
      try {
        checkCancelled();
        let entry = cache.get(key);
        if (!entry) entry = await fetchRemote(key);
        const rel = localPathFor(key, entry.type);
        const abs = path.join(siteDir, rel);
        await fs.mkdir(path.dirname(abs), { recursive: true });
        const isCss = category(path.extname(rel), entry.type) === 'css';
        const work = (async () => {
          let data = entry.body;
          if (isCss) data = Buffer.from(await rewriteCss(entry.body.toString('utf8'), key, rel));
          await fs.writeFile(abs, data);
          manifest.assets.push({ url: key, file: rel, bytes: data.length });
        })().catch((e) => manifest.skipped.push({ url: key, reason: e.message }));
        pending.push(work.then(() => { completedAssets++; progress({ stage: 'Collecting assets', phase: 'assets', completedPages: pages.length, targetPages: maxPages, discoveredAssets, completedAssets }); }));
        discoveredAssets++;
        progress({ stage: 'Collecting assets', phase: 'assets', completedPages: pages.length, targetPages: maxPages, discoveredAssets, completedAssets });
        emit(`  ↓ ${rel}`);
        return { rel };
      } catch (e) {
        manifest.skipped.push({ url: key, reason: e.message });
        emit(`  ✗ skipped ${key.slice(0, 90)} — ${e.message}`);
        return null;
      }
    })();
    assets.set(key, p);
    return p;
  }

  async function rewriteUrlValue(value, baseUrl, fromRel) {
    const v = (value || '').trim();
    if (!v || SKIP_SCHEME.test(v)) return null;
    let abs;
    try { abs = new URL(v, baseUrl); } catch { return null; }
    if (!/^https?:$/.test(abs.protocol)) return null;
    const res = await ensure(abs.href);
    if (!res) return abs.href; // keep working online if we couldn't save it
    return posixRel(fromRel, res.rel) + (abs.hash || '');
  }

  async function asyncReplace(str, re, fn) {
    const matches = [...str.matchAll(re)];
    const out = await Promise.all(matches.map((m) => fn(...m)));
    let res = '', last = 0;
    matches.forEach((m, i) => { res += str.slice(last, m.index) + out[i]; last = m.index + m[0].length; });
    return res + str.slice(last);
  }

  async function rewriteCss(text, baseUrl, fromRel) {
    const re = /url\(\s*(['"]?)(.*?)\1\s*\)|@import\s+(['"])(.*?)\3/gi;
    return asyncReplace(text, re, async (m, q, u1, q2, u2) => {
      const raw = u1 !== undefined && m.startsWith('url') ? u1 : u2;
      const nv = await rewriteUrlValue(raw, baseUrl, fromRel);
      if (!nv) return m;
      return m.toLowerCase().startsWith('@import') ? `@import "${nv}"` : `url("${nv}")`;
    });
  }

  async function rewriteSrcset(value, baseUrl, fromRel) {
    const parts = value.split(/,\s+(?=\S)|,$/).map((s) => s.trim()).filter(Boolean);
    const out = await Promise.all(parts.map(async (p) => {
      const [u, ...d] = p.split(/\s+/);
      const nv = await rewriteUrlValue(u, baseUrl, fromRel);
      return [nv || u, ...d].join(' ');
    }));
    return out.join(', ');
  }

  // ---------- Phase 1: load pages ----------
  const pages = []; // {url, rel, html, links, title}
  const requestedPages = Array.isArray(opts.selectedUrls) ? opts.selectedUrls.filter((v) => { try { const u = new URL(v); return u.origin === origin && /^https?:$/.test(u.protocol); } catch { return false; } }).slice(0, maxPages) : [];
  const queue = requestedPages.length ? requestedPages : [startUrl];
  const seen = new Set([stripHash(startUrl)]);
  let tokens = null;
  const shotDir = path.join(siteDir, '_extractor', 'screenshots');

  while (queue.length && pages.length < maxPages) {
    checkCancelled();
    const url = queue.shift();
    progress({ stage: `Capturing page ${pages.length + 1}`, phase: 'pages', completedPages: pages.length, targetPages: Math.min(maxPages, Math.max(queue.length + pages.length, 1)), discoveredAssets, completedAssets });
    emit(`Loading page ${pages.length + 1}/${maxPages}: ${url}`);
    const page = await context.newPage();
    try {
      if (opts.validateRequestUrl) {
        await page.route('**/*', async (route) => {
          try { await opts.validateRequestUrl(route.request().url()); await route.continue(); }
          catch { await route.abort('blockedbyclient'); }
        });
      }
      const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      // Do not wait for networkidle: analytics, chat widgets and streaming requests
      // can keep a page network-busy indefinitely. A short settle is faster and predictable.
      await page.waitForTimeout(500);
      if (opts.scroll !== false) {
        emit('  scrolling to trigger lazy-loaded content…');
        await page.evaluate(async () => {
          const step = Math.max(400, Math.floor(innerHeight * 0.9));
          // A bounded pass triggers common lazy-loaded images without spending
          // 18+ seconds crawling very long pages.
          for (let n = 0; n < 8; n++) {
            window.scrollBy(0, step);
            await new Promise((resolve) => setTimeout(resolve, 100));
            if (window.scrollY + innerHeight >= document.documentElement.scrollHeight - 4) break;
          }
          window.scrollTo(0, 0);
        }).catch(() => {});
        await page.waitForTimeout(250);
      }

      const finalUrl = page.url();
      let html;
      if (mode === 'faithful' && resp) {
        html = await resp.text().catch(() => null);
      }
      if (!html) {
        // Serialise CSSOM-inserted rules (CSS-in-JS) into the DOM, then grab rendered HTML
        await page.evaluate(() => {
          document.querySelectorAll('style').forEach((s) => {
            try {
              if (!s.textContent.trim() && s.sheet && s.sheet.cssRules.length)
                s.textContent = [...s.sheet.cssRules].map((r) => r.cssText).join('\n');
            } catch {}
          });
        }).catch(() => {});
        html = await page.content();
      }
      const links = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.href)).catch(() => []);
      const title = await page.title().catch(() => '');

      const rel = slugForPage(finalUrl, pages.length === 0);
      if (opts.screenshot !== false) {
        try {
          await fs.mkdir(shotDir, { recursive: true });
          await page.screenshot({ path: path.join(shotDir, rel.replace(/[\/]/g, '_').replace(/\.html$/, '.png')), fullPage: true, timeout: 20000 });
        } catch {}
      }
      if (!tokens) tokens = await collectTokens(page).catch(() => null);

      pages.push({ url: finalUrl, rel, html, links, title });
      progress({ stage: 'Capturing pages', phase: 'pages', completedPages: pages.length, targetPages: Math.min(maxPages, Math.max(queue.length + pages.length, 1)), discoveredAssets, completedAssets });
      seen.add(stripHash(finalUrl));

      if (maxPages > 1 && !requestedPages.length) {
        for (const l of links) {
          try {
            const lu = new URL(l);
            const key = stripHash(lu.href);
            if (lu.origin === origin && /^https?:$/.test(lu.protocol) && !seen.has(key) && !/\.(pdf|zip|png|jpe?g|gif|svg|webp|mp4|mp3|css|js)$/i.test(lu.pathname)) {
              seen.add(key); queue.push(lu.href);
            }
          } catch {}
        }
      }
    } catch (e) {
      checkCancelled();
      emit(`  ✗ failed to load ${url}: ${e.message}`);
      if (!pages.length) { await browser.close(); throw new Error(`Could not load ${url}: ${e.message}`); }
    } finally {
      await page.close().catch(() => {});
    }
  }

  const pageMap = new Map(pages.map((p) => [stripHash(p.url), p.rel]));

  // ---------- Phase 2: rewrite & save ----------
  progress({ stage: 'Rewriting local files', phase: 'processing', completedPages: pages.length, targetPages: pages.length, discoveredAssets, completedAssets });
  for (const pg of pages) {
    checkCancelled();
    emit(`Processing ${pg.rel}…`);
    const $ = cheerio.load(pg.html);
    let baseUrl = pg.url;
    const baseHref = $('base[href]').attr('href');
    if (baseHref) { try { baseUrl = new URL(baseHref, pg.url).href; } catch {} }

    $('base').remove();
    $('meta[http-equiv="Content-Security-Policy"]').remove();
    $('link[rel~="preload"], link[rel~="prefetch"], link[rel~="modulepreload"], link[rel~="preconnect"], link[rel~="dns-prefetch"]').remove();
    $('[integrity]').removeAttr('integrity');
    $('[crossorigin]').removeAttr('crossorigin');
    $('[nonce]').removeAttr('nonce');
    if (mode === 'snapshot') $('script, noscript').remove();

    const tasks = [];
    const attr = (sel, a, kind = 'url') => {
      $(sel).each((_, el) => {
        const v = $(el).attr(a);
        if (!v) return;
        tasks.push((async () => {
          const nv = kind === 'srcset' ? await rewriteSrcset(v, baseUrl, pg.rel) : await rewriteUrlValue(v, baseUrl, pg.rel);
          if (nv) $(el).attr(a, nv);
        })());
      });
    };

    attr('link[rel~="stylesheet"], link[rel~="icon"], link[rel~="shortcut"], link[rel~="apple-touch-icon"], link[rel~="manifest"], link[rel~="mask-icon"]', 'href');
    if (mode === 'faithful') attr('script[src]', 'src');
    attr('img[src], source[src], video[src], audio[src], track[src], embed[src], input[type="image"]', 'src');
    attr('video[poster]', 'poster');
    attr('object[data]', 'data');
    attr('image[href], use[href]', 'href');
    attr('img[srcset], source[srcset]', 'srcset', 'srcset');
    attr('link[imagesrcset]', 'imagesrcset', 'srcset');
    for (const a of ['data-src', 'data-lazy-src', 'data-original', 'data-poster', 'data-bg', 'data-image']) attr(`[${a}]`, a);
    for (const a of ['data-srcset', 'data-lazy-srcset']) attr(`[${a}]`, a, 'srcset');
    // meta images (og:image etc.)
    attr('meta[property="og:image"], meta[name="twitter:image"]', 'content');

    $('[style]').each((_, el) => {
      const v = $(el).attr('style');
      if (!/url\(/i.test(v)) return;
      tasks.push(rewriteCss(v, baseUrl, pg.rel).then((nv) => $(el).attr('style', nv)));
    });
    $('style').each((_, el) => {
      const v = $(el).html();
      if (!v || !/url\(|@import/i.test(v)) return;
      tasks.push(rewriteCss(v, baseUrl, pg.rel).then((nv) => $(el).html(nv)));
    });

    // Links: internal crawled pages → local files; everything else → absolute
    $('a[href], area[href]').each((_, el) => {
      const v = ($(el).attr('href') || '').trim();
      if (!v || SKIP_SCHEME.test(v)) return;
      try {
        const abs = new URL(v, baseUrl);
        const local = pageMap.get(stripHash(abs.href));
        $(el).attr('href', local ? posixRel(pg.rel, local) + abs.hash : abs.href);
      } catch {}
    });
    $('form[action]').each((_, el) => {
      try { $(el).attr('action', new URL($(el).attr('action'), baseUrl).href); } catch {}
    });
    $('iframe[src]').each((_, el) => {
      try { $(el).attr('src', new URL($(el).attr('src'), baseUrl).href); } catch {}
    });

    await Promise.all(tasks);
    const outFile = path.join(siteDir, pg.rel);
    await fs.mkdir(path.dirname(outFile), { recursive: true });
    await fs.writeFile(outFile, $.html());
    manifest.pages.push({ url: pg.url, file: pg.rel, title: pg.title });
  }

  // Drain background work (CSS children, writes)
  while (pending.length) { checkCancelled(); await Promise.all(pending.splice(0)); }
  checkCancelled();
  await browser.close();
  opts.registerCancel?.(null);
  progress({ stage: 'Finalizing files', phase: 'finalizing', completedPages: pages.length, targetPages: pages.length, discoveredAssets, completedAssets });

  // ---------- Extras ----------
  if (tokens) await fs.writeFile(path.join(siteDir, '_extractor', 'design-tokens.json'), JSON.stringify(tokens, null, 2)).catch(async () => {
    await fs.mkdir(path.join(siteDir, '_extractor'), { recursive: true });
    await fs.writeFile(path.join(siteDir, '_extractor', 'design-tokens.json'), JSON.stringify(tokens, null, 2));
  });
  await fs.mkdir(path.join(siteDir, '_extractor'), { recursive: true });
  await fs.writeFile(path.join(siteDir, '_extractor', 'manifest.json'), JSON.stringify(manifest, null, 2));
  await fs.writeFile(path.join(siteDir, 'README.txt'),
`Extracted from ${startUrl} on ${manifest.createdAt}
Mode: ${mode === 'snapshot' ? 'Snapshot (rendered DOM, scripts removed)' : 'Faithful (original HTML + JS kept)'}

Open it through a local server (some browsers block module scripts / fonts on file://):
  npx serve .        or        python3 -m http.server 8080

Folders: assets/css, assets/js, assets/images, assets/fonts, assets/media
_extractor/ holds manifest.json, design-tokens.json and full-page screenshots.
Use only with sites you own or have permission to copy.
`);

  const byCat = {};
  let totalBytes = 0;
  for (const a of manifest.assets) {
    const c = a.file.split('/')[1];
    byCat[c] = byCat[c] || { count: 0, bytes: 0 };
    byCat[c].count++; byCat[c].bytes += a.bytes; totalBytes += a.bytes;
  }
  progress({ stage: 'Extraction complete', phase: 'done', completedPages: pages.length, targetPages: pages.length, discoveredAssets, completedAssets });
  return { pages: manifest.pages, byCat, totalBytes, skipped: manifest.skipped, tokens, siteDir, extractionType, selectedTypes: [...selectedTypes] };
}

async function collectTokens(page) {
  return page.evaluate(() => {
    const colors = new Map(), fonts = new Map(), sizes = new Map(), radii = new Map();
    const bump = (m, k) => k && m.set(k, (m.get(k) || 0) + 1);
    const els = [...document.querySelectorAll('body *')].slice(0, 5000);
    for (const el of els) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none') continue;
      bump(colors, cs.color);
      if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') bump(colors, cs.backgroundColor);
      if (cs.borderTopWidth !== '0px' && cs.borderTopColor !== 'rgba(0, 0, 0, 0)') bump(colors, cs.borderTopColor);
      bump(fonts, cs.fontFamily.split(',')[0].replace(/["']/g, '').trim());
      bump(sizes, cs.fontSize);
      if (cs.borderRadius !== '0px') bump(radii, cs.borderRadius);
    }
    const top = (m, n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
    const hex = (rgb) => {
      const m = rgb.match(/[\d.]+/g); if (!m) return rgb;
      const [r, g, b, a] = m.map(Number);
      return '#' + [r, g, b].map((x) => Math.round(x).toString(16).padStart(2, '0')).join('') + (a !== undefined && a < 1 ? Math.round(a * 255).toString(16).padStart(2, '0') : '');
    };
    return {
      colors: top(colors, 16).map(([v, count]) => ({ value: v, hex: hex(v), count })),
      fonts: top(fonts, 8).map(([family, count]) => ({ family, count })),
      fontSizes: top(sizes, 10).map(([size, count]) => ({ size, count })),
      radii: top(radii, 6).map(([radius, count]) => ({ radius, count })),
    };
  });
}

module.exports = { extract };
