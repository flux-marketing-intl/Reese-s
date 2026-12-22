import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import {
  Download,
  Info,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
  Rows3,
  Search,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatDateTime } from '../lib/format';
import {
  downloadIxBrowserBridgeZip,
  fetchIxBrowserProfiles,
  fetchOpenedIxProfileIds,
  launchIxBrowserProfile,
  stopIxBrowserProfile,
} from '../lib/ixbrowser';
import { geocodeUsArea } from '../lib/geocode';
import { pktDayKey, pktNextMidnight, pktTodayKey } from '../lib/timezone';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { useGridPreferences } from '../hooks/useGridPreferences';
import { DataGrid, TruncatedCell } from '../components/grid/DataGrid';
import { DetailDrawer } from '../components/grid/DetailDrawer';
import { ColumnVisibilityMenu } from '../components/grid/ColumnVisibilityMenu';
import { Button } from '../components/ui/Primitives';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { StatusDot } from '../components/ui/StatusDot';
import { GroupsManager } from '../components/profiles/GroupsManager';
import { ProfilePerformanceTab } from '../components/profiles/ProfilePerformanceTab';
import {
  ExportProfilesDialog,
  HowToFindProfileIdDialog,
  ImportProfilesDialog,
  LaunchHistoryDialog,
  NoteProfileDialog,
  ProfileFormDialog,
} from '../components/profiles/ProfileDialogs';
import type { BrowserProfile, LaunchHistoryEntry, ProfilePriority } from '../types/database';

type ProfileView =
  | 'all'
  | 'first'
  | 'second'
  | 'other'
  | 'launched_today'
  | 'groups'
  | 'performance';

const COLUMN_OPTIONS = [
  { id: 'profile_name', label: 'Profile Name' },
  { id: 'ix_profile_id', label: 'Profile ID' },
  { id: 'group_name', label: 'Group' },
  { id: 'account_area', label: 'Account Area' },
  { id: 'geo', label: 'Geo' },
  { id: 'created_at', label: 'Added Date' },
  { id: 'last_launched_at', label: 'Last Launched' },
  { id: 'profile_priority', label: 'Priority' },
  { id: 'is_active', label: 'Status' },
  { id: 'notes', label: 'Notes' },
  { id: 'actions', label: 'Actions' },
];

