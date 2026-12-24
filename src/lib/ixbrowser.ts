import bridgeScript from '../../tools/ixbrowser-bridge/bridge.mjs?raw';
import startBat from '../../tools/ixbrowser-bridge/start.bat?raw';
import installBat from '../../tools/ixbrowser-bridge/install.bat?raw';
import readmeTxt from '../../tools/ixbrowser-bridge/README.txt?raw';
import disableOcclusionReg from '../../tools/ixbrowser-bridge/disable-ixbrowser-occlusion.reg?raw';

const BRIDGE_URL = 'http://127.0.0.1:27843';
const DIRECT_IX_API = 'http://127.0.0.1:53200/api/v2';
const IXBROWSER_OPEN_ARGS = [
  '--disable-backgrounding-occluded-windows',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
];

export const IXBROWSER_UNREACHABLE =
  'Could not reach ixBrowser Bridge (port 27843) or ixBrowser Local API (port 53200). Make sure ixBrowser Desktop is open with Local API enabled and run the local Bridge.';

function coerceId(id: string): number | string {
  const trimmed = id.trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : trimmed;
}

function isBridgeNetworkError(err: unknown): boolean {
  return err instanceof TypeError || /failed to fetch|network/i.test(String(err));
}

async function invokeDirectIxApi<T>(
  path: string,
  body: Record<string, unknown>,
  fallbackMessage: string,
): Promise<T> {
  try {
    const res = await fetch(`${DIRECT_IX_API}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as {
      code?: number;
      message?: string;
      data?: T;
      error?: { code?: number; message?: string };
    } | null;
    const code = json?.error?.code ?? json?.code;
    if (!res.ok || (code !== undefined && code !== 0)) {
      throw new Error(json?.error?.message || json?.message || `${fallbackMessage} (HTTP ${res.status})`);
    }
    return (json?.data ?? json ?? {}) as T;
  } catch (directErr) {
    if (directErr instanceof TypeError) {
      throw new Error(IXBROWSER_UNREACHABLE);
    }
    throw directErr instanceof Error ? directErr : new Error(IXBROWSER_UNREACHABLE);
  }
}

export async function launchIxBrowserProfile(profileId: string): Promise<void> {
  // 1. Try local ixBrowser Bridge first (required when served over HTTPS due to CORS)
  try {
    const res = await fetch(`${BRIDGE_URL}/launch/${encodeURIComponent(profileId)}`, {
      method: 'GET',
      credentials: 'omit',
    });
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || body.ok === false) {
      throw new Error(body.error || `Launch failed (HTTP ${res.status})`);
    }
    return;
  } catch (bridgeErr) {
    if (!isBridgeNetworkError(bridgeErr)) {
      throw bridgeErr instanceof Error ? bridgeErr : new Error(IXBROWSER_UNREACHABLE);
    }
  }

  // 2. Direct fallback to ixBrowser local REST API (works when CORS/Local Network permits)
  await invokeDirectIxApi(
    '/profile-open',
    {
      profile_id: coerceId(profileId),
      cookies_backup: false,
      load_profile_info_page: true,
      args: IXBROWSER_OPEN_ARGS,
    },
    'ixBrowser refused to launch',
  );
}

export async function stopIxBrowserProfile(profileId: string): Promise<void> {
  try {
    const res = await fetch(`${BRIDGE_URL}/stop/${encodeURIComponent(profileId)}`, {
      method: 'GET',
      credentials: 'omit',
    });
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || body.ok === false) {
      throw new Error(body.error || `Close failed (HTTP ${res.status})`);
    }
    return;
  } catch (bridgeErr) {
    if (!isBridgeNetworkError(bridgeErr)) {
      throw bridgeErr instanceof Error ? bridgeErr : new Error(IXBROWSER_UNREACHABLE);
    }
  }

  await invokeDirectIxApi(
    '/profile-close',
    { profile_id: coerceId(profileId) },
    'ixBrowser refused to close',
  );
}

export async function fetchOpenedIxProfileIds(): Promise<{ ok: boolean; ids: Set<string> }> {
  try {
    const res = await fetch(`${BRIDGE_URL}/opened`, {
      method: 'GET',
      credentials: 'omit',
    });
    if (res.ok) {
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        openedIds?: Array<string | number>;
      };
      if (body.ok !== false && Array.isArray(body.openedIds)) {
        return { ok: true, ids: new Set(body.openedIds.map((id) => String(id))) };
      }
    }
  } catch (err) {
    if (!isBridgeNetworkError(err)) return { ok: false, ids: new Set() };
  }

  try {
    const data = await invokeDirectIxApi<
      Array<{ profile_id?: number | string }> | { data?: Array<{ profile_id?: number | string }> }
    >('/profile-opened-list', {}, 'Could not list open profiles');
    const list = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
    return { ok: true, ids: new Set(list.map((item) => String(item?.profile_id ?? '')).filter(Boolean)) };
  } catch {
    return { ok: false, ids: new Set() };
  }
}

export async function pingIxBrowserBridge(): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${BRIDGE_URL}/ping`, { method: 'GET', credentials: 'omit' });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (res.ok && json.ok) return { ok: true };
    return { ok: false, error: json.error || IXBROWSER_UNREACHABLE };
  } catch {
    return { ok: false, error: IXBROWSER_UNREACHABLE };
  }
}

