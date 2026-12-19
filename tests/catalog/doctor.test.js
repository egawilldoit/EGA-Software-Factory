'use strict';

const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { once } = require('node:events');
const { mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { after, before, test } = require('node:test');
const { promisify } = require('node:util');
const { checkCatalog } = require('../../lib/catalog');
const { DEFAULT_CATALOG_URL, EGA_PLUGIN_CORE_SKILLS } = require('../../lib/constants');
const { parsePolicy } = require('../../lib/policy');

const exec = promisify(execFile);
const bin = resolve(__dirname, '../../bin/factory.js');
let scratch;
let repo;
let subdir;
let dest;

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'factory-catalog-'));
  repo = join(scratch, 'repo');
  subdir = join(repo, 'subdir');
  dest = join(scratch, 'agents');
  await mkdir(subdir, { recursive: true });
  await exec('git', ['init', '-q', repo]);
  await exec(process.execPath, [bin, 'install', '--destination', dest], { cwd: repo });
});

after(async () => {
  if (scratch) await rm(scratch, { recursive: true, force: true });
});

async function doctor(args, json = true) {
  const flags = ['doctor', '--destination', dest, ...args, ...(json ? ['--json'] : [])];
  let code = 0;
  let stdout;
  try {
    ({ stdout } = await exec(process.execPath, [bin, ...flags], { cwd: subdir }));
  } catch (error) {
    if (!Number.isInteger(error.code)) throw error;
    ({ code, stdout } = error);
    assert.equal(error.stderr, '');
  }
  return { code, output: json ? JSON.parse(stdout) : stdout };
}

async function mockCatalog(t, pageFor) {
  const requests = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const rpc = JSON.parse(Buffer.concat(chunks));
    requests.push({ method: request.method, headers: request.headers, rpc });
    const page = pageFor(rpc.params.cursor);
    if (!page) return;
    const { names, nextCursor, sse } = page;
    const result = { skills: names.map(name => ({ frontmatter: { name } })), nextCursor };
    const reply = JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result });
    if (sse) {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(': heartbeat\r\n\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\n');
      response.write(`data: ${reply}\r\n\r\n`);
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' }).end(reply);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/mcp`;
  const close = () => new Promise((done, reject) => {
    server.close(err => err ? reject(err) : done());
    server.closeAllConnections();
  });
  t.after(async () => { if (server.listening) await close(); });
  return { url, requests, close };
}

test('the Factory routing table matches the core pointers doctor checks', async () => {
  const body = await readFile(resolve(__dirname, '../../skills/factory/SKILL.md'), 'utf8');
  const rows = body.split(/\r?\n/).filter(line => line.startsWith('|') && line.endsWith('` |'));
  const names = rows.flatMap(row => [...row.matchAll(/`([a-z-]+)`/g)].map(match => match[1]));
  assert.deepEqual(names, EGA_PLUGIN_CORE_SKILLS);
  assert.equal(new Set(names).size, names.length);
});

test('policy defaults and validates catalog URL', () => {
  assert.equal(parsePolicy('{"schemaVersion":1}').catalog.url, DEFAULT_CATALOG_URL);
  for (const catalog of [null, [], { depth: 'light' }, { url: 5 }, { url: 'file:///mcp' },
    { url: 'http://example.test/mcp' }, { url: 'https://user:secret@example.test/mcp' }]) {
    assert.throws(() => parsePolicy(JSON.stringify({ schemaVersion: 1, catalog })), /catalog/);
  }
});

test('doctor reports all present pointers, extra IDs, and stateless pagination from the repository policy', async t => {
  const firstPage = EGA_PLUGIN_CORE_SKILLS.slice(0, 5);
  const remaining = EGA_PLUGIN_CORE_SKILLS.slice(5);
  const { url, requests } = await mockCatalog(t, cursor => cursor === undefined
    ? { names: firstPage, nextCursor: 'cursor with spaces' }
    : { names: [...remaining, firstPage[0], 'new-skill'] });
  const policyFile = join(repo, '.factory.json');
  await writeFile(policyFile, JSON.stringify({ schemaVersion: 1, catalog: { url } }));
  t.after(() => rm(policyFile));

  const offline = await doctor([]);
  assert.equal(offline.code, 0);
  assert.equal(offline.output.catalog, undefined);
  assert.equal(requests.length, 0);

  const checked = await doctor(['--check-catalog']);
  assert.equal(checked.code, 0);
  assert.equal(checked.output.ok, true);
  assert.equal(checked.output.integrity.ok, true);
  assert.deepEqual(checked.output.catalog, {
    url, ok: true, totalSkills: EGA_PLUGIN_CORE_SKILLS.length + 1,
    staleCorePointers: [], newUnmappedSkills: ['new-skill'],
  });
  assert.deepEqual(requests.map(({ rpc }) => rpc.params.cursor), [undefined, 'cursor with spaces']);
  for (const [index, { method, headers, rpc }] of requests.entries()) {
    assert.equal(method, 'POST');
    assert.equal(headers['mcp-method'], 'skills/list');
    assert.equal(headers['mcp-protocol-version'], '2026-07-28');
    assert.equal(headers['mcp-session-id'], undefined);
    assert.equal(rpc.method, 'skills/list');
    assert.equal(rpc.jsonrpc, '2.0');
    assert.equal(rpc.id, index + 1);
    assert.deepEqual(rpc.params._meta, {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientCapabilities': {},
    });
  }
});

