import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import * as Dialog from '@radix-ui/react-dialog';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Popover from '@radix-ui/react-popover';
import * as Tooltip from '@radix-ui/react-tooltip';
import {
  ChevronDown,
  Copy,
  ExternalLink,
  Filter,
  FolderInput,
  Phone,
  Rows3,
  Search,
  Sparkles,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  extractUsPhonesFromText,
  formatDateTime,
  formatRelativeTime,
  formatShortUrl,
  getViewerTimeZone,
} from '../lib/format';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { useGridPreferences } from '../hooks/useGridPreferences';
import { useThrottledInvalidate } from '../hooks/useThrottledInvalidate';
import { DataGrid, TruncatedCell } from '../components/grid/DataGrid';
import { DetailDrawer } from '../components/grid/DetailDrawer';
import { PaginationBar } from '../components/grid/PaginationBar';
import { ColumnVisibilityMenu } from '../components/grid/ColumnVisibilityMenu';
import { Button } from '../components/ui/Primitives';
import { PostPicturesGallery } from '../components/ui/PostPicturesGallery';
import { StatusDot } from '../components/ui/StatusDot';
import { RAW_POST_PAGE_SIZE, useRawPostList } from '../components/raw-posts/useRawPostList';
import { ConvertLeadDialog } from '../components/raw-posts/ConvertLeadDialog';
import { DuplicateDetailsDialog } from '../components/raw-posts/DuplicateDetailsDialog';
import {
  PhoneLookupCandidates,
  formatPhoneLookupSummaryTitle,
  summarizeLookupPhones,
} from '../components/raw-posts/PhoneLookupCandidates';
import {
  RAW_POST_SECTIONS,
  RAW_POST_STATUSES,
  type AiAutoStatus,
  type InitialLead,
  type PhoneLookupStatus,
  type RawPost,
  type RawPostPhoneCandidate,
  type RawPostSection,
  type RawPostSectionHistory,
  type RawPostStatus,
  type RawPostSummary,
} from '../types/database';

const COLUMN_OPTIONS = [
  { id: 'name', label: 'Name' },
  { id: 'area', label: 'Area' },
  { id: 'post_text', label: 'Post Text' },
  { id: 'post_link', label: 'Post Link' },
  { id: 'post_images', label: 'Pictures' },
  { id: 'status', label: 'Status' },
  { id: 'posted_at', label: 'Posted D&T' },
  { id: 'captured_at', label: 'Captured D&T' },
  { id: 'included_keyword', label: 'Included Keyword' },
  { id: 'account', label: 'Account' },
  { id: 'account_area', label: 'Account Area' },
  { id: 'section_changed_by_name', label: 'Moved By' },
  { id: 'section_changed_at', label: 'Moved At' },
];

