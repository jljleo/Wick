import { createServer } from 'node:http';

const page = (marker: string) => `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Synthetic supervision page</title></head>
<body>
  <main id="case-marker" data-marker="${marker}">Marker ${marker}</main>
  <script>history.replaceState(null, '', '/same')</script>
</body>
</html>`;

export const browserSupervisionPages = { a: page('A'), b: page('B') } as const;

export async function startBrowserSupervisionPages() {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const marker = url.pathname === '/same' ? url.searchParams.get('slot') : null;
    if (marker !== 'a' && marker !== 'b') {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(browserSupervisionPages[marker]);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Synthetic page server did not bind a TCP port');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    async close() {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
  };
}