function localDateKey(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function BrowserProfilesPage() {
  const { user, profile, isAdmin } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [profileView, setProfileView] = useState<ProfileView>('all');
  const [searchInput, setSearchInput] = useState('');
  const [addedDateFilter, setAddedDateFilter] = useState('');
  const [sorting, setSorting] = useState<SortingState>([{ id: 'last_launched_at', desc: false }]);
  const [todayKey, setTodayKey] = useState(pktTodayKey);

  const [selectedIds, setSelectedIds] = useState<Set<number | string>>(new Set());
  const [activeRowId, setActiveRowId] = useState<number | string | null>(null);
  const [drawerProfile, setDrawerProfile] = useState<BrowserProfile | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<BrowserProfile | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [historyFor, setHistoryFor] = useState<BrowserProfile | null>(null);
  const [noteFor, setNoteFor] = useState<BrowserProfile | null>(null);
  const [howToOpen, setHowToOpen] = useState(false);
  const [downloadingBridge, setDownloadingBridge] = useState(false);
  const [syncingIx, setSyncingIx] = useState(false);
  const [openedProfileIds, setOpenedProfileIds] = useState<Set<string>>(() => new Set());
  const [stoppingProfileId, setStoppingProfileId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<
    { mode: 'single'; profile: BrowserProfile } | { mode: 'bulk'; ids: string[] } | null
  >(null);
  const [deletingProfiles, setDeletingProfiles] = useState(false);

  const {
    density,
    toggleDensity,
    columnVisibility,
    setColumnVisibility,
    columnOrder,
    setColumnOrder,
    columnSizing,
    setColumnSizing,
  } = useGridPreferences(
    'browser_profiles',
    COLUMN_OPTIONS.map((c) => c.id),
  );

  // Midnight rollover in PKT (Asia/Karachi)
  useEffect(() => {
    let timer: number;
    const scheduleRollover = () => {
      const delay = Math.max(1_000, pktNextMidnight().getTime() - Date.now() + 250);
      timer = window.setTimeout(() => {
        setTodayKey(pktTodayKey());
        scheduleRollover();
      }, delay);
    };
    scheduleRollover();
    return () => window.clearTimeout(timer);
  }, []);

  const profilesQuery = useQuery<BrowserProfile[]>({
    queryKey: ['browser_profiles_list'],
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('browser_profiles')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as BrowserProfile[];
    },
  });

  useEffect(() => {
    const channel = supabase
      .channel('browser-profiles-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'browser_profiles' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['browser_profiles_list'] });
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [queryClient]);

  const allProfiles = profilesQuery.data ?? [];

  const groups = useMemo(
    () =>
      Array.from(
        new Set(allProfiles.map((p) => p.group_name).filter((g): g is string => Boolean(g))),
      ).sort(),
    [allProfiles],
  );

  const profileCounts = useMemo(() => {
    const counts = { all: allProfiles.length, first: 0, second: 0, other: 0, launchedToday: 0 };
    for (const p of allProfiles) {
      if (p.profile_priority === 'first') counts.first += 1;
      else if (p.profile_priority === 'second') counts.second += 1;
      else counts.other += 1;
      if (pktDayKey(p.last_launched_at) === todayKey) counts.launchedToday += 1;
    }
    return counts;
  }, [allProfiles, todayKey]);

  const filtered = useMemo(() => {
    if (profileView === 'performance' || profileView === 'groups') return [];
    const q = searchInput.trim().toLowerCase();
    const list = allProfiles.filter((p) => {
      if (addedDateFilter && localDateKey(p.created_at) !== addedDateFilter) return false;
      if (profileView === 'first' && p.profile_priority !== 'first') return false;
      if (profileView === 'second' && p.profile_priority !== 'second') return false;
      if (
        profileView === 'other' &&
        (p.profile_priority === 'first' || p.profile_priority === 'second')
      ) {
        return false;
      }
      if (profileView === 'launched_today' && pktDayKey(p.last_launched_at) !== todayKey) {
        return false;
      }
      if (!q) return true;
      return (
        p.profile_name.toLowerCase().includes(q) ||
        p.ix_profile_id.toLowerCase().includes(q) ||
        (p.account_area ?? '').toLowerCase().includes(q)
      );
    });

    const sortRule = sorting[0];
    const col = sortRule?.id ?? 'last_launched_at';
    const dir = sortRule ? (sortRule.desc ? -1 : 1) : 1;

    return [...list].sort((a, b) => {
      // Inactive profiles always stay at the bottom unless explicitly sorting by Status.
      if (col !== 'is_active' && a.is_active !== b.is_active) {
        return a.is_active ? -1 : 1;
      }
      if (col === 'created_at') {
        return (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) * dir;
      }
      if (col === 'last_launched_at') {
        const ta = a.last_launched_at ? new Date(a.last_launched_at).getTime() : 0;
        const tb = b.last_launched_at ? new Date(b.last_launched_at).getTime() : 0;
        if (ta !== tb) return (ta - tb) * dir;
        // Tie-breaker: newest added first
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      }
      if (col === 'is_active') {
        const statusDiff = (Number(a.is_active) - Number(b.is_active)) * dir;
        if (statusDiff !== 0) return statusDiff;
        const ta = a.last_launched_at ? new Date(a.last_launched_at).getTime() : 0;
        const tb = b.last_launched_at ? new Date(b.last_launched_at).getTime() : 0;
        return ta - tb;
      }
      const getVal = (p: BrowserProfile): string => {
        if (col === 'profile_name') return p.profile_name;
        if (col === 'ix_profile_id') return p.ix_profile_id;
        if (col === 'group_name') return p.group_name ?? '';
        if (col === 'account_area') return p.account_area ?? '';
        if (col === 'profile_priority') return p.profile_priority;
        if (col === 'geo') {
          return p.latitude != null && p.longitude != null
            ? `${p.latitude.toFixed(6)},${p.longitude.toFixed(6)}`
            : '';
        }
        return '';
      };
      return getVal(a).localeCompare(getVal(b), undefined, { numeric: true, sensitivity: 'base' }) * dir;
    });
  }, [addedDateFilter, allProfiles, profileView, searchInput, sorting, todayKey]);

  const refreshOpenedProfiles = useCallback(async () => {
    const ids = await fetchOpenedIxProfileIds();
    setOpenedProfileIds(ids);
  }, []);

  useEffect(() => {
    void refreshOpenedProfiles();
    const onFocus = () => {
      void refreshOpenedProfiles();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshOpenedProfiles]);

  const handleLaunch = useCallback(
    async (p: BrowserProfile) => {
      if (!p.is_active) {
        toast('Inactive profiles cannot be launched. Set status to Active first.', 'error');
        return;
      }
      try {
        await launchIxBrowserProfile(p.ix_profile_id);
        setOpenedProfileIds((prev) => {
          const next = new Set(prev);
          next.add(String(p.ix_profile_id));
          return next;
        });
        window.setTimeout(() => void refreshOpenedProfiles(), 700);
        const who = profile?.full_name || user?.email?.split('@')[0] || 'Unknown';
        const nowIso = new Date().toISOString();
        const prevHistory = Array.isArray(p.launch_history) ? p.launch_history : [];
        const nextHistory: LaunchHistoryEntry[] = [{ at: nowIso, by: who }, ...prevHistory].slice(
          0,
          100,
        );

        await supabase
          .from('browser_profiles')
          .update({
            last_launched_at: nowIso,
            launched_by_name: who,
            launched_by_email: profile?.email ?? user?.email ?? null,
            launch_history: nextHistory,
          })
          .eq('id', p.id);

        queryClient.setQueryData<BrowserProfile[]>(['browser_profiles_list'], (old) =>
          old?.map((item) =>
            item.id === p.id
              ? {
                  ...item,
                  last_launched_at: nowIso,
                  launched_by_name: who,
                  launched_by_email: profile?.email ?? user?.email ?? null,
                  launch_history: nextHistory,
                }
              : item,
          ),
        );

        if (drawerProfile?.id === p.id) {
          setDrawerProfile({
            ...drawerProfile,
            last_launched_at: nowIso,
            launched_by_name: who,
            launched_by_email: profile?.email ?? user?.email ?? null,
            launch_history: nextHistory,
          });
        }
        toast(`Launch sent for ${p.profile_name}`);
        void queryClient.invalidateQueries({ queryKey: ['browser_profiles_list'] });
        void queryClient.invalidateQueries({ queryKey: ['browser_profiles_map'] });
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Failed to launch ixBrowser profile', 'error');
      }
    },
    [drawerProfile, profile?.email, profile?.full_name, queryClient, refreshOpenedProfiles, toast, user?.email],
  );

  const handleStop = useCallback(
    async (p: BrowserProfile) => {
      if (stoppingProfileId) return;
      setStoppingProfileId(p.id);
      try {
        await stopIxBrowserProfile(p.ix_profile_id);
        setOpenedProfileIds((prev) => {
          const next = new Set(prev);
          next.delete(String(p.ix_profile_id));
          return next;
        });
        toast(`Closed ${p.profile_name}`);
        window.setTimeout(() => void refreshOpenedProfiles(), 500);
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Failed to close ixBrowser profile', 'error');
        void refreshOpenedProfiles();
      } finally {
        setStoppingProfileId(null);
      }
    },
    [refreshOpenedProfiles, stoppingProfileId, toast],
  );

  const handleToggleActive = useCallback(
    async (p: BrowserProfile) => {
      const nextState = !p.is_active;
      queryClient.setQueryData<BrowserProfile[]>(['browser_profiles_list'], (old) =>
        old?.map((item) => (item.id === p.id ? { ...item, is_active: nextState } : item)),
      );
      if (drawerProfile?.id === p.id) {
        setDrawerProfile({ ...drawerProfile, is_active: nextState });
      }

      const { error } = await supabase
        .from('browser_profiles')
        .update({ is_active: nextState })
        .eq('id', p.id);
      if (error) {
        toast(error.message, 'error');
        void queryClient.invalidateQueries({ queryKey: ['browser_profiles_list'] });
        return;
      }
      toast(nextState ? 'Profile set to Active' : 'Profile set to Inactive');
    },
    [drawerProfile, queryClient, toast],
  );

  const handleUpdatePriority = useCallback(
    async (p: BrowserProfile, priority: ProfilePriority) => {
      const prev = p.profile_priority;
      queryClient.setQueryData<BrowserProfile[]>(['browser_profiles_list'], (old) =>
        old?.map((item) => (item.id === p.id ? { ...item, profile_priority: priority } : item)),
      );
      if (drawerProfile?.id === p.id) {
        setDrawerProfile({ ...drawerProfile, profile_priority: priority });
      }

      const { error } = await supabase
        .from('browser_profiles')
        .update({ profile_priority: priority })
        .eq('id', p.id);
      if (error) {
        queryClient.setQueryData<BrowserProfile[]>(['browser_profiles_list'], (old) =>
          old?.map((item) => (item.id === p.id ? { ...item, profile_priority: prev } : item)),
        );
        toast(error.message, 'error');
        return;
      }
      toast(
        priority === 'first'
          ? 'Moved to 1st Priority'
          : priority === 'second'
            ? 'Moved to 2nd Priority'
            : 'Priority cleared',
      );
    },
    [drawerProfile, queryClient, toast],
  );

  const handleSaveNote = useCallback(
    async (p: BrowserProfile, note: string) => {
      queryClient.setQueryData<BrowserProfile[]>(['browser_profiles_list'], (old) =>
        old?.map((item) => (item.id === p.id ? { ...item, notes: note || null } : item)),
      );
      if (drawerProfile?.id === p.id) {
        setDrawerProfile({ ...drawerProfile, notes: note || null });
      }
      const { error } = await supabase
        .from('browser_profiles')
        .update({ notes: note || null })
        .eq('id', p.id);
      if (error) {
        toast(error.message, 'error');
        void queryClient.invalidateQueries({ queryKey: ['browser_profiles_list'] });
        return;
      }
      toast('Note saved');
    },
    [drawerProfile, queryClient, toast],
  );

  const handleDelete = useCallback(
    (p: BrowserProfile) => {
      if (!isAdmin) return;
      setDeleteTarget({ mode: 'single', profile: p });
    },
    [isAdmin],
  );

  const handleDeleteSelected = () => {
    if (!isAdmin) return;
    const ids = Array.from(selectedIds).map(String);
    if (ids.length === 0) return;
    setDeleteTarget({ mode: 'bulk', ids });
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !isAdmin) return;
    setDeletingProfiles(true);
    if (deleteTarget.mode === 'single') {
      const p = deleteTarget.profile;
      const { error } = await supabase.from('browser_profiles').delete().eq('id', p.id);
      setDeletingProfiles(false);
      if (error) return toast(error.message, 'error');
      if (drawerProfile?.id === p.id) setDrawerProfile(null);
      setDeleteTarget(null);
      toast('Profile deleted');
      void queryClient.invalidateQueries({ queryKey: ['browser_profiles_list'] });
      return;
    }

    const { ids } = deleteTarget;
    const { error } = await supabase.from('browser_profiles').delete().in('id', ids);
    setDeletingProfiles(false);
    if (error) return toast(error.message, 'error');
    setSelectedIds(new Set());
    if (drawerProfile && ids.includes(drawerProfile.id)) setDrawerProfile(null);
    setDeleteTarget(null);
    toast(`Deleted ${ids.length} ${ids.length === 1 ? 'profile' : 'profiles'}`);
    void queryClient.invalidateQueries({ queryKey: ['browser_profiles_list'] });
  };

  const handleDownloadBridge = async () => {
    setDownloadingBridge(true);
    try {
      await downloadIxBrowserBridgeZip();
      toast('Downloaded ixbrowser-bridge.zip');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to build bridge download', 'error');
    } finally {
      setDownloadingBridge(false);
    }
  };

  const handleSyncIxBrowser = async () => {
    if (syncingIx) return;
    setSyncingIx(true);
    try {
      const remoteProfiles = await fetchIxBrowserProfiles();
      if (remoteProfiles.length === 0) {
        toast('No profiles found in ixBrowser.');
        return;
      }

      const existingByIxId = new Map(allProfiles.map((p) => [p.ix_profile_id.trim(), p]));
      const dedupRemote = new Map<string, (typeof remoteProfiles)[number]>();
      for (const rp of remoteProfiles) {
        const ixId = String(rp.profile_id ?? '').trim();
        if (ixId && !dedupRemote.has(ixId)) {
          dedupRemote.set(ixId, rp);
        }
      }

      const uniqueMissingAreas = new Set<string>();
      for (const [ixId, rp] of dedupRemote) {
        const area = String(rp.note ?? '').trim();
        if (!area) continue;
        const existing = existingByIxId.get(ixId);
        if (!existing || existing.latitude === null || existing.longitude === null) {
          uniqueMissingAreas.add(area);
        }
      }

      const areaCoords = new Map<string, { latitude: number; longitude: number } | null>();
      const areasArr = Array.from(uniqueMissingAreas);
      for (let i = 0; i < areasArr.length; i += 5) {
        const chunk = areasArr.slice(i, i + 5);
        await Promise.all(
          chunk.map(async (area) => {
            areaCoords.set(area, await geocodeUsArea(area));
          }),
        );
      }

      const toInsert: Array<{
        ix_profile_id: string;
        profile_name: string;
        group_name: string | null;
        account_area: string | null;
        latitude: number | null;
        longitude: number | null;
        is_active: boolean;
        profile_priority: ProfilePriority;
        created_by: string | null;
      }> = [];

      const toUpdate: Array<{
        id: string;
        profile_name: string;
        group_name: string | null;
        account_area: string | null;
        latitude: number | null;
        longitude: number | null;
      }> = [];

      let geocodedCount = 0;

      for (const [ixId, rp] of dedupRemote) {
        const nextName = String(rp.name ?? '').trim() || `Profile ${ixId}`;
        const nextGroup = String(rp.group_name ?? '').trim() || null;
        const nextArea = String(rp.note ?? '').trim() || null;
        const existing = existingByIxId.get(ixId);

        if (!existing) {
          const coords = nextArea ? (areaCoords.get(nextArea) ?? null) : null;
          if (coords) geocodedCount++;
          toInsert.push({
            ix_profile_id: ixId,
            profile_name: nextName,
            group_name: nextGroup,
            account_area: nextArea,
            latitude: coords?.latitude ?? null,
            longitude: coords?.longitude ?? null,
            is_active: true,
            profile_priority: 'none',
            created_by: user?.id ?? null,
          });
          continue;
        }

        let nextLat = existing.latitude;
        let nextLng = existing.longitude;
        if ((nextLat === null || nextLng === null) && nextArea) {
          const coords = areaCoords.get(nextArea) ?? null;
          if (coords) {
            nextLat = coords.latitude;
            nextLng = coords.longitude;
            geocodedCount++;
          }
        }

        const changed =
          existing.profile_name !== nextName ||
          (existing.group_name ?? null) !== nextGroup ||
          (existing.account_area ?? null) !== nextArea ||
          existing.latitude !== nextLat ||
          existing.longitude !== nextLng;

        if (changed) {
          toUpdate.push({
            id: existing.id,
            profile_name: nextName,
            group_name: nextGroup,
            account_area: nextArea,
            latitude: nextLat,
            longitude: nextLng,
          });
        }
      }

      for (let i = 0; i < toInsert.length; i += 50) {
        const { error } = await supabase
          .from('browser_profiles')
          .insert(toInsert.slice(i, i + 50));
        if (error) throw new Error(error.message);
      }

      for (let i = 0; i < toUpdate.length; i += 5) {
        await Promise.all(
          toUpdate.slice(i, i + 5).map(async (upd) => {
            const { error } = await supabase
              .from('browser_profiles')
              .update({
                profile_name: upd.profile_name,
                group_name: upd.group_name,
                account_area: upd.account_area,
                latitude: upd.latitude,
                longitude: upd.longitude,
              })
              .eq('id', upd.id);
            if (error) throw new Error(error.message);
          }),
        );
      }

      await queryClient.invalidateQueries({ queryKey: ['browser_profiles_list'] });

      const parts = [`Synced ${dedupRemote.size} ixBrowser profiles`];
      parts.push(`${toInsert.length} added`);
      if (toUpdate.length > 0) parts.push(`${toUpdate.length} updated`);
      if (geocodedCount > 0) parts.push(`${geocodedCount} mapped`);
      toast(parts.join(' · '));
    } catch (err) {
      toast(err instanceof Error ? err.message : 'ixBrowser sync failed', 'error');
    } finally {
      setSyncingIx(false);
    }
  };

  const columns = useMemo<ColumnDef<BrowserProfile, unknown>[]>(
    () => [
      {
        id: 'profile_name',
        accessorKey: 'profile_name',
        header: 'Profile Name',
        size: 185,
        cell: ({ row }) => {
          const isOpen = openedProfileIds.has(String(row.original.ix_profile_id));
          return (
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-medium text-[var(--text)] truncate">
                {row.original.profile_name}
              </span>
              {isOpen && (
                <span
                  title="Currently open in ixBrowser"
                  className="inline-flex items-center gap-1 shrink-0 font-mono-tabular text-[10.5px] font-medium"
                  style={{ color: 'var(--status-olive)' }}
                >
                  <span
                    aria-hidden="true"
                    className="h-[6px] w-[6px] rounded-full"
                    style={{ backgroundColor: 'var(--status-olive)' }}
                  />
                  Open
                </span>
              )}
            </div>
          );
        },
      },
      {
        id: 'ix_profile_id',
        accessorKey: 'ix_profile_id',
        header: 'Profile ID',
        size: 110,
        cell: ({ row }) => <TruncatedCell text={row.original.ix_profile_id} mono />,
      },
      {
        id: 'group_name',
        accessorKey: 'group_name',
        header: 'Group',
        size: 130,
        cell: ({ row }) => <TruncatedCell text={row.original.group_name} />,
      },
      {
        id: 'account_area',
        accessorKey: 'account_area',
        header: 'Account Area',
        size: 160,
        cell: ({ row }) => <TruncatedCell text={row.original.account_area} />,
      },
      {
        id: 'geo',
        accessorFn: (row) =>
          row.latitude != null && row.longitude != null
            ? `${row.latitude.toFixed(3)}, ${row.longitude.toFixed(3)}`
            : '',
        header: 'Geo',
        size: 135,
        cell: ({ row }) => (
          <span className="font-mono-tabular text-[12px] text-[var(--muted)] block truncate">
            {row.original.latitude != null && row.original.longitude != null
              ? `${row.original.latitude.toFixed(3)}, ${row.original.longitude.toFixed(3)}`
              : '—'}
          </span>
        ),
      },
      {
        id: 'created_at',
        accessorKey: 'created_at',
        header: 'Added Date',
        size: 175,
        cell: ({ row }) => (
          <span className="font-mono-tabular text-[12px] text-[var(--muted)] block truncate">
            {formatDateTime(row.original.created_at)}
          </span>
        ),
      },
      {
        id: 'last_launched_at',
        accessorKey: 'last_launched_at',
        header: 'Last Launched',
        size: 215,
        cell: ({ row }) => {
          const p = row.original;
          if (!p.last_launched_at) {
            return <span className="text-[12px] text-[var(--muted)]">Never launched</span>;
          }
          const recent = Date.now() - new Date(p.last_launched_at).getTime() < 30 * 60 * 1000;
          return (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setHistoryFor(p);
              }}
              title="View last 5 launches"
              className="flex items-center gap-1.5 text-left min-w-0 max-w-full cursor-pointer hover:underline"
            >
              <span
                aria-hidden="true"
                className="inline-block h-[6px] w-[6px] rounded-full shrink-0"
                style={{
                  backgroundColor: recent ? 'var(--status-olive)' : 'var(--status-stone)',
                }}
              />
              <span className="font-mono-tabular text-[11.5px] text-[var(--text)] truncate">
                {p.launched_by_name || p.launched_by_email || 'User'} ·{' '}
                {formatDateTime(p.last_launched_at)}
              </span>
            </button>
          );
        },
      },
      {
        id: 'profile_priority',
        accessorKey: 'profile_priority',
        header: 'Priority',
        size: 130,
        cell: ({ row }) => (
          <div onClick={(e) => e.stopPropagation()}>
            <select
              aria-label={`Priority for ${row.original.profile_name}`}
              value={row.original.profile_priority}
              onChange={(e) =>
                void handleUpdatePriority(row.original, e.target.value as ProfilePriority)
              }
              className="h-7 w-full rounded-md border border-[var(--hairline)] bg-[var(--surface)] px-2 text-[12px] text-[var(--text)] cursor-pointer focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none transition-ui"
            >
              <option value="none">No priority</option>
              <option value="first">1st Priority</option>
              <option value="second">2nd Priority</option>
            </select>
          </div>
        ),
      },
      {
        id: 'is_active',
        accessorKey: 'is_active',
        header: 'Status',
        size: 95,
        cell: ({ row }) => (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void handleToggleActive(row.original);
            }}
            className="cursor-pointer hover:opacity-80"
          >
            <StatusDot status={row.original.is_active ? 'Active' : 'Inactive'} />
          </button>
        ),
      },
      {
        id: 'notes',
        accessorKey: 'notes',
        header: 'Notes',
        size: 145,
        cell: ({ row }) => (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setNoteFor(row.original);
            }}
            title={row.original.notes || 'Add note'}
            className="text-left text-[12px] text-[var(--muted)] hover:text-[var(--text)] truncate block max-w-full cursor-pointer"
          >
            {row.original.notes ? row.original.notes : 'Add note'}
          </button>
        ),
      },
      {
        id: 'actions',
        enableSorting: false,
        header: 'Actions',
        size: 165,
        cell: ({ row }) => {
          const p = row.original;
          const isOpen = openedProfileIds.has(String(p.ix_profile_id));
          const isStopping = stoppingProfileId === p.id;
          return (
            <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
              {isOpen ? (
                <Button
                  size="sm"
                  variant="danger"
                  disabled={isStopping}
                  onClick={() => void handleStop(p)}
                  title="Close open ixBrowser window"
                  aria-label={`Close ${p.profile_name}`}
                >
                  <Square size={11} strokeWidth={1.75} />
                  <span>{isStopping ? 'Closing…' : 'Close'}</span>
                </Button>
              ) : (
                <span
                  className="inline-flex"
                  title={p.is_active ? 'Launch in ixBrowser' : 'Set profile Active to launch'}
                >
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!p.is_active}
                    onClick={() => void handleLaunch(p)}
                  >
                    <Rocket size={12} strokeWidth={1.5} />
                    <span>Launch</span>
                  </Button>
                </span>
              )}
              <button
                type="button"
                aria-label={`Edit ${p.profile_name}`}
                onClick={() => {
                  setEditingProfile(p);
                  setFormOpen(true);
                }}
                className="p-1.5 rounded-lg text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-ui"
              >
                <Pencil size={13} strokeWidth={1.75} />
              </button>
              {isAdmin && (
                <button
                  type="button"
                  aria-label={`Delete ${p.profile_name}`}
                  onClick={() => void handleDelete(p)}
                  className="p-1.5 rounded-lg text-[var(--muted)] hover:text-[var(--status-brick)] hover:bg-[var(--surface-hover)] cursor-pointer transition-ui"
                >
                  <Trash2 size={13} strokeWidth={1.75} />
                </button>
              )}
            </div>
          );
        },
      },
    ],
    [handleDelete, handleLaunch, handleStop, handleToggleActive, handleUpdatePriority, isAdmin, openedProfileIds, stoppingProfileId],
  );

  const selectedArray = Array.from(selectedIds).map(String);

  return (
    <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
      {/* Page Header */}
      <div className="shrink-0 px-4 md:px-6 pt-5 pb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-[19px] font-semibold tracking-[-0.02em] text-[var(--text)]">
            Browser Profiles
          </h1>
          <span className="font-mono-tabular text-[12px] text-[var(--muted)]">
            {`${profileCounts.all.toLocaleString()} ixBrowser profiles · ${profileCounts.launchedToday.toLocaleString()} launched today (PKT)`}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setHowToOpen(true)}
          className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
        >
          <Info size={14} strokeWidth={1.75} />
          <span>How to find ixBrowser ID</span>
        </button>
      </div>

      {/* Section Tabs */}
      <div className="shrink-0 px-4 md:px-6 border-b border-[var(--hairline)] overflow-x-auto no-scrollbar">
        <div role="tablist" aria-label="Browser profile views" className="flex items-center gap-5 min-w-max">
          {(
            [
              ['all', 'All Profiles', profileCounts.all],
              ['first', '1st Priority', profileCounts.first],
              ['second', '2nd Priority', profileCounts.second],
              ['other', 'Other Accounts', profileCounts.other],
              ['launched_today', 'Launched Today', profileCounts.launchedToday],
              ['groups', 'Groups', groups.length],
              ['performance', 'Profile Performance', undefined],
            ] as Array<[ProfileView, string, number | undefined]>
          ).map(([id, label, count]) => {
            const isActive = profileView === id;
            return (
              <button
                key={id}
                role="tab"
                type="button"
                aria-selected={isActive}
                onClick={() => {
                  setProfileView(id);
                  setSelectedIds(new Set());
                }}
                className={`relative flex items-center gap-1.5 py-2.5 max-md:min-h-[44px] text-[13px] whitespace-nowrap cursor-pointer transition-ui ${
                  isActive
                    ? 'font-semibold text-[var(--accent)]'
                    : 'font-medium text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                <span>{label}</span>
                {count !== undefined && (
                  <span
                    className={`font-mono-tabular text-[11.5px] ${
                      isActive ? 'text-[var(--accent)]/80' : 'text-[var(--muted)]'
                    }`}
                  >
                    {count.toLocaleString()}
                  </span>
                )}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-0 right-0 h-[2px] rounded-full bg-[var(--accent)]"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Toolbar (hidden inside Performance tab which has its own range controls) */}
      {profileView !== 'performance' && (
        <div className="shrink-0 px-4 md:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-[var(--bg)]">
          {selectedArray.length > 0 && isAdmin ? (
            <div className="flex items-center gap-2 w-full justify-between rounded-xl border border-[var(--accent)]/25 bg-[var(--surface-selected)] px-3.5 py-2">
              <div className="flex items-center gap-2">
                <span className="font-mono-tabular text-[12.5px] font-semibold text-[var(--accent)]">
                  {selectedArray.length} selected
                </span>
                <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
                  Clear
                </Button>
                <Button size="sm" variant="danger" onClick={() => void handleDeleteSelected()}>
                  <Trash2 size={13} strokeWidth={1.75} />
                  <span>Delete {selectedArray.length}</span>
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                {profileView !== 'groups' && (
                  <>
                    <div className="relative w-full sm:w-64">
                      <Search
                        size={14}
                        strokeWidth={1.75}
                        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
                      />
                      <input
                        ref={searchInputRef}
                        type="search"
                        value={searchInput}
                        onChange={(e) => setSearchInput(e.target.value)}
                        placeholder="Search name, ixBrowser ID, area (/)"
                        aria-label="Search browser profiles"
                        className="h-8 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--surface)] pl-8 pr-2.5 text-[13px] text-[var(--text)] placeholder:text-[var(--muted)] transition-ui hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
                      />
                    </div>

                    <div className="flex items-center gap-1">
                      <input
                        type="date"
                        aria-label="Filter by added date"
                        value={addedDateFilter}
                        onChange={(e) => setAddedDateFilter(e.target.value)}
                        className="h-8 max-md:h-10 rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-2.5 font-mono-tabular text-[12px] text-[var(--text)] transition-ui hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
                      />
                      {addedDateFilter && (
                        <button
                          type="button"
                          onClick={() => setAddedDateFilter('')}
                          aria-label="Clear added date filter"
                          className="p-1.5 rounded-lg text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-ui"
                        >
                          <X size={13} strokeWidth={1.75} />
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={syncingIx}
                  onClick={() => void handleSyncIxBrowser()}
                  title="Import and sync profiles directly from local ixBrowser Desktop API"
                >
                  <RefreshCw
                    size={13}
                    strokeWidth={1.5}
                    className={`text-[var(--muted)] ${syncingIx ? 'animate-spin' : ''}`}
                  />
                  <span>{syncingIx ? 'Syncing…' : 'Sync ixBrowser'}</span>
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={downloadingBridge}
                  onClick={() => void handleDownloadBridge()}
                  title="Download local Windows ixBrowser Bridge"
                >
                  <Download size={13} strokeWidth={1.5} className="text-[var(--muted)]" />
                  <span>{downloadingBridge ? 'Preparing…' : 'Bridge'}</span>
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setImportOpen(true)}>
                  <Upload size={13} strokeWidth={1.5} className="text-[var(--muted)]" />
                  <span>Import</span>
                </Button>
                {isAdmin && (
                  <Button size="sm" variant="secondary" onClick={() => setExportOpen(true)}>
                    <Download size={13} strokeWidth={1.5} className="text-[var(--muted)]" />
                    <span>Export</span>
                  </Button>
                )}
                {profileView !== 'groups' && (
                  <>
                    <ColumnVisibilityMenu
                      columns={COLUMN_OPTIONS}
                      visibility={columnVisibility}
                      onChange={setColumnVisibility}
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={toggleDensity}
                      aria-label={`Switch to ${density === 'normal' ? 'compact' : 'normal'} density`}
                    >
                      <Rows3 size={14} strokeWidth={1.5} className="text-[var(--muted)]" />
                      <span className="hidden sm:inline">
                        {density === 'compact' ? 'Compact' : 'Normal'}
                      </span>
                    </Button>
                  </>
                )}
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    setEditingProfile(null);
                    setFormOpen(true);
                  }}
                >
                  <Plus size={13} strokeWidth={1.5} />
                  <span>Add Profile</span>
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Main Content */}
      {profileView === 'performance' ? (
        <ProfilePerformanceTab todayKey={todayKey} />
      ) : profileView === 'groups' ? (
        <GroupsManager
          profiles={allProfiles}
          dbGroups={groups}
          openedProfileIds={openedProfileIds}
          onChanged={() => void queryClient.invalidateQueries({ queryKey: ['browser_profiles_list'] })}
          onRefreshOpened={() => void refreshOpenedProfiles()}
        />
      ) : (
        <DataGrid
          data={filtered}
          columns={columns}
          density={density}
          sorting={sorting}
          onSortingChange={setSorting}
          columnVisibility={columnVisibility}
          onColumnVisibilityChange={setColumnVisibility}
          columnOrder={columnOrder}
          onColumnOrderChange={setColumnOrder}
          columnSizing={columnSizing}
          onColumnSizingChange={setColumnSizing}
          enableSelection={isAdmin}
          selectedIds={selectedIds}
          onSelectedIdsChange={setSelectedIds}
          activeRowId={activeRowId}
          onActiveRowChange={(r) => setActiveRowId(r?.id ?? null)}
          onOpenRow={(r) => {
            setActiveRowId(r.id);
            setDrawerProfile(r);
          }}
          onFocusSearch={() => searchInputRef.current?.focus()}
          loading={profilesQuery.isLoading && !profilesQuery.data}
          error={profilesQuery.isError ? (profilesQuery.error as Error).message : null}
          onRetry={() => void profilesQuery.refetch()}
          emptyMessage="No ixBrowser profiles match this view."
          emptyActionLabel={
            searchInput.trim() || addedDateFilter ? 'Reset search & filters' : undefined
          }
          onEmptyAction={
            searchInput.trim() || addedDateFilter
              ? () => {
                  setSearchInput('');
                  setAddedDateFilter('');
                }
              : undefined
          }
          renderMobileRow={(p, isSelected, onToggleSelect) => (
            <div className="flex items-start gap-2.5">
              {onToggleSelect && (
                <div
                  onClick={onToggleSelect}
                  className="-m-2 flex h-11 w-11 shrink-0 items-center justify-center cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => {}}
                    aria-label={`Select ${p.profile_name}`}
                    className="h-4 w-4 accent-[var(--accent)] pointer-events-none"
                  />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-medium text-[13px] truncate">{p.profile_name}</span>
                    <span className="font-mono-tabular text-[11px] text-[var(--muted)] shrink-0">
                      #{p.ix_profile_id}
                    </span>
                  </div>
                  <StatusDot status={p.is_active ? 'Active' : 'Inactive'} />
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-[12px] text-[var(--muted)]">
                  <span className="truncate">
                    {p.account_area || '—'}
                    {p.group_name ? ` · ${p.group_name}` : ''}
                  </span>
                  {openedProfileIds.has(String(p.ix_profile_id)) ? (
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={stoppingProfileId === p.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleStop(p);
                      }}
                    >
                      <Square size={11} strokeWidth={1.75} />
                      <span>{stoppingProfileId === p.id ? 'Closing…' : 'Close'}</span>
                    </Button>
                  ) : (
                    <span
                      className="inline-flex shrink-0"
                      title={p.is_active ? 'Launch in ixBrowser' : 'Set profile Active to launch'}
                    >
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={!p.is_active}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleLaunch(p);
                        }}
                      >
                        <Rocket size={12} strokeWidth={1.5} />
                        <span>Launch</span>
                      </Button>
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        />
      )}

      {/* Detail Drawer */}
      <DetailDrawer
        open={Boolean(drawerProfile)}
        onClose={() => setDrawerProfile(null)}
        title={drawerProfile?.profile_name || 'Browser Profile'}
        subtitle={
          drawerProfile
            ? `ixBrowser ID #${drawerProfile.ix_profile_id} · Added ${formatDateTime(drawerProfile.created_at)}`
            : undefined
        }
        headerActions={
          drawerProfile && (
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setEditingProfile(drawerProfile);
                  setFormOpen(true);
                }}
              >
                <Pencil size={13} strokeWidth={1.5} />
                <span>Edit</span>
              </Button>
              {openedProfileIds.has(String(drawerProfile.ix_profile_id)) ? (
                <Button
                  size="sm"
                  variant="danger"
                  disabled={stoppingProfileId === drawerProfile.id}
                  onClick={() => void handleStop(drawerProfile)}
                >
                  <Square size={11} strokeWidth={1.75} />
                  <span>{stoppingProfileId === drawerProfile.id ? 'Closing…' : 'Close'}</span>
                </Button>
              ) : (
                <span
                  className="inline-flex"
                  title={drawerProfile.is_active ? 'Launch in ixBrowser' : 'Set profile Active to launch'}
                >
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!drawerProfile.is_active}
                    onClick={() => void handleLaunch(drawerProfile)}
                  >
                    <Rocket size={13} strokeWidth={1.5} />
                    <span>Launch</span>
                  </Button>
                </span>
              )}
            </>
          )
        }
      >
        {drawerProfile && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 pb-3 border-b border-[var(--hairline)] text-[12px]">
              <div>
                <div className="text-[11px] text-[var(--muted)] mb-1">Status</div>
                <button
                  type="button"
                  onClick={() => void handleToggleActive(drawerProfile)}
                  className="cursor-pointer"
                >
                  <StatusDot status={drawerProfile.is_active ? 'Active' : 'Inactive'} />
                </button>
              </div>
              <div>
                <div className="text-[11.5px] font-medium text-[var(--muted)] mb-1">Priority</div>
                <select
                  value={drawerProfile.profile_priority}
                  onChange={(e) =>
                    void handleUpdatePriority(drawerProfile, e.target.value as ProfilePriority)
                  }
                  className="h-9 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-[12.5px] text-[var(--text)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
                >
                  <option value="none">No priority</option>
                  <option value="first">1st Priority</option>
                  <option value="second">2nd Priority</option>
                </select>
              </div>
              <div>
                <div className="text-[11px] text-[var(--muted)]">Account Area</div>
                <div>{drawerProfile.account_area || '—'}</div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--muted)]">Group</div>
                <div>{drawerProfile.group_name || '—'}</div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--muted)]">Coordinates</div>
                <div className="font-mono-tabular">
                  {drawerProfile.latitude != null && drawerProfile.longitude != null
                    ? `${drawerProfile.latitude}, ${drawerProfile.longitude}`
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--muted)]">Last Launched</div>
                <div className="font-mono-tabular">
                  {drawerProfile.last_launched_at
                    ? `${drawerProfile.launched_by_name || 'User'} · ${formatDateTime(drawerProfile.last_launched_at)}`
                    : 'Never'}
                </div>
              </div>
            </div>

            <div className="pb-3 border-b border-[var(--hairline)] space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-[var(--muted)]">Notes</span>
                <button
                  type="button"
                  onClick={() => setNoteFor(drawerProfile)}
                  className="text-[11.5px] text-[var(--accent)] hover:underline cursor-pointer"
                >
                  {drawerProfile.notes ? 'Edit note' : 'Add note'}
                </button>
              </div>
              <div className="text-[12.5px] text-[var(--text)] whitespace-pre-wrap">
                {drawerProfile.notes || '—'}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] text-[var(--muted)]">Recent launches</div>
              {(drawerProfile.launch_history ?? []).length === 0 ? (
                <div className="text-[12px] text-[var(--muted)]">No launches recorded yet.</div>
              ) : (
                <ul className="divide-y divide-[var(--hairline)] text-[12px]">
                  {(drawerProfile.launch_history ?? []).slice(0, 8).map((item, idx) => (
                    <li key={`${item.at}-${idx}`} className="flex items-center justify-between py-1.5">
                      <span>{item.by || 'Unknown'}</span>
                      <span className="font-mono-tabular text-[var(--muted)]">
                        {formatDateTime(item.at)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </DetailDrawer>

      <ProfileFormDialog
        key={editingProfile?.id ?? 'new'}
        userId={user?.id ?? null}
        profile={editingProfile}
        open={formOpen}
        onOpenChange={(next) => {
          setFormOpen(next);
          if (!next) setEditingProfile(null);
        }}
        onSaved={() => void queryClient.invalidateQueries({ queryKey: ['browser_profiles_list'] })}
      />

      <ImportProfilesDialog
        open={importOpen}
        userId={user?.id ?? null}
        onOpenChange={setImportOpen}
        onImported={() => void queryClient.invalidateQueries({ queryKey: ['browser_profiles_list'] })}
      />

      <ExportProfilesDialog
        open={exportOpen}
        profiles={allProfiles}
        groups={groups}
        onOpenChange={setExportOpen}
      />

      <NoteProfileDialog
        key={noteFor?.id ?? 'note-closed'}
        profile={noteFor}
        onOpenChange={(next) => {
          if (!next) setNoteFor(null);
        }}
        onSaveNote={handleSaveNote}
      />

      <LaunchHistoryDialog
        profile={historyFor}
        onOpenChange={(next) => {
          if (!next) setHistoryFor(null);
        }}
      />

      <HowToFindProfileIdDialog open={howToOpen} onOpenChange={setHowToOpen} />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={
          deleteTarget?.mode === 'bulk'
            ? `Delete ${deleteTarget.ids.length} ${deleteTarget.ids.length === 1 ? 'Profile' : 'Profiles'}`
            : 'Delete Profile'
        }
        description={
          deleteTarget?.mode === 'single' ? (
            <>
              Permanently delete profile{' '}
              <strong className="text-[var(--text)]">{deleteTarget.profile.profile_name}</strong>?
              This action cannot be undone.
            </>
          ) : deleteTarget?.mode === 'bulk' ? (
            <>
              Permanently delete{' '}
              <strong className="text-[var(--text)]">
                {deleteTarget.ids.length} selected{' '}
                {deleteTarget.ids.length === 1 ? 'profile' : 'profiles'}
              </strong>
              ? This action cannot be undone.
            </>
          ) : null
        }
        confirmLabel="Delete"
        confirmingLabel="Deleting..."
        variant="danger"
        busy={deletingProfiles}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