test('CLI URL wins over policy and reports a renamed pointer in JSON and text', async t => {
  const [missing, ...names] = EGA_PLUGIN_CORE_SKILLS;
  const { url } = await mockCatalog(t, () => ({ names: [...names, 'renamed-skill'] }));
  const policyFile = join(repo, '.factory.json');
  await writeFile(policyFile, JSON.stringify({ schemaVersion: 1, catalog: { url: 'https://example.test/mcp' } }));
  t.after(() => rm(policyFile));

  const flags = ['--check-catalog', '--catalog-url', url];
  const { code, output } = await doctor(flags);
  assert.equal(code, 3);
  assert.equal(output.ok, false);
  assert.equal(output.integrity.ok, true);
  assert.deepEqual(output.catalog, {
    url, ok: false, totalSkills: EGA_PLUGIN_CORE_SKILLS.length,
    staleCorePointers: [missing], newUnmappedSkills: ['renamed-skill'],
  });
  const human = await doctor(flags, false);
  assert.equal(human.code, 3);
  assert.match(human.output, /EGAPlugin catalog: FAILED/);
  assert.ok(human.output.includes(`Stale core pointers: ${missing}`));
  assert.match(human.output, /New unmapped skills: renamed-skill/);
});

test('unreachable endpoint reports a structured failure alongside healthy local checks', async t => {
  const { url, close } = await mockCatalog(t, () => null);
  await close();
  const { code, output } = await doctor(['--check-catalog', `--catalog-url=${url}`]);
  assert.equal(code, 3);
  assert.equal(output.integrity.ok, true);
  assert.deepEqual(output.catalog, {
    url, ok: false, totalSkills: null, staleCorePointers: [], newUnmappedSkills: [],
    error: 'Could not reach the catalog endpoint.',
  });
  const human = await doctor(['--check-catalog', '--catalog-url', url], false);
  assert.equal(human.code, 3);
  assert.match(human.output, /Could not reach the catalog endpoint\./);
  assert.match(human.output, /Stale core pointers: unavailable/);
});

test('catalog consumes a final SSE reply without waiting for stream closure', async t => {
  const { url } = await mockCatalog(t, () => ({ names: EGA_PLUGIN_CORE_SKILLS, sse: true }));
  assert.equal((await checkCatalog(url)).ok, true);
});

test('catalog ends on a repeated cursor or stalled response without presenting partial results', async t => {
  const repeated = await mockCatalog(t, () => ({ names: EGA_PLUGIN_CORE_SKILLS, nextCursor: 'repeat' }));
  const incomplete = await checkCatalog(repeated.url);
  assert.match(incomplete.error, /repeated a pagination cursor/);
  assert.equal(incomplete.totalSkills, null);
  assert.equal(incomplete.ok, false);
  assert.equal(repeated.requests.length, 2);

  const stalled = await mockCatalog(t, () => null);
  const expired = await checkCatalog(stalled.url, { timeoutMs: 60 });
  assert.equal(expired.error, 'Catalog check timed out.');
  assert.equal(expired.ok, false);
});

test('doctor rejects catalog overrides without opt-in and validates malformed settings', async t => {
  const inactive = await doctor(['--catalog-url', 'https://example.test/mcp']);
  assert.equal(inactive.code, 1);
  assert.match(inactive.output.error, /requires --check-catalog/);
  const invalid = await doctor(['--check-catalog', '--catalog-url', 'file:///mcp']);
  assert.equal(invalid.code, 1);
  assert.match(invalid.output.error, /requires an HTTPS URL/);

  const policyFile = join(repo, '.factory.json');
  await writeFile(policyFile, '{"schemaVersion":1,"catalog":{"url":false}}');
  t.after(() => rm(policyFile));
  assert.equal((await doctor([])).code, 0);
  const invalidPolicy = await doctor(['--check-catalog']);
  assert.equal(invalidPolicy.code, 3);
  assert.match(invalidPolicy.output.catalog.error, /Invalid \.factory\.json/);
});
