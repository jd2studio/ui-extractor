// server.js — web UI, extraction API, and extracted-site preview on one public port
const express = require('express');
const archiver = require('archiver');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const { extract } = require('./extractor');

const PORT = parseInt(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const OUT = path.join(__dirname, 'output');
fs.mkdirSync(OUT, { recursive: true });

const jobs = new Map();
const JOB_STORE = path.join(OUT, '_jobs');
fs.mkdirSync(JOB_STORE, { recursive: true });
const ID_RE = /^(?:[a-f0-9]{12}|[a-f0-9]{32})$/;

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
    await page.route('**/*', async (route) => {
      try { await validatePublicHttpUrl(route.request().url()); await route.continue(); }
      catch { await route.abort('blockedbyclient'); }
    });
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

// Baseline security headers. Extracted previews get a separate sandbox policy below.
app.disable('x-powered-by');
// Render runs behind a trusted reverse proxy; use forwarded client IP for throttling.
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

// Small per-process rate limiter. Use a shared store before running multiple instances.
const rateBuckets = new Map();
function rateLimit({ windowMs = 60_000, max = 10 } = {}) {
  return (req, res, next) => {
    const key = `${req.ip}:${req.path}`;
    const now = Date.now();
    let bucket = rateBuckets.get(key);
    if (!bucket || now - bucket.startedAt >= windowMs) bucket = { startedAt: now, count: 0 };
    bucket.count += 1; rateBuckets.set(key, bucket);
    if (bucket.count > max) return res.status(429).json({ error: 'Too many requests. Please wait a minute and try again.' });
    if (rateBuckets.size > 5000) for (const [k, v] of rateBuckets) if (now - v.startedAt > windowMs * 2) rateBuckets.delete(k);
    next();
  };
}

function isPublicIp(address) {
  if (net.isIPv4(address)) {
    const parts = address.split('.').map(Number);
    const [a,b] = parts;
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51) ||
      (a === 203 && b === 0));
  }
  if (net.isIPv6(address)) {
    const v = address.toLowerCase();
    // Global unicast is 2000::/3 (first hextet 2000-3fff). Exclude special-purpose ranges inside it:
    // 2001::/32 Teredo, 2001:db8::/32 documentation, 2002::/16 6to4, 3fff::/20 documentation.
    const parts = v.split(':');
    const h0 = parseInt(parts[0] || '0', 16), h1 = parseInt(parts[1] || '0', 16);
    if (Number.isNaN(h0) || (h0 & 0xe000) !== 0x2000) return false;
    if (h0 === 0x2002 || (h0 === 0x2001 && (h1 === 0 || h1 === 0x0db8)) || (h0 === 0x3fff && h1 < 0x1000)) return false;
    return true;
  }
  return false;
}

// Trim, add https:// when no scheme was typed, and let the URL constructor do the parsing.
// Explicit schemes (javascript:, file:, ftp:, data: ...) are kept so validatePublicHttpUrl rejects them.
function normalizeTargetUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) throw new Error('Enter a valid http(s) URL.');
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) || /^(javascript|data|file|ftp|mailto|blob|vbscript|about):/i.test(raw);
  return hasScheme ? raw : `https://${raw}`;
}

async function validatePublicHttpUrl(value) {
  let u;
  try { u = new URL(value); } catch { throw new Error('Enter a valid http(s) URL.'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Enter a valid http(s) URL.');
  if (u.username || u.password) throw new Error('Only public http(s) website URLs are supported.');
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) throw new Error('Local and private network addresses cannot be extracted.');
  if (net.isIP(host)) {
    if (!isPublicIp(host)) throw new Error('Private or reserved IP addresses cannot be extracted.');
  } else {
    let records;
    try { records = await dns.lookup(host, { all: true, verbatim: true }); }
    catch { throw new Error('The website hostname could not be resolved.'); }
    if (!records.length || records.some(record => !isPublicIp(record.address))) throw new Error('The website resolves to a private or reserved network address.');
  }
  return u;
}

// Render health checks must remain accessible even when app password protection is enabled.
app.get('/health', (_req, res) => res.status(200).json({ ok: true }));

app.use(express.json({ limit: '100kb' }));

// Supabase server configuration. Never expose SUPABASE_SECRET_KEY to the browser.
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || '';
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || '';
const supabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY && SUPABASE_SECRET_KEY);

