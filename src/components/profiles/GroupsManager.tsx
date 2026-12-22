import { useMemo, useState } from 'react';
import { Check, FolderPlus, Layers, Pencil, Plus, Rocket, Search, Square, Trash2, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { launchIxBrowserProfile, stopIxBrowserProfile } from '../../lib/ixbrowser';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import type { BrowserProfile, LaunchHistoryEntry } from '../../types/database';
import { Button, Input } from '../ui/Primitives';
import { ConfirmDialog } from '../ui/ConfirmDialog';

const GROUP_LAUNCH_ATTEMPTS = 3;
const DRAFT_GROUPS_KEY = 'reeses.ix_draft_groups';
const UNGROUP_VALUE = '__ungroup__';

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

function readDraftGroups(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(DRAFT_GROUPS_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeDraftGroups(names: string[]) {
  try {
    localStorage.setItem(DRAFT_GROUPS_KEY, JSON.stringify([...new Set(names)]));
  } catch {
    // Ignore storage write error
  }
}

async function launchWithRetry(profileId: string): Promise<boolean> {
  for (let attempt = 1; attempt <= GROUP_LAUNCH_ATTEMPTS; attempt++) {
    try {
      await launchIxBrowserProfile(profileId);
      return true;
    } catch {
      if (attempt < GROUP_LAUNCH_ATTEMPTS) await sleep(1500);
    }
  }
  return false;
}

async function recordProfileLaunch(p: BrowserProfile, who: string, email: string | null) {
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
}

export function GroupsManager({
  profiles,
  dbGroups,
  openedProfileIds,
  onChanged,
  onRefreshOpened,
}: {
  profiles: BrowserProfile[];
  dbGroups: string[];
  openedProfileIds: Set<string>;
  onChanged: () => void;
  onRefreshOpened?: () => void;
}) {
  const { user, profile } = useAuth();
  const { toast } = useToast();

  const [draftGroups, setDraftGroups] = useState<string[]>(() => readDraftGroups());
  const [newGroup, setNewGroup] = useState('');
  const [launchingGroup, setLaunchingGroup] = useState<string | null>(null);
  const [closingGroup, setClosingGroup] = useState<string | null>(null);
  const [launchingProfileId, setLaunchingProfileId] = useState<string | null>(null);
  const [closingProfileId, setClosingProfileId] = useState<string | null>(null);
  const [renamingGroup, setRenamingGroup] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleteGroupTarget, setDeleteGroupTarget] = useState<{
    name: string;
    members: BrowserProfile[];
  } | null>(null);

  const launchBusy =
    launchingGroup !== null ||
    closingGroup !== null ||
    launchingProfileId !== null ||
    closingProfileId !== null;
  const actorName = profile?.full_name || user?.email?.split('@')[0] || 'Unknown';
  const actorEmail = profile?.email || user?.email || null;

  const lastLaunchedByGroup = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of profiles) {
      if (!p.group_name || !p.last_launched_at) continue;
      const ts = new Date(p.last_launched_at).getTime();
      if (!Number.isFinite(ts)) continue;
      map.set(p.group_name, Math.max(map.get(p.group_name) ?? 0, ts));
    }
    return map;
  }, [profiles]);

  const groupNames = useMemo(
    () =>
      Array.from(new Set([...dbGroups, ...draftGroups])).sort((a, b) => {
        const ta = lastLaunchedByGroup.get(a) ?? 0;
        const tb = lastLaunchedByGroup.get(b) ?? 0;
        return ta - tb || a.localeCompare(b);
      }),
    [dbGroups, draftGroups, lastLaunchedByGroup],
  );

  const profilesByGroup = useMemo(() => {
    const map = new Map<string, BrowserProfile[]>();
    for (const name of groupNames) map.set(name, []);
    for (const p of profiles) {
      if (p.group_name) {
        if (!map.has(p.group_name)) map.set(p.group_name, []);
        map.get(p.group_name)!.push(p);
      }
    }
    return map;
  }, [profiles, groupNames]);

  const ungroupedCount = useMemo(() => profiles.filter((p) => !p.group_name).length, [profiles]);

  const persistDrafts = (next: string[]) => {
    setDraftGroups(next);
    writeDraftGroups(next);
  };

  const createGroup = () => {
    const name = newGroup.trim();
    if (!name) return;
    if (groupNames.some((g) => g.toLowerCase() === name.toLowerCase())) {
      toast('A group with that name already exists', 'error');
      return;
    }
    persistDrafts([...draftGroups, name]);
    setNewGroup('');
    toast(`Group "${name}" created`);
  };

  const assignProfiles = async (groupName: string, ids: string[]) => {
    if (ids.length === 0) return;
    setBusy(true);
    const { error } = await supabase
      .from('browser_profiles')
      .update({ group_name: groupName })
      .in('id', ids);
    setBusy(false);
    if (error) return toast(error.message, 'error');
    toast(`Added ${ids.length} ${ids.length === 1 ? 'profile' : 'profiles'} to "${groupName}"`);
    onChanged();
  };

  const moveProfile = async (id: string, target: string) => {
    const nextGroup = target === UNGROUP_VALUE ? null : target;
    setBusy(true);
    const { error } = await supabase
      .from('browser_profiles')
      .update({ group_name: nextGroup })
      .eq('id', id);
    setBusy(false);
    if (error) return toast(error.message, 'error');
    toast(nextGroup ? `Moved to "${nextGroup}"` : 'Removed from group');
    onChanged();
  };

  const launchOne = async (p: BrowserProfile) => {
    if (launchBusy) return;
    setLaunchingProfileId(p.id);
    const ok = await launchWithRetry(p.ix_profile_id);
    if (ok) {
      await recordProfileLaunch(p, actorName, actorEmail);
      toast(`Launched ${p.profile_name}`);
    } else {
      toast(`Could not launch ${p.profile_name} after 3 tries. Check ixBrowser & Bridge.`, 'error');
    }
    onChanged();
    onRefreshOpened?.();
    setLaunchingProfileId(null);
  };

  const stopOne = async (p: BrowserProfile) => {
    if (launchBusy) return;
    setClosingProfileId(p.id);
    try {
      await stopIxBrowserProfile(p.ix_profile_id);
      toast(`Closed ${p.profile_name}`);
      onRefreshOpened?.();
    } catch (err) {
      toast(err instanceof Error ? err.message : `Could not close ${p.profile_name}`, 'error');
    } finally {
      setClosingProfileId(null);
    }
  };

  const renameGroup = async (oldName: string) => {
    const name = renameValue.trim();
    setRenamingGroup(null);
    if (!name || name === oldName) return;
    if (groupNames.some((g) => g.toLowerCase() === name.toLowerCase() && g !== oldName)) {
      toast('A group with that name already exists', 'error');
      return;
    }
    setBusy(true);
    const { error } = await supabase
      .from('browser_profiles')
      .update({ group_name: name })
      .eq('group_name', oldName);
    setBusy(false);
    if (error) return toast(error.message, 'error');
    persistDrafts([...draftGroups.filter((g) => g !== oldName), name]);
    toast(`Renamed "${oldName}" to "${name}"`);
    onChanged();
  };

  const confirmDeleteGroup = async () => {
    if (!deleteGroupTarget) return;
    const { name: groupName, members } = deleteGroupTarget;
    if (members.length > 0) {
      setBusy(true);
      const { error } = await supabase
        .from('browser_profiles')
        .update({ group_name: null })
        .eq('group_name', groupName);
      setBusy(false);
      if (error) return toast(error.message, 'error');
    }
    setDeleteGroupTarget(null);
    persistDrafts(draftGroups.filter((g) => g !== groupName));
    toast(`Group "${groupName}" deleted`);
    onChanged();
  };

  const launchGroup = async (groupName: string, members: BrowserProfile[]) => {
    const launchable = members.filter((p) => p.is_active !== false);
    if (launchable.length === 0) {
      toast('No active profiles in this group to launch.', 'error');
      return;
    }
    setLaunchingGroup(groupName);
    let success = 0;
    const failed: string[] = [];

    for (let i = 0; i < launchable.length; i++) {
      const p = launchable[i];
      const ok = await launchWithRetry(p.ix_profile_id);
      if (ok) {
        success++;
        await recordProfileLaunch(p, actorName, actorEmail);
      } else {
        failed.push(p.profile_name);
      }
      if (i < launchable.length - 1) await sleep(700);
    }

    onChanged();
    onRefreshOpened?.();
    setLaunchingGroup(null);
    if (failed.length === 0) {
      toast(`Launched all ${success} ${success === 1 ? 'profile' : 'profiles'} in "${groupName}"`);
    } else {
      toast(
        `"${groupName}": launched ${success}/${launchable.length}. Failed: ${failed.join(', ')}`,
        'error',
      );
    }
  };

  const stopGroup = async (groupName: string, members: BrowserProfile[]) => {
    const openMembers = members.filter((p) => openedProfileIds.has(String(p.ix_profile_id)));
    const targets = openMembers.length > 0 ? openMembers : members;
    if (targets.length === 0) return;

    setClosingGroup(groupName);
    let closed = 0;
    const failed: string[] = [];

    for (const p of targets) {
      try {
        await stopIxBrowserProfile(p.ix_profile_id);
        closed++;
      } catch {
        failed.push(p.profile_name);
      }
    }

    onRefreshOpened?.();
    setClosingGroup(null);
    if (failed.length === 0) {
      toast(`Closed ${closed} ${closed === 1 ? 'profile' : 'profiles'} in "${groupName}"`);
    } else {
      toast(
        `"${groupName}": closed ${closed}/${targets.length}. Failed: ${failed.join(', ')}`,
        'error',
      );
    }
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-4 md:px-6 py-4 space-y-5">
      {/* Create Group Row */}
      <div
        className="flex flex-wrap items-center gap-2.5 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] px-4 py-3"
        style={{ boxShadow: 'var(--shadow-xs)' }}
      >
        <FolderPlus size={16} strokeWidth={1.75} className="text-[var(--accent)] shrink-0" />
        <div className="w-64 max-w-full">
          <Input
            value={newGroup}
            onChange={(e) => setNewGroup(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') createGroup();
            }}
            placeholder="New group name..."
          />
        </div>
        <Button size="sm" variant="primary" onClick={createGroup} disabled={!newGroup.trim()}>
          <Plus size={14} strokeWidth={1.75} />
          <span>Create group</span>
        </Button>
        <span className="ml-auto font-mono-tabular text-[12px] text-[var(--muted)]">
          {groupNames.length} groups · {ungroupedCount} ungrouped
        </span>
      </div>

      {groupNames.length === 0 ? (
        <div className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] py-12 px-6 text-center text-[13px] text-[var(--muted)]">
          No groups yet. Create one above, assign profiles, and launch them sequentially.
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {groupNames.map((name) => {
            const members = profilesByGroup.get(name) ?? [];
            const activeCount = members.filter((p) => p.is_active !== false).length;
            const openCount = members.filter((p) =>
              openedProfileIds.has(String(p.ix_profile_id)),
            ).length;
            const isRenaming = renamingGroup === name;

            return (
              <div
                key={name}
                className="border border-[var(--hairline)] rounded-xl bg-[var(--surface)] p-4 space-y-3"
                style={{ boxShadow: 'var(--shadow-xs)' }}
              >
                <div className="flex items-center gap-2 border-b border-[var(--hairline)] pb-3">
                  {isRenaming ? (
                    <>
                      <Input
                        autoFocus
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void renameGroup(name);
                          if (e.key === 'Escape') setRenamingGroup(null);
                        }}
                        className="h-7 flex-1"
                      />
                      <Button size="sm" variant="ghost" onClick={() => void renameGroup(name)}>
                        <Check size={13} strokeWidth={1.5} />
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setRenamingGroup(null)}>
                        <X size={13} strokeWidth={1.5} />
                      </Button>
                    </>
                  ) : (
                    <>
                      <Layers size={14} strokeWidth={1.5} className="text-[var(--muted)] shrink-0" />
                      <span className="font-semibold text-[13px] text-[var(--text)] truncate flex-1">
                        {name}
                      </span>
                      <span className="font-mono-tabular text-[11.5px] text-[var(--muted)] shrink-0">
                        {members.length} {members.length === 1 ? 'profile' : 'profiles'}
                      </span>
                      <button
                        type="button"
                        title="Rename group"
                        aria-label={`Rename ${name}`}
                        onClick={() => {
                          setRenamingGroup(name);
                          setRenameValue(name);
                        }}
                        className="p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
                      >
                        <Pencil size={13} strokeWidth={1.5} />
                      </button>
                      <button
                        type="button"
                        title="Delete group"
                        aria-label={`Delete ${name}`}
                        onClick={() => setDeleteGroupTarget({ name, members })}
                        className="p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--status-brick)] hover:bg-[var(--surface-hover)] cursor-pointer"
                      >
                        <Trash2 size={13} strokeWidth={1.5} />
                      </button>
                      {openCount > 0 ? (
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={launchBusy || busy}
                          onClick={() => void stopGroup(name, members)}
                          title="Close running profiles in this group"
                        >
                          <Square size={11} strokeWidth={1.75} />
                          <span>{closingGroup === name ? 'Closing…' : `Close (${openCount})`}</span>
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={launchBusy || busy || activeCount === 0}
                          onClick={() => void launchGroup(name, members)}
                        >
                          <Rocket size={12} strokeWidth={1.5} />
                          <span>
                            {launchingGroup === name ? 'Launching…' : `Launch (${activeCount})`}
                          </span>
                        </Button>
                      )}
                    </>
                  )}
                </div>

                {members.length === 0 ? (
                  <div className="text-[12px] text-[var(--muted)] py-1">
                    No profiles assigned to this group yet.
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--hairline)] rounded-lg border border-[var(--hairline)] bg-[var(--bg)]/60 overflow-hidden">
                    {members.map((p) => (
                      <div key={p.id} className="flex items-center gap-2 px-3 py-2 text-[12.5px]">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="inline-block h-[7px] w-[7px] rounded-full shrink-0"
                              style={{
                                backgroundColor: p.is_active
                                  ? 'var(--status-olive)'
                                  : 'var(--status-stone)',
                              }}
                            />
                            <span className="font-medium truncate">{p.profile_name}</span>
                            <span className="font-mono-tabular text-[11px] text-[var(--muted)] shrink-0">
                              #{p.ix_profile_id}
                            </span>
                            {p.profile_priority === 'first' && (
                              <span
                                className="font-mono-tabular text-[11px] font-medium"
                                style={{ color: 'var(--status-ochre)' }}
                              >
                                1st
                              </span>
                            )}
                            {p.profile_priority === 'second' && (
                              <span
                                className="font-mono-tabular text-[11px] font-medium"
                                style={{ color: 'var(--status-slate)' }}
                              >
                                2nd
                              </span>
                            )}
                          </div>
                          {p.account_area && (
                            <div className="text-[11.5px] text-[var(--muted)] truncate pl-3.5">
                              {p.account_area}
                            </div>
                          )}
                        </div>

                        <select
                          aria-label={`Move ${p.profile_name}`}
                          value={name}
                          disabled={busy || launchBusy}
                          onChange={(e) => void moveProfile(p.id, e.target.value)}
                          className="h-8 rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-2 text-[12px] max-w-[130px] focus:border-[var(--accent)] focus:outline-none"
                        >
                          <option value={name}>{name}</option>
                          {groupNames
                            .filter((g) => g !== name)
                            .map((g) => (
                              <option key={g} value={g}>
                                {g}
                              </option>
                            ))}
                          <option value={UNGROUP_VALUE}>Ungroup</option>
                        </select>

                        {openedProfileIds.has(String(p.ix_profile_id)) ? (
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={launchBusy || busy}
                            onClick={() => void stopOne(p)}
                            title="Close profile in ixBrowser"
                            aria-label={`Close ${p.profile_name}`}
                          >
                            <Square size={11} strokeWidth={1.75} />
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={launchBusy || busy || !p.is_active}
                            onClick={() => void launchOne(p)}
                            title="Launch profile"
                            aria-label={`Launch ${p.profile_name}`}
                          >
                            <Rocket size={12} strokeWidth={1.5} />
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <AssignToGroupPicker
                  groupName={name}
                  profiles={profiles}
                  busy={busy || launchBusy}
                  onAssign={(ids) => void assignProfiles(name, ids)}
                />
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteGroupTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteGroupTarget(null);
        }}
        title="Delete Group"
        description={
          deleteGroupTarget ? (
            <>
              Delete group <strong className="text-[var(--text)]">{deleteGroupTarget.name}</strong>?
              Its {deleteGroupTarget.members.length}{' '}
              {deleteGroupTarget.members.length === 1 ? 'profile' : 'profiles'} will be unassigned
              (not deleted).
            </>
          ) : null
        }
        confirmLabel="Delete group"
        confirmingLabel="Deleting..."
        variant="danger"
        busy={busy}
        onConfirm={() => void confirmDeleteGroup()}
      />
    </div>
  );
}

function AssignToGroupPicker({
  groupName,
  profiles,
  busy,
  onAssign,
}: {
  groupName: string;
  profiles: BrowserProfile[];
  busy: boolean;
  onAssign: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const available = useMemo(() => {
    const q = query.trim().toLowerCase();
    return profiles.filter((p) => {
      if (p.group_name === groupName) return false;
      if (!q) return true;
      return (
        p.profile_name.toLowerCase().includes(q) ||
        p.ix_profile_id.toLowerCase().includes(q) ||
        (p.account_area ?? '').toLowerCase().includes(q)
      );
    });
  }, [profiles, groupName, query]);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-[11.5px] text-[var(--accent)] hover:underline cursor-pointer"
      >
        + Assign profiles to {groupName}
      </button>
    );
  }

  return (
    <div className="border border-[var(--hairline)] rounded-lg bg-[var(--bg)] p-3 space-y-2.5">
      <div className="relative">
        <Search
          size={14}
          strokeWidth={1.75}
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
        />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search profiles to assign..."
          className="h-8 w-full rounded-lg border border-[var(--hairline)] bg-[var(--surface)] pl-8 pr-2.5 text-[12.5px] focus:border-[var(--accent)] focus:outline-none"
        />
      </div>

      <div className="max-h-40 overflow-y-auto divide-y divide-[var(--hairline)] border border-[var(--hairline)] rounded-lg bg-[var(--surface)]">
        {available.length === 0 ? (
          <div className="p-2.5 text-center text-[11.5px] text-[var(--muted)]">
            No matching profiles.
          </div>
        ) : (
          available.map((p) => (
            <label
              key={p.id}
              className="flex items-center gap-2 px-2.5 py-1.5 text-[12px] cursor-pointer hover:bg-[var(--surface-hover)]"
            >
              <input
                type="checkbox"
                checked={picked.has(p.id)}
                onChange={() => {
                  setPicked((prev) => {
                    const next = new Set(prev);
                    if (next.has(p.id)) next.delete(p.id);
                    else next.add(p.id);
                    return next;
                  });
                }}
                className="h-3.5 w-3.5 rounded-[3px] accent-[var(--accent)]"
              />
              <span className="truncate font-medium">{p.profile_name}</span>
              <span className="font-mono-tabular text-[11px] text-[var(--muted)] shrink-0">
                #{p.ix_profile_id}
              </span>
              {p.account_area && (
                <span className="ml-auto text-[11px] text-[var(--muted)] truncate">
                  {p.account_area}
                </span>
              )}
            </label>
          ))
        )}
      </div>

      <div className="flex justify-end gap-1.5">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setOpen(false);
            setPicked(new Set());
            setQuery('');
          }}
        >
          Done
        </Button>
        <Button
          size="sm"
          variant="primary"
          disabled={busy || picked.size === 0}
          onClick={() => {
            onAssign([...picked]);
            setPicked(new Set());
          }}
        >
          Add {picked.size > 0 ? picked.size : ''} to group
        </Button>
      </div>
    </div>
  );
}
