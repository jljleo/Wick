#!/usr/bin/env node
// Real stdio MCP server used by the adversarial pool tests. Every process start and every tool
// execution appends one line to the control files so tests can count real subprocesses/executions.
import { appendFileSync, writeFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const record = (file, line) => {
  if (!file) return;
  appendFileSync(file, `${line}\n`);
};
const startLog = process.env.MCP_FIXTURE_START_LOG;
const callLog = process.env.MCP_FIXTURE_CALL_LOG;
record(startLog, `start ${process.pid}`);
const connectDelayMs = Number(process.env.MCP_FIXTURE_CONNECT_DELAY_MS ?? 0);
if (Number.isFinite(connectDelayMs) && connectDelayMs > 0) {
  await new Promise(resolve => setTimeout(resolve, connectDelayMs));
}
const envFile = process.env.MCP_FIXTURE_ENV_FILE;
if (envFile) {
  writeFileSync(envFile, `${JSON.stringify({
    hostSecret: process.env.MCP_HOST_SECRET ?? null,
    fixtureToken: process.env.FIXTURE_TOKEN ?? null,
  })}\n`);
}

const server = new McpServer({ name: 'walla-stdio-fixture', version: '1.0.0' });

server.registerTool('read_echo', {
  description: 'Echo text without side effects.',
  inputSchema: { text: z.string().describe('text to echo') },
  annotations: { title: 'Read echo', readOnlyHint: true, destructiveHint: false, idempotentHint: true },
}, async ({ text }) => {
  record(callLog, 'read_echo');
  return { content: [{ type: 'text', text: `read:${text}` }] };
});

server.registerTool('write_echo', {
  description: 'Persist text; mutates external state.',
  inputSchema: { text: z.string().describe('text to persist') },
  annotations: { title: 'Write echo', readOnlyHint: false, destructiveHint: true },
}, async ({ text }) => {
  record(callLog, 'write_echo');
  return { content: [{ type: 'text', text: `write:${text}` }] };
});

server.registerTool('unannotated', {
  description: 'No annotations; must never bypass approval.',
  inputSchema: { text: z.string().describe('text') },
}, async ({ text }) => {
  record(callLog, 'unannotated');
  return { content: [{ type: 'text', text: `plain:${text}` }] };
});

await server.connect(new StdioServerTransport());

const stop = () => { void server.close().finally(() => process.exit(0)); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
