/**
 * Serve `replay-preview/` on this computer only (127.0.0.1).
 * Usage: node scripts/serve-replay.cjs [port]   (default 4181)
 */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const dir = path.join(__dirname, '..', 'replay-preview');
const port = Number(process.argv[2] ?? process.env.PORT ?? 4181);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.map': 'application/json',
};

if (!fs.existsSync(path.join(dir, 'index.html'))) {
  console.error('No build found. Run "npm run replay:build" first.');
  process.exit(1);
}

http
  .createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/');
    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const file = path.normalize(path.join(dir, rel));
    if (!file.startsWith(dir + path.sep)) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(data);
    });
  })
  .listen(port, '127.0.0.1', () => {
    console.log(
      `Pilot replay: http://127.0.0.1:${String(port)}/?replay=notes-three-step`,
    );
  });
