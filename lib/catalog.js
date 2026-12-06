'use strict';

const { createInterface } = require('node:readline');
const { Readable } = require('node:stream');
const { EGA_PLUGIN_CORE_SKILLS } = require('./constants');
const { localCatalogUrl } = require('./policy');

const PROTOCOL_VERSION = '2026-07-28';
const METHOD = 'skills/list';

async function readReply(response, id) {
  const mediaType = response.headers.get('content-type')?.split(';')[0];
  if (mediaType !== 'text/event-stream') return response.json();

  const input = Readable.fromWeb(response.body);
  const lines = createInterface({ input, crlfDelay: Infinity });
  let data = [];
  try {
    for await (const line of lines) {
      if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      if (line === '' && data.length) {
        const message = JSON.parse(data.join('\n'));
        if (message?.id === id) return message;
        data = [];
      }
    }
  } finally {
    input.destroy();
  }
  return null;
}

async function listPage(url, cursor, id, signal) {
  const params = {
    _meta: {
      'io.modelcontextprotocol/protocolVersion': PROTOCOL_VERSION,
      'io.modelcontextprotocol/clientCapabilities': {},
    },
  };
  if (cursor !== undefined) params.cursor = cursor;
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        'mcp-protocol-version': PROTOCOL_VERSION,
        'mcp-method': METHOD,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method: METHOD, params }),
      redirect: 'error',
      signal,
    });
  } catch {
    throw new Error('Could not reach the catalog endpoint.');
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Catalog endpoint returned HTTP ${response.status}.`);
  }
  let reply;
  try {
    reply = await readReply(response, id);
  } catch {
    throw new Error('Could not read the catalog response.');
  }
  if (reply?.jsonrpc !== '2.0' || reply.id !== id) throw new Error('Invalid catalog response envelope.');
  if (reply.error) {
    const code = Number.isInteger(reply.error.code) ? ` (${reply.error.code})` : '';
    throw new Error(`Catalog rejected skills/list${code}.`);
  }
  const skills = reply.result?.skills;
  const nextCursor = reply.result?.nextCursor;
  if (!Array.isArray(skills) || (nextCursor !== undefined && typeof nextCursor !== 'string')) {
    throw new Error('Invalid skills/list response.');
  }
  const names = skills.map(skill => skill?.frontmatter?.name);
  if (names.some(name => typeof name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name))) {
    throw new Error('Invalid skill ID in skills/list response.');
  }
  return { names, nextCursor };
}

async function checkCatalog(overrideUrl, { timeoutMs = 10_000 } = {}) {
  const report = { url: null, ok: false, totalSkills: null, staleCorePointers: [], newUnmappedSkills: [] };
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const url = overrideUrl ?? localCatalogUrl();
    report.url = url;
    const names = new Set();
    const seenCursors = new Set();
    let cursor;
    do {
      const page = await listPage(url, cursor, seenCursors.size + 1, signal);
      for (const name of page.names) names.add(name);
      cursor = page.nextCursor;
      if (cursor !== undefined) {
        if (seenCursors.has(cursor)) throw new Error('Catalog repeated a pagination cursor.');
        seenCursors.add(cursor);
      }
    } while (cursor !== undefined);

    report.totalSkills = names.size;
    report.staleCorePointers = EGA_PLUGIN_CORE_SKILLS.filter(name => !names.has(name));
    report.newUnmappedSkills = [...names].filter(name => !EGA_PLUGIN_CORE_SKILLS.includes(name)).sort();
    report.ok = report.staleCorePointers.length === 0;
  } catch (err) {
    report.error = signal.aborted ? 'Catalog check timed out.' : err.message;
  }
  return report;
}

module.exports = { checkCatalog };
