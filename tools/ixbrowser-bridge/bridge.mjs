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
const MIN_LAUNCH_SPACING_MS = 3000;
const LAUNCH_DEDUPE_COOLDOWN_MS = 15_000;
const inFlightLaunches = new Map();
const recentLaunchAt = new Map();
let launchQueueTail = Promise.resolve();
let lastLaunchStartedAt = 0;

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

async function readJsonBody(req, maxBytes = 64 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Request body too large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Invalid JSON payload');
    err.statusCode = 400;
    throw err;
  }
}

async function fetchAllProfiles(signal) {
  const limit = 100;
  const profiles = [];
  let total = 0;

  for (let page = 1; page <= 20; page++) {
    const resData = await callIxApi('/profile-list', { page, limit }, signal);
    const batch = Array.isArray(resData?.data) ? resData.data : [];
    if (typeof resData?.total === 'number') {
      total = resData.total;
    }
    profiles.push(...batch);
    if (batch.length < limit || (total > 0 && profiles.length >= total)) {
      break;
    }
  }

  return { total: total || profiles.length, profiles };
}

let openedProfilesInFlight;

function openedProfilesError(stage, message, cause) {
  const error = new Error(message, { cause });
  error.statusCode = 503;
  error.stage = stage;
  return error;
}

function getOpenedProfileIdSet() {
  if (!openedProfilesInFlight) {
    openedProfilesInFlight = checkOpenedProfilesWithRetry().finally(() => {
      openedProfilesInFlight = undefined;
    });
  }
  return openedProfilesInFlight;
}

