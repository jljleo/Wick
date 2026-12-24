import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createSessionApi } from './api.mjs';

export async function listen() {
  const api = createSessionApi();
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if ('http://' + req.headers.host !== url) return res.writeHead(403).end();
    if (req.method !== 'GET' || !['/', '/login.css'].includes(req.url)) return api(req, res, url);
    const html = req.url === '/';
    try {
      const content = await readFile(new URL(html ? 'index.html' : 'login.css', import.meta.url));
      res.setHeader('Content-Type', (html ? 'text/html' : 'text/css') + '; charset=utf-8');
      res.end(content);
    } catch {
      res.writeHead(500).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('无法读取本地演示端口');
  const url = 'http://127.0.0.1:' + address.port;
  return { server, url };
}

if (import.meta.main) console.log((await listen()).url);
