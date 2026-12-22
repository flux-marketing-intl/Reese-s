import http from 'node:http';

const BRIDGE_HOST = '127.0.0.1';
const BRIDGE_PORT = Number(process.env.IXBROWSER_BRIDGE_PORT || 27843);
const IX_API_BASE = (process.env.IXBROWSER_API_URL || 'http://127.0.0.1:53200/api/v2').replace(/\/+$/, '');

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
        load_profile_info_page: false,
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
      const data = await callIxApi('/profile-close', { profile_id: profileId });
      sendJson(res, 200, { ok: true, data });
      return;
    }

    if (pathname === '/opened') {
      const opened = await callIxApi('/profile-opened-list', {});
      const list = Array.isArray(opened) ? opened : Array.isArray(opened?.data) ? opened.data : [];
      const openedIds = list.map((item) => String(item?.profile_id ?? '')).filter(Boolean);
      sendJson(res, 200, { ok: true, openedIds });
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
      const isOpen = list.some((item) => String(item?.profile_id) === String(profileId));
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
