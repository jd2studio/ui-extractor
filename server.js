// server.js — web UI, extraction API, and extracted-site preview on one public port
const express = require('express');
const archiver = require('archiver');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { extract } = require('./extractor');

const PORT = parseInt(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const OUT = path.join(__dirname, 'output');
fs.mkdirSync(OUT, { recursive: true });

const jobs = new Map();
const JOB_STORE = path.join(OUT, '_jobs');
fs.mkdirSync(JOB_STORE, { recursive: true });
const ID_RE = /^[a-f0-9]{12}$/;

function persistJob(job) {
  // Small atomic snapshot: a process restart should not turn a known job into
  // an unexplained 404. Active jobs are marked interrupted during recovery.
  const snapshot = {
    id: job.id, status: job.status, logs: job.logs.slice(-500), url: job.url,
    startedAt: job.startedAt, updatedAt: Date.now(), result: job.result,
    error: job.error, progress: job.progress,
  };
  const target = path.join(JOB_STORE, `${job.id}.json`);
  const temp = `${target}.tmp`;
  try { fs.writeFileSync(temp, JSON.stringify(snapshot)); fs.renameSync(temp, target); }
  catch (err) { console.error('Could not persist job state:', err.message); }
}

function restoreJobs() {
  try {
    for (const name of fs.readdirSync(JOB_STORE)) {
      if (!/^[a-f0-9]{12}\.json$/.test(name)) continue;
      try {
        const saved = JSON.parse(fs.readFileSync(path.join(JOB_STORE, name), 'utf8'));
        if (!saved.id || !ID_RE.test(saved.id)) continue;
        if (saved.status === 'running' || saved.status === 'cancelling') {
          saved.status = 'interrupted';
          saved.error = 'The server restarted while this extraction was running. Start a new extraction.';
          saved.logs = [...(saved.logs || []), 'Extraction interrupted because the server restarted.'];
          persistJob(saved);
        }
        jobs.set(saved.id, { ...saved, cancelBrowser: null, cancelRequested: false });
      } catch (err) { console.error(`Could not restore job ${name}:`, err.message); }
    }
  } catch (err) { console.error('Could not restore job history:', err.message); }
}
restoreJobs();


async function discoverPages(targetUrl) {
  const browser = await require('playwright').chromium.launch({
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true });
    const response = await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(400);
    const base = new URL(page.url());
    const inspection = await page.evaluate(() => {
      const links = [...document.querySelectorAll('a[href]')].map((a) => ({
        url: a.href,
        label: (a.innerText || a.getAttribute('aria-label') || a.title || '').trim().replace(/\s+/g, ' ').slice(0, 120),
      })).filter((item) => item.url);
      const passwordInputs = document.querySelectorAll('input[type="password"]').length;
      const forms = [...document.forms];
      const loginForm = forms.some((form) => form.querySelector('input[type="password"]') && form.querySelector('input[type="email"],input[name*="user" i],input[name*="email" i],input[autocomplete="username"]'));
      const bodyText = (document.body?.innerText || '').slice(0, 12000).toLowerCase();
      const loginWords = /\b(sign in|log in|login|sign up|create account)\b/.test(bodyText);
      const pathLooksAuth = /\/(login|log-in|signin|sign-in|auth)(\/|$)/i.test(location.pathname);
      const appShell = !!(document.querySelector('#__next, #root, [data-reactroot], [ng-version], #app'));
      return { links, passwordInputs, loginForm, loginWords, pathLooksAuth, appShell, title: document.title || '' };
    });
    const found = inspection.links;
    const status = response?.status?.() || 0;
    const authRedirect = /\/(login|log-in|signin|sign-in|auth)(\/|$)/i.test(base.pathname);
    const signals = [];
    if (inspection.passwordInputs > 0) signals.push(`${inspection.passwordInputs} password field(s) detected`);
    if (inspection.loginForm) signals.push('A username/email and password form was detected');
    if (inspection.pathLooksAuth || authRedirect) signals.push('The page URL looks like an authentication route');
    if (status === 401 || status === 403) signals.push(`The page returned HTTP ${status}`);
    const protectedLikely = inspection.passwordInputs > 0 || inspection.loginForm || inspection.pathLooksAuth || authRedirect || status === 401 || status === 403;
    const detection = {
      protectedLikely,
      confidence: protectedLikely ? (inspection.loginForm || status === 401 || status === 403 ? 'high' : 'medium') : 'low',
      signals,
      httpStatus: status,
      finalUrl: base.href,
      appShell: inspection.appShell,
      title: inspection.title,
      note: protectedLikely ? 'This page may require an authenticated session. Extraction can capture visible content, but it cannot reproduce private APIs, server-side logic, or account permissions.' : (inspection.appShell ? 'A client-rendered application shell was detected. Some content may load dynamically and may not be fully captured.' : 'No obvious login protection was detected. This does not guarantee that every page or resource is public.')
    };
    const pages = [{ url: base.href, label: 'Homepage', title: await page.title().catch(() => '') }];
    const seen = new Set([base.href.split('#')[0]]);
    for (const item of found) {
      try {
        const u = new URL(item.url, base.href);
        u.hash = '';
        if (!['http:', 'https:'].includes(u.protocol) || u.origin !== base.origin) continue;
        if (/\.(pdf|zip|png|jpe?g|gif|svg|webp|mp4|mp3|css|js|ico|woff2?)$/i.test(u.pathname)) continue;
        if (seen.has(u.href)) continue;
        seen.add(u.href);
        pages.push({ url: u.href, label: item.label || u.pathname || 'Page', title: '' });
        if (pages.length >= 101) break;
      } catch {}
    }
    return { pages, detection };
  } finally {
    await browser.close().catch(() => {});
  }
}

