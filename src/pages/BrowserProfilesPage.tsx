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
  launchIxBrowserProfile,
  stopIxBrowserProfile,
} from '../lib/ixbrowser';
import { recordBrowserProfileLaunch } from '../lib/profileLaunch';
import { geocodeUsArea } from '../lib/geocode';
import { pktDayKey, pktNextMidnight, pktTodayKey } from '../lib/timezone';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { BATCH_MAX_CONCURRENT } from '../lib/profileBatch';
import { useProfileBatch } from '../contexts/ProfileBatchContext';
import { useGridPreferences } from '../hooks/useGridPreferences';
import { DataGrid, TruncatedCell } from '../components/grid/DataGrid';
import { ColumnVisibilityMenu } from '../components/grid/ColumnVisibilityMenu';
import { Button } from '../components/ui/Primitives';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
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
import type { BrowserProfile, ProfilePriority } from '../types/database';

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
  { id: 'last_completed_at', label: 'Last Completed' },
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
  const {
    batchState,
    openedProfileIds,
    refreshOpenedProfiles,
    markProfilePendingOpen,
    clearProfilePendingOpen,
    startBatchProfiles,
    stopBatchQueue,
    dismissBatchBanner,
  } = useProfileBatch();

  const [profileView, setProfileView] = useState<ProfileView>('all');
  const [searchInput, setSearchInput] = useState('');
  const [addedDateFilter, setAddedDateFilter] = useState('');
  const [sorting, setSorting] = useState<SortingState>([{ id: 'last_launched_at', desc: false }]);
  const [todayKey, setTodayKey] = useState(pktTodayKey);

  const [selectedIds, setSelectedIds] = useState<Set<number | string>>(new Set());
  const [activeRowId, setActiveRowId] = useState<number | string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<BrowserProfile | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [historyFor, setHistoryFor] = useState<BrowserProfile | null>(null);
  const [noteFor, setNoteFor] = useState<BrowserProfile | null>(null);
  const [howToOpen, setHowToOpen] = useState(false);
  const [downloadingBridge, setDownloadingBridge] = useState(false);
  const [syncingIx, setSyncingIx] = useState(false);
  const [stoppingProfileId, setStoppingProfileId] = useState<string | null>(null);
  const [launchingProfileIds, setLaunchingProfileIds] = useState<Set<string>>(() => new Set());
  const launchingIdsRef = useRef<Set<string>>(new Set());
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
      if (col === 'last_completed_at') {
        const ta = a.last_completed_at ? new Date(a.last_completed_at).getTime() : 0;
        const tb = b.last_completed_at ? new Date(b.last_completed_at).getTime() : 0;
        if (ta !== tb) return (ta - tb) * dir;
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

  const handleLaunch = useCallback(
    async (p: BrowserProfile) => {
      if (!p.is_active) {
        toast('Inactive profiles cannot be launched. Set status to Active first.', 'error');
        return;
      }
      const ixId = String(p.ix_profile_id);
      if (openedProfileIds.has(ixId) || launchingIdsRef.current.has(ixId)) {
        toast(`${p.profile_name} is already open or launching.`);
        return;
      }
      if (batchState.status === 'running') {
        await startBatchProfiles([p]);
        return;
      }
      launchingIdsRef.current.add(ixId);
      setLaunchingProfileIds(new Set(launchingIdsRef.current));
      markProfilePendingOpen(ixId, 15_000);
      try {
        await launchIxBrowserProfile(p.ix_profile_id);
        window.setTimeout(() => void refreshOpenedProfiles(), 1800);
        const who = profile?.full_name || user?.email?.split('@')[0] || 'Unknown';
        const recorded = await recordBrowserProfileLaunch(
          p,
          who,
          profile?.email ?? user?.email ?? null,
        );

        queryClient.setQueryData<BrowserProfile[]>(['browser_profiles_list'], (old) =>
          old?.map((item) => (item.id === p.id ? { ...item, ...recorded } : item)),
        );

        toast(`Launch sent for ${p.profile_name}`);
        void queryClient.invalidateQueries({ queryKey: ['browser_profiles_list'] });
        void queryClient.invalidateQueries({ queryKey: ['browser_profiles_map'] });
      } catch (err) {
        clearProfilePendingOpen(ixId);
        toast(err instanceof Error ? err.message : 'Failed to launch ixBrowser profile', 'error');
      } finally {
        launchingIdsRef.current.delete(ixId);
        setLaunchingProfileIds(new Set(launchingIdsRef.current));
      }
    },
    [
      batchState.status,
      clearProfilePendingOpen,
      markProfilePendingOpen,
      openedProfileIds,
      profile?.email,
      profile?.full_name,
      queryClient,
      refreshOpenedProfiles,
      startBatchProfiles,
      toast,
      user?.email,
    ],
  );

  const handleStop = useCallback(
    async (p: BrowserProfile) => {
      if (stoppingProfileId) return;
      setStoppingProfileId(p.id);
      try {
        await stopIxBrowserProfile(p.ix_profile_id);
        clearProfilePendingOpen(p.ix_profile_id);
        toast(`Closed ${p.profile_name}`);
        window.setTimeout(() => void refreshOpenedProfiles(), 500);
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Failed to close ixBrowser profile', 'error');
        void refreshOpenedProfiles();
      } finally {
        setStoppingProfileId(null);
      }
    },
    [clearProfilePendingOpen, refreshOpenedProfiles, stoppingProfileId, toast],
  );

  const handleToggleActive = useCallback(
    async (p: BrowserProfile) => {
      const nextState = !p.is_active;
      queryClient.setQueryData<BrowserProfile[]>(['browser_profiles_list'], (old) =>
        old?.map((item) => (item.id === p.id ? { ...item, is_active: nextState } : item)),
      );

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
    [queryClient, toast],
  );

  const handleUpdatePriority = useCallback(
    async (p: BrowserProfile, priority: ProfilePriority) => {
      const prev = p.profile_priority;
      queryClient.setQueryData<BrowserProfile[]>(['browser_profiles_list'], (old) =>
        old?.map((item) => (item.id === p.id ? { ...item, profile_priority: priority } : item)),
      );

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
    [queryClient, toast],
  );

  const handleSaveNote = useCallback(
    async (p: BrowserProfile, note: string) => {
      queryClient.setQueryData<BrowserProfile[]>(['browser_profiles_list'], (old) =>
        old?.map((item) => (item.id === p.id ? { ...item, notes: note || null } : item)),
      );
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
    [queryClient, toast],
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
        id: 'last_completed_at',
        accessorKey: 'last_completed_at',
        header: 'Last Completed',
        size: 205,
        cell: ({ row }) => {
          const p = row.original;
          if (!p.last_completed_at) {
            return <span className="text-[12px] text-[var(--muted)]">—</span>;
          }
          const recent = Date.now() - new Date(p.last_completed_at).getTime() < 30 * 60 * 1000;
          const stats = p.last_run_stats;
          const summaryBits =
            stats && typeof stats.matched === 'number'
              ? `${stats.matched} matched${typeof stats.sent === 'number' ? `, ${stats.sent} sent` : ''}`
              : 'Done';
          const tooltip = stats
            ? `Done ${formatDateTime(p.last_completed_at)} · Scanned: ${stats.scanned ?? 0}, Matched: ${stats.matched ?? 0}, Sent: ${stats.sent ?? 0}, Duplicate: ${stats.duplicate ?? 0}, Excluded: ${stats.excluded ?? 0}, Failed: ${stats.failed ?? 0}`
            : `Completed ${formatDateTime(p.last_completed_at)}`;
          return (
            <div title={tooltip} className="flex items-center gap-1.5 min-w-0 max-w-full">
              <span
                aria-hidden="true"
                className="inline-block h-[6px] w-[6px] rounded-full shrink-0"
                style={{
                  backgroundColor: recent ? 'var(--status-olive)' : 'var(--status-stone)',
                }}
              />
              <span className="font-mono-tabular text-[11.5px] text-[var(--text)] truncate">
                {summaryBits} · {formatDateTime(p.last_completed_at)}
              </span>
            </div>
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
        size: 108,
        cell: ({ row }) => (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void handleToggleActive(row.original);
            }}
            title={
              row.original.is_active
                ? 'Active — click to set Inactive'
                : 'Inactive — click to set Active'
            }
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[12px] font-medium transition-ui cursor-pointer shadow-2xs ${
              row.original.is_active
                ? 'border-[var(--status-olive)]/40 bg-[var(--status-olive)]/12 text-[var(--text)] hover:bg-[var(--status-olive)]/20 hover:border-[var(--status-olive)]/70'
                : 'border-[var(--hairline)] bg-[var(--surface-subtle)] text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] hover:text-[var(--text)]'
            }`}
          >
            <span
              aria-hidden="true"
              className="inline-block h-[6px] w-[6px] rounded-full shrink-0"
              style={{
                backgroundColor: row.original.is_active
                  ? 'var(--status-olive)'
                  : 'var(--status-stone)',
              }}
            />
            <span>{row.original.is_active ? 'Active' : 'Inactive'}</span>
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
                  title={
                    !p.is_active
                      ? 'Set profile Active to launch'
                      : launchingProfileIds.has(String(p.ix_profile_id))
                        ? 'Launch in progress'
                        : 'Launch in ixBrowser'
                  }
                >
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!p.is_active || launchingProfileIds.has(String(p.ix_profile_id))}
                    onClick={() => void handleLaunch(p)}
                  >
                    <Rocket size={12} strokeWidth={1.5} />
                    <span>{launchingProfileIds.has(String(p.ix_profile_id)) ? 'Launching…' : 'Launch'}</span>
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
    [
      handleDelete,
      handleLaunch,
      handleStop,
      handleToggleActive,
      handleUpdatePriority,
      isAdmin,
      launchingProfileIds,
      openedProfileIds,
      stoppingProfileId,
    ],
  );

  const selectedArray = Array.from(selectedIds).map(String);
  const selectedProfiles = useMemo(
    () => filtered.filter((p) => selectedIds.has(p.id)),
    [filtered, selectedIds],
  );

  const handleOpenSelectedProfiles = useCallback(async () => {
    const targets = selectedProfiles.length > 0
      ? selectedProfiles
      : allProfiles.filter((p) => selectedIds.has(p.id));
    if (targets.length === 0) return;
    setSelectedIds(new Set());
    await startBatchProfiles(targets);
  }, [allProfiles, selectedIds, selectedProfiles, startBatchProfiles]);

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
          {selectedArray.length > 0 && profileView !== 'groups' ? (
            <div className="flex flex-wrap items-center gap-2 w-full justify-between rounded-xl border border-[var(--accent)]/25 bg-[var(--surface-selected)] px-3.5 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono-tabular text-[12.5px] font-semibold text-[var(--accent)]">
                  {selectedArray.length} selected
                </span>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => void handleOpenSelectedProfiles()}
                  title={`Maintains up to ${BATCH_MAX_CONCURRENT} open profiles concurrently; opens the next as M&M's finishes and closes each window`}
                >
                  <Rocket size={13} strokeWidth={1.5} />
                  <span>
                    {batchState.status === 'running'
                      ? `Queue +${selectedArray.length}`
                      : selectedArray.length > BATCH_MAX_CONCURRENT
                        ? `Open ${selectedArray.length} Profiles (${BATCH_MAX_CONCURRENT} at a time)`
                        : `Open ${selectedArray.length === 1 ? 'Profile' : `${selectedArray.length} Profiles`}`}
                  </span>
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
                  Clear
                </Button>
                {isAdmin && (
                  <Button size="sm" variant="danger" onClick={() => void handleDeleteSelected()}>
                    <Trash2 size={13} strokeWidth={1.75} />
                    <span>Delete {selectedArray.length}</span>
                  </Button>
                )}
              </div>
              {batchState.status === 'running' && (
                <span className="font-mono-tabular text-[12px] text-[var(--muted)]">
                  {`${batchState.activeSlots.length}/${batchState.maxConcurrent} open · ${batchState.queue.length} queued`}
                </span>
              )}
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

      {/* Rolling concurrent batch runner banner */}
      {profileView !== 'performance' && batchState.status !== 'idle' && (
        <div className="shrink-0 px-4 md:px-6 pb-2 bg-[var(--bg)]">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] px-3.5 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                aria-hidden="true"
                className="h-[7px] w-[7px] rounded-full shrink-0"
                style={{
                  backgroundColor:
                    batchState.status === 'running' || batchState.status === 'completed'
                      ? 'var(--status-olive)'
                      : 'var(--status-stone)',
                }}
              />
              <span className="font-mono-tabular text-[12px] text-[var(--text)] truncate">
                {batchState.status === 'running'
                  ? `Batch running (max ${batchState.maxConcurrent} open) · ${batchState.activeSlots.length + batchState.launchingIds.length}/${batchState.maxConcurrent} active · ${batchState.queue.length} queued · ${batchState.completedIds.length} done${batchState.failedProfiles.length > 0 ? ` · ${batchState.failedProfiles.length} failed` : ''}`
                  : batchState.status === 'completed'
                    ? `Batch finished · ${batchState.completedIds.length} completed${batchState.failedProfiles.length > 0 ? ` · ${batchState.failedProfiles.length} failed` : ''}`
                    : `Batch stopped · ${batchState.activeSlots.length} still open · ${batchState.completedIds.length} done${batchState.failedProfiles.length > 0 ? ` · ${batchState.failedProfiles.length} failed` : ''}`}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {batchState.status === 'running' ? (
                <Button size="sm" variant="secondary" onClick={stopBatchQueue}>
                  <Square size={11} strokeWidth={1.75} />
                  <span>Stop Queue</span>
                </Button>
              ) : (
                <Button size="sm" variant="ghost" onClick={dismissBatchBanner}>
                  <span>Dismiss</span>
                </Button>
              )}
            </div>
          </div>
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
          enableSelection={true}
          selectedIds={selectedIds}
          onSelectedIdsChange={setSelectedIds}
          activeRowId={activeRowId}
          onActiveRowChange={(r) => setActiveRowId(r?.id ?? null)}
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
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleToggleActive(p);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11.5px] font-medium transition-ui cursor-pointer shrink-0 ${
                      p.is_active
                        ? 'border-[var(--status-olive)]/40 bg-[var(--status-olive)]/12 text-[var(--text)]'
                        : 'border-[var(--hairline)] bg-[var(--surface-subtle)] text-[var(--muted)]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="inline-block h-[6px] w-[6px] rounded-full shrink-0"
                      style={{
                        backgroundColor: p.is_active
                          ? 'var(--status-olive)'
                          : 'var(--status-stone)',
                      }}
                    />
                    <span>{p.is_active ? 'Active' : 'Inactive'}</span>
                  </button>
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
                      title={
                        !p.is_active
                          ? 'Set profile Active to launch'
                          : launchingProfileIds.has(String(p.ix_profile_id))
                            ? 'Launch in progress'
                            : 'Launch in ixBrowser'
                      }
                    >
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={!p.is_active || launchingProfileIds.has(String(p.ix_profile_id))}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleLaunch(p);
                        }}
                      >
                        <Rocket size={12} strokeWidth={1.5} />
                        <span>{launchingProfileIds.has(String(p.ix_profile_id)) ? 'Launching…' : 'Launch'}</span>
                      </Button>
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        />
      )}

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