export function RawPostsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { isAdmin } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const initialSectionParam = searchParams.get('section');
  const activeSection: RawPostSection = RAW_POST_SECTIONS.includes(
    initialSectionParam as RawPostSection,
  )
    ? (initialSectionParam as RawPostSection)
    : 'All Posts';

  const setActiveSection = (sec: RawPostSection) => {
    const next = new URLSearchParams(searchParams);
    if (sec === 'All Posts') next.delete('section');
    else next.set('section', sec);
    next.delete('openId');
    setSearchParams(next, { replace: true });
    setPage(1);
    setSelectedIds(new Set());
  };

  // Search & filters
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [areaFilter, setAreaFilter] = useState<string>('');
  const [keywordFilter, setKeywordFilter] = useState<string>('');
  const [accountFilter, setAccountFilter] = useState<string>('');
  const [filterOptionsRequested, setFilterOptionsRequested] = useState(false);
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');

  // Pagination & Sorting
  const [page, setPage] = useState(1);
  const [sorting, setSorting] = useState<SortingState>([{ id: 'captured_at', desc: true }]);

  // Selection, Drawer & Modals
  const [selectedIds, setSelectedIds] = useState<Set<number | string>>(new Set());
  const [activeRowId, setActiveRowId] = useState<number | string | null>(null);
  const [drawerPost, setDrawerPost] = useState<RawPost | null>(null);
  const [convertPost, setConvertPost] = useState<RawPost | null>(null);
  const [convertInitialPhone, setConvertInitialPhone] = useState<string | undefined>(undefined);
  const [duplicateDialogPost, setDuplicateDialogPost] = useState<RawPost | null>(null);
  const [deletePostIds, setDeletePostIds] = useState<number[] | null>(null);
  const [deletingPosts, setDeletingPosts] = useState(false);
  const [classifying, setClassifying] = useState(false);
  const [checkingLabel, setCheckingLabel] = useState<string | null>(null);
  const [activePhoneLookupIds, setActivePhoneLookupIds] = useState<Set<number>>(() => new Set());
  const [queuedPhoneLookupIds, setQueuedPhoneLookupIds] = useState<Set<number>>(() => new Set());
  const phoneLookupQueueRef = useRef<Array<{ postIds: number[]; fromSelection: boolean }>>([]);
  const phoneLookupWorkerRunningRef = useRef(false);
  const activePhoneLookupIdsRef = useRef<Set<number>>(new Set());
  const queuedPhoneLookupIdsRef = useRef<Set<number>>(new Set());
  const phoneLookupResolversRef = useRef<Map<number, Array<(post: RawPost | null) => void>>>(
    new Map(),
  );
  const [movingWrongPosts, setMovingWrongPosts] = useState(false);
  const throttledInvalidate = useThrottledInvalidate(queryClient, 2500);
  const drawerPostIdRef = useRef<number | null>(null);
  drawerPostIdRef.current = drawerPost?.id ?? null;
  const drawerPostRef = useRef<RawPost | null>(null);
  drawerPostRef.current = drawerPost;
  const convertPostRef = useRef<RawPost | null>(null);
  convertPostRef.current = convertPost;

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
    'raw_posts',
    COLUMN_OPTIONS.map((c) => c.id),
    {
      section_changed_by_name: false,
      section_changed_at: false,
    },
  );

  // Debounce search
  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
      setSelectedIds(new Set());
    }, 240);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  // Reset pagination when filters/sort change
  const resetPage = useCallback(() => {
    setPage(1);
    setSelectedIds(new Set());
    setActiveRowId(null);
  }, []);

  useEffect(() => {
    resetPage();
  }, [activeSection, resetPage]);

  const needsExactCount = Boolean(
    statusFilter || areaFilter || keywordFilter || accountFilter || dateFrom || dateTo || debouncedSearch,
  );
  const isIntake = activeSection === 'All Posts';
  const useSummaryPendingCount = isIntake && !needsExactCount;

  // Summary counts RPC
  const tz = useMemo(() => getViewerTimeZone(), []);
  const summaryQuery = useQuery<RawPostSummary>({
    queryKey: ['raw_posts_summary', tz],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('get_raw_post_summary', { p_tz: tz }).abortSignal(signal);
      if (error) throw error;
      return data as RawPostSummary;
    },
  });

  // Unfiltered intake gets the same count in the summary response.
  const summaryPendingCount = summaryQuery.data?.pending_ai;
  const pendingCountQuery = useQuery<number>({
    enabled: isIntake && (!useSummaryPendingCount || (!summaryQuery.isPending && summaryPendingCount === undefined)),
    queryKey: [
      'raw_posts_pending_count',
      activeSection,
      debouncedSearch,
      statusFilter,
      areaFilter,
      keywordFilter,
      accountFilter,
      dateFrom,
      dateTo,
    ],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('get_raw_post_pending_count', {
        p_section: activeSection,
        p_search: debouncedSearch || null,
        p_status: statusFilter || null,
        p_area: areaFilter || null,
        p_keyword: keywordFilter || null,
        p_account: accountFilter || null,
        p_date_from: dateFrom ? new Date(`${dateFrom}T00:00:00`).toISOString() : null,
        p_date_to: dateTo ? new Date(`${dateTo}T23:59:59.999`).toISOString() : null,
      }).abortSignal(signal);
      if (error) throw error;
      return Number(data ?? 0);
    },
  });

  const pendingCount = isIntake ? (useSummaryPendingCount ? summaryPendingCount ?? pendingCountQuery.data : pendingCountQuery.data) : 0;

  // Server-side Auto AI status RPC
  const autoStatusQuery = useQuery<AiAutoStatus>({
    queryKey: ['ai_auto_status'],
    refetchInterval: 120_000,
    refetchIntervalInBackground: false,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('get_ai_auto_status').abortSignal(signal);
      if (error) throw error;
      return data as AiAutoStatus;
    },
  });

  // Filter options RPC (cached longer to avoid scanning all distinct values frequently)
  const filterOptionsQuery = useQuery<{
    areas: string[];
    keywords: string[];
    accounts: string[];
  }>({
    queryKey: ['raw_posts_filter_options'],
    enabled: filterOptionsRequested,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('get_raw_post_filter_options').abortSignal(signal);
      if (error) throw error;
      return (data ?? { areas: [], keywords: [], accounts: [] }) as {
        areas: string[];
        keywords: string[];
        accounts: string[];
      };
    },
  });

  const postsQuery = useRawPostList({
    activeSection,
    debouncedSearch,
    statusFilter,
    areaFilter,
    keywordFilter,
    accountFilter,
    dateFrom,
    dateTo,
    page,
    sorting,
    needsExactCount: needsExactCount || summaryQuery.isError,
  });

  // Open specific post if ?openId= is passed (e.g. from Command Palette)
  const openIdParam = searchParams.get('openId');
  useEffect(() => {
    if (!openIdParam) return;
    const idNum = Number(openIdParam);
    if (!Number.isInteger(idNum)) return;
    const existing = postsQuery.data?.rows.find((r) => r.id === idNum);
    if (existing) {
      setDrawerPost(existing);
      setActiveRowId(existing.id);
      return;
    }
    const controller = new AbortController();
    supabase
      .from('raw_posts')
      .select('*')
      .eq('id', idNum)
      .abortSignal(controller.signal)
      .maybeSingle()
      .then(({ data }) => {
        if (data && !controller.signal.aborted) {
          setDrawerPost(data as RawPost);
          setActiveRowId(data.id);
        }
      });
    return () => controller.abort();
  }, [openIdParam, postsQuery.data?.rows]);

  // Keep open drawer row synced with realtime query refreshes (e.g. Phase 2 profile enrichment)
  useEffect(() => {
    if (!drawerPost?.id || !postsQuery.data?.rows?.length) return;
    const latest = postsQuery.data.rows.find((r) => r.id === drawerPost.id);
    if (latest && latest !== drawerPost) {
      setDrawerPost(latest);
    }
  }, [postsQuery.data?.rows, drawerPost]);

  // Linked Initial Leads & Section History for the currently open drawer post
  const linkedLeadsQuery = useQuery<InitialLead[]>({
    queryKey: ['raw_post_linked_leads', drawerPost?.id],
    enabled: Boolean(drawerPost?.id),
    queryFn: async () => {
      if (!drawerPost) return [];
      const { data, error } = await supabase
        .from('initial_leads')
        .select('*')
        .eq('raw_post_id', drawerPost.id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as InitialLead[];
    },
  });

  const sectionHistoryQuery = useQuery<RawPostSectionHistory[]>({
    queryKey: ['raw_post_section_history', drawerPost?.id],
    enabled: Boolean(drawerPost?.id),
    queryFn: async () => {
      if (!drawerPost) return [];
      const { data, error } = await supabase
        .from('raw_post_section_history')
        .select('*')
        .eq('post_id', drawerPost.id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as RawPostSectionHistory[];
    },
  });

  // Realtime subscription (throttled to at most once per 2.5s window across bursts)
  useEffect(() => {
    const channel = supabase
      .channel('raw-posts-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'raw_posts' },
        (payload) => {
          const keys: Array<readonly unknown[]> = [
            ['raw_posts_summary'],
            ['raw_posts_list'],
            ['raw_posts_pending_count'],
          ];
          const changedPost = payload.eventType === 'DELETE' ? payload.old : payload.new;
          if (drawerPostIdRef.current !== null && changedPost.id === drawerPostIdRef.current) {
            keys.push(['raw_post_section_history', drawerPostIdRef.current]);
          }
          throttledInvalidate(keys);
        },
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'activity_log' },
        (payload) => {
          const action = (payload.new as { action?: string } | null)?.action;
          if (
            action === 'ai_classification_auto_run' ||
            action === 'ai_classification_auto_disabled' ||
            action === 'ai_classification_auto_stale' ||
            action === 'ai_classification_run' ||
            action === 'ai_settings_updated'
          ) {
            throttledInvalidate([['ai_auto_status'], ['raw_posts_pending_count'], ['raw_posts_summary']]);
          }
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [throttledInvalidate]);

  const copyText = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
        toast(`${label} copied`);
      } catch {
        toast('Copy failed', 'error');
      }
    },
    [toast],
  );

  // Optimistic section move
  const handleMoveToSection = async (ids: number[], targetSection: RawPostSection) => {
    const prevList = queryClient.getQueriesData<{ rows: RawPost[]; total: number }>({
      queryKey: ['raw_posts_list'],
    });

    queryClient.setQueriesData<{ rows: RawPost[]; total: number }>(
      { queryKey: ['raw_posts_list', activeSection] },
      (old) => {
        if (!old) return old;
        const idSet = new Set(ids);
        const updatedRows = old.rows
          .map((r) => (idSet.has(r.id) ? { ...r, section: targetSection } : r))
          .filter((r) => r.section === activeSection);
        return { ...old, rows: updatedRows };
      },
    );

    if (drawerPost && ids.includes(drawerPost.id)) {
      setDrawerPost({ ...drawerPost, section: targetSection });
    }

    const { error } =
      ids.length > 1
        ? await supabase.rpc('bulk_move_raw_post_section', {
            p_post_ids: ids,
            p_to_section: targetSection,
          })
        : await supabase
            .from('raw_posts')
            .update({ section: targetSection })
            .eq('id', ids[0]);

    if (error) {
      prevList.forEach(([key, val]) => queryClient.setQueryData(key, val));
      toast(error.message, 'error');
      return;
    }

    setSelectedIds(new Set());
    toast(`Moved ${ids.length} ${ids.length === 1 ? 'post' : 'posts'} to ${targetSection}`);
    void queryClient.invalidateQueries({ queryKey: ['raw_posts_summary'] });
    void queryClient.invalidateQueries({ queryKey: ['raw_posts_list'] });
    void queryClient.invalidateQueries({ queryKey: ['raw_post_section_history'] });
    void queryClient.invalidateQueries({ queryKey: ['activity_log_list'] });
  };

  const handleMoveWrongPosts = async () => {
    if (movingWrongPosts) return;
    setMovingWrongPosts(true);
    const { data, error } = await supabase.rpc('move_not_a_lead_to_wrong_posts');
    setMovingWrongPosts(false);

    if (error) {
      toast(error.message, 'error');
      return;
    }

    const moved = Number(data ?? 0);
    if (moved === 0) {
      toast('No "Not a lead" posts to move');
      return;
    }

    if (drawerPost?.status === 'Not a lead') {
      setDrawerPost({ ...drawerPost, section: 'Wrong Posts' });
    }
    setSelectedIds(new Set());
    toast(`Moved ${moved} ${moved === 1 ? 'post' : 'posts'} to Wrong Posts`);
    void queryClient.invalidateQueries({ queryKey: ['raw_posts_summary'] });
    void queryClient.invalidateQueries({ queryKey: ['raw_posts_list'] });
    void queryClient.invalidateQueries({ queryKey: ['raw_posts_pending_count'] });
    void queryClient.invalidateQueries({ queryKey: ['raw_post_section_history'] });
    void queryClient.invalidateQueries({ queryKey: ['activity_log_list'] });
  };

  // Optimistic status update
  const handleStatusChange = useCallback(
    async (post: RawPost, nextStatus: RawPostStatus) => {
      if (post.status === nextStatus) return;

      const prevLists = queryClient.getQueriesData<{ rows: RawPost[]; total: number }>({
        queryKey: ['raw_posts_list'],
      });
      const prevDrawer = drawerPost;

      queryClient.setQueriesData<{ rows: RawPost[]; total: number }>(
        { queryKey: ['raw_posts_list'] },
        (old) =>
          old
            ? {
                ...old,
                rows: old.rows.map((r) => (r.id === post.id ? { ...r, status: nextStatus } : r)),
              }
            : old,
      );

      if (drawerPost?.id === post.id) {
        setDrawerPost({ ...drawerPost, status: nextStatus });
      }

      const { error } = await supabase
        .from('raw_posts')
        .update({ status: nextStatus })
        .eq('id', post.id);

      if (error) {
        prevLists.forEach(([key, val]) => queryClient.setQueryData(key, val));
        if (prevDrawer?.id === post.id) setDrawerPost(prevDrawer);
        toast(error.message, 'error');
        return;
      }

      toast(`Status set to ${nextStatus}`);
      void queryClient.invalidateQueries({ queryKey: ['raw_posts_list'] });
      void queryClient.invalidateQueries({ queryKey: ['raw_posts_pending_count'] });
      void queryClient.invalidateQueries({ queryKey: ['raw_posts_summary'] });
    },
    [drawerPost, queryClient, toast],
  );

  const handleDeleteConfirm = async () => {
    if (!isAdmin || !deletePostIds || deletePostIds.length === 0 || deletingPosts) return;
    setDeletingPosts(true);
    const { error } = await supabase.from('raw_posts').delete().in('id', deletePostIds);
    setDeletingPosts(false);

    if (error) {
      toast(error.message, 'error');
      return;
    }

    const deletedSet = new Set(deletePostIds);
    if (drawerPost && deletedSet.has(drawerPost.id)) {
      setDrawerPost(null);
      if (searchParams.has('openId')) {
        const next = new URLSearchParams(searchParams);
        next.delete('openId');
        setSearchParams(next, { replace: true });
      }
    }

    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set(prev);
      deletePostIds.forEach((id) => next.delete(id));
      return next;
    });

    const count = deletePostIds.length;
    setDeletePostIds(null);
    toast(`Deleted ${count} ${count === 1 ? 'raw post' : 'raw posts'}`);
    void queryClient.invalidateQueries({ queryKey: ['raw_posts_summary'] });
    void queryClient.invalidateQueries({ queryKey: ['raw_posts_list'] });
    void queryClient.invalidateQueries({ queryKey: ['raw_posts_pending_count'] });
    void queryClient.invalidateQueries({ queryKey: ['raw_posts_filter_options'] });
    void queryClient.invalidateQueries({ queryKey: ['activity_log_list'] });
  };

  // AI classification (supports next_pending batch and explicit row selection)
  const handleRunAiClassification = async (mode: 'selected' | 'next_pending' = 'selected') => {
    if (classifying) return;

    let body: Record<string, unknown>;
    if (mode === 'selected') {
      const ids = Array.from(selectedIds).map(Number);
      if (ids.length === 0) return;
      if (ids.length > 50) {
        toast('Select at most 50 posts per AI classification run', 'error');
        return;
      }
      body = { postIds: ids };
      setCheckingLabel(`Checking ${ids.length}…`);
    } else {
      const batchTarget = Math.min(pendingCount ?? 50, 50) || 50;
      setCheckingLabel(`Checking ${batchTarget}…`);
      body = {
        mode: 'next_pending',
        limit: 50,
        section: activeSection,
        filters: {
          search: debouncedSearch || undefined,
          status: statusFilter || undefined,
          area: areaFilter || undefined,
          keyword: keywordFilter || undefined,
          account: accountFilter || undefined,
          dateFrom: dateFrom ? new Date(`${dateFrom}T00:00:00`).toISOString() : undefined,
          dateTo: dateTo ? new Date(`${dateTo}T23:59:59.999`).toISOString() : undefined,
        },
      };
    }

    setClassifying(true);
    const { data, error } = await supabase.functions.invoke('classify-raw-posts', { body });
    setClassifying(false);
    setCheckingLabel(null);

    if (error) {
      toast(error.message || 'AI classification failed', 'error');
      return;
    }

    const res = data as {
      analyzed?: number;
      yes?: number;
      no?: number;
      skipped?: number;
      alreadyClaimed?: number;
      failedBatches?: number;
      noPending?: boolean;
      message?: string;
      error?: string;
    };

    if (res.error && !res.analyzed) {
      toast(res.error, 'error');
    } else if (res.analyzed === 0 && res.message) {
      toast(res.message);
    } else {
      const parts = [
        `Analyzed ${res.analyzed ?? 0}`,
        `${res.yes ?? 0} yes`,
        `${res.no ?? 0} no`,
        `${res.skipped ?? 0} skipped`,
      ];
      if (res.alreadyClaimed) parts.push(`${res.alreadyClaimed} claimed`);
      if (res.failedBatches) parts.push(`${res.failedBatches} batch failed`);
      toast(parts.join(' · '), {
        tone: res.failedBatches ? 'error' : 'default',
        action:
          mode === 'next_pending' && !res.failedBatches && (res.analyzed ?? 0) > 0
            ? {
                label: 'Check 50 more',
                onClick: () => void handleRunAiClassification('next_pending'),
              }
            : undefined,
      });
    }

    if (mode === 'selected') {
      setSelectedIds(new Set());
    }
    void queryClient.invalidateQueries({ queryKey: ['raw_posts_list'] });
    void queryClient.invalidateQueries({ queryKey: ['raw_posts_summary'] });
    void queryClient.invalidateQueries({ queryKey: ['raw_posts_pending_count'] });
    void queryClient.invalidateQueries({ queryKey: ['raw_post_section_history'] });
    void queryClient.invalidateQueries({ queryKey: ['activity_log_list'] });
    void queryClient.invalidateQueries({ queryKey: ['ai_auto_status'] });
  };

  const syncPhoneLookupSets = useCallback(() => {
    setActivePhoneLookupIds(new Set(activePhoneLookupIdsRef.current));
    setQueuedPhoneLookupIds(new Set(queuedPhoneLookupIdsRef.current));
  }, []);

  const getPhoneLookupState = useCallback(
    (postId: number): 'active' | 'queued' | 'idle' => {
      if (activePhoneLookupIds.has(postId)) return 'active';
      if (queuedPhoneLookupIds.has(postId)) return 'queued';
      return 'idle';
    },
    [activePhoneLookupIds, queuedPhoneLookupIds],
  );

  const resolvePhoneLookupWaiters = useCallback((postIds: number[], mergedById?: Map<number, RawPost>) => {
    for (const id of postIds) {
      const waiters = phoneLookupResolversRef.current.get(id);
      if (!waiters || waiters.length === 0) continue;
      phoneLookupResolversRef.current.delete(id);
      const result = mergedById?.get(id) ?? null;
      waiters.forEach((resolve) => resolve(result));
    }
  }, []);

  const drainPhoneLookupQueue = useCallback(async () => {
    if (phoneLookupWorkerRunningRef.current) return;
    phoneLookupWorkerRunningRef.current = true;

    try {
      while (phoneLookupQueueRef.current.length > 0) {
        const job = phoneLookupQueueRef.current.shift()!;
        for (const id of job.postIds) {
          queuedPhoneLookupIdsRef.current.delete(id);
          activePhoneLookupIdsRef.current.add(id);
        }
        syncPhoneLookupSets();

        const basePostById = new Map<number, RawPost>();
        queryClient
          .getQueriesData<{ rows: RawPost[]; total: number | null }>({
            queryKey: ['raw_posts_list'],
          })
          .forEach(([, val]) => {
            val?.rows.forEach((r) => basePostById.set(r.id, r));
          });
        if (drawerPostRef.current) basePostById.set(drawerPostRef.current.id, drawerPostRef.current);
        if (convertPostRef.current) basePostById.set(convertPostRef.current.id, convertPostRef.current);

        const { data, error } = await supabase.functions.invoke('apify-phone-lookup', {
          body: { postIds: job.postIds },
        });

        for (const id of job.postIds) {
          activePhoneLookupIdsRef.current.delete(id);
        }
        syncPhoneLookupSets();

        if (error) {
          let msg = error.message;
          try {
            const ctx = (error as { context?: Response }).context;
            if (ctx) {
              const parsed = (await ctx.json().catch(() => null)) as { error?: string } | null;
              if (parsed?.error) msg = parsed.error;
            }
          } catch {
            // Ignore parse failures
          }
          toast(msg, 'error');
          resolvePhoneLookupWaiters(job.postIds);
          continue;
        }

        const res = (data ?? {}) as {
          ok?: boolean;
          checked?: number;
          found?: number;
          notFound?: number;
          movedNotFound?: number;
          skippedNotQualified?: number;
          skippedNoLocation?: number;
          errors?: number;
          error?: string;
          message?: string;
          results?: Array<{
            id: number;
            phone_lookup_status: PhoneLookupStatus;
            phone_lookup_results: RawPostPhoneCandidate[];
            phone_lookup_at: string;
            phone_lookup_error: string | null;
            section: RawPostSection;
            movedToNotFound: boolean;
          }>;
        };

        const outcomeById = new Map((res.results ?? []).map((item) => [item.id, item]));
        const mergedById = new Map<number, RawPost>();
        outcomeById.forEach((upd, id) => {
          const base = basePostById.get(id);
          if (base) {
            mergedById.set(id, {
              ...base,
              phone_lookup_status: upd.phone_lookup_status,
              phone_lookup_results: upd.phone_lookup_results,
              phone_lookup_at: upd.phone_lookup_at,
              phone_lookup_error: upd.phone_lookup_error,
              section: upd.section,
            });
          }
        });

        if (outcomeById.size > 0) {
          queryClient
            .getQueriesData<{ rows: RawPost[]; total: number | null }>({
              queryKey: ['raw_posts_list'],
            })
            .forEach(([key]) => {
              const sectionKey = key[1] as RawPostSection | undefined;
              queryClient.setQueryData<{ rows: RawPost[]; total: number | null }>(key, (old) =>
                old
                  ? {
                      ...old,
                      rows: old.rows
                        .map((r) => {
                          const upd = outcomeById.get(r.id);
                          return upd
                            ? {
                                ...r,
                                phone_lookup_status: upd.phone_lookup_status,
                                phone_lookup_results: upd.phone_lookup_results,
                                phone_lookup_at: upd.phone_lookup_at,
                                phone_lookup_error: upd.phone_lookup_error,
                                section: upd.section,
                              }
                            : r;
                        })
                        .filter((r) => !sectionKey || r.section === sectionKey),
                    }
                  : old,
              );
            });

          setDrawerPost((prev) => {
            if (!prev) return prev;
            const upd = outcomeById.get(prev.id);
            if (!upd) return prev;
            return {
              ...prev,
              phone_lookup_status: upd.phone_lookup_status,
              phone_lookup_results: upd.phone_lookup_results,
              phone_lookup_at: upd.phone_lookup_at,
              phone_lookup_error: upd.phone_lookup_error,
              section: upd.section,
            };
          });

          setConvertPost((prev) => {
            if (!prev) return prev;
            const upd = outcomeById.get(prev.id);
            if (!upd) return prev;
            return {
              ...prev,
              phone_lookup_status: upd.phone_lookup_status,
              phone_lookup_results: upd.phone_lookup_results,
              phone_lookup_at: upd.phone_lookup_at,
              phone_lookup_error: upd.phone_lookup_error,
              section: upd.section,
            };
          });
        }

        if (res.error) {
          toast(res.error, 'error');
        } else if ((res.checked ?? 0) === 0 && res.message) {
          toast(res.message);
        } else {
          const notFoundCount = res.notFound ?? res.movedNotFound ?? 0;
          const parts = [
            `Checked ${res.checked ?? 0}`,
            `${res.found ?? 0} with phones`,
            `${notFoundCount} not found`,
          ];
          if (res.skippedNotQualified) parts.push(`${res.skippedNotQualified} not Qualified`);
          if (res.skippedNoLocation) parts.push(`${res.skippedNoLocation} missing US state/ZIP`);
          if (res.errors) parts.push(`${res.errors} failed`);
          toast(parts.join(' · '), { tone: res.errors ? 'error' : 'default' });
        }

        resolvePhoneLookupWaiters(job.postIds, mergedById);
        void queryClient.invalidateQueries({ queryKey: ['raw_posts_list'] });
        void queryClient.invalidateQueries({ queryKey: ['raw_posts_summary'] });
        void queryClient.invalidateQueries({ queryKey: ['raw_post_section_history'] });
        void queryClient.invalidateQueries({ queryKey: ['activity_log_list'] });
      }
    } finally {
      phoneLookupWorkerRunningRef.current = false;
    }
  }, [queryClient, resolvePhoneLookupWaiters, syncPhoneLookupSets, toast]);

  // Apify TruePeopleSearch wireless phone lookup on Qualified raw posts (queued sequentially)
  const handleRunPhoneLookup = (
    postIds: number[],
    fromSelection = false,
  ): Promise<RawPost | null> => {
    const uniqueIds = Array.from(new Set(postIds));
    const freshIds = uniqueIds.filter(
      (id) =>
        !activePhoneLookupIdsRef.current.has(id) && !queuedPhoneLookupIdsRef.current.has(id),
    );

    if (freshIds.length === 0) {
      if (uniqueIds.length === 1) {
        const existingId = uniqueIds[0];
        return new Promise((resolve) => {
          const existing = phoneLookupResolversRef.current.get(existingId) ?? [];
          phoneLookupResolversRef.current.set(existingId, [...existing, resolve]);
        });
      }
      return Promise.resolve(null);
    }

    if (freshIds.length > 25) {
      toast('Select up to 25 Qualified posts per phone lookup.', 'error');
      return Promise.resolve(null);
    }

    if (fromSelection) {
      setSelectedIds(new Set());
    }

    const alreadyBusy =
      phoneLookupWorkerRunningRef.current ||
      activePhoneLookupIdsRef.current.size > 0 ||
      queuedPhoneLookupIdsRef.current.size > 0;

    const PHONE_LOOKUP_BATCH_SIZE = 3;
    for (const id of freshIds) {
      queuedPhoneLookupIdsRef.current.add(id);
    }
    for (let i = 0; i < freshIds.length; i += PHONE_LOOKUP_BATCH_SIZE) {
      phoneLookupQueueRef.current.push({
        postIds: freshIds.slice(i, i + PHONE_LOOKUP_BATCH_SIZE),
        fromSelection,
      });
    }
    syncPhoneLookupSets();

    if (alreadyBusy) {
      const queuedCount = queuedPhoneLookupIdsRef.current.size;
      toast(
        freshIds.length === 1
          ? `Added to phone lookup queue (${queuedCount} waiting)`
          : `Added ${freshIds.length} leads to phone lookup queue (${queuedCount} waiting)`,
      );
    }

    const waiterPromise: Promise<RawPost | null> =
      freshIds.length === 1
        ? new Promise((resolve) => {
            const targetId = freshIds[0];
            const existing = phoneLookupResolversRef.current.get(targetId) ?? [];
            phoneLookupResolversRef.current.set(targetId, [...existing, resolve]);
          })
        : Promise.resolve(null);

    void drainPhoneLookupQueue();
    return waiterPromise;
  };

  const columns = useMemo<ColumnDef<RawPost, unknown>[]>(
    () => [
      {
        id: 'name',
        accessorKey: 'name',
        header: 'Name',
        size: 165,
        cell: ({ row }) => {
          const lookupSummary = summarizeLookupPhones(row.original.phone_lookup_results ?? []);
          const textPhones =
            row.original.status === 'Qualified'
              ? extractUsPhonesFromText(row.original.post_text)
              : [];
          const rowLookupState = getPhoneLookupState(row.original.id);
          return (
            <div className="flex items-center justify-between gap-1.5 min-w-0">
              <span className="font-medium text-[var(--text)] truncate">
                {row.original.name || '—'}
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                {rowLookupState === 'active' && (
                  <span
                    title="Finding phone number right now"
                    className="font-mono-tabular text-[11px] font-medium text-[var(--accent)]"
                  >
                    Finding…
                  </span>
                )}
                {rowLookupState === 'queued' && (
                  <span
                    title="Waiting in phone lookup queue"
                    className="font-mono-tabular text-[11px] text-[var(--muted)]"
                  >
                    Queued
                  </span>
                )}
                {textPhones.length > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setConvertInitialPhone(textPhones[0].number);
                      setConvertPost(row.original);
                    }}
                    title={`${textPhones.length} phone number${textPhones.length === 1 ? '' : 's'} in post text: ${textPhones.map((p) => p.number).join(', ')}`}
                    className="font-mono-tabular text-[11px] font-semibold text-[var(--status-ochre)] hover:underline cursor-pointer"
                  >
                    #{textPhones.length}
                  </button>
                )}
                {row.original.phone_lookup_status === 'found' && lookupSummary.total > 0 && (
                  <span
                    title={formatPhoneLookupSummaryTitle(row.original.phone_lookup_results ?? [])}
                    className="font-mono-tabular text-[11px] text-[var(--accent)]"
                  >
                    {lookupSummary.total}#
                  </span>
                )}
                {row.original.phone_lookup_status === 'not_found' && (
                  <span
                    title="No phone numbers found"
                    className="font-mono-tabular text-[11px] text-[var(--muted)]"
                  >
                    0#
                  </span>
                )}
                {row.original.duplicate_detected && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDuplicateDialogPost(row.original);
                    }}
                    title={row.original.duplicate_reason || 'View duplicate details'}
                    className="font-mono-tabular text-[11px] text-[var(--muted)] hover:text-[var(--accent)] cursor-pointer"
                  >
                    Dup
                  </button>
                )}
              </span>
            </div>
          );
        },
      },
      {
        id: 'area',
        accessorKey: 'area',
        header: 'Area',
        size: 135,
        cell: ({ row }) => <TruncatedCell text={row.original.area} />,
      },
      {
        id: 'post_text',
        accessorKey: 'post_text',
        header: 'Post Text',
        size: 320,
        enableSorting: false,
        cell: ({ row }) => <TruncatedCell text={row.original.post_text} />,
      },
      {
        id: 'post_link',
        accessorKey: 'post_link',
        header: 'Post Link',
        size: 195,
        enableSorting: false,
        cell: ({ row }) => (
          <div
            className="flex items-center justify-between gap-1 min-w-0"
            onClick={(e) => e.stopPropagation()}
          >
            <a
              href={row.original.post_link}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono-tabular text-[12px] text-[var(--accent)] hover:underline truncate"
              title={row.original.post_link}
            >
              {formatShortUrl(row.original.post_link)}
            </a>
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                aria-label="Copy post link"
                onClick={() => void copyText(row.original.post_link, 'Post link')}
                className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-ui"
              >
                <Copy size={13} strokeWidth={1.5} />
              </button>
              <a
                href={row.original.post_link}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open post link"
                className="p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)]"
              >
                <ExternalLink size={13} strokeWidth={1.5} />
              </a>
            </div>
          </div>
        ),
      },
      {
        id: 'post_images',
        accessorKey: 'post_images',
        header: 'Pictures',
        size: 95,
        enableSorting: false,
        cell: ({ row }) => {
          const count = row.original.post_images?.length ?? 0;
          if (count === 0) {
            return <span className="font-mono-tabular text-[12px] text-[var(--muted)]">—</span>;
          }
          return (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActiveRowId(row.original.id);
                setDrawerPost(row.original);
              }}
              className="font-mono-tabular text-[12px] text-[var(--accent)] hover:underline cursor-pointer"
            >
              {count} {count === 1 ? 'photo' : 'photos'}
            </button>
          );
        },
      },
      {
        id: 'status',
        accessorKey: 'status',
        header: 'Status',
        size: 135,
        cell: ({ row }) => (
          <div onClick={(e) => e.stopPropagation()}>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  aria-label={`Change status for ${row.original.name || `post #${row.original.id}`}`}
                  className="inline-flex items-center justify-between gap-1.5 rounded-md px-1.5 py-0.5 -ml-1.5 hover:bg-[var(--surface-hover)] cursor-pointer max-w-full transition-ui"
                >
                  <StatusDot status={row.original.status} />
                  <ChevronDown size={12} strokeWidth={1.75} className="text-[var(--muted)] shrink-0" />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="start"
                  sideOffset={6}
                  className="z-50 min-w-[155px] rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-1.5 text-[12.5px]"
                  style={{ boxShadow: 'var(--shadow-float)' }}
                >
                  {RAW_POST_STATUSES.map((st) => (
                    <DropdownMenu.Item
                      key={st}
                      onSelect={() => void handleStatusChange(row.original, st)}
                      className="flex items-center justify-between rounded-lg px-2.5 py-2 cursor-pointer outline-none data-[highlighted]:bg-[var(--surface-hover)] transition-ui"
                    >
                      <StatusDot status={st} />
                    </DropdownMenu.Item>
                  ))}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        ),
      },
      {
        id: 'posted_at',
        accessorKey: 'posted_at',
        header: 'Posted D&T',
        size: 175,
        cell: ({ row }) => (
          <span className="font-mono-tabular text-[12px] text-[var(--muted)]">
            {formatDateTime(row.original.posted_at)}
          </span>
        ),
      },
      {
        id: 'captured_at',
        accessorKey: 'captured_at',
        header: 'Captured D&T',
        size: 175,
        cell: ({ row }) => (
          <span className="font-mono-tabular text-[12px] text-[var(--muted)]">
            {formatDateTime(row.original.captured_at)}
          </span>
        ),
      },
      {
        id: 'included_keyword',
        accessorKey: 'included_keyword',
        header: 'Included Keyword',
        size: 135,
        cell: ({ row }) => <TruncatedCell text={row.original.included_keyword} mono />,
      },
      {
        id: 'account',
        accessorKey: 'account',
        header: 'Account',
        size: 130,
        cell: ({ row }) => <TruncatedCell text={row.original.account} />,
      },
      {
        id: 'account_area',
        accessorKey: 'account_area',
        header: 'Account Area',
        size: 125,
        cell: ({ row }) => <TruncatedCell text={row.original.account_area} />,
      },
      {
        id: 'section_changed_by_name',
        accessorKey: 'section_changed_by_name',
        header: 'Moved By',
        size: 140,
        cell: ({ row }) => <TruncatedCell text={row.original.section_changed_by_name} />,
      },
      {
        id: 'section_changed_at',
        accessorKey: 'section_changed_at',
        header: 'Moved At',
        size: 175,
        cell: ({ row }) => (
          <span className="font-mono-tabular text-[12px] text-[var(--muted)]">
            {formatDateTime(row.original.section_changed_at)}
          </span>
        ),
      },
    ],
    [copyText, getPhoneLookupState, handleStatusChange],
  );

  const selectedArray = useMemo(() => Array.from(selectedIds).map(Number), [selectedIds]);
  const selectedRows = useMemo(
    () => (postsQuery.data?.rows ?? []).filter((r) => selectedIds.has(r.id)),
    [postsQuery.data?.rows, selectedIds],
  );
  const selectedQualifiedIds = useMemo(
    () =>
      selectedRows
        .filter((r) => r.status === 'Qualified' && !r.duplicate_detected)
        .map((r) => r.id),
    [selectedRows],
  );
  const readySelectedQualifiedIds = useMemo(
    () => selectedQualifiedIds.filter((id) => getPhoneLookupState(id) === 'idle'),
    [getPhoneLookupState, selectedQualifiedIds],
  );
  const anyPhoneLookupRunning =
    activePhoneLookupIds.size > 0 || queuedPhoneLookupIds.size > 0;

  const activeFiltersCount = [
    statusFilter,
    areaFilter,
    keywordFilter,
    accountFilter,
    dateFrom,
    dateTo,
  ].filter(Boolean).length;

  const summary = summaryQuery.data;
  const autoStatus = autoStatusQuery.data;
  const rows = postsQuery.data?.rows ?? [];
  const knownTotal = needsExactCount
    ? postsQuery.data?.total
    : summary?.sections?.[activeSection] ?? postsQuery.data?.total;
  const totalRows = knownTotal ?? rows.length;

  useEffect(() => {
    if (knownTotal == null) return;
    const lastPage = Math.max(1, Math.ceil(knownTotal / RAW_POST_PAGE_SIZE));
    if (page > lastPage) setPage(lastPage);
  }, [knownTotal, page]);

  const openPost = (post: RawPost) => {
    if (searchParams.has('openId')) {
      const next = new URLSearchParams(searchParams);
      next.delete('openId');
      setSearchParams(next, { replace: true });
    }
    setActiveRowId(post.id);
    setDrawerPost(post);
  };

  return (
    <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
      {/* Page Header */}
      <div className="shrink-0 px-4 md:px-6 pt-5 pb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-[19px] font-semibold tracking-[-0.02em] text-[var(--text)]">
            Raw Posts
          </h1>
          <span className="font-mono-tabular text-[12px] text-[var(--muted)]">
            {summary
              ? `${summary.total.toLocaleString()} posts · ${summary.captured_today.toLocaleString()} captured today`
              : 'Loading counts...'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {anyPhoneLookupRunning && (
            <span className="font-mono-tabular text-[12px] text-[var(--accent)]">
              Phones: {activePhoneLookupIds.size} finding
              {queuedPhoneLookupIds.size > 0 ? ` · ${queuedPhoneLookupIds.size} queued` : ''}
            </span>
          )}
          {autoStatus && (
            <div className="font-mono-tabular text-[12px]">
            {autoStatus.disabled_by_failures ? (
              <span className="font-medium" style={{ color: 'var(--status-brick)' }}>
                Auto AI paused after repeated failures
                {isAdmin ? (
                  <>
                    {' · '}
                    <Link
                      to="/settings?tab=ai"
                      className="underline underline-offset-2 hover:text-[var(--text)]"
                    >
                      Review Settings
                    </Link>
                  </>
                ) : (
                  ' · Ask admin to review Settings'
                )}
              </span>
            ) : autoStatus.enabled ? (
              <span className="text-[var(--muted)]">
                Auto AI on · every {autoStatus.interval_minutes} min ·{' '}
                {autoStatus.last_run_at
                  ? `last run ${formatRelativeTime(autoStatus.last_run_at)} · `
                  : 'not run yet · '}
                {autoStatus.checked_today.toLocaleString()} checked today
              </span>
            ) : (
              <span className="text-[var(--muted)]">
                {isAdmin ? (
                  <Link
                    to="/settings?tab=ai"
                    className="underline-offset-2 hover:text-[var(--text)] hover:underline"
                  >
                    Auto AI off
                  </Link>
                ) : (
                  'Auto AI off'
                )}
              </span>
            )}
          </div>
        )}
        </div>
      </div>

      {/* Section Tabs */}
      <div className="shrink-0 px-4 md:px-6 border-b border-[var(--hairline)] overflow-x-auto no-scrollbar">
        <div role="tablist" aria-label="Raw post sections" className="flex items-center gap-5 min-w-max">
          {RAW_POST_SECTIONS.map((sec) => {
            const isActive = activeSection === sec;
            const count = summary?.sections?.[sec];
            return (
              <button
                key={sec}
                role="tab"
                type="button"
                aria-selected={isActive}
                onClick={() => setActiveSection(sec)}
                className={`relative flex items-center gap-1.5 py-2.5 max-md:min-h-[44px] text-[13px] whitespace-nowrap cursor-pointer transition-ui ${
                  isActive
                    ? 'font-semibold text-[var(--accent)]'
                    : 'font-medium text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                <span>{sec}</span>
                <span
                  className={`font-mono-tabular text-[11.5px] ${
                    isActive ? 'text-[var(--accent)]/80' : 'text-[var(--muted)]'
                  }`}
                >
                  {count !== undefined ? count.toLocaleString() : '—'}
                </span>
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

      {/* Toolbar OR Bulk Action Bar */}
      <div className="shrink-0 px-4 md:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-[var(--bg)]">
        {selectedArray.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 w-full justify-between rounded-xl border border-[var(--accent)]/25 bg-[var(--surface-selected)] px-3.5 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono-tabular text-[12.5px] font-semibold text-[var(--accent)]">
                {selectedArray.length} selected
              </span>
              <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
                Clear
              </Button>

              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <Button size="sm" variant="secondary">
                    <span>Move to…</span>
                    <ChevronDown size={13} strokeWidth={1.75} className="text-[var(--muted)]" />
                  </Button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content
                    align="start"
                    sideOffset={6}
                    className="z-50 min-w-[180px] rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-1.5 text-[12.5px]"
                    style={{ boxShadow: 'var(--shadow-float)' }}
                  >
                    {RAW_POST_SECTIONS.map((sec) => (
                      <DropdownMenu.Item
                        key={sec}
                        onSelect={() => void handleMoveToSection(selectedArray, sec)}
                        className="rounded-lg px-2.5 py-2 cursor-pointer outline-none data-[highlighted]:bg-[var(--surface-hover)] transition-ui"
                      >
                        {sec}
                      </DropdownMenu.Item>
                    ))}
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>

              <Button
                size="sm"
                variant="primary"
                disabled={classifying}
                onClick={() => void handleRunAiClassification('selected')}
              >
                <Sparkles size={13} strokeWidth={1.75} />
                <span>
                  {classifying
                    ? (checkingLabel ?? 'Checking…')
                    : `AI check selected (${selectedArray.length})`}
                </span>
              </Button>

              <Button
                size="sm"
                variant="secondary"
                disabled={readySelectedQualifiedIds.length === 0}
                title={
                  selectedQualifiedIds.length === 0
                    ? 'Select Qualified (non-duplicate) posts to find wireless phones'
                    : readySelectedQualifiedIds.length === 0
                      ? 'Selected posts are already in the phone lookup queue'
                      : anyPhoneLookupRunning
                        ? 'Add selected Qualified posts to phone lookup queue'
                        : 'Run TruePeopleSearch lookup on selected Qualified posts'
                }
                onClick={() => void handleRunPhoneLookup(readySelectedQualifiedIds, true)}
              >
                <Phone size={13} strokeWidth={1.5} />
                <span>
                  {readySelectedQualifiedIds.length > 0
                    ? anyPhoneLookupRunning
                      ? `Queue Phones (${readySelectedQualifiedIds.length})`
                      : `Find Phones (${readySelectedQualifiedIds.length})`
                    : selectedQualifiedIds.some((id) => getPhoneLookupState(id) === 'active')
                      ? 'Finding phones…'
                      : selectedQualifiedIds.some((id) => getPhoneLookupState(id) === 'queued')
                        ? 'Queued…'
                        : 'Find Phones (0)'}
                </span>
              </Button>

              {selectedRows.length === 1 && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setConvertInitialPhone(undefined);
                    setConvertPost(selectedRows[0]);
                  }}
                >
                  <UserPlus size={13} strokeWidth={1.75} />
                  <span>Convert to Initial Lead</span>
                </Button>
              )}

              {isAdmin && (
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => setDeletePostIds(selectedArray)}
                >
                  <Trash2 size={13} strokeWidth={1.75} />
                  <span>Delete ({selectedArray.length})</span>
                </Button>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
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
                  placeholder="Search posts, name, account (/)"
                  aria-label="Search raw posts"
                  className="h-8 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--surface)] pl-8 pr-2.5 text-[13px] text-[var(--text)] placeholder:text-[var(--muted)] transition-ui hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
                />
              </div>

              {/* Filter Popover */}
              <Popover.Root onOpenChange={(open) => { if (open) setFilterOptionsRequested(true); }}>
                <Popover.Trigger asChild>
                  <Button size="sm" variant="secondary">
                    <Filter size={13} strokeWidth={1.75} className="text-[var(--muted)]" />
                    <span>Filters</span>
                    {activeFiltersCount > 0 && (
                      <span className="font-mono-tabular text-[11.5px] font-semibold text-[var(--accent)]">
                        {activeFiltersCount}
                      </span>
                    )}
                  </Button>
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content
                    align="start"
                    sideOffset={6}
                    className="z-50 w-[min(328px,calc(100vw-24px))] rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3.5 space-y-3 text-[12.5px]"
                    style={{ boxShadow: 'var(--shadow-float)' }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-[var(--text)]">Filter Raw Posts</span>
                      {activeFiltersCount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setStatusFilter('');
                            setAreaFilter('');
                            setKeywordFilter('');
                            setAccountFilter('');
                            setDateFrom('');
                            setDateTo('');
                            resetPage();
                          }}
                          className="text-[11.5px] text-[var(--accent)] hover:underline cursor-pointer"
                        >
                          Clear all
                        </button>
                      )}
                    </div>

                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--muted)]">Status</label>
                      <select
                        value={statusFilter}
                        onChange={(e) => {
                          setStatusFilter(e.target.value);
                          resetPage();
                        }}
                        className="h-8 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--bg)] px-2.5 text-[12.5px] text-[var(--text)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
                      >
                        <option value="">All statuses</option>
                        {RAW_POST_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--muted)]">Area</label>
                      <select
                        value={areaFilter}
                        onChange={(e) => {
                          setAreaFilter(e.target.value);
                          resetPage();
                        }}
                        className="h-8 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--bg)] px-2.5 text-[12.5px] text-[var(--text)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
                      >
                        <option value="">All areas</option>
                        {(filterOptionsQuery.data?.areas ?? []).map((a) => (
                          <option key={a} value={a}>
                            {a}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--muted)]">Keyword</label>
                      <select
                        value={keywordFilter}
                        onChange={(e) => {
                          setKeywordFilter(e.target.value);
                          resetPage();
                        }}
                        className="h-8 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--bg)] px-2.5 text-[12.5px] text-[var(--text)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
                      >
                        <option value="">All keywords</option>
                        {(filterOptionsQuery.data?.keywords ?? []).map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--muted)]">Account</label>
                      <select
                        value={accountFilter}
                        onChange={(e) => {
                          setAccountFilter(e.target.value);
                          resetPage();
                        }}
                        className="h-8 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--bg)] px-2.5 text-[12.5px] text-[var(--text)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
                      >
                        <option value="">All accounts</option>
                        {(filterOptionsQuery.data?.accounts ?? []).map((ac) => (
                          <option key={ac} value={ac}>
                            {ac}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="mb-1 block text-[11.5px] font-medium text-[var(--muted)]">From</label>
                        <input
                          type="date"
                          value={dateFrom}
                          onChange={(e) => {
                            setDateFrom(e.target.value);
                            resetPage();
                          }}
                          className="h-8 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--bg)] px-2 font-mono-tabular text-[12px] text-[var(--text)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11.5px] font-medium text-[var(--muted)]">To</label>
                        <input
                          type="date"
                          value={dateTo}
                          onChange={(e) => {
                            setDateTo(e.target.value);
                            resetPage();
                          }}
                          className="h-8 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--bg)] px-2 font-mono-tabular text-[12px] text-[var(--text)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
                        />
                      </div>
                    </div>
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>

              {/* Always-visible AI check */}
              <Button
                size="sm"
                variant="secondary"
                disabled={classifying || pendingCount === 0}
                onClick={() => void handleRunAiClassification('next_pending')}
                title="Classify the next 50 pending posts in this view (newest captured first)"
              >
                <Sparkles size={13} strokeWidth={1.5} className="text-[var(--muted)]" />
                {classifying ? (
                  <span className="font-mono-tabular">{checkingLabel ?? 'Checking 50…'}</span>
                ) : pendingCount === undefined ? (
                  <span>
                    AI check · <span className="font-mono-tabular text-[var(--muted)]">—</span>
                  </span>
                ) : pendingCount === 0 ? (
                  <span>
                    AI check · <span className="font-mono-tabular text-[var(--muted)]">nothing pending</span>
                  </span>
                ) : (
                  <span>
                    AI check ·{' '}
                    <span className="font-mono-tabular">
                      {pendingCount.toLocaleString()} pending
                    </span>
                  </span>
                )}
              </Button>

              <Button
                size="sm"
                variant="secondary"
                disabled={movingWrongPosts}
                onClick={() => void handleMoveWrongPosts()}
                title="Move all posts with status 'Not a lead' to Wrong Posts"
              >
                <FolderInput size={13} strokeWidth={1.5} className="text-[var(--muted)]" />
                <span>{movingWrongPosts ? 'Moving…' : 'Move Wrong posts'}</span>
              </Button>

              {/* Active Filter Chips */}
              {statusFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('');
                    resetPage();
                  }}
                  className="inline-flex h-8 max-md:h-10 items-center gap-1.5 rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-[12px] cursor-pointer hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] transition-ui"
                >
                  <span className="text-[var(--muted)]">Status:</span>
                  <span className="font-medium">{statusFilter}</span>
                  <X size={12} strokeWidth={1.75} className="text-[var(--muted)]" />
                </button>
              )}
              {areaFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setAreaFilter('');
                    resetPage();
                  }}
                  className="inline-flex h-8 max-md:h-10 items-center gap-1.5 rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-[12px] cursor-pointer hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] transition-ui"
                >
                  <span className="text-[var(--muted)]">Area:</span>
                  <span className="font-medium">{areaFilter}</span>
                  <X size={12} strokeWidth={1.75} className="text-[var(--muted)]" />
                </button>
              )}
              {keywordFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setKeywordFilter('');
                    resetPage();
                  }}
                  className="inline-flex h-8 max-md:h-10 items-center gap-1.5 rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-[12px] cursor-pointer hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] transition-ui"
                >
                  <span className="text-[var(--muted)]">Keyword:</span>
                  <span className="font-mono-tabular font-medium">{keywordFilter}</span>
                  <X size={12} strokeWidth={1.75} className="text-[var(--muted)]" />
                </button>
              )}
              {accountFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setAccountFilter('');
                    resetPage();
                  }}
                  className="inline-flex h-8 max-md:h-10 items-center gap-1.5 rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-[12px] cursor-pointer hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] transition-ui"
                >
                  <span className="text-[var(--muted)]">Account:</span>
                  <span className="font-medium">{accountFilter}</span>
                  <X size={12} strokeWidth={1.75} className="text-[var(--muted)]" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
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
            </div>
          </>
        )}
      </div>

      {/* Data Grid */}
      <DataGrid
        data={rows}
        columns={columns}
        density={density}
        sorting={sorting}
        onSortingChange={(updater) => {
          setSorting(updater);
          resetPage();
        }}
        columnVisibility={columnVisibility}
        onColumnVisibilityChange={setColumnVisibility}
        columnOrder={columnOrder}
        onColumnOrderChange={setColumnOrder}
        columnSizing={columnSizing}
        onColumnSizingChange={setColumnSizing}
        enableSelection
        selectedIds={selectedIds}
        onSelectedIdsChange={setSelectedIds}
        activeRowId={activeRowId}
        onActiveRowChange={(r) => setActiveRowId(r?.id ?? null)}
        onOpenRow={openPost}
        onFocusSearch={() => searchInputRef.current?.focus()}
        loading={postsQuery.isLoading}
        error={postsQuery.isError ? (postsQuery.error as Error).message : null}
        onRetry={() => void postsQuery.refetch()}
        emptyMessage="No raw posts match the current section and filters."
        emptyActionLabel={
          searchInput.trim() || activeFiltersCount > 0 ? 'Reset search & filters' : undefined
        }
        onEmptyAction={
          searchInput.trim() || activeFiltersCount > 0
            ? () => {
                setSearchInput('');
                setDebouncedSearch('');
                setStatusFilter('');
                setAreaFilter('');
                setKeywordFilter('');
                setAccountFilter('');
                setDateFrom('');
                setDateTo('');
                resetPage();
              }
            : undefined
        }
        renderMobileRow={(post, isSelected, onToggleSelect) => (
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
                  aria-label={`Select post ${post.id}`}
                  className="h-4 w-4 accent-[var(--accent)] pointer-events-none"
                />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-medium text-[13px] text-[var(--text)] truncate">
                    {post.name || 'Unnamed'}
                  </span>
                  {post.status === 'Qualified' &&
                    (() => {
                      const textPhones = extractUsPhonesFromText(post.post_text);
                      if (textPhones.length === 0) return null;
                      return (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConvertInitialPhone(textPhones[0].number);
                            setConvertPost(post);
                          }}
                          title={`${textPhones.length} phone number${textPhones.length === 1 ? '' : 's'} in post text: ${textPhones.map((p) => p.number).join(', ')}`}
                          className="shrink-0 font-mono-tabular text-[11px] font-semibold text-[var(--status-ochre)] px-1 py-0.5 cursor-pointer"
                        >
                          #{textPhones.length}
                        </button>
                      );
                    })()}
                  {post.duplicate_detected && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDuplicateDialogPost(post);
                      }}
                      className="shrink-0 font-mono-tabular text-[11px] text-[var(--muted)] hover:text-[var(--accent)] px-1 py-0.5"
                    >
                      Dup
                    </button>
                  )}
                </div>
                <StatusDot status={post.status} />
              </div>
              <div className="mt-0.5 flex items-center gap-2 text-[12px] text-[var(--muted)] truncate">
                {post.area && <span className="truncate">{post.area}</span>}
                {post.included_keyword && (
                  <span className="font-mono-tabular shrink-0">{post.included_keyword}</span>
                )}
                {(post.post_images?.length ?? 0) > 0 && (
                  <span className="font-mono-tabular shrink-0">
                    {post.post_images.length} {post.post_images.length === 1 ? 'photo' : 'photos'}
                  </span>
                )}
                <span className="font-mono-tabular ml-auto shrink-0">
                  {formatDateTime(post.captured_at)}
                </span>
              </div>
            </div>
          </div>
        )}
      />

      <PaginationBar
        page={page}
        pageSize={RAW_POST_PAGE_SIZE}
        totalCount={totalRows}
        onPageChange={(nextPage) => {
          setPage(nextPage);
          setActiveRowId(null);
        }}
      />

      {/* Detail Drawer */}
      <DetailDrawer
        open={Boolean(drawerPost)}
        onClose={() => {
          setDrawerPost(null);
          if (searchParams.has('openId')) {
            const next = new URLSearchParams(searchParams);
            next.delete('openId');
            setSearchParams(next, { replace: true });
          }
        }}
        title={drawerPost?.name || 'Raw Post'}
        subtitle={
          drawerPost ? `${drawerPost.section} · Captured ${formatDateTime(drawerPost.captured_at)}` : undefined
        }
        headerActions={
          drawerPost && (
            <>
              {drawerPost.duplicate_detected && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setDuplicateDialogPost(drawerPost)}
                >
                  Duplicate details
                </Button>
              )}
              {drawerPost.status === 'Qualified' && !drawerPost.duplicate_detected && (() => {
                const drawerLookupState = getPhoneLookupState(drawerPost.id);
                return (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={drawerLookupState !== 'idle'}
                    onClick={() => void handleRunPhoneLookup([drawerPost.id])}
                  >
                    <Phone size={13} strokeWidth={1.5} />
                    <span>
                      {drawerLookupState === 'active'
                        ? 'Finding…'
                        : drawerLookupState === 'queued'
                          ? 'Queued…'
                          : drawerPost.phone_lookup_status === 'idle'
                            ? 'Find Phones'
                            : 'Re-check Phones'}
                    </span>
                  </Button>
                );
              })()}
              <Button
                size="sm"
                variant="secondary"
                disabled={drawerPost.section === 'Number Not Found'}
                onClick={() => void handleMoveToSection([drawerPost.id], 'Number Not Found')}
              >
                <span>Number Not Found</span>
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  setConvertInitialPhone(undefined);
                  setConvertPost(drawerPost);
                }}
              >
                <UserPlus size={13} strokeWidth={1.5} />
                <span>Convert to Lead</span>
              </Button>
              {isAdmin && (
                <Button
                  size="sm"
                  variant="danger"
                  aria-label="Delete raw post"
                  onClick={() => setDeletePostIds([drawerPost.id])}
                >
                  <Trash2 size={13} strokeWidth={1.5} />
                </Button>
              )}
            </>
          )
        }
      >
        {drawerPost && (
          <>
            {/* Quick Controls */}
            <div className="grid grid-cols-2 gap-3 pb-4 border-b border-[var(--hairline)]">
              <div>
                <label className="mb-1 block text-[11.5px] font-medium text-[var(--muted)]">
                  Status
                </label>
                <select
                  value={drawerPost.status}
                  onChange={(e) =>
                    void handleStatusChange(drawerPost, e.target.value as RawPostStatus)
                  }
                  className="h-9 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-[13px] text-[var(--text)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
                >
                  {RAW_POST_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11.5px] font-medium text-[var(--muted)]">
                  Section
                </label>
                <select
                  value={drawerPost.section}
                  onChange={(e) =>
                    void handleMoveToSection([drawerPost.id], e.target.value as RawPostSection)
                  }
                  className="h-9 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-[13px] text-[var(--text)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
                >
                  {RAW_POST_SECTIONS.map((sec) => (
                    <option key={sec} value={sec}>
                      {sec}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Phone in Post Text */}
            {(() => {
              const drawerTextPhones = extractUsPhonesFromText(drawerPost.post_text);
              if (drawerTextPhones.length === 0) return null;
              return (
                <div className="border-t border-[var(--hairline)] pt-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-[var(--muted)]">
                      Phone in Post Text
                    </span>
                    <span className="font-mono-tabular text-[11px] font-semibold text-[var(--status-ochre)]">
                      #{drawerTextPhones.length}
                    </span>
                  </div>
                  <ul className="rounded-[4px] border border-[var(--hairline)] bg-[var(--bg)] divide-y divide-[var(--hairline)] px-2.5">
                    {drawerTextPhones.map((ph) => (
                      <li
                        key={ph.e164}
                        className="flex items-center justify-between gap-2 py-1.5"
                      >
                        <span className="font-mono-tabular text-[12.5px] font-medium text-[var(--text)]">
                          {ph.number}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            aria-label={`Copy ${ph.number}`}
                            onClick={() => void copyText(ph.number, 'Phone number')}
                            className="p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
                          >
                            <Copy size={12} strokeWidth={1.5} />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setConvertInitialPhone(ph.number);
                              setConvertPost(drawerPost);
                            }}
                            className="text-[11.5px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                          >
                            Use
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })()}

            {/* Phones & Historical Areas from Author Profile */}
            {((drawerPost.profile_phone_numbers?.length ?? 0) > 0 ||
              (drawerPost.historical_areas?.length ?? 0) > 0 ||
              drawerPost.enrichment_status === 'completed' ||
              drawerPost.enrichment_status === 'missing_post' ||
              drawerPost.enrichment_status === 'failed') && (
              <div className="border-t border-[var(--hairline)] pt-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[var(--muted)]">
                    Profile Check
                    {drawerPost.profile_posts_scanned > 0 &&
                      ` · ${drawerPost.profile_posts_scanned} posts scanned`}
                  </span>
                  <span className="font-mono-tabular text-[11px] text-[var(--muted)]">
                    {drawerPost.enrichment_status === 'completed' && drawerPost.enriched_at
                      ? `Checked ${formatRelativeTime(drawerPost.enriched_at)}`
                      : drawerPost.enrichment_status}
                  </span>
                </div>

                {drawerPost.enrichment_error && (
                  <div className="text-[12px] text-[var(--muted)]">
                    {drawerPost.enrichment_error}
                  </div>
                )}

                {(drawerPost.profile_phone_numbers?.length ?? 0) > 0 && (
                  <ul className="rounded-[4px] border border-[var(--hairline)] bg-[var(--bg)] divide-y divide-[var(--hairline)] px-2.5">
                    {drawerPost.profile_phone_numbers.map((ph) => (
                      <li
                        key={ph.e164 || ph.number}
                        className="flex items-center justify-between gap-2 py-1.5"
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          <span className="font-mono-tabular text-[12.5px] font-medium text-[var(--text)]">
                            {ph.number}
                          </span>
                          {ph.count > 1 && (
                            <span className="font-mono-tabular text-[11px] font-semibold text-[var(--status-ochre)]">
                              ×{ph.count}
                            </span>
                          )}
                          {Array.isArray(ph.sources) && ph.sources.length > 0 && (
                            <span className="text-[11px] text-[var(--muted)] truncate">
                              {ph.sources.join(', ')}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            aria-label={`Copy ${ph.number}`}
                            onClick={() => void copyText(ph.number, 'Phone number')}
                            className="p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
                          >
                            <Copy size={12} strokeWidth={1.5} />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setConvertInitialPhone(ph.number);
                              setConvertPost(drawerPost);
                            }}
                            className="text-[11.5px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                          >
                            Use
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                {(drawerPost.historical_areas?.length ?? 0) > 0 && (
                  <div className="rounded-[4px] border border-[var(--hairline)] bg-[var(--surface-subtle)] px-2.5 py-2 space-y-1">
                    <div className="text-[11px] font-medium text-[var(--muted)]">
                      Previous Areas on Profile
                    </div>
                    <ul className="space-y-0.5 text-[12px] text-[var(--text)]">
                      {drawerPost.historical_areas.map((ha) => (
                        <li key={ha.area} className="flex items-center justify-between gap-2">
                          <span className="truncate">
                            {ha.area}
                            {ha.neighborhoodName ? ` · ${ha.neighborhoodName}` : ''}
                          </span>
                          <span className="font-mono-tabular text-[11px] text-[var(--muted)] shrink-0">
                            {ha.count}×{ha.lastSeenText ? ` · ${ha.lastSeenText}` : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {/* Phones (TruePeopleSearch / Apify) */}
            <div className="border-t border-[var(--hairline)] pt-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[var(--muted)]">
                  Phones · TruePeopleSearch
                  {(drawerPost.phone_lookup_results?.length ?? 0) > 0 &&
                    ` · ${Math.min(drawerPost.phone_lookup_results.length, 5)} profile${drawerPost.phone_lookup_results.length === 1 ? '' : 's'}`}
                </span>
                {drawerPost.phone_lookup_at && (
                  <span className="font-mono-tabular text-[11px] text-[var(--muted)]">
                    Checked {formatRelativeTime(drawerPost.phone_lookup_at)}
                  </span>
                )}
              </div>

              {drawerPost.status !== 'Qualified' || drawerPost.duplicate_detected ? (
                <div className="text-[12px] text-[var(--muted)]">
                  {drawerPost.duplicate_detected
                    ? 'Skipped for duplicate posts.'
                    : 'Only Qualified posts can run TruePeopleSearch lookup.'}
                </div>
              ) : drawerPost.phone_lookup_status === 'idle' ? (
                (() => {
                  const drawerLookupState = getPhoneLookupState(drawerPost.id);
                  return (
                    <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--muted)]">
                      <span>
                        {drawerLookupState === 'active'
                          ? 'Finding phones…'
                          : drawerLookupState === 'queued'
                            ? 'Queued for lookup…'
                            : 'Not looked up yet.'}
                      </span>
                      <button
                        type="button"
                        disabled={drawerLookupState !== 'idle'}
                        onClick={() => void handleRunPhoneLookup([drawerPost.id])}
                        className="text-[12px] text-[var(--accent)] hover:underline disabled:opacity-50 cursor-pointer"
                      >
                        {drawerLookupState === 'active'
                          ? 'Finding…'
                          : drawerLookupState === 'queued'
                            ? 'Queued…'
                            : 'Find Phones'}
                      </button>
                    </div>
                  );
                })()
              ) : drawerPost.phone_lookup_status === 'not_found' ? (
                <div className="text-[12px] text-[var(--muted)]">
                  No phone numbers found.
                </div>
              ) : drawerPost.phone_lookup_status === 'error' ? (
                (() => {
                  const drawerLookupState = getPhoneLookupState(drawerPost.id);
                  return (
                    <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--status-brick)]">
                      <span className="truncate" title={drawerPost.phone_lookup_error || undefined}>
                        {drawerPost.phone_lookup_error || 'Lookup failed'}
                      </span>
                      <button
                        type="button"
                        disabled={drawerLookupState !== 'idle'}
                        onClick={() => void handleRunPhoneLookup([drawerPost.id])}
                        className="shrink-0 text-[var(--accent)] hover:underline disabled:opacity-50 cursor-pointer"
                      >
                        {drawerLookupState === 'active'
                          ? 'Finding…'
                          : drawerLookupState === 'queued'
                            ? 'Queued…'
                            : 'Retry'}
                      </button>
                    </div>
                  );
                })()
              ) : (drawerPost.phone_lookup_results?.length ?? 0) === 0 ? (
                <div className="text-[12px] text-[var(--muted)]">No phone numbers found.</div>
              ) : (
                <PhoneLookupCandidates
                  candidates={drawerPost.phone_lookup_results}
                  mode="drawer"
                  onCopyText={(text, label) => void copyText(text, label)}
                  onUsePhone={(ph) => {
                    setConvertInitialPhone(ph.number);
                    setConvertPost(drawerPost);
                  }}
                />
              )}
            </div>

            {/* Full Post Text */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11.5px] font-medium text-[var(--muted)]">Post Text</span>
                <button
                  type="button"
                  onClick={() => void copyText(drawerPost.post_text, 'Post text')}
                  className="inline-flex items-center gap-1 text-[12px] text-[var(--muted)] hover:text-[var(--text)] cursor-pointer transition-ui"
                >
                  <Copy size={12} strokeWidth={1.75} />
                  <span>Copy</span>
                </button>
              </div>
              <div className="rounded-lg border border-[var(--hairline)] bg-[var(--surface-subtle)] p-3.5 text-[13px] leading-relaxed whitespace-pre-wrap text-[var(--text)]">
                {drawerPost.post_text}
              </div>
            </div>

            {/* Pictures */}
            <div className="border-t border-[var(--hairline)] pt-4">
              <PostPicturesGallery
                images={drawerPost.post_images ?? []}
                onCopyUrl={copyText}
              />
            </div>

            {/* Metadata Grid */}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[12.5px] border-t border-[var(--hairline)] pt-3">
              <div>
                <dt className="text-[11px] text-[var(--muted)]">Area</dt>
                <dd>{drawerPost.area || '—'}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--muted)]">Neighborhood</dt>
                <dd>{drawerPost.neighborhood_name || '—'}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--muted)]">Included Keyword</dt>
                <dd className="font-mono-tabular">{drawerPost.included_keyword || '—'}</dd>
              </div>
              {drawerPost.author_profile_url && (
                <div className="col-span-2">
                  <dt className="text-[11px] text-[var(--muted)]">Author Profile</dt>
                  <dd className="mt-0.5 flex items-center gap-2">
                    <a
                      href={drawerPost.author_profile_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-mono-tabular text-[12px] text-[var(--accent)] hover:underline break-all"
                    >
                      {drawerPost.author_profile_url}
                    </a>
                    <button
                      type="button"
                      aria-label="Copy profile link"
                      onClick={() => void copyText(drawerPost.author_profile_url || '', 'Profile link')}
                      className="shrink-0 p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Copy size={13} strokeWidth={1.5} />
                    </button>
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-[11px] text-[var(--muted)]">Account</dt>
                <dd>{drawerPost.account || '—'}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--muted)]">Account Area</dt>
                <dd>{drawerPost.account_area || '—'}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--muted)]">Posted D&amp;T</dt>
                <dd className="font-mono-tabular text-[12px]">
                  {formatDateTime(drawerPost.posted_at)}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--muted)]">Captured D&amp;T</dt>
                <dd className="font-mono-tabular text-[12px]">
                  {formatDateTime(drawerPost.captured_at)}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-[11px] text-[var(--muted)]">Post Link</dt>
                <dd className="mt-0.5 flex items-center gap-2">
                  <a
                    href={drawerPost.post_link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono-tabular text-[12px] text-[var(--accent)] hover:underline break-all"
                  >
                    {drawerPost.post_link}
                  </a>
                  <button
                    type="button"
                    aria-label="Copy link"
                    onClick={() => void copyText(drawerPost.post_link, 'Post link')}
                    className="shrink-0 p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Copy size={13} strokeWidth={1.5} />
                  </button>
                </dd>
              </div>
            </dl>

            {/* Section History */}
            <div className="border-t border-[var(--hairline)] pt-3 space-y-2">
              <div className="text-[11px] font-medium text-[var(--muted)]">Section history</div>
              {sectionHistoryQuery.isLoading ? (
                <div className="text-[12px] text-[var(--muted)]">Loading section history...</div>
              ) : (sectionHistoryQuery.data ?? []).length === 0 ? (
                <div className="text-[12px] text-[var(--muted)]">No section moves recorded.</div>
              ) : (
                <Tooltip.Provider delayDuration={200}>
                  <ul className="space-y-1.5 text-[12px]">
                    {(sectionHistoryQuery.data ?? []).map((item) => (
                      <Tooltip.Root key={item.id}>
                        <Tooltip.Trigger asChild>
                          <li className="flex flex-col gap-0.5 border-b border-[var(--hairline)] pb-1.5 last:border-b-0 cursor-default">
                            <div className="text-[var(--text)]">
                              Moved to <strong>{item.to_section}</strong> · {item.changed_by_name} ·{' '}
                              <span className="text-[var(--muted)]">
                                {formatRelativeTime(item.created_at)}
                              </span>
                            </div>
                            {item.reason && (
                              <div className="text-[11.5px] text-[var(--muted)]">{item.reason}</div>
                            )}
                          </li>
                        </Tooltip.Trigger>
                        <Tooltip.Portal>
                          <Tooltip.Content
                            side="top"
                            align="start"
                            sideOffset={4}
                            className="z-50 rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-2.5 py-1 font-mono-tabular text-[11.5px] text-[var(--text)]"
                            style={{ boxShadow: 'var(--shadow-float)' }}
                          >
                            {formatDateTime(item.created_at)}
                          </Tooltip.Content>
                        </Tooltip.Portal>
                      </Tooltip.Root>
                    ))}
                  </ul>
                </Tooltip.Provider>
              )}
            </div>

            {/* History */}
            <div className="border-t border-[var(--hairline)] pt-3 space-y-2">
              <div className="text-[11px] font-medium text-[var(--muted)]">Record History</div>
              <ul className="space-y-1.5 text-[12px]">
                <li className="flex items-center justify-between text-[var(--muted)]">
                  <span>Captured into {drawerPost.account || 'ingestion'}</span>
                  <span className="font-mono-tabular">{formatDateTime(drawerPost.captured_at)}</span>
                </li>
                {drawerPost.ai_classified_at && (
                  <li className="flex items-center justify-between text-[var(--muted)]">
                    <span>AI classified as {drawerPost.status}</span>
                    <span className="font-mono-tabular">
                      {formatDateTime(drawerPost.ai_classified_at)}
                    </span>
                  </li>
                )}
                {(linkedLeadsQuery.data ?? []).map((lead) => (
                  <li
                    key={lead.id}
                    className="flex items-center justify-between text-[var(--text)]"
                  >
                    <span>
                      Converted to lead ({lead.cust_name} · {lead.lead_status})
                    </span>
                    <span className="font-mono-tabular text-[var(--muted)]">
                      {formatDateTime(lead.created_at)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </DetailDrawer>

      <ConvertLeadDialog
        post={convertPost}
        initialPhone={convertInitialPhone}
        open={Boolean(convertPost)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setConvertPost(null);
            setConvertInitialPhone(undefined);
          }
        }}
        onLookupPhones={(p) => handleRunPhoneLookup([p.id])}
        phoneLookupState={convertPost ? getPhoneLookupState(convertPost.id) : 'idle'}
        onNumberNotFound={async (p) => {
          await handleMoveToSection([p.id], 'Number Not Found');
        }}
        onConverted={() => {
          void queryClient.invalidateQueries({ queryKey: ['raw_posts_summary'] });
          void queryClient.invalidateQueries({ queryKey: ['raw_posts_list'] });
          void queryClient.invalidateQueries({ queryKey: ['raw_post_linked_leads'] });
          void queryClient.invalidateQueries({ queryKey: ['raw_post_section_history'] });
        }}
      />

      <DuplicateDetailsDialog
        post={duplicateDialogPost}
        open={Boolean(duplicateDialogPost)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setDuplicateDialogPost(null);
        }}
        onOpenOriginal={(original) => {
          setActiveRowId(original.id);
          setDrawerPost(original);
        }}
        onSendToDuplicate={async (post) => {
          await handleMoveToSection([post.id], 'Duplicate');
        }}
        onResolved={() => {
          if (drawerPost && duplicateDialogPost?.id === drawerPost.id) {
            setDrawerPost({ ...drawerPost, duplicate_detected: false, section: 'All Posts' });
          }
          void queryClient.invalidateQueries({ queryKey: ['raw_posts_summary'] });
          void queryClient.invalidateQueries({ queryKey: ['raw_posts_list'] });
          void queryClient.invalidateQueries({ queryKey: ['raw_post_section_history'] });
          void queryClient.invalidateQueries({ queryKey: ['activity_log_list'] });
        }}
      />

      {/* Admin Delete Confirm Dialog */}
      <Dialog.Root
        open={Boolean(deletePostIds && deletePostIds.length > 0)}
        onOpenChange={(open) => {
          if (!open && !deletingPosts) setDeletePostIds(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px]" />
          <Dialog.Content
            aria-label="Confirm raw post deletion"
            className="fixed left-1/2 top-1/2 z-50 w-[min(410px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-5 text-[var(--text)]"
            style={{ boxShadow: 'var(--shadow-float)' }}
          >
            <Dialog.Title className="text-[15.5px] font-semibold tracking-[-0.015em]">
              {deletePostIds && deletePostIds.length > 1
                ? `Delete ${deletePostIds.length} Raw Posts`
                : 'Delete Raw Post'}
            </Dialog.Title>
            <Dialog.Description className="mt-2 text-[13px] leading-relaxed text-[var(--muted)]">
              {deletePostIds && deletePostIds.length > 1
                ? `Permanently delete ${deletePostIds.length} selected raw posts? This action cannot be undone.`
                : 'Permanently delete this raw post? This action cannot be undone.'}
            </Dialog.Description>
            <div className="mt-5 flex justify-end gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={deletingPosts}
                onClick={() => setDeletePostIds(null)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={deletingPosts}
                onClick={() => void handleDeleteConfirm()}
              >
                {deletingPosts ? 'Deleting...' : 'Delete'}
              </Button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
