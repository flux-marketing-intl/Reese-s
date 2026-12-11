import bridgeScript from '../../tools/ixbrowser-bridge/bridge.mjs?raw';
import startBat from '../../tools/ixbrowser-bridge/start.bat?raw';
import installBat from '../../tools/ixbrowser-bridge/install.bat?raw';
import readmeTxt from '../../tools/ixbrowser-bridge/README.txt?raw';

const BRIDGE_URL = 'http://127.0.0.1:27843';
const DIRECT_IX_API = 'http://127.0.0.1:53200/api/v2';

export const IXBROWSER_UNREACHABLE =
  'Could not reach ixBrowser Bridge (port 27843) or ixBrowser Local API (port 53200). Make sure ixBrowser Desktop is open with Local API enabled and run the local Bridge.';

function coerceId(id: string): number | string {
  const trimmed = id.trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : trimmed;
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
    // Only fall back to direct local API if the bridge port itself wasn't reachable
    const isNetworkErr =
      bridgeErr instanceof TypeError || /failed to fetch|network/i.test(String(bridgeErr));
    if (!isNetworkErr) {
      throw bridgeErr instanceof Error ? bridgeErr : new Error(IXBROWSER_UNREACHABLE);
    }
  }

  // 2. Direct fallback to ixBrowser local REST API (works when CORS/Local Network permits)
  try {
    const res = await fetch(`${DIRECT_IX_API}/profile-open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify({
        profile_id: coerceId(profileId),
        cookies_backup: false,
        load_profile_info_page: false,
      }),
    });
    const json = (await res.json().catch(() => null)) as {
      code?: number;
      message?: string;
      error?: { code?: number; message?: string };
    } | null;
    const code = json?.error?.code ?? json?.code;
    if (!res.ok || (code !== undefined && code !== 0)) {
      throw new Error(
        json?.error?.message || json?.message || `ixBrowser refused to launch (HTTP ${res.status})`,
      );
    }
  } catch (directErr) {
    if (directErr instanceof TypeError) {
      throw new Error(IXBROWSER_UNREACHABLE);
    }
    throw directErr instanceof Error ? directErr : new Error(IXBROWSER_UNREACHABLE);
  }
}

export async function stopIxBrowserProfile(profileId: string): Promise<void> {
  const res = await fetch(`${BRIDGE_URL}/stop/${encodeURIComponent(profileId)}`, {
    method: 'GET',
    credentials: 'omit',
  }).catch(() => null);
  if (!res) throw new Error(IXBROWSER_UNREACHABLE);
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(body.error || `Stop failed (HTTP ${res.status})`);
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

export async function downloadIxBrowserBridgeZip(): Promise<void> {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  const folder = zip.folder('ixbrowser-bridge');
  if (!folder) throw new Error('Could not build bridge archive');

  folder.file('bridge.mjs', bridgeScript);
  folder.file('start.bat', startBat);
  folder.file('install.bat', installBat);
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
