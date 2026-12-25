import { supabase } from './supabase';
import { launchIxBrowserProfile } from './ixbrowser';
import type { BrowserProfile, LaunchHistoryEntry } from '../types/database';

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export async function launchIxProfileWithRetry(
  ixProfileId: string,
  maxAttempts = 3,
  retryDelayMs = 1500,
): Promise<{ ok: boolean; error?: string }> {
  let lastErr = '';
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await launchIxBrowserProfile(ixProfileId);
      return { ok: true };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : 'Failed to launch ixBrowser profile';
      if (attempt < maxAttempts) {
        await sleep(retryDelayMs);
      }
    }
  }
  return { ok: false, error: lastErr || 'Failed to launch ixBrowser profile' };
}

export interface RecordedLaunchFields {
  last_launched_at: string;
  launched_by_name: string;
  launched_by_email: string | null;
  launch_history: LaunchHistoryEntry[];
}

export async function recordBrowserProfileLaunch(
  p: Pick<BrowserProfile, 'id' | 'launch_history'>,
  who: string,
  email: string | null,
): Promise<RecordedLaunchFields> {
  const nowIso = new Date().toISOString();
  const prevHistory = Array.isArray(p.launch_history) ? p.launch_history : [];
  const nextHistory: LaunchHistoryEntry[] = [{ at: nowIso, by: who }, ...prevHistory].slice(0, 100);

  await supabase
    .from('browser_profiles')
    .update({
      last_launched_at: nowIso,
      launched_by_name: who,
      launched_by_email: email,
      launch_history: nextHistory,
    })
    .eq('id', p.id);

  return {
    last_launched_at: nowIso,
    launched_by_name: who,
    launched_by_email: email,
    launch_history: nextHistory,
  };
}
