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

// Protect the public demo from anonymous use. Set APP_USERNAME and APP_PASSWORD in Render.
app.use((req, res, next) => {
  if (process.env.NODE_ENV !== 'production') return next();
  const username = process.env.APP_USERNAME;
  const password = process.env.APP_PASSWORD;
  if (!username || !password) return res.status(503).send('Deployment is not configured. Set APP_USERNAME and APP_PASSWORD in Render environment variables.');
  const header = req.headers.authorization || '';
  if (!header.startsWith('Basic ')) {
    res.setHeader('WWW-Authenticate', 'Basic realm="Website UI Extractor"');
    return res.status(401).send('Authentication required.');
  }
  let supplied = '';
  try { supplied = Buffer.from(header.slice(6), 'base64').toString('utf8'); } catch {}
  const expected = `${username}:${password}`;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.setHeader('WWW-Authenticate', 'Basic realm="Website UI Extractor"');
    return res.status(401).send('Invalid credentials.');
  }
  next();
});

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
  const job = { id, status: 'running', logs: [], url: url.href, startedAt: Date.now(), result: null, error: null };
  jobs.set(id, job);
  const outDir = path.join(OUT, id);
  const emit = (m) => { job.logs.push(m); if (job.logs.length > 2000) job.logs.shift(); };

  (async () => {
    try {
      await fsp.mkdir(outDir, { recursive: true });
      const result = await extract({ ...b, url: url.href }, outDir, emit);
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
        pages: result.pages, byCat: result.byCat, totalBytes: result.totalBytes,
        skipped: result.skipped.slice(0, 50), skippedCount: result.skipped.length, tokens: result.tokens,
        zipBytes: (await fsp.stat(zipPath)).size,
        previewUrl: `/preview/${id}/index.html`,
        host: url.hostname,
      };
      job.status = 'done';
      emit('Done ✔');
    } catch (e) {
      job.status = 'error'; job.error = e.message; emit('Error: ' + e.message);
    }
  })();

  res.json({ id });
});

app.get('/api/jobs/:id', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Unknown job' });
  const since = parseInt(req.query.since) || 0;
  res.json({ status: job.status, error: job.error, result: job.result, logs: job.logs.slice(since), next: job.logs.length });
});

app.get('/api/jobs/:id/zip', (req, res) => {
  const { id } = req.params;
  const job = jobs.get(id);
  if (!ID_RE.test(id) || !job || job.status !== 'done') return res.status(404).send('Not ready');
  res.download(path.join(OUT, id, 'site.zip'), `${job.result.host.replace(/[^\w.-]/g, '_')}-ui-extract.zip`);
});

app.listen(PORT, HOST, () => console.log(`UI Extractor listening on ${HOST}:${PORT}`));
