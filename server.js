/* VAYNEX® Hardened Production Server */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 3000);
const DIST = fs.existsSync(path.join(__dirname, 'dist', 'index.html')) ? path.join(__dirname, 'dist') : __dirname;

// Sliding-window IP rate limiter (180 req/min per IP)
const ipHits = new Map();
function isRateLimited(ip) {
  const now = Date.now();
  const entry = ipHits.get(ip) || { count: 0, resetAt: now + 60000 };
  if (now > entry.resetAt) {
    entry.count = 0;
    entry.resetAt = now + 60000;
  }
  entry.count += 1;
  ipHits.set(ip, entry);
  return entry.count > 180;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of ipHits.entries()) {
    if (now > v.resetAt) ipHits.delete(k);
  }
}, 60000).unref();

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'X-XSS-Protection': '1; mode=block',
  'Cross-Origin-Opener-Policy': 'same-origin'
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

// Whitelisted routes ONLY — all other files (src/, server.js, build.js, .env, *.map) are strictly blocked!
function resolveProtectedFile(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]);
  if (clean.includes('..') || clean.includes('\0') || /\/\.|^\./.test(clean)) return null;
  if (clean === '/' || clean === '/index.html') return path.join(DIST, 'index.html');
  if (clean === '/admin' || clean === '/admin/' || clean === '/admin.html') return path.join(DIST, 'admin.html');
  if (clean === '/manifest.webmanifest') return path.join(__dirname, 'manifest.webmanifest');
  if (clean === '/sw.js') return path.join(__dirname, 'sw.js');
  if (clean.startsWith('/assets/')) {
    const rel = clean.slice('/assets/'.length);
    if (!/^[a-zA-Z0-9._-]+\.(js|css|svg|png|jpg|webp|ico)$/.test(rel)) return null;
    return path.join(DIST, 'assets', rel);
  }
  return null;
}

const server = http.createServer((req, res) => {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim();
  if (isRateLimited(ip)) {
    res.writeHead(429, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'TOO_MANY_REQUESTS' }));
    return;
  }

  const reqPath = (req.url || '/').split('?')[0];
  if (reqPath === '/health') {
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'vaynex-store', time: new Date().toISOString() }));
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain' });
    res.end('Method Not Allowed');
    return;
  }

  const target = resolveProtectedFile(req.url || '/');
  if (!target || !fs.existsSync(target)) {
    res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('403 Forbidden');
    return;
  }

  const ext = path.extname(target).toLowerCase();
  const isHtml = ext === '.html';
  const headers = {
    ...SECURITY_HEADERS,
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': isHtml ? 'no-store, no-cache, must-revalidate' : 'public, max-age=3600'
  };

  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(target).pipe(res);
});

server.listen(PORT, () => {
  console.log(`VAYNEX® Protected Server running at http://localhost:${PORT}`);
  console.log(`  Storefront : http://localhost:${PORT}/`);
  console.log(`  Admin Panel: http://localhost:${PORT}/admin`);
});
