import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const BRIDGE_HOST = '127.0.0.1';
const BRIDGE_PORT = Number(process.env.IXBROWSER_BRIDGE_PORT || 27843);
const IX_API_BASE = (process.env.IXBROWSER_API_URL || 'http://127.0.0.1:53200/api/v2').replace(/\/+$/, '');
const PROFILE_OPEN_ARGS = [
  '--disable-backgrounding-occluded-windows',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
];

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Private-Network': 'true',
    'Content-Type': 'application/json; charset=utf-8',
  };
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, corsHeaders());
  res.end(JSON.stringify(payload));
}

function coerceProfileId(rawId) {
  const trimmed = decodeURIComponent(String(rawId || '')).trim();
  if (!trimmed) return '';
  return /^\d+$/.test(trimmed) ? Number(trimmed) : trimmed;
}

const CACHE_MAP_TTL_MS = 60_000;
let cachedProfileMaps = {
  fetchedAt: 0,
  byCachePath: new Map(),
  byProfileId: new Map(),
};

async function getProfileCacheMaps(force = false) {
  if (!force && Date.now() - cachedProfileMaps.fetchedAt < CACHE_MAP_TTL_MS && cachedProfileMaps.byProfileId.size > 0) {
    return cachedProfileMaps;
  }
  const byCachePath = new Map();
  const byProfileId = new Map();
  const limit = 100;
  let total = 0;

  for (let page = 1; page <= 20; page++) {
    const resData = await callIxApi('/profile-list', { page, limit });
    const batch = Array.isArray(resData?.data) ? resData.data : [];
    if (typeof resData?.total === 'number') total = resData.total;
    for (const item of batch) {
      const pid = String(item?.profile_id ?? '').trim();
      const cp = String(item?.cache_path ?? '').trim().toLowerCase();
      if (pid && cp) {
        byCachePath.set(cp, pid);
        byProfileId.set(pid, cp);
      }
    }
    if (batch.length < limit || (total > 0 && byProfileId.size >= total)) break;
  }

  cachedProfileMaps = { fetchedAt: Date.now(), byCachePath, byProfileId };
  return cachedProfileMaps;
}

async function listOpenWindowsByCachePath() {
  const byCachePath = new Map();
  if (process.platform !== 'win32') return byCachePath;

  try {
    const psScript =
      "Get-CimInstance Win32_Process -Filter \"Name = 'chrome.exe'\" | Where-Object { $_.CommandLine -match 'ixBrowser[/\\\\]Browser Data[/\\\\]([a-f0-9]{32})' -and $_.CommandLine -notmatch '--type=' } | Select-Object ProcessId, CommandLine | ConvertTo-Json -Compress";
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { windowsHide: true, timeout: 4000 },
    );
    const trimmed = String(stdout || '').trim();
    if (!trimmed) return byCachePath;
    const parsed = JSON.parse(trimmed);
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    for (const row of rows) {
      const pid = Number(row?.ProcessId);
      const match = String(row?.CommandLine || '').match(/ixBrowser[/\\]Browser Data[/\\]([a-f0-9]{32})/i);
      if (Number.isFinite(pid) && pid > 0 && match) {
        const cp = match[1].toLowerCase();
        const existing = byCachePath.get(cp) || [];
        existing.push(pid);
        byCachePath.set(cp, existing);
      }
    }
  } catch {
    // Ignore fallback inspection error
  }
  return byCachePath;
}

async function closeWindowPids(pids) {
  if (process.platform !== 'win32' || !pids.length) return false;
  for (const pid of pids) {
    try {
      await execFileAsync('taskkill.exe', ['/PID', String(pid)], { windowsHide: true, timeout: 3000 });
    } catch {
      // Try forced tree kill if graceful close failed
      try {
        await execFileAsync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
          windowsHide: true,
          timeout: 3000,
        });
      } catch {
        // Ignore already-exited PID
      }
    }
  }
  return true;
}