async function checkOpenedProfilesWithRetry() {
  for (const attempt of [1, 2]) {
    try {
      return await readOpenedProfileIdSet();
    } catch (error) {
      const cause = error.cause;
      console.warn('[ixBrowser opened]', JSON.stringify({
        at: new Date().toISOString(),
        attempt,
        stage: error.stage ?? 'unexpected',
        cause: cause?.cause?.code ?? cause?.code ?? cause?.name ?? error.name,
      }));
      if (attempt === 2 || error.statusCode !== 503) throw error;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
}

async function readOpenedProfileIdSet() {
  const idSet = new Set();
  let hadApiSuccess = false;
  let lastErr = null;

  const collectFromList = (opened) => {
    const list = Array.isArray(opened) ? opened : opened?.data;
    if (!Array.isArray(list)) throw new Error('Invalid ixBrowser opened-profile response');
    for (const item of list) {
      const pid = String(item?.profile_id ?? '').trim();
      if (pid) idSet.add(pid);
    }
  };

  try {
    const opened = await callIxApi('/profile-opened-list', {}, AbortSignal.timeout(5000));
    collectFromList(opened);
    hadApiSuccess = true;
  } catch (err) {
    lastErr = err;
  }

  try {
    const nativeOpened = await callIxApi('/native-client-profile-opened-list', {}, AbortSignal.timeout(5000));
    collectFromList(nativeOpened);
    hadApiSuccess = true;
  } catch (err) {
    if (!lastErr) lastErr = err;
  }

  if (!hadApiSuccess) {
    throw openedProfilesError('local-api', 'Could not verify open ixBrowser profiles. Check that the Local API is enabled.', lastErr);
  }

  const procScan = await listOpenWindowsByCachePath();
  if (procScan.ok && procScan.byCachePath.size > 0) {
    try {
      let maps = await getProfileCacheMaps();
      let hasMissing = false;
      for (const cp of procScan.byCachePath.keys()) {
        if (!maps.byCachePath.has(cp)) {
          hasMissing = true;
          break;
        }
      }
      if (hasMissing) {
        maps = await getProfileCacheMaps(true);
      }
      for (const cp of procScan.byCachePath.keys()) {
        const pid = maps.byCachePath.get(cp);
        if (pid) idSet.add(pid);
      }
    } catch (err) {
      console.warn('[ixBrowser opened] profile-mapping fallback warning:', err?.message || err);
    }
  } else if (!procScan.ok) {
    console.warn('[ixBrowser opened] windows-process-scan fallback warning:', procScan.error?.message || procScan.error);
  }

  return idSet;
}

function launchProfileSerialized(profileId) {
  const key = String(profileId).trim();
  if (inFlightLaunches.has(key)) {
    return inFlightLaunches.get(key);
  }

  const task = launchQueueTail
    .catch(() => {})
    .then(async () => {
      try {
        const openedIds = await getOpenedProfileIdSet();
        if (openedIds.has(key)) {
          return { alreadyOpen: true, profile_id: profileId };
        }
      } catch {
        // Proceed when /opened is temporarily unavailable; cooldown check below still protects rapid retries
      }

      const recentAt = recentLaunchAt.get(key) || 0;
      if (Date.now() - recentAt < LAUNCH_DEDUPE_COOLDOWN_MS) {
        return { alreadyOpen: true, deduplicated: true, profile_id: profileId };
      }

      const waitMs = Math.max(0, MIN_LAUNCH_SPACING_MS - (Date.now() - lastLaunchStartedAt));
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }

      lastLaunchStartedAt = Date.now();
      recentLaunchAt.set(key, lastLaunchStartedAt);
      try {
        return await callIxApi('/profile-open', {
          profile_id: profileId,
          cookies_backup: false,
          load_profile_info_page: true,
          args: PROFILE_OPEN_ARGS,
        });
      } catch (err) {
        if (err?.cause?.code === 'ECONNREFUSED' || /ECONNREFUSED/i.test(String(err?.message || ''))) {
          recentLaunchAt.delete(key);
        }
        throw err;
      }
    });

  launchQueueTail = task.then(() => undefined, () => undefined);
  const wrapped = task.finally(() => {
    inFlightLaunches.delete(key);
  });
  inFlightLaunches.set(key, wrapped);
  return wrapped;
}

async function closeProfileById(profileId) {
  recentLaunchAt.delete(String(profileId).trim());
  let apiData = {};
  let apiErr = null;
  try {
    apiData = await callIxApi('/profile-close', { profile_id: profileId });
  } catch (err) {
    apiErr = err;
  }

  let closedByProcess = false;
  let processStillOpen = false;
  try {
    const { byProfileId } = await getProfileCacheMaps();
    const cachePath = byProfileId.get(String(profileId));
    if (cachePath) {
      await new Promise((r) => setTimeout(r, 250));
      const procScan = await listOpenWindowsByCachePath();
      const pids = procScan.byCachePath.get(cachePath) || [];
      if (pids.length > 0) {
        await closeWindowPids(pids);
        const afterClose = await listOpenWindowsByCachePath();
        closedByProcess = afterClose.ok && !afterClose.byCachePath.has(cachePath);
        processStillOpen = afterClose.ok && afterClose.byCachePath.has(cachePath);
      }
    }
  } catch {
    // Ignore process fallback lookup errors
  }

  if (apiErr && !closedByProcess) {
    throw apiErr;
  }
  if (processStillOpen) {
    throw new Error('The ixBrowser profile process is still open after the close request.');
  }
  return { data: apiData, closedByProcess };
}

async function findProfileByName(rawName) {
  const target = String(rawName || '').trim().toLowerCase();
  if (!target) return null;

  const { profiles } = await fetchAllProfiles();
  const matches = profiles.filter(
    (item) => String(item?.name ?? '').trim().toLowerCase() === target,
  );
  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0];

  // Prefer an open profile when duplicate names exist
  const openedIds = await getOpenedProfileIdSet();
  const openMatch = matches.find((item) => openedIds.has(String(item?.profile_id ?? '').trim()));
  return openMatch || matches[0];
}

const CACHE_MAP_TTL_MS = 60_000;
let cachedProfileMaps = {
  fetchedAt: 0,
  byCachePath: new Map(),
  byProfileId: new Map(),
};

function extractCachePathFromCommandLine(cmdLine) {
  const match = String(cmdLine || '').match(/ixBrowser[/\\]+Browser\s*Data[/\\]+([a-z0-9_-]{8,64})/i);
  return match ? match[1].toLowerCase() : '';
}

async function getProfileCacheMaps(force = false) {
  if (!force && Date.now() - cachedProfileMaps.fetchedAt < CACHE_MAP_TTL_MS && cachedProfileMaps.byProfileId.size > 0) {
    return cachedProfileMaps;
  }
  const byCachePath = new Map();
  const byProfileId = new Map();
  const { profiles } = await fetchAllProfiles(AbortSignal.timeout(5000));

  for (const item of profiles) {
    const pid = String(item?.profile_id ?? '').trim();
    const cp = String(item?.cache_path ?? '').trim().toLowerCase();
    if (pid && cp) {
      byCachePath.set(cp, pid);
      byProfileId.set(pid, cp);
    }
  }

  cachedProfileMaps = { fetchedAt: Date.now(), byCachePath, byProfileId };
  return cachedProfileMaps;
}