const app = express();

// Render health checks must remain accessible even when app password protection is enabled.
app.get('/health', (_req, res) => res.status(200).json({ ok: true }));

app.use(express.json({ limit: '100kb' }));

// Serve extracted websites on this same public origin (Render exposes one port).
app.use('/preview/:id', (req, res, next) => {
  if (!ID_RE.test(req.params.id)) return res.status(404).end();
  // Previewed pages are untrusted content. Sandboxing gives them an opaque origin
  // so their scripts cannot call the extractor's same-origin API with app credentials.
  res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads');
  express.static(path.join(OUT, req.params.id, 'site'), { index: 'index.html' })(req, res, next);
});

// Frontend: single-file React app in public/index.html (no build step).
// React, ReactDOM and htm are served from node_modules so the UI needs no CDN for scripts.
const NM = path.join(__dirname, 'node_modules');
const vendor = { 'react.js': 'react/umd/react.production.min.js', 'react-dom.js': 'react-dom/umd/react-dom.production.min.js', 'htm.js': 'htm/dist/htm.umd.js' };
app.get('/vendor/:file', (req, res, next) => {
  const rel = Object.prototype.hasOwnProperty.call(vendor, req.params.file) && vendor[req.params.file];
  if (!rel) return next();
  res.sendFile(path.join(NM, rel), { maxAge: '1d' });
});
app.use(express.static(path.join(__dirname, 'public')));


app.post('/api/discover', async (req, res) => {
  let target;
  try {
    const raw = String((req.body || {}).url || '').trim();
    const normalized = /^[a-z]+:\/\//i.test(raw)
      ? raw
      : (/^(localhost|\d+\.\d+\.\d+\.\d+)(:|\/|$)/i.test(raw) ? 'http://' : 'https://') + raw;
    target = new URL(normalized);
    if (!['http:', 'https:'].includes(target.protocol)) throw new Error();
  } catch {
    return res.status(400).json({ error: 'Enter a valid http(s) URL.' });
  }
  try {
    const result = await discoverPages(target.href);
    res.json({ pages: result.pages, total: result.pages.length, detection: result.detection });
  } catch (err) {
    res.status(502).json({ error: `Could not discover pages: ${err.message}` });
  }
});