async function callIxApi(path, body) {
  const res = await fetch(`${IX_API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });

  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  if (!res.ok) {
    const msg = json?.error?.message || json?.message || `ixBrowser HTTP ${res.status}`;
    const err = new Error(msg);
    err.statusCode = 502;
    throw err;
  }

  const code = json?.error?.code ?? json?.code;
  if (code !== undefined && code !== 0) {
    const msg = json?.error?.message || json?.message || `ixBrowser error code ${code}`;
    const err = new Error(msg);
    err.statusCode = 502;
    throw err;
  }

  return json?.data ?? json ?? {};
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders());
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://${BRIDGE_HOST}:${BRIDGE_PORT}`);
  const pathname = url.pathname;

  try {
    if (pathname === '/ping') {
      await callIxApi('/profile-list', { page: 1, limit: 1 });
      sendJson(res, 200, {
        ok: true,
        bridge: 'ixbrowser',
        port: BRIDGE_PORT,
        ixbrowser: IX_API_BASE,
      });
      return;
    }

    if (pathname === '/profiles') {
      const limit = 100;
      const profiles = [];
      let total = 0;

      for (let page = 1; page <= 20; page++) {
        const resData = await callIxApi('/profile-list', { page, limit });
        const batch = Array.isArray(resData?.data) ? resData.data : [];
        if (typeof resData?.total === 'number') {
          total = resData.total;
        }
        profiles.push(...batch);
        if (batch.length < limit || (total > 0 && profiles.length >= total)) {
          break;
        }
      }

      sendJson(res, 200, {
        ok: true,
        total: total || profiles.length,
        profiles,
      });
      return;
    }

    if (pathname.startsWith('/launch/')) {
      const profileId = coerceProfileId(pathname.slice('/launch/'.length));
      if (!profileId) {
        sendJson(res, 400, { ok: false, error: 'Missing profile_id' });
        return;
      }
      const data = await callIxApi('/profile-open', {
        profile_id: profileId,
        cookies_backup: false,
        load_profile_info_page: true,
        args: PROFILE_OPEN_ARGS,
      });
      sendJson(res, 200, { ok: true, data });
      return;
    }

    if (pathname.startsWith('/stop/')) {
      const profileId = coerceProfileId(pathname.slice('/stop/'.length));
      if (!profileId) {
        sendJson(res, 400, { ok: false, error: 'Missing profile_id' });
        return;
      }

      let apiData = {};
      let apiErr = null;
      try {
        apiData = await callIxApi('/profile-close', { profile_id: profileId });
      } catch (err) {
        apiErr = err;
      }

      let closedByProcess = false;
      try {
        const { byProfileId } = await getProfileCacheMaps();
        const cachePath = byProfileId.get(String(profileId));
        if (cachePath) {
          await new Promise((r) => setTimeout(r, 250));
          const openMap = await listOpenWindowsByCachePath();
          const pids = openMap.get(cachePath) || [];
          if (pids.length > 0) {
            closedByProcess = await closeWindowPids(pids);
          }
        }
      } catch {
        // Ignore process fallback lookup errors
      }

      if (apiErr && !closedByProcess) {
        throw apiErr;
      }
      sendJson(res, 200, { ok: true, data: apiData, closedByProcess });
      return;
    }

    if (pathname === '/opened') {
      const idSet = new Set();
      try {
        const opened = await callIxApi('/profile-opened-list', {});
        const list = Array.isArray(opened) ? opened : Array.isArray(opened?.data) ? opened.data : [];
        for (const item of list) {
          const pid = String(item?.profile_id ?? '').trim();
          if (pid) idSet.add(pid);
        }
      } catch {
        // Continue with process check below
      }

      try {
        const [openWindows, maps] = await Promise.all([
          listOpenWindowsByCachePath(),
          getProfileCacheMaps(),
        ]);
        for (const cp of openWindows.keys()) {
          const pid = maps.byCachePath.get(cp);
          if (pid) idSet.add(pid);
        }
      } catch {
        // Ignore process inspection failure
      }

      sendJson(res, 200, { ok: true, openedIds: Array.from(idSet) });
      return;
    }

    if (pathname.startsWith('/status/')) {
      const profileId = coerceProfileId(pathname.slice('/status/'.length));
      if (!profileId) {
        sendJson(res, 400, { ok: false, error: 'Missing profile_id' });
        return;
      }
      const opened = await callIxApi('/profile-opened-list', {});
      const list = Array.isArray(opened) ? opened : Array.isArray(opened?.data) ? opened.data : [];
      let isOpen = list.some((item) => String(item?.profile_id) === String(profileId));
      if (!isOpen) {
        const [openWindows, maps] = await Promise.all([
          listOpenWindowsByCachePath(),
          getProfileCacheMaps(),
        ]);
        const cp = maps.byProfileId.get(String(profileId));
        if (cp && openWindows.has(cp)) isOpen = true;
      }
      sendJson(res, 200, { ok: true, status: isOpen ? 'open' : 'closed' });
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Unknown bridge route' });
  } catch (err) {
    const isConnErr =
      err?.cause?.code === 'ECONNREFUSED' ||
      /fetch failed|ECONNREFUSED/i.test(String(err?.message || ''));
    const statusCode = isConnErr ? 503 : err?.statusCode || 500;
    const message = isConnErr
      ? 'Bridge is running, but cannot reach ixBrowser on 127.0.0.1:53200. Open ixBrowser Desktop and enable Local API in Settings.'
      : err?.message || 'ixBrowser bridge error';
    sendJson(res, statusCode, { ok: false, error: message });
  }
});

server.listen(BRIDGE_PORT, BRIDGE_HOST, () => {
  console.log(`Reese's ixBrowser Bridge listening at http://${BRIDGE_HOST}:${BRIDGE_PORT} -> ${IX_API_BASE}`);
});