async function listOpenWindowsByCachePath() {
  const byCachePath = new Map();
  if (process.platform !== 'win32') return { ok: true, byCachePath };

  try {
    const psScript =
      "Get-CimInstance Win32_Process -ErrorAction Stop -Filter \"Name = 'chrome.exe' AND NOT CommandLine LIKE '%--type=%'\" | Select-Object ProcessId, CommandLine | ConvertTo-Json -Compress";
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { windowsHide: true, timeout: 12000 },
    );
    const trimmed = String(stdout || '').trim();
    if (!trimmed) return { ok: true, byCachePath };
    const parsed = JSON.parse(trimmed);
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    for (const row of rows) {
      const pid = Number(row?.ProcessId);
      const cp = extractCachePathFromCommandLine(row?.CommandLine);
      if (Number.isFinite(pid) && pid > 0 && cp) {
        const existing = byCachePath.get(cp) || [];
        existing.push(pid);
        byCachePath.set(cp, existing);
      }
    }
    return { ok: true, byCachePath };
  } catch (error) {
    return { ok: false, byCachePath, error };
  }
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

async function callIxApi(path, body, signal) {
  const res = await fetch(`${IX_API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    signal,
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
      const { total, profiles } = await fetchAllProfiles();
      sendJson(res, 200, {
        ok: true,
        total,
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
      const data = await launchProfileSerialized(profileId);
      sendJson(res, 200, { ok: true, data });
      return;
    }

    if (pathname.startsWith('/stop/')) {
      const profileId = coerceProfileId(pathname.slice('/stop/'.length));
      if (!profileId) {
        sendJson(res, 400, { ok: false, error: 'Missing profile_id' });
        return;
      }
      const result = await closeProfileById(profileId);
      sendJson(res, 200, { ok: true, data: result.data, closedByProcess: result.closedByProcess });
      return;
    }

    if (pathname === '/stop-profile' || pathname.startsWith('/stop-by-name/')) {
      let body = {};
      if (req.method === 'POST') {
        body = await readJsonBody(req);
      }
      const rawId =
        body?.profileId ??
        body?.ixProfileId ??
        body?.profile_id ??
        url.searchParams.get('profileId') ??
        '';
      const rawName = pathname.startsWith('/stop-by-name/')
        ? decodeURIComponent(pathname.slice('/stop-by-name/'.length))
        : (body?.profileName ?? body?.accountUsed ?? body?.name ?? url.searchParams.get('name') ?? '');

      let resolvedId = coerceProfileId(rawId);
      let resolvedName = String(rawName || '').trim();
      let closedBy = resolvedId ? 'id' : 'name';

      if (!resolvedId && resolvedName) {
        const matched = await findProfileByName(resolvedName);
        if (!matched?.profile_id) {
          sendJson(res, 404, {
            ok: false,
            error: `No ixBrowser profile matched name "${resolvedName}"`,
          });
          return;
        }
        resolvedId = coerceProfileId(matched.profile_id);
        resolvedName = String(matched.name || resolvedName).trim();
      }

      if (!resolvedId) {
        sendJson(res, 400, { ok: false, error: 'Missing profileId or profileName' });
        return;
      }

      try {
        const result = await closeProfileById(resolvedId);
        sendJson(res, 200, {
          ok: true,
          closedBy,
          profileId: String(resolvedId),
          profileName: resolvedName,
          data: result.data,
          closedByProcess: result.closedByProcess,
        });
      } catch (idErr) {
        // If explicit ID failed and a profileName fallback exists, try resolving by name once
        if (closedBy === 'id' && resolvedName) {
          const matched = await findProfileByName(resolvedName);
          const fallbackId = matched?.profile_id ? coerceProfileId(matched.profile_id) : '';
          if (fallbackId && String(fallbackId) !== String(resolvedId)) {
            const result = await closeProfileById(fallbackId);
            sendJson(res, 200, {
              ok: true,
              closedBy: 'name',
              profileId: String(fallbackId),
              profileName: String(matched.name || resolvedName).trim(),
              data: result.data,
              closedByProcess: result.closedByProcess,
            });
            return;
          }
        }
        throw idErr;
      }
      return;
    }

    if (pathname === '/opened') {
      const idSet = await getOpenedProfileIdSet();
      sendJson(res, 200, { ok: true, openedIds: Array.from(idSet) });
      return;
    }

    if (pathname.startsWith('/status/')) {
      const profileId = coerceProfileId(pathname.slice('/status/'.length));
      if (!profileId) {
        sendJson(res, 400, { ok: false, error: 'Missing profile_id' });
        return;
      }
      const openedIds = await getOpenedProfileIdSet();
      const isOpen = openedIds.has(String(profileId));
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