async function supabaseRequest(endpoint, { method = 'GET', token, body } = {}) {
  if (!supabaseConfigured) throw new Error('Supabase is not configured on the server.');
  const response = await fetch(`${SUPABASE_URL}${endpoint}`, {
    method,
    headers: { apikey: SUPABASE_SECRET_KEY, Authorization: `Bearer ${token || SUPABASE_SECRET_KEY}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.message || payload.msg || payload.error_description || payload.error || `Supabase request failed (${response.status})`);
  return payload;
}

async function requireUser(req, res, next) {
  try {
    const auth = req.headers.authorization || '';
    if (!auth.startsWith('Bearer ')) return res.status(401).json({ error: 'Sign in to access your account.' });
    req.accessToken = auth.slice(7);
    req.authUser = await supabaseRequest('/auth/v1/user', { token: req.accessToken });
    if (!req.authUser?.id) return res.status(401).json({ error: 'Invalid login session.' });
    next();
  } catch { res.status(401).json({ error: 'Authentication failed. Please sign in again.' }); }
}

app.get('/api/config', (_req, res) => res.json({ supabaseUrl: SUPABASE_URL || null, supabasePublishableKey: SUPABASE_PUBLISHABLE_KEY || null, supabaseConfigured }));

app.get('/api/account', requireUser, async (req, res) => {
  try {
    await supabaseRequest('/rest/v1/rpc/refresh_user_credits', { method: 'POST', body: { p_user_id: req.authUser.id } });
    const uid = encodeURIComponent(req.authUser.id);
    const [profiles, credits, history] = await Promise.all([
      supabaseRequest(`/rest/v1/profiles?id=eq.${uid}&select=id,email,created_at`, { token: req.accessToken }),
      supabaseRequest(`/rest/v1/credit_accounts?user_id=eq.${uid}&select=available_credits,next_refill_at`, { token: req.accessToken }),
      supabaseRequest(`/rest/v1/extraction_history?user_id=eq.${uid}&select=job_id,target_url,page_count,status,credits_used,created_at,completed_at&order=created_at.desc&limit=20`, { token: req.accessToken }),
    ]);
    res.json({ profile: profiles[0] || null, credits: credits[0] || null, history });
  } catch (error) { console.error('Account endpoint failed:', error.message); res.status(500).json({ error: 'Could not load your account. Please try again.' }); }
});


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
const vendor = { 'react.js': 'react/umd/react.production.min.js', 'react-dom.js': 'react-dom/umd/react-dom.production.min.js', 'htm.js': 'htm/dist/htm.umd.js', 'supabase.js': '@supabase/supabase-js/dist/umd/supabase.js' };
app.get('/vendor/:file', (req, res, next) => {
  const rel = Object.prototype.hasOwnProperty.call(vendor, req.params.file) && vendor[req.params.file];
  if (!rel) return next();
  res.sendFile(path.join(NM, rel), { maxAge: '1d' });
});
app.use(express.static(path.join(__dirname, 'public')));


app.post('/api/discover', rateLimit({ windowMs: 60_000, max: 5 }), async (req, res) => {
  let target;
  try {
    target = await validatePublicHttpUrl(normalizeTargetUrl((req.body || {}).url));
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  try {
    const result = await discoverPages(target.href);
    res.json({ pages: result.pages, total: result.pages.length, detection: result.detection });
  } catch (err) {
    res.status(502).json({ error: `Could not discover pages: ${err.message}` });
  }
});

app.post('/api/extract', rateLimit({ windowMs: 60_000, max: 3 }), async (req, res) => {
  const b = req.body || {};
  let url;
  try {
    url = await validatePublicHttpUrl(normalizeTargetUrl(b.url));
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  const activeJobs = [...jobs.values()].filter(j => j.status === 'running' || j.status === 'cancelling').length;
  if (activeJobs >= Math.max(1, Number(process.env.MAX_CONCURRENT_EXTRACTIONS) || 2)) return res.status(429).json({ error: 'The extractor is busy. Please try again shortly.' });
  const id = crypto.randomBytes(16).toString('hex');
  const selectedUrls = Array.isArray(b.selectedUrls) ? [...new Set(b.selectedUrls.map((v) => { try { const u = new URL(String(v)); return u.origin === url.origin && /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; } }).filter(Boolean))].slice(0, 5) : [];
  const bearer = (req.headers.authorization || '').startsWith('Bearer ') ? req.headers.authorization.slice(7) : '';
  let accountUser = null;
  let reservedCredits = 0;
  if (bearer) {
    try { accountUser = await supabaseRequest('/auth/v1/user', { token: bearer }); }
    catch { return res.status(401).json({ error: 'Your login session is invalid. Please sign in again.' }); }
  }
  const requestedPages = selectedUrls.length || Math.min(Math.max(parseInt(b.maxPages) || 1, 1), accountUser ? 5 : 2);
  if (!accountUser && requestedPages > 2) return res.status(403).json({ error: 'Guest users can extract up to 2 pages. Sign in for 5 page credits.' });
  let guestUsage = null;
  if (!accountUser) {
    if (!supabaseConfigured) return res.status(503).json({ error: 'Guest usage protection is not configured. Please try again later.' });
    const guestLimitSecret = process.env.GUEST_LIMIT_SECRET || SUPABASE_SECRET_KEY;
    if (!guestLimitSecret) return res.status(503).json({ error: 'Guest usage protection is not configured.' });
    const ipAddress = String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 128);
    const ipHash = crypto.createHmac('sha256', guestLimitSecret).update(ipAddress).digest('hex');
    try {
      const usage = await supabaseRequest('/rest/v1/rpc/reserve_guest_extraction_pages', {
        method: 'POST',
        body: { p_ip_hash: ipHash, p_pages: requestedPages, p_job_id: id },
      });
      guestUsage = Array.isArray(usage) ? usage[0] : usage;
      if (!guestUsage?.allowed) {
        const retryAfter = Math.max(1, Number(guestUsage?.retry_after_seconds) || 86400);
        res.setHeader('Retry-After', String(retryAfter));
        return res.status(429).json({
          error: 'Guest limit reached. You can extract up to 2 pages per IP address every 24 hours. Sign in to use your account credits.',
          remainingPages: Math.max(0, Number(guestUsage?.remaining_pages) || 0),
          retryAfterSeconds: retryAfter,
        });
      }
    } catch (error) {
      console.error('Guest usage reservation failed:', error.message);
      return res.status(503).json({ error: 'Could not verify guest usage. Please try again later.' });
    }
  }
  if (accountUser) {
    if (!supabaseConfigured) return res.status(503).json({ error: 'Supabase credit service is not configured on the server.' });
    try {
      await supabaseRequest('/rest/v1/rpc/reserve_extraction_credits', { method: 'POST', body: {
        p_user_id: accountUser.id, p_job_id: id, p_target_url: url.href,
        p_pages: requestedPages, p_selected_pages: selectedUrls,
      }});
      reservedCredits = requestedPages;
    } catch (error) { return res.status(402).json({ error: error.message || 'Could not reserve credits.' }); }
  }
  const job = { id, userId: accountUser?.id || null, reservedCredits, status: 'running' , logs: [], url: url.href, startedAt: Date.now(), result: null, error: null, progress: { stage: 'Queued', phase: 'queued', completedPages: 0, targetPages: selectedUrls.length || Math.min(Math.max(parseInt(b.maxPages) || 1, 1), accountUser ? 5 : 2), discoveredAssets: 0, completedAssets: 0 }, cancelBrowser: null, cancelRequested: false };
  jobs.set(id, job);
  const outDir = path.join(OUT, id);
  const emit = (m) => { job.logs.push(m); if (job.logs.length > 2000) job.logs.shift(); persistJob(job); };
  persistJob(job);

  (async () => {
    try {
      await fsp.mkdir(outDir, { recursive: true });
      const result = await extract({ ...b, selectedUrls, url: url.href, validateRequestUrl: validatePublicHttpUrl, isCancelled: () => job.cancelRequested, registerCancel: (fn) => { job.cancelBrowser = fn; }, onProgress: (patch) => { job.progress = { ...job.progress, ...patch, updatedAt: Date.now() }; persistJob(job); } }, outDir, emit);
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
      if (job.userId && job.reservedCredits) await supabaseRequest('/rest/v1/rpc/complete_extraction', { method: 'POST', body: { p_user_id: job.userId, p_job_id: id } });
      if (!job.userId) await supabaseRequest('/rest/v1/rpc/finalize_guest_extraction_pages', { method: 'POST', body: { p_job_id: id, p_final_status: 'completed' } });
      job.status = 'done';
      emit('Done ✔');
      persistJob(job);
    } catch (e) {
      if (job.shutdownRequested) { job.status = 'interrupted'; job.error = 'The server restarted or shut down during extraction. Start a new extraction.'; emit('Extraction interrupted by server shutdown.'); }
      else if (e.code === 'CANCELLED' || job.cancelRequested) { job.status = 'cancelled'; job.error = 'Extraction cancelled. Completed work may be incomplete.'; emit('Extraction cancelled.'); }
      else { job.status = 'error'; job.error = e.message; emit('Error: ' + e.message); }
      if (!job.userId && ['error', 'cancelled', 'interrupted'].includes(job.status)) {
        try { await supabaseRequest('/rest/v1/rpc/finalize_guest_extraction_pages', { method: 'POST', body: { p_job_id: id, p_final_status: 'refunded' } }); }
        catch (refundError) { console.error('Guest usage refund failed:', refundError.message); }
      }
      if (job.userId && job.reservedCredits && ['error', 'cancelled', 'interrupted'].includes(job.status)) {
        try { await supabaseRequest('/rest/v1/rpc/refund_extraction_credits', { method: 'POST', body: { p_user_id: job.userId, p_job_id: id, p_final_status: job.status === 'cancelled' ? 'cancelled' : 'failed' } }); }
        catch (refundError) { console.error('Credit refund failed:', refundError.message); }
      }
      persistJob(job);
    }
  })();

  res.json({ id, creditsReserved: reservedCredits, guestRemainingPages: guestUsage ? Math.max(0, Number(guestUsage.remaining_pages) || 0) : null });
});

// Enforce job ownership consistently for status, cancellation, downloads and ZIP endpoints.
app.use('/api/jobs/:id', async (req, res, next) => {
  const id = req.params.id;
  if (!ID_RE.test(id)) return res.status(404).json({ error: 'Extraction not found.' });
  const job = jobs.get(id);
  if (!job) return res.status(404).json({ error: 'Unknown job.' });
  if (!job.userId) return next(); // Guest jobs are protected by a cryptographically random 128-bit job ID.
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return res.status(403).json({ error: 'Sign in to access this extraction.' });
  try {
    const owner = await supabaseRequest('/auth/v1/user', { token: auth.slice(7) });
    if (owner.id !== job.userId) return res.status(403).json({ error: 'This extraction belongs to another account.' });
    next();
  } catch { return res.status(401).json({ error: 'Invalid login session.' }); }
});

app.get('/api/jobs/:id', async (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Unknown job' });
  if (job.userId) {
    const auth = req.headers.authorization || '';
    if (!auth.startsWith('Bearer ')) return res.status(403).json({ error: 'Sign in to view this extraction.' });
    try { const owner = await supabaseRequest('/auth/v1/user', { token: auth.slice(7) }); if (owner.id !== job.userId) return res.status(403).json({ error: 'This extraction belongs to another account.' }); }
    catch { return res.status(401).json({ error: 'Invalid login session.' }); }
  }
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
