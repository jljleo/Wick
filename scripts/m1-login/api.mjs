import { randomUUID } from 'node:crypto';

export function createSessionApi() {
  let session;
  const key = 'muyu-' + randomUUID();
  return (req, res, origin) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (req.method === 'POST' && req.url === '/api/session') {
      if (req.headers.origin !== origin) return res.writeHead(403).end();
      session = key + '=' + randomUUID();
      res.setHeader('Set-Cookie', session + '; HttpOnly; SameSite=Strict; Path=/api; Max-Age=600');
      return res.writeHead(201).end('{}');
    }
    if (req.method === 'GET' && req.url === '/api/me') {
      if (!session || !req.headers.cookie?.split(/;\s*/).includes(session)) return res.writeHead(401).end();
      return res.end(JSON.stringify({ name: '访客' }));
    }
    res.writeHead(404).end();
  };
}