app.post('/api/extract', (req, res) => {
  const b = req.body || {};
  let url;
  try {
    const raw = String(b.url || '').trim();
    url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : (/^(localhost|\d+\.\d+\.\d+\.\d+)(:|\/|$)/i.test(raw) ? 'http://' : 'https://') + raw);
    if (!/^https?:$/.test(url.protocol)) throw new Error();
  } catch {
    return res.status(400).json({ error: 'Enter a valid http(s) URL.' });
  }
  const id = crypto.randomBytes(6).toString('hex');
  const selectedUrls = Array.isArray(b.selectedUrls) ? [...new Set(b.selectedUrls.map((v) => { try { const u = new URL(String(v)); return u.origin === url.origin && /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; } }).filter(Boolean))].slice(0, 2) : [];
  const job = { id, status: 'running', logs: [], url: url.href, startedAt: Date.now(), result: null, error: null, progress: { stage: 'Queued', phase: 'queued', completedPages: 0, targetPages: selectedUrls.length || Math.min(Math.max(parseInt(b.maxPages) || 1, 1), 2), discoveredAssets: 0, completedAssets: 0 }, cancelBrowser: null, cancelRequested: false };
  jobs.set(id, job);
  const outDir = path.join(OUT, id);
  const emit = (m) => { job.logs.push(m); if (job.logs.length > 2000) job.logs.shift(); persistJob(job); };
  persistJob(job);

  (async () => {
    try {
      await fsp.mkdir(outDir, { recursive: true });
      const result = await extract({ ...b, selectedUrls, url: url.href, isCancelled: () => job.cancelRequested, registerCancel: (fn) => { job.cancelBrowser = fn; }, onProgress: (patch) => { job.progress = { ...job.progress, ...patch, updatedAt: Date.now() }; persistJob(job); } }, outDir, emit);
      emit('Creating ZIP…');
      const zipPath = path.join(outDir, 'site.zip');
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(zipPath);
        const zip = archiver('zip', { zlib: { level: 1 } });
        out.on('close', resolve); zip.on('error', reject);
        zip.pipe(out);
        zip.directory(result.siteDir, false);
        zip.finalize();
      });
      job.result = {
        pages: result.pages, byCat: result.byCat, totalBytes: result.totalBytes, extractionType: result.extractionType, selectedTypes: result.selectedTypes,
        skipped: result.skipped.slice(0, 50), skippedCount: result.skipped.length, tokens: result.tokens,
        zipBytes: (await fsp.stat(zipPath)).size,
        previewUrl: `/preview/${id}/index.html`,
        assets: (await readAssetManifest(id)).map((asset, index) => ({
          id: index,
          name: path.basename(asset.file),
          file: asset.file,
          category: (asset.file.split('/')[1] || 'other'),
          bytes: asset.bytes || 0,
          previewUrl: /\.(png|jpe?g|gif|webp|avif|svg)$/i.test(asset.file) ? `/preview/${id}/${asset.file.split('/').map(encodeURIComponent).join('/')}` : null,
          downloadUrl: `/api/jobs/${id}/assets/${index}`,
        })),
        screenshots: await readScreenshotManifest(id, result.pages),
        host: url.hostname,
      };
      job.status = 'done';
      emit('Done ✔');
      persistJob(job);
    } catch (e) {
      if (job.shutdownRequested) { job.status = 'interrupted'; job.error = 'The server restarted or shut down during extraction. Start a new extraction.'; emit('Extraction interrupted by server shutdown.'); }
      else if (e.code === 'CANCELLED' || job.cancelRequested) { job.status = 'cancelled'; job.error = 'Extraction cancelled. Completed work may be incomplete.'; emit('Extraction cancelled.'); }
      else { job.status = 'error'; job.error = e.message; emit('Error: ' + e.message); }
      persistJob(job);
    }
  })();

  res.json({ id });
});