export interface IxBrowserRemoteProfile {
  profile_id: number | string;
  name: string;
  group_name?: string | null;
  note?: string | null;
  tag_name?: string | null;
  last_open_time?: number | null;
}

export async function fetchIxBrowserProfiles(): Promise<IxBrowserRemoteProfile[]> {
  // 1. Try local ixBrowser Bridge (/profiles)
  let bridgeReturned404 = false;
  try {
    const res = await fetch(`${BRIDGE_URL}/profiles`, {
      method: 'GET',
      credentials: 'omit',
    });
    if (res.status === 404) {
      bridgeReturned404 = true;
    } else {
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        profiles?: IxBrowserRemoteProfile[];
      };
      if (!res.ok || body.ok === false) {
        throw new Error(body.error || `ixBrowser profile sync failed (HTTP ${res.status})`);
      }
      return Array.isArray(body.profiles) ? body.profiles : [];
    }
  } catch (err) {
    const isNetworkErr =
      err instanceof TypeError || /failed to fetch|network/i.test(String(err));
    if (!isNetworkErr) {
      throw err instanceof Error ? err : new Error(IXBROWSER_UNREACHABLE);
    }
  }

  // 2. Fallback to direct ixBrowser local OpenAPI (/profile-list) when bridge isn't running or is older
  try {
    const profiles: IxBrowserRemoteProfile[] = [];
    const limit = 100;
    let total = 0;

    for (let page = 1; page <= 20; page++) {
      const res = await fetch(`${DIRECT_IX_API}/profile-list`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'omit',
        body: JSON.stringify({ page, limit }),
      });
      const json = (await res.json().catch(() => null)) as {
        error?: { code?: number; message?: string };
        data?: { total?: number; data?: IxBrowserRemoteProfile[] };
      } | null;
      const code = json?.error?.code;
      if (!res.ok || (code !== undefined && code !== 0)) {
        throw new Error(json?.error?.message || `ixBrowser refused /profile-list (HTTP ${res.status})`);
      }
      const batch = Array.isArray(json?.data?.data) ? json.data.data : [];
      if (typeof json?.data?.total === 'number') total = json.data.total;
      profiles.push(...batch);
      if (batch.length < limit || (total > 0 && profiles.length >= total)) break;
    }

    return profiles;
  } catch (directErr) {
    if (bridgeReturned404 || directErr instanceof TypeError) {
      throw new Error(
        'Please update & restart the local ixBrowser Bridge (click Bridge to download) and make sure ixBrowser Desktop is running.',
      );
    }
    throw directErr instanceof Error ? directErr : new Error(IXBROWSER_UNREACHABLE);
  }
}

export async function downloadIxBrowserBridgeZip(): Promise<void> {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  const folder = zip.folder('ixbrowser-bridge');
  if (!folder) throw new Error('Could not build bridge archive');

  folder.file('bridge.mjs', bridgeScript);
  folder.file('start.bat', startBat);
  folder.file('install.bat', installBat);
  folder.file('disable-ixbrowser-occlusion.reg', disableOcclusionReg);
  folder.file('README.txt', readmeTxt);

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ixbrowser-bridge.zip';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
