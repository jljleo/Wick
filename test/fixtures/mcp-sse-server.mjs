#!/usr/bin/env node
// Legacy HTTP+SSE MCP server used to prove the pool's single SSE fallback. A Streamable HTTP
// client first POSTs to the SSE endpoint (405 here) and must then retry over GET + messages.
import { createServer } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { appendFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';

const transports = new Map();
const callLog = process.env.MCP_FIXTURE_CALL_LOG;

function createMcpServer() {
  const server = new McpServer({ name: 'walla-sse-fixture', version: '1.0.0' });
  server.registerTool('sse_echo', {
    description: 'Echo over the legacy SSE transport.',
    inputSchema: { text: z.string().describe('text') },
    annotations: { readOnlyHint: true, destructiveHint: false },
  }, async ({ text }) => {
    if (callLog) appendFileSync(callLog, 'sse_echo\n');
    return { content: [{ type: 'text', text: `sse:${text}` }] };
  });
  return server;
}

const httpServer = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  try {
    if (req.method === 'GET' && url.pathname === '/sse') {
      const transport = new SSEServerTransport('/messages', res);
      transports.set(transport.sessionId, transport);
      transport.onclose = () => transports.delete(transport.sessionId);
      await createMcpServer().connect(transport);
      return;
    }
    if (req.method === 'POST' && url.pathname === '/messages') {
      const transport = transports.get(url.searchParams.get('sessionId') ?? '');
      if (!transport) {
        res.writeHead(404).end();
        return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined;
      await transport.handlePostMessage(req, res, body);
      return;
    }
    res.writeHead(405).end();
  } catch (error) {
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: String(error) }));
    }
  }
});

httpServer.listen(0, '127.0.0.1', () => {
  const address = httpServer.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  writeFileSync(process.env.MCP_FIXTURE_HTTP_PORT_FILE ?? '', `${port}\n`);
});

const shutdown = () => {
  for (const transport of transports.values()) void transport.close();
  httpServer.close(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