app.get('/api/jobs/:id', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Unknown job' });
  const since = parseInt(req.query.since) || 0;
  const elapsedMs = Date.now() - job.startedAt;
  const p = job.progress || {};
  const unitsDone = (p.completedPages || 0) + (p.completedAssets || 0);
  const unitsTotal = Math.max(unitsDone + Math.max(0, (p.targetPages || 1) - (p.completedPages || 0)) + Math.max(0, (p.discoveredAssets || 0) - (p.completedAssets || 0)), 1);
  const percent = job.status === 'done' ? 100 : Math.min(94, Math.round((unitsDone / unitsTotal) * 100));
  const avgMs = unitsDone > 0 ? elapsedMs / unitsDone : 0;
  const remainingUnits = Math.max(0, unitsTotal - unitsDone);
  const etaMs = avgMs ? Math.round(avgMs * remainingUnits) : null;
  res.json({ status: job.status, error: job.error, result: job.result, progress: { ...p, elapsedMs, percent, etaMs, etaLowMs: etaMs ? Math.round(etaMs * 0.7) : null, etaHighMs: etaMs ? Math.round(etaMs * 1.6) : null }, logs: job.logs.slice(since), next: job.logs.length });
});


app.post('/api/jobs/:id/cancel', async (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Unknown job' });
  if (job.status !== 'running') return res.status(409).json({ error: `Job is already ${job.status}.` });
  job.cancelRequested = true;
  job.status = 'cancelling';
  job.logs.push('Cancellation requested…');
  persistJob(job);
  try { await job.cancelBrowser?.(); } catch {}
  res.json({ ok: true, status: 'cancelling' });
});


async function readAssetManifest(id) {
  const manifestPath = path.join(OUT, id, 'site', '_extractor', 'manifest.json');
  try {
    const data = JSON.parse(await fsp.readFile(manifestPath, 'utf8'));
    return Array.isArray(data.assets) ? data.assets : [];
  } catch { return []; }
}

async function readScreenshotManifest(id, pages = []) {
  const dir = path.join(OUT, id, 'site', '_extractor', 'screenshots');
  try {
    const names = (await fsp.readdir(dir)).filter(name => /\.png$/i.test(name)).sort();
    return await Promise.all(names.map(async (name, index) => {
      const fullPath = path.join(dir, name);
      const stat = await fsp.stat(fullPath);
      const stem = name.replace(/\.png$/i, '');
      const page = pages.find(item => String(item.rel || '').replace(/[\/]/g, '_').replace(/\.html$/i, '') === stem) || pages[index] || {};
      return {
        id: index,
        name,
        title: page.title || page.url || `Screenshot ${index + 1}`,
        pageUrl: page.url || '',
        bytes: stat.size,
        previewUrl: `/preview/${id}/_extractor/screenshots/${encodeURIComponent(name)}`,
        downloadUrl: `/api/jobs/${id}/screenshots/${index}`,
      };
    }));
  } catch { return []; }
}

function safeScreenshotPath(id, screenshot) {
  const root = path.resolve(OUT, id, 'site', '_extractor', 'screenshots');
  const target = path.resolve(root, screenshot.name);
  return target.startsWith(root + path.sep) ? target : null;
}

app.get('/api/jobs/:id/screenshots/:screenshotId', async (req, res) => {
  const { id } = req.params;
  const job = jobs.get(id);
  const index = Number(req.params.screenshotId);
  if (!ID_RE.test(id) || !job || job.status !== 'done' || !Number.isInteger(index) || index < 0) return res.status(404).send('Screenshot not found');
  const shots = await readScreenshotManifest(id, job.result?.pages || []);
  const shot = shots[index];
  if (!shot) return res.status(404).send('Screenshot not found');
  const filePath = safeScreenshotPath(id, shot);
  if (!filePath) return res.status(400).send('Invalid screenshot path');
  try { await fsp.access(filePath); } catch { return res.status(404).send('Screenshot file is missing'); }
  res.download(filePath, shot.name);
});

