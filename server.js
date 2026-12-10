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
const ID_RE = /^[a-f0-9]{12}$/;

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

app.use(express.static(path.join(__dirname, 'public')));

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
  const job = { id, status: 'running', logs: [], url: url.href, startedAt: Date.now(), result: null, error: null, progress: { stage: 'Queued', phase: 'queued', completedPages: 0, targetPages: Math.min(Math.max(parseInt(b.maxPages) || 1, 1), 2), discoveredAssets: 0, completedAssets: 0 }, cancelBrowser: null, cancelRequested: false };
  jobs.set(id, job);
  const outDir = path.join(OUT, id);
  const emit = (m) => { job.logs.push(m); if (job.logs.length > 2000) job.logs.shift(); };

  (async () => {
    try {
      await fsp.mkdir(outDir, { recursive: true });
      const result = await extract({ ...b, url: url.href, isCancelled: () => job.cancelRequested, registerCancel: (fn) => { job.cancelBrowser = fn; }, onProgress: (patch) => { job.progress = { ...job.progress, ...patch, updatedAt: Date.now() }; } }, outDir, emit);
      emit('Creating ZIP…');
      const zipPath = path.join(outDir, 'site.zip');
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(zipPath);
        const zip = archiver('zip', { zlib: { level: 6 } });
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
        host: url.hostname,
      };
      job.status = 'done';
      emit('Done ✔');
    } catch (e) {
      if (e.code === 'CANCELLED' || job.cancelRequested) { job.status = 'cancelled'; job.error = 'Extraction cancelled. Completed work may be incomplete.'; emit('Extraction cancelled.'); }
      else { job.status = 'error'; job.error = e.message; emit('Error: ' + e.message); }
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
  try { await job.cancelBrowser?.(); } catch {}
  res.json({ ok: true, status: 'cancelling' });
});

app.get('/api/jobs/:id/zip', (req, res) => {
  const { id } = req.params;
  const job = jobs.get(id);
  if (!ID_RE.test(id) || !job || job.status !== 'done') return res.status(404).send('Not ready');
  res.download(path.join(OUT, id, 'site.zip'), `${job.result.host.replace(/[^\w.-]/g, '_')}-ui-extract.zip`);
});

app.listen(PORT, HOST, () => console.log(`UI Extractor listening on ${HOST}:${PORT}`));
