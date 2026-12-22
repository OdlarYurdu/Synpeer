// Kiçik statik server (Range dəstəyi ilə — video irəli/geri çəkilə bilsin)
// İstifadə: node tests/serve.js <qovluq> <port>
'use strict';
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.webm': 'video/webm', '.mp3': 'audio/mpeg',
};

const STALL = 700000; // bayt

function serve(dir, port, tls) {
  const root = path.resolve(dir);
  const onReq = (req, res) => {
    // ?slow=ms — səhifə gec cavab versin (yeniləmə zamanı köhnə səhifə bir müddət qalır)
    const slow = Math.min(5000, Number(new URL(req.url, 'http://x').searchParams.get('slow')) || 0);
    if (slow > 0) setTimeout(() => handle(req, res), slow);
    else handle(req, res);
  };
  const server = tls ? https.createServer({ key: tls.key, cert: tls.cert }, onReq) : http.createServer(onReq);
  function handle(req, res) {
    let p;
    try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); return res.end(); }
    if (p === '/__headers') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(req.headers)); } // testlər: brauzer nə göndərir
    if (p === '/__redir' && req.url.includes('loop=1')) { // iki sayt bir-birinə yönləndirir
      const other = /^accounts\./.test(req.headers.host) ? 'www.youtube.com' : 'accounts.google.com';
      res.writeHead(302, { Location: `https://${other}:${port}/__redir?loop=1` }); return res.end();
    }
    if (p === '/__redir') { res.writeHead(302, { Location: new URL(req.url, 'http://x').searchParams.get('to') || '/' }); return res.end(); } // testlər: server yönləndirməsi
    if (p.endsWith('/')) p += 'index.html';
    let f = path.join(root, p);
    if (fs.existsSync(path.join(f, 'index.html'))) f = path.join(f, 'index.html'); // /watch → watch/index.html
    if (!(f === root || f.startsWith(root + path.sep)) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    const size = fs.statSync(f).size;
    const type = TYPES[path.extname(f)] || 'application/octet-stream';
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    if (m) {
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
      res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
      // ?stall=1 — server ilk hissədən sonra susur (bağlantı açıq qalır): film başlayır, sonra buferi bitir. Faylın sonundakı
      // indeks verilir, yoxsa film heç başlamazdı
      if (req.url.includes('stall=1') && start < size - 100000) { if (start < STALL) fs.createReadStream(f, { start, end: Math.min(end, STALL) }).pipe(res, { end: false }); return; }
      fs.createReadStream(f, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': size, 'Cache-Control': 'no-store' });
      fs.createReadStream(f).pipe(res);
    }
  }
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => resolve(server)); });
}

module.exports = { serve };
if (require.main === module) serve(process.argv[2], Number(process.argv[3])).then(() => console.log(`serving ${process.argv[2]} on ${process.argv[3]}`));