app.post('/api/jobs/:id/screenshots/download-selected', async (req, res) => {
  const { id } = req.params;
  const job = jobs.get(id);
  if (!ID_RE.test(id) || !job || job.status !== 'done') return res.status(404).json({ error: 'Extraction is not ready.' });
  const requested = Array.isArray(req.body?.screenshotIds) ? [...new Set(req.body.screenshotIds.map(Number).filter(n => Number.isInteger(n) && n >= 0))] : [];
  if (!requested.length || requested.length > 100) return res.status(400).json({ error: 'Select between 1 and 100 screenshots.' });
  const shots = await readScreenshotManifest(id, job.result?.pages || []);
  const selected = requested.map(index => shots[index]).filter(Boolean);
  if (!selected.length) return res.status(400).json({ error: 'No valid screenshots were selected.' });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename=\"screenshots-${id}.zip\"`);
  const zip = archiver('zip', { zlib: { level: 1 } });
  zip.on('error', err => { console.error('Screenshot ZIP error:', err); if (!res.headersSent) res.status(500); res.end(); });
  zip.pipe(res);
  for (const shot of selected) {
    const filePath = safeScreenshotPath(id, shot);
    if (!filePath) continue;
    try { await fsp.access(filePath); zip.file(filePath, { name: shot.name }); } catch {}
  }
  zip.finalize();
});

function safeAssetPath(id, asset) {
  const root = path.resolve(OUT, id, 'site');
  const target = path.resolve(root, asset.file);
  return target.startsWith(root + path.sep) ? target : null;
}

app.get('/api/jobs/:id/assets/:assetId', async (req, res) => {
  const { id } = req.params;
  const job = jobs.get(id);
  const index = Number(req.params.assetId);
  if (!ID_RE.test(id) || !job || job.status !== 'done' || !Number.isInteger(index) || index < 0) return res.status(404).send('Asset not found');
  const assets = await readAssetManifest(id);
  const asset = assets[index];
  if (!asset) return res.status(404).send('Asset not found');
  const filePath = safeAssetPath(id, asset);
  if (!filePath) return res.status(400).send('Invalid asset path');
  try { await fsp.access(filePath); } catch { return res.status(404).send('Asset file is missing'); }
  res.download(filePath, path.basename(asset.file));
});

app.post('/api/jobs/:id/assets/download-selected', async (req, res) => {
  const { id } = req.params;
  const job = jobs.get(id);
  if (!ID_RE.test(id) || !job || job.status !== 'done') return res.status(404).json({ error: 'Extraction is not ready.' });
  const requested = Array.isArray(req.body?.assetIds) ? [...new Set(req.body.assetIds.map(Number).filter(n => Number.isInteger(n) && n >= 0))] : [];
  if (!requested.length || requested.length > 500) return res.status(400).json({ error: 'Select between 1 and 500 assets.' });
  const assets = await readAssetManifest(id);
  const selected = requested.map(index => assets[index]).filter(Boolean);
  if (!selected.length) return res.status(400).json({ error: 'No valid assets were selected.' });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="selected-assets-${id}.zip"`);
  const zip = archiver('zip', { zlib: { level: 1 } });
  zip.on('error', err => { console.error('Selected asset ZIP error:', err); if (!res.headersSent) res.status(500); res.end(); });
  zip.pipe(res);
  for (const asset of selected) {
    const filePath = safeAssetPath(id, asset);
    if (!filePath) continue;
    try { await fsp.access(filePath); zip.file(filePath, { name: asset.file }); } catch {}
  }
  zip.finalize();
});

app.get('/api/jobs/:id/zip', (req, res) => {
  const { id } = req.params;
  const job = jobs.get(id);
  if (!ID_RE.test(id) || !job || job.status !== 'done') return res.status(404).send('Not ready');
  res.download(path.join(OUT, id, 'site.zip'), `${job.result.host.replace(/[^\w.-]/g, '_')}-ui-extract.zip`);
});

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/preview/')) return next();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const server = app.listen(PORT, HOST, () => console.log(`UI Extractor listening on ${HOST}:${PORT}`));
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received; stopping active extraction jobs…`);
  for (const job of jobs.values()) {
    if (job.status === 'running' || job.status === 'cancelling') {
      job.shutdownRequested = true;
      job.status = 'interrupted';
      job.error = 'The server is shutting down. Start a new extraction after it is available.';
      job.logs.push('Server shutdown interrupted this extraction.');
      persistJob(job);
      try { await job.cancelBrowser?.(); } catch {}
    }
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 8000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
