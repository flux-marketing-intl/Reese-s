import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE_SCRIPT = path.resolve(__dirname, '../tools/ixbrowser-bridge/bridge.mjs');

function startMockIxServer() {
  const openCalls = [];
  let openedIds = [];

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
    res.setHeader('Content-Type', 'application/json');

    if (req.url === '/api/v2/profile-list') {
      res.end(JSON.stringify({ code: 0, data: { total: 2, data: [{ profile_id: 4, cache_path: 'c4' }, { profile_id: 5, cache_path: 'c5' }] } }));
      return;
    }
    if (req.url === '/api/v2/profile-opened-list') {
      res.end(JSON.stringify({ code: 0, data: openedIds.map((id) => ({ profile_id: id })) }));
      return;
    }
    if (req.url === '/api/v2/native-client-profile-opened-list') {
      res.end(JSON.stringify({ code: 0, data: [] }));
      return;
    }
    if (req.url === '/api/v2/profile-open') {
      openCalls.push({ profile_id: body.profile_id, at: Date.now() });
      if (!openedIds.includes(body.profile_id)) openedIds.push(body.profile_id);
      res.end(JSON.stringify({ code: 0, data: { pid: 1000 + Number(body.profile_id) } }));
      return;
    }
    if (req.url === '/api/v2/profile-close') {
      openedIds = openedIds.filter((id) => String(id) !== String(body.profile_id));
      res.end(JSON.stringify({ code: 0, data: {} }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'not found' }));
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        port: addr.port,
        openCalls,
        clearOpened: () => {
          openedIds = [];
        },
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('bridge deduplicates same-profile launches and staggers consecutive launches', async () => {
  const mockIx = await startMockIxServer();
  const bridgePort = 39843;
  const child = spawn(process.execPath, [BRIDGE_SCRIPT], {
    env: {
      ...process.env,
      IXBROWSER_BRIDGE_PORT: String(bridgePort),
      IXBROWSER_API_URL: `http://127.0.0.1:${mockIx.port}/api/v2`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Bridge startup timeout')), 5000);
      child.stdout.on('data', (d) => {
        if (String(d).includes('listening')) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.stderr.on('data', (d) => {
        // tolerate warnings
        void d;
      });
    });

    // Fire 3 concurrent launches for profile 4 -> must call /profile-open only once
    const [r1, r2, r3] = await Promise.all([
      fetch(`http://127.0.0.1:${bridgePort}/launch/4`).then((r) => r.json()),
      fetch(`http://127.0.0.1:${bridgePort}/launch/4`).then((r) => r.json()),
      fetch(`http://127.0.0.1:${bridgePort}/launch/4`).then((r) => r.json()),
    ]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(r3.ok, true);
    assert.equal(mockIx.openCalls.length, 1);

    // Even if opened list is stale/cleared momentarily, immediate relaunch within cooldown is deduplicated
    mockIx.clearOpened();
    const r4 = await fetch(`http://127.0.0.1:${bridgePort}/launch/4`).then((r) => r.json());
    assert.equal(r4.ok, true);
    assert.equal(r4.data?.deduplicated, true);
    assert.equal(mockIx.openCalls.length, 1);

    // Launching a different profile (#5) is staggered (>= 2.4s after profile #4 opened)
    const r5 = await fetch(`http://127.0.0.1:${bridgePort}/launch/5`).then((r) => r.json());
    assert.equal(r5.ok, true);
    assert.equal(mockIx.openCalls.length, 2);
    const gapMs = mockIx.openCalls[1].at - mockIx.openCalls[0].at;
    assert.ok(gapMs >= 2300, `Expected staggered gap >=2300ms, got ${gapMs}ms`);

    // Stopping clears cooldown so immediate relaunch works
    await fetch(`http://127.0.0.1:${bridgePort}/stop/4`).then((r) => r.json());
    const r4Again = await fetch(`http://127.0.0.1:${bridgePort}/launch/4`).then((r) => r.json());
    assert.equal(r4Again.ok, true);
    assert.equal(mockIx.openCalls.length, 3);
  } finally {
    child.kill();
    await mockIx.close();
  }
});
