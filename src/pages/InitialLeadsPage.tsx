import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Popover from '@radix-ui/react-popover';
import {
  CalendarDays,
  ChevronDown,
  Copy,
  ExternalLink,
  LoaderCircle,
  Pencil,
  Plus,
  Rows3,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatDateTime, formatUsPhoneInput } from '../lib/format';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { useGridPreferences } from '../hooks/useGridPreferences';
import { DataGrid, TruncatedCell } from '../components/grid/DataGrid';
import { DetailDrawer } from '../components/grid/DetailDrawer';
import { PaginationBar } from '../components/grid/PaginationBar';
import { ColumnVisibilityMenu } from '../components/grid/ColumnVisibilityMenu';
import { Button, Input, Textarea } from '../components/ui/Primitives';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { PostPicturesGallery } from '../components/ui/PostPicturesGallery';
import { StatusDot } from '../components/ui/StatusDot';
import { ServiceCombobox } from '../components/service-combobox';
import { NewLeadDialog } from '../components/leads/NewLeadDialog';
import { QuickChatButton } from '../components/chat/QuickChatButton';
import {
  LEAD_STATUSES,
  type InitialLead,
  type LeadStatus,
  type LeadStatusHistory,
} from '../types/database';

const PAGE_SIZE = 200;

type StatusFilter = 'All' | LeadStatus;
type LeadDateFilter = 'all' | 'today' | 'yesterday' | { start: string; end: string };
const DATE_PRESETS = [
  { value: 'all', label: 'All dates' },
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
] as const;

function leadDateBounds(filter: LeadDateFilter) {
  if (filter === 'all') return null;
  if (typeof filter === 'object') {
    const start = new Date(`${filter.start}T00:00:00`);
    const end = new Date(`${filter.end}T00:00:00`);
    end.setDate(end.getDate() + 1);
    return { start: start.toISOString(), end: end.toISOString() };
  }
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  if (filter === 'yesterday') start.setDate(start.getDate() - 1);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start: start.toISOString(), end: end.toISOString() };
}

type DraftProgress = 'idle' | 'queued' | 'drafting' | 'retrying' | 'failed' | 'ready';
const ACTIVE_DRAFT_STATES: DraftProgress[] = ['queued', 'drafting', 'retrying'];
const STATUS_TABS: StatusFilter[] = ['All', ...LEAD_STATUSES];

const COLUMN_OPTIONS = [
  { id: 'cust_name', label: 'Cust Name' },
  { id: 'phone_number', label: 'Phone Number' },
  { id: 'phone_active', label: 'Phone Status' },
  { id: 'area', label: 'Area' },
  { id: 'service', label: 'Service' },
  { id: 'lead_status', label: 'Lead Status' },
  { id: 'post_images', label: 'Pictures' },
  { id: 'first_message', label: 'First Message' },
  { id: 'job_context', label: 'Job Context' },
  { id: 'post_text', label: 'Post Text' },
];

export function InitialLeadsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { isAdmin } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');
  const [dateFilter, setDateFilter] = useState<LeadDateFilter>('all');
  const [dateFilterOpen, setDateFilterOpen] = useState(false);
  const [rangeStart, setRangeStart] = useState('');
  const [rangeEnd, setRangeEnd] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [sorting, setSorting] = useState<SortingState>([{ id: 'created_at', desc: true }]);

  const [activeRowId, setActiveRowId] = useState<number | string | null>(null);
  const [drawerLead, setDrawerLead] = useState<InitialLead | null>(null);
  const [newLeadOpen, setNewLeadOpen] = useState(() => searchParams.get('action') === 'new');

  // Drawer editable fields
  const [editPhone, setEditPhone] = useState('');
  const [editExtraPhones, setEditExtraPhones] = useState<string[]>([]);
  const [editJobContext, setEditJobContext] = useState('');
  const [editFirstMsg, setEditFirstMsg] = useState('');
  const [requestingDraftId, setRequestingDraftId] = useState<number | null>(null);
  const [draftRequestErrorId, setDraftRequestErrorId] = useState<number | null>(null);
  const [redraftTarget, setRedraftTarget] = useState<{ id: number; message: string } | null>(null);
  const [editArea, setEditArea] = useState('');
  const [editService, setEditService] = useState('');
  const [savingDrawer, setSavingDrawer] = useState(false);
  const [drawerSaveStatus, setDrawerSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    'idle',
  );
  const drawerSavedTimerRef = useRef<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<InitialLead | null>(null);
  const [deletingLead, setDeletingLead] = useState(false);

  // Inline first_message popover state
  const [inlineMsgLeadId, setInlineMsgLeadId] = useState<number | null>(null);
  const [inlineMsgDraft, setInlineMsgDraft] = useState('');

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
    'initial_leads',
    COLUMN_OPTIONS.map((c) => c.id),
    {
      job_context: false,
      post_text: false,
    },
  );

  useEffect(() => {
    if (searchParams.get('action') === 'new') {
      setNewLeadOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 240);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (drawerLead) {
      setEditPhone(drawerLead.phone_number || '');
      setEditExtraPhones(drawerLead.extra_phones ?? []);
      setEditJobContext(drawerLead.job_context || '');
      setEditFirstMsg(drawerLead.first_message || '');
      setEditArea(drawerLead.area || '');
      setEditService(drawerLead.service || '');
      setDrawerSaveStatus('idle');
    }
  }, [drawerLead?.id]);

  useEffect(() => {
    return () => {
      if (drawerSavedTimerRef.current) window.clearTimeout(drawerSavedTimerRef.current);
    };
  }, []);

  const countsQuery = useQuery<Record<StatusFilter, number>>({
    queryKey: ['initial_leads_status_counts'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_initial_lead_status_counts');
      if (error) throw error;
      return data as Record<StatusFilter, number>;
    },
  });

  const dateBounds = leadDateBounds(dateFilter);
  const dateLabel = typeof dateFilter === 'object'
    ? `${dateFilter.start} – ${dateFilter.end}`
    : DATE_PRESETS.find(({ value }) => value === dateFilter)?.label;
  const hasFilters = statusFilter !== 'All' || dateFilter !== 'all' || Boolean(searchInput.trim());
  const needsExactCount = Boolean(debouncedSearch || dateBounds);
  const applyDateFilter = (filter: LeadDateFilter) => {
    setDateFilter(filter);
    setPage(1);
    setDateFilterOpen(false);
  };

  const leadsQuery = useQuery<{ rows: InitialLead[]; total: number | null }>({
    queryKey: ['initial_leads_list', statusFilter, debouncedSearch, page, sorting, dateBounds],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let query = supabase
        .from('initial_leads')
        .select('*, raw_posts(post_images)', needsExactCount ? { count: 'exact' } : undefined);

      if (statusFilter !== 'All') {
        query = query.eq('lead_status', statusFilter);
      }

      if (dateBounds) {
        query = query.gte('created_at', dateBounds.start).lt('created_at', dateBounds.end);
      }

      if (debouncedSearch) {
        const escaped = debouncedSearch.replace(/[,()]/g, '');
        query = query.or(
          `cust_name.ilike.%${escaped}%,phone_number.ilike.%${escaped}%,area.ilike.%${escaped}%,service.ilike.%${escaped}%,job_context.ilike.%${escaped}%,post_text.ilike.%${escaped}%,first_message.ilike.%${escaped}%`,
        );
      }

      const sortCol = sorting[0]?.id || 'created_at';
      const sortAsc = sorting[0] ? !sorting[0].desc : false;
      query = query.order(sortCol, { ascending: sortAsc }).order('id', { ascending: sortAsc });

      const from = (page - 1) * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;
      query = query.range(from, to);

      const { data, count, error } = await query;
      if (error) throw error;
      return {
        rows: (data ?? []) as InitialLead[],
        total: needsExactCount ? (count ?? 0) : null,
      };
    },
  });

  const openIdParam = searchParams.get('openId');
  useEffect(() => {
    if (!openIdParam) return;
    const idNum = Number(openIdParam);
    if (!Number.isInteger(idNum)) return;
    const existing = leadsQuery.data?.rows.find((r) => r.id === idNum);
    if (existing) {
      setDrawerLead(existing);
      setActiveRowId(existing.id);
      return;
    }
    supabase
      .from('initial_leads')
      .select('*, raw_posts(post_images)')
      .eq('id', idNum)
      .maybeSingle()
      .then(({ data }) => {
        if (data) {
          setDrawerLead(data as InitialLead);
          setActiveRowId(data.id);
        }
      });
  }, [openIdParam, leadsQuery.data?.rows]);

  const historyQuery = useQuery<LeadStatusHistory[]>({
    queryKey: ['lead_status_history', drawerLead?.id],
    enabled: Boolean(drawerLead?.id),
    queryFn: async () => {
      if (!drawerLead) return [];
      const { data, error } = await supabase
        .from('lead_status_history')
        .select('*')
        .eq('lead_id', drawerLead.id)
        .order('changed_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as LeadStatusHistory[];
    },
  });

  useEffect(() => {
    const channel = supabase
      .channel('initial-leads-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'initial_leads' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['initial_leads_status_counts'] });
          void queryClient.invalidateQueries({ queryKey: ['initial_leads_list'] });
          void queryClient.invalidateQueries({ queryKey: ['lead_first_message'] });
          void queryClient.invalidateQueries({ queryKey: ['lead_first_message_progress'] });
          void queryClient.invalidateQueries({ queryKey: ['lead_status_history'] });
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [queryClient]);

  const drawerLeadId = drawerLead?.id;
  const firstMessageQuery = useQuery({
    queryKey: ['lead_first_message', drawerLeadId],
    enabled: drawerLeadId !== undefined,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('initial_leads')
        .select('first_message').eq('id', drawerLeadId).abortSignal(signal).single();
      if (error) throw error;
      return data.first_message as string;
    },
  });
  const draftProgressQuery = useQuery<DraftProgress>({
    queryKey: ['lead_first_message_progress', drawerLeadId],
    enabled: drawerLeadId !== undefined,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('get_lead_first_message_progress', {
        p_lead_id: drawerLeadId,
      }).abortSignal(signal);
      if (error) throw error;
      return data as DraftProgress;
    },
    refetchInterval: (query) =>
      ACTIVE_DRAFT_STATES.includes(query.state.data ?? 'idle') ? 3000 : false,
  });
  const draftProgress = draftProgressQuery.data ?? 'idle';
  const requestingDraft = requestingDraftId === drawerLeadId;
  const draftInProgress = requestingDraft || ACTIVE_DRAFT_STATES.includes(draftProgress);
  const draftStatusText = requestingDraft ? 'Queueing draft…'
    : draftProgress === 'queued' ? 'Draft queued. Waiting for the AI worker.'
    : draftProgress === 'drafting' ? 'AI is writing the first message…'
    : draftProgress === 'retrying' ? 'Draft interrupted. Retrying automatically…'
    : draftRequestErrorId === drawerLeadId ? 'Could not queue the draft. Try again.'
    : draftProgress === 'failed' ? 'Draft failed. You can try again.'
    : draftProgressQuery.isError ? 'Draft status is temporarily unavailable.'
    : draftProgress === 'ready' ? 'First message is ready.'
    : '';

  useEffect(() => {
    if (draftProgress !== 'ready' || drawerLeadId === undefined) return;
    void queryClient.invalidateQueries({ queryKey: ['lead_first_message', drawerLeadId] });
    void queryClient.invalidateQueries({ queryKey: ['initial_leads_list'] });
  }, [draftProgress, drawerLeadId, queryClient]);

  useEffect(() => {
    const incoming = firstMessageQuery.data;
    if (!drawerLead || incoming === undefined || incoming === drawerLead.first_message) return;
    const previous = drawerLead.first_message;
    setEditFirstMsg((current) => current === previous ? incoming : current);
    setDrawerLead((current) => current?.id === drawerLead.id ? { ...current, first_message: incoming } : current);
  }, [drawerLeadId, firstMessageQuery.data]);

  const requestFirstMessage = async (target?: { id: number; message: string }) => {
    const leadId = target?.id ?? drawerLeadId;
    if (!leadId || requestingDraft) return;
    setRedraftTarget(null);
    setDraftRequestErrorId(null);
    setRequestingDraftId(leadId);
    try {
      const { data, error } = await supabase.rpc('request_lead_first_message', {
        p_lead_id: leadId,
        p_replace_message: target?.message ?? null,
      });
      if (error) throw error;
      if (data) queryClient.setQueryData(['lead_first_message_progress', leadId], 'queued');
      else if (target) toast('The first message changed. Review it before redrafting.', 'error');
      void queryClient.invalidateQueries({ queryKey: ['lead_first_message_progress', leadId] });
      void queryClient.invalidateQueries({ queryKey: ['lead_first_message', leadId] });
    } catch {
      setDraftRequestErrorId(leadId);
    } finally {
      setRequestingDraftId((current) => current === leadId ? null : current);
    }
  };

  const latestRowsRef = useRef<InitialLead[]>([]);

  useEffect(() => {
    const rows = leadsQuery.data?.rows;
    if (!rows) return;
    latestRowsRef.current = rows;
    window.postMessage(
      {
        source: 'reeses-app',
        type: 'LEADS_SYNC',
        leads: rows.map((r) => ({
          id: r.id,
          custName: r.cust_name,
          rawPhone: r.phone_number,
          phoneActive: r.phone_active,
          phoneConfidence: r.phone_confidence,
          currentStatus: r.lead_status,
        })),
      },
      window.location.origin,
    );
  }, [leadsQuery.data?.rows]);

  useEffect(() => {
    const onWindowMessage = async (evt: MessageEvent) => {
      if (evt.source !== window || evt.origin !== window.location.origin) return;
      const msg = evt.data as {
        source?: string;
        type?: string;
        requestId?: string;
        leadId?: number;
        phoneActive?: boolean;
        phoneConfidence?: string;
      } | null;

      if (!msg || msg.source !== 'muffin-ext') {
        return;
      }

      if (msg.type === 'GET_LEADS') {
        const rows = latestRowsRef.current;
        window.postMessage(
          {
            source: 'reeses-app',
            type: 'GET_LEADS_RESULT',
            requestId: msg.requestId,
            leads: rows.map((r) => ({
              id: r.id,
              custName: r.cust_name,
              rawPhone: r.phone_number,
              phoneActive: r.phone_active,
              phoneConfidence: r.phone_confidence,
              currentStatus: r.lead_status,
            })),
          },
          window.location.origin,
        );
        return;
      }

      if (msg.type !== 'SET_PHONE_VALIDATION') {
        return;
      }

      if (!Number.isInteger(msg.leadId) || typeof msg.phoneActive !== 'boolean') {
        window.postMessage(
          {
            source: 'reeses-app',
            type: 'SET_PHONE_VALIDATION_RESULT',
            requestId: msg.requestId,
            ok: false,
            error: 'Invalid leadId or phoneActive payload.',
          },
          window.location.origin,
        );
        return;
      }

      const leadId = msg.leadId as number;
      const phoneActive = msg.phoneActive;
      const phoneConfidence = String(msg.phoneConfidence ?? '').trim();
      const phoneCheckedAt = new Date().toISOString();

      queryClient.setQueriesData<{ rows: InitialLead[]; total: number | null }>(
        { queryKey: ['initial_leads_list'] },
        (old) =>
          old
            ? {
                ...old,
                rows: old.rows.map((r) =>
                  r.id === leadId
                    ? {
                        ...r,
                        phone_active: phoneActive,
                        phone_confidence: phoneConfidence,
                        phone_checked_at: phoneCheckedAt,
                      }
                    : r,
                ),
              }
            : old,
      );

      setDrawerLead((prev) =>
        prev && prev.id === leadId
          ? {
              ...prev,
              phone_active: phoneActive,
              phone_confidence: phoneConfidence,
              phone_checked_at: phoneCheckedAt,
            }
          : prev,
      );

      const { error } = await supabase
        .from('initial_leads')
        .update({
          phone_active: phoneActive,
          phone_confidence: phoneConfidence,
          phone_checked_at: phoneCheckedAt,
        })
        .eq('id', leadId);

      if (error) {
        void queryClient.invalidateQueries({ queryKey: ['initial_leads_list'] });
      }

      window.postMessage(
        {
          source: 'reeses-app',
          type: 'SET_PHONE_VALIDATION_RESULT',
          requestId: msg.requestId,
          ok: !error,
          error: error ? error.message : null,
        },
        window.location.origin,
      );
    };

    window.addEventListener('message', onWindowMessage);
    return () => {
      window.removeEventListener('message', onWindowMessage);
    };
  }, [queryClient]);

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

  // Optimistic inline status update
  const handleStatusChange = useCallback(
    async (lead: InitialLead, nextStatus: LeadStatus) => {
      if (lead.lead_status === nextStatus) return;

      const prevCounts = queryClient.getQueryData<Record<StatusFilter, number>>([
        'initial_leads_status_counts',
      ]);
      const prevLists = queryClient.getQueriesData<{ rows: InitialLead[]; total: number }>({
        queryKey: ['initial_leads_list'],
      });

      // Optimistic counts update
      if (prevCounts) {
        queryClient.setQueryData<Record<StatusFilter, number>>(['initial_leads_status_counts'], {
          ...prevCounts,
          [lead.lead_status]: Math.max(0, (prevCounts[lead.lead_status] ?? 1) - 1),
          [nextStatus]: (prevCounts[nextStatus] ?? 0) + 1,
        });
      }

      // Optimistic list update
      queryClient.setQueriesData<{ rows: InitialLead[]; total: number }>(
        { queryKey: ['initial_leads_list'] },
        (old) => {
          if (!old) return old;
          const updated = old.rows
            .map((r) => (r.id === lead.id ? { ...r, lead_status: nextStatus } : r))
            .filter((r) => statusFilter === 'All' || r.lead_status === statusFilter);
          return { ...old, rows: updated };
        },
      );

      if (drawerLead?.id === lead.id) {
        setDrawerLead({ ...drawerLead, lead_status: nextStatus });
      }

      const { error } = await supabase
        .from('initial_leads')
        .update({ lead_status: nextStatus })
        .eq('id', lead.id);

      if (error) {
        if (prevCounts) queryClient.setQueryData(['initial_leads_status_counts'], prevCounts);
        prevLists.forEach(([key, val]) => queryClient.setQueryData(key, val));
        toast(error.message, 'error');
        return;
      }

      toast(`Status updated to ${nextStatus}`);
      void queryClient.invalidateQueries({ queryKey: ['initial_leads_status_counts'] });
      void queryClient.invalidateQueries({ queryKey: ['initial_leads_list'] });
      void queryClient.invalidateQueries({ queryKey: ['lead_status_history', lead.id] });
    },
    [drawerLead, queryClient, statusFilter, toast],
  );

  const handleSaveFirstMessage = useCallback(
    async (lead: InitialLead, nextMessage: string) => {
      const trimmed = nextMessage.trim();
      queryClient.setQueriesData<{ rows: InitialLead[]; total: number }>(
        { queryKey: ['initial_leads_list'] },
        (old) =>
          old
            ? {
                ...old,
                rows: old.rows.map((r) =>
                  r.id === lead.id ? { ...r, first_message: trimmed } : r,
                ),
              }
            : old,
      );
      if (drawerLead?.id === lead.id) {
        setDrawerLead({ ...drawerLead, first_message: trimmed });
      }

      const { error } = await supabase
        .from('initial_leads')
        .update({ first_message: trimmed })
        .eq('id', lead.id);

      if (error) {
        toast(error.message, 'error');
        void queryClient.invalidateQueries({ queryKey: ['initial_leads_list'] });
        return;
      }

      setInlineMsgLeadId(null);
      queryClient.setQueryData(['lead_first_message', lead.id], trimmed);
      toast('First message saved');
    },
    [drawerLead, queryClient, toast],
  );

  const handleSaveDrawerFields = useCallback(
    async (opts?: {
      silent?: boolean;
      overrideExtraPhones?: string[];
      overrideService?: string;
    }) => {
      if (!drawerLead) return;
      const silent = Boolean(opts?.silent);
      const nextPhone = editPhone.trim();
      const rawExtras = opts?.overrideExtraPhones ?? editExtraPhones;
      const cleanExtra = rawExtras.map((p) => p.trim()).filter(Boolean);
      const nextArea = editArea.trim();
      const nextService = (opts?.overrideService ?? editService).trim();
      const nextJobContext = editJobContext.trim();
      const nextFirstMsg = editFirstMsg.trim();
      const firstMsgChanged = nextFirstMsg !== (drawerLead.first_message || '').trim();

      const prevExtras = (drawerLead.extra_phones ?? []).map((p) => p.trim()).filter(Boolean);
      const isDirty =
        nextPhone !== (drawerLead.phone_number || '').trim() ||
        JSON.stringify(cleanExtra) !== JSON.stringify(prevExtras) ||
        nextArea !== (drawerLead.area || '').trim() ||
        nextService !== (drawerLead.service || '').trim() ||
        nextJobContext !== (drawerLead.job_context || '').trim() ||
        firstMsgChanged;

      if (!isDirty) return;

      if (!nextPhone) {
        setDrawerSaveStatus('error');
        if (!silent) toast('Primary phone number is required', 'error');
        return;
      }

      const phoneChanged = nextPhone !== (drawerLead.phone_number || '').trim();
      setSavingDrawer(true);
      setDrawerSaveStatus('saving');
      const { data, error } = await supabase
        .from('initial_leads')
        .update({
          phone_number: nextPhone,
          extra_phones: cleanExtra,
          ...(phoneChanged
            ? { phone_active: null, phone_confidence: '', phone_checked_at: null }
            : {}),
          area: nextArea,
          service: nextService,
          job_context: nextJobContext,
          ...(firstMsgChanged ? { first_message: nextFirstMsg } : {}),
        })
        .eq('id', drawerLead.id)
        .select('first_message')
        .single();
      setSavingDrawer(false);

      if (error) {
        setDrawerSaveStatus('error');
        toast(error.message, 'error');
        return;
      }

      const updatedLead: InitialLead = {
        ...drawerLead,
        phone_number: nextPhone,
        extra_phones: cleanExtra,
        ...(phoneChanged
          ? { phone_active: null, phone_confidence: '', phone_checked_at: null }
          : {}),
        area: nextArea,
        service: nextService,
        job_context: nextJobContext,
        first_message: data.first_message,
      };
      if (!firstMsgChanged && data.first_message !== drawerLead.first_message) {
        setEditFirstMsg((current) => current === drawerLead.first_message ? data.first_message : current);
      }
      setDrawerLead((current) => current?.id === updatedLead.id ? updatedLead : current);
      queryClient.setQueryData(['lead_first_message', updatedLead.id], data.first_message);
      if (opts?.overrideExtraPhones) {
        setEditExtraPhones(cleanExtra);
      }
      setDrawerSaveStatus('saved');
      if (drawerSavedTimerRef.current) window.clearTimeout(drawerSavedTimerRef.current);
      drawerSavedTimerRef.current = window.setTimeout(() => {
        setDrawerSaveStatus((cur) => (cur === 'saved' ? 'idle' : cur));
      }, 2200);
      if (!silent) toast('Lead updated');
      void queryClient.invalidateQueries({ queryKey: ['initial_leads_list'] });
    },
    [
      drawerLead,
      editArea,
      editExtraPhones,
      editFirstMsg,
      editJobContext,
      editPhone,
      editService,
      queryClient,
      toast,
    ],
  );

  const handleConfirmDeleteLead = async () => {
    if (!deleteTarget) return;
    setDeletingLead(true);
    const { error } = await supabase.from('initial_leads').delete().eq('id', deleteTarget.id);
    setDeletingLead(false);
    if (error) {
      toast(error.message, 'error');
      return;
    }
    if (drawerLead?.id === deleteTarget.id) setDrawerLead(null);
    setDeleteTarget(null);
    toast('Lead deleted');
    void queryClient.invalidateQueries({ queryKey: ['initial_leads_status_counts'] });
    void queryClient.invalidateQueries({ queryKey: ['initial_leads_list'] });
  };

  const columns = useMemo<ColumnDef<InitialLead, unknown>[]>(
    () => [
      {
        id: 'cust_name',
        accessorKey: 'cust_name',
        header: 'Cust Name',
        size: 165,
        cell: ({ row }) => (
          <span className="font-medium text-[var(--text)] block truncate">
            {row.original.cust_name}
          </span>
        ),
      },
      {
        id: 'phone_number',
        accessorKey: 'phone_number',
        header: 'Phone Number',
        size: 165,
        cell: ({ row }) => {
          const extras = row.original.extra_phones ?? [];
          return (
            <div
              className="flex items-center justify-between gap-1 min-w-0"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-mono-tabular text-[12px] text-[var(--text)] truncate">
                  {row.original.phone_number}
                </span>
                {extras.length > 0 && (
                  <span
                    title={extras.join(', ')}
                    className="font-mono-tabular text-[11px] text-[var(--muted)] shrink-0"
                  >
                    +{extras.length}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                <QuickChatButton phone={row.original.phone_number} name={row.original.cust_name} />
                <button
                  type="button"
                  aria-label="Copy phone number"
                  onClick={() => void copyText(row.original.phone_number, 'Phone number')}
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-ui shrink-0"
                >
                  <Copy size={13} strokeWidth={1.5} />
                </button>
              </div>
            </div>
          );
        },
      },
      {
        id: 'phone_active',
        accessorKey: 'phone_active',
        header: 'Phone Status',
        size: 145,
        cell: ({ row }) => {
          const active = row.original.phone_active;
          const conf = row.original.phone_confidence;
          if (active === null || active === undefined) {
            return <span className="text-[12px] text-[var(--muted)]">—</span>;
          }
          return (
            <span
              className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] text-[var(--text)]"
              title={
                row.original.phone_checked_at
                  ? `Checked ${formatDateTime(row.original.phone_checked_at)}`
                  : undefined
              }
            >
              <span
                aria-hidden="true"
                className="inline-block h-[6px] w-[6px] shrink-0 rounded-full"
                style={{
                  backgroundColor: active ? 'var(--status-olive)' : 'var(--status-brick)',
                }}
              />
              <span>{active ? 'Active' : 'Inactive'}</span>
              {conf && (
                <span className="text-[11px] text-[var(--muted)]">· {conf}</span>
              )}
            </span>
          );
        },
      },
      {
        id: 'area',
        accessorKey: 'area',
        header: 'Area',
        size: 150,
        cell: ({ row }) => <TruncatedCell text={row.original.area} />,
      },
      {
        id: 'service',
        accessorKey: 'service',
        header: 'Service',
        size: 155,
        cell: ({ row }) => <TruncatedCell text={row.original.service} />,
      },
      {
        id: 'lead_status',
        accessorKey: 'lead_status',
        header: 'Lead Status',
        size: 170,
        cell: ({ row }) => (
          <div onClick={(e) => e.stopPropagation()}>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  aria-label={`Change status for ${row.original.cust_name}`}
                  className="inline-flex items-center justify-between gap-1.5 rounded-md px-1.5 py-0.5 -ml-1.5 hover:bg-[var(--surface-hover)] cursor-pointer max-w-full transition-ui"
                >
                  <StatusDot status={row.original.lead_status} />
                  <ChevronDown size={12} strokeWidth={1.75} className="text-[var(--muted)] shrink-0" />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="start"
                  sideOffset={6}
                  className="z-50 min-w-[190px] rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-1.5 text-[12.5px]"
                  style={{ boxShadow: 'var(--shadow-float)' }}
                >
                  {LEAD_STATUSES.map((st) => (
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
        id: 'post_images',
        header: 'Pictures',
        size: 95,
        enableSorting: false,
        cell: ({ row }) => {
          const count = row.original.raw_posts?.post_images?.length ?? 0;
          if (count === 0) {
            return <span className="font-mono-tabular text-[12px] text-[var(--muted)]">—</span>;
          }
          return (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActiveRowId(row.original.id);
                setDrawerLead(row.original);
              }}
              className="font-mono-tabular text-[12px] text-[var(--accent)] hover:underline cursor-pointer"
            >
              {count} {count === 1 ? 'photo' : 'photos'}
            </button>
          );
        },
      },
      {
        id: 'first_message',
        accessorKey: 'first_message',
        header: 'First Message',
        size: 360,
        enableSorting: false,
        cell: ({ row }) => (
          <div
            className="flex items-center justify-between gap-1.5 min-w-0"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0 flex-1">
              <TruncatedCell text={row.original.first_message} />
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              <Popover.Root
                open={inlineMsgLeadId === row.original.id}
                onOpenChange={(open) => {
                  if (open) {
                    setInlineMsgLeadId(row.original.id);
                    setInlineMsgDraft(row.original.first_message || '');
                  } else {
                    setInlineMsgLeadId(null);
                  }
                }}
              >
                <Popover.Trigger asChild>
                  <button
                    type="button"
                    aria-label="Edit first message"
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-ui"
                  >
                    <Pencil size={13} strokeWidth={1.5} />
                  </button>
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content
                    align="end"
                    sideOffset={6}
                    className="z-50 w-80 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3.5 space-y-2.5"
                    style={{ boxShadow: 'var(--shadow-float)' }}
                  >
                    <div className="text-[12px] font-semibold text-[var(--text)]">
                      Edit First Message
                    </div>
                    <Textarea
                      rows={4}
                      autoFocus
                      value={inlineMsgDraft}
                      onChange={(e) => setInlineMsgDraft(e.target.value)}
                    />
                    <div className="flex justify-end gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setInlineMsgLeadId(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => void handleSaveFirstMessage(row.original, inlineMsgDraft)}
                      >
                        Save
                      </Button>
                    </div>
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>

              {row.original.first_message && (
                <button
                  type="button"
                  aria-label="Copy first message"
                  onClick={() => void copyText(row.original.first_message, 'First message')}
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-ui"
                >
                  <Copy size={13} strokeWidth={1.5} />
                </button>
              )}
            </div>
          </div>
        ),
      },
      {
        id: 'job_context',
        accessorKey: 'job_context',
        header: 'Job Context',
        size: 200,
        cell: ({ row }) => <TruncatedCell text={row.original.job_context} />,
      },
      {
        id: 'post_text',
        accessorKey: 'post_text',
        header: 'Post Text',
        size: 240,
        cell: ({ row }) => <TruncatedCell text={row.original.post_text} />,
      },
    ],
    [copyText, handleSaveFirstMessage, handleStatusChange, inlineMsgLeadId, inlineMsgDraft],
  );

  const counts = countsQuery.data;
  const rows = leadsQuery.data?.rows ?? [];
  const totalRows = needsExactCount
    ? (leadsQuery.data?.total ?? 0)
    : (counts?.[statusFilter] ?? leadsQuery.data?.total ?? rows.length);

  return (
    <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
      {/* Page Header */}
      <div className="shrink-0 px-4 md:px-6 pt-5 pb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-[19px] font-semibold tracking-[-0.02em] text-[var(--text)]">
            Initial Leads
          </h1>
          <span className="font-mono-tabular text-[12px] text-[var(--muted)]">
            {counts
              ? `${(counts.All ?? 0).toLocaleString()} leads · ${(counts['New to Contact'] ?? 0).toLocaleString()} new to contact · ${(counts.Interested ?? 0).toLocaleString()} interested`
              : 'Loading counts...'}
          </span>
        </div>

        <Button size="sm" variant="primary" onClick={() => setNewLeadOpen(true)}>
          <Plus size={14} strokeWidth={1.75} />
          <span>Add Lead</span>
        </Button>
      </div>

      {/* Status Filter Row */}
      <div className="shrink-0 px-4 md:px-6 border-b border-[var(--hairline)] overflow-x-auto no-scrollbar">
        <div role="tablist" aria-label="Lead status filters" className="flex items-center gap-5 min-w-max">
          {STATUS_TABS.map((tab) => {
            const isActive = statusFilter === tab;
            const count = counts?.[tab];
            return (
              <button
                key={tab}
                role="tab"
                type="button"
                aria-selected={isActive}
                onClick={() => {
                  setStatusFilter(tab);
                  setPage(1);
                }}
                className={`relative flex items-center gap-1.5 py-2.5 max-md:min-h-[44px] text-[13px] whitespace-nowrap cursor-pointer transition-ui ${
                  isActive
                    ? 'font-semibold text-[var(--accent)]'
                    : 'font-medium text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                <span>{tab}</span>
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

      {/* Toolbar */}
      <div className="shrink-0 px-4 md:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-[var(--bg)]">
        <div className="relative w-full sm:w-72">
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
            placeholder="Search name, phone, area, service (/)"
            aria-label="Search initial leads"
            className="h-8 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--surface)] pl-8 pr-2.5 text-[13px] text-[var(--text)] placeholder:text-[var(--muted)] transition-ui hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1.5">
          <Popover.Root open={dateFilterOpen} onOpenChange={(open) => {
            if (open) {
              setRangeStart(typeof dateFilter === 'object' ? dateFilter.start : '');
              setRangeEnd(typeof dateFilter === 'object' ? dateFilter.end : '');
            }
            setDateFilterOpen(open);
          }}>
            <Popover.Trigger asChild>
              <Button type="button" size="sm" aria-label={`Lead creation date filter, ${dateLabel}`}>
                <CalendarDays size={14} className="text-[var(--muted)]" />
                <span>{dateLabel}</span>
              </Button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                align="start"
                sideOffset={6}
                className="z-50 w-[min(300px,calc(100vw-24px))] space-y-3 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3"
                style={{ boxShadow: 'var(--shadow-float)' }}
              >
                <div className="flex flex-wrap gap-1.5">
                  {DATE_PRESETS.map(({ value, label }) => (
                    <Button key={value} type="button" size="sm" aria-pressed={dateFilter === value}
                      variant={dateFilter === value ? 'primary' : 'secondary'}
                      onClick={() => applyDateFilter(value)}>
                      {label}
                    </Button>
                  ))}
                </div>
                <form className="space-y-2" onSubmit={(event) => {
                  event.preventDefault();
                  if (rangeStart && rangeEnd && rangeStart <= rangeEnd) {
                    applyDateFilter({ start: rangeStart, end: rangeEnd });
                  }
                }}>
                  <p className="text-[12.5px] font-semibold">Custom date range</p>
                  <label className="block text-[12px] text-[var(--muted)]">
                    Start date
                    <Input type="date" required value={rangeStart} max={rangeEnd || undefined}
                      onChange={(event) => setRangeStart(event.target.value)} />
                  </label>
                  <label className="block text-[12px] text-[var(--muted)]">
                    End date
                    <Input type="date" required value={rangeEnd} min={rangeStart || undefined}
                      onChange={(event) => setRangeEnd(event.target.value)} />
                  </label>
                  <Button type="submit" size="sm" variant="primary">Apply range</Button>
                </form>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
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
      </div>

      {/* Data Grid */}
      <DataGrid
        data={rows}
        columns={columns}
        density={density}
        sorting={sorting}
        onSortingChange={(updater) => {
          setSorting(updater);
          setPage(1);
        }}
        columnVisibility={columnVisibility}
        onColumnVisibilityChange={setColumnVisibility}
        columnOrder={columnOrder}
        onColumnOrderChange={setColumnOrder}
        columnSizing={columnSizing}
        onColumnSizingChange={setColumnSizing}
        activeRowId={activeRowId}
        onActiveRowChange={(r) => setActiveRowId(r?.id ?? null)}
        onOpenRow={(r) => {
          setActiveRowId(r.id);
          setDrawerLead(r);
        }}
        onFocusSearch={() => searchInputRef.current?.focus()}
        loading={leadsQuery.isLoading}
        error={leadsQuery.isError ? (leadsQuery.error as Error).message : null}
        onRetry={() => void leadsQuery.refetch()}
        emptyMessage="No initial leads match the current filters."
        emptyActionLabel={
          hasFilters ? 'Reset search & filters' : undefined
        }
        onEmptyAction={
          hasFilters
            ? () => {
                setStatusFilter('All');
                setDateFilter('all');
                setSearchInput('');
                setDebouncedSearch('');
                setPage(1);
              }
            : undefined
        }
        renderMobileRow={(lead) => (
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-[13px] text-[var(--text)] truncate">
                {lead.cust_name}
              </span>
              <StatusDot status={lead.lead_status} />
            </div>
            <div className="mt-1 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12px] text-[var(--muted)] min-w-0 truncate">
                <span className="font-mono-tabular shrink-0">
                  {lead.phone_number}
                  {(lead.extra_phones?.length ?? 0) > 0 ? ` +${lead.extra_phones.length}` : ''}
                </span>
                {lead.phone_active !== null && lead.phone_active !== undefined && (
                  <span className="inline-flex items-center gap-1 shrink-0">
                    <span
                      aria-hidden="true"
                      className="inline-block h-[5px] w-[5px] rounded-full"
                      style={{
                        backgroundColor: lead.phone_active
                          ? 'var(--status-olive)'
                          : 'var(--status-brick)',
                      }}
                    />
                    <span>
                      {lead.phone_active ? 'Active' : 'Inactive'}
                      {lead.phone_confidence ? ` (${lead.phone_confidence})` : ''}
                    </span>
                  </span>
                )}
                {lead.area && <span className="truncate">· {lead.area}</span>}
                {lead.service && <span className="truncate">· {lead.service}</span>}
                {(lead.raw_posts?.post_images?.length ?? 0) > 0 && (
                  <span className="font-mono-tabular shrink-0 text-[var(--accent)]">
                    · {lead.raw_posts!.post_images.length}{' '}
                    {lead.raw_posts!.post_images.length === 1 ? 'photo' : 'photos'}
                  </span>
                )}
              </div>
              {lead.phone_number && (
                <div className="shrink-0 -mr-1" onClick={(e) => e.stopPropagation()}>
                  <QuickChatButton phone={lead.phone_number} name={lead.cust_name} />
                </div>
              )}
            </div>
          </div>
        )}
      />

      <PaginationBar
        page={page}
        pageSize={PAGE_SIZE}
        totalCount={totalRows}
        onPageChange={(nextPage) => setPage(nextPage)}
      />

      {/* Detail Drawer */}
      <DetailDrawer
        open={Boolean(drawerLead)}
        onClose={() => {
          void handleSaveDrawerFields({ silent: true });
          setDrawerLead(null);
          if (searchParams.has('openId')) {
            const next = new URLSearchParams(searchParams);
            next.delete('openId');
            setSearchParams(next, { replace: true });
          }
        }}
        title={drawerLead?.cust_name || 'Lead Details'}
        subtitle={
          drawerLead ? `${drawerLead.phone_number} · Created ${formatDateTime(drawerLead.created_at)}` : undefined
        }
        headerActions={
          drawerLead &&
          isAdmin && (
            <Button
              size="sm"
              variant="danger"
              onClick={() => setDeleteTarget(drawerLead)}
              aria-label="Delete lead"
            >
              <Trash2 size={13} strokeWidth={1.5} />
            </Button>
          )
        }
      >
        {drawerLead && (
          <>
            <div className="space-y-3 pb-3 border-b border-[var(--hairline)]">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] text-[var(--muted)]">Phone Number</div>
                  <div className="mt-0.5 flex items-center gap-2 font-mono-tabular text-[13px]">
                    <span>{drawerLead.phone_number}</span>
                    <button
                      type="button"
                      aria-label="Copy phone"
                      onClick={() => void copyText(drawerLead.phone_number, 'Phone number')}
                      className="p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Copy size={13} strokeWidth={1.5} />
                    </button>
                    <QuickChatButton phone={drawerLead.phone_number} name={drawerLead.cust_name} />
                    {(drawerLead.extra_phones ?? []).map((extra, i) => (
                      <QuickChatButton
                        key={`${extra}-${i}`}
                        phone={extra}
                        name={`${drawerLead.cust_name} (extra ${i + 1})`}
                        showTime={false}
                      />
                    ))}
                  </div>
                  <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-[var(--muted)]">
                    <span>Phone Check:</span>
                    {drawerLead.phone_active === null || drawerLead.phone_active === undefined ? (
                      <span>Not checked yet</span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-[var(--text)]">
                        <span
                          aria-hidden="true"
                          className="inline-block h-[6px] w-[6px] rounded-full"
                          style={{
                            backgroundColor: drawerLead.phone_active
                              ? 'var(--status-olive)'
                              : 'var(--status-brick)',
                          }}
                        />
                        <span>
                          {drawerLead.phone_active ? 'Active' : 'Inactive'}
                          {drawerLead.phone_confidence
                            ? ` · Confidence: ${drawerLead.phone_confidence}`
                            : ''}
                        </span>
                        {drawerLead.phone_checked_at && (
                          <span className="text-[var(--muted)]">
                            ({formatDateTime(drawerLead.phone_checked_at)})
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                </div>

                <div className="min-w-[175px]">
                  <label className="mb-1 block text-[11.5px] font-medium text-[var(--muted)]">Lead Status</label>
                  <select
                    value={drawerLead.lead_status}
                    onChange={(e) =>
                      void handleStatusChange(drawerLead, e.target.value as LeadStatus)
                    }
                    className="h-9 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-[13px] text-[var(--text)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
                  >
                    {LEAD_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {drawerLead.raw_post_id && (
                <div>
                  <button
                    type="button"
                    onClick={() => navigate(`/raw-posts?openId=${drawerLead.raw_post_id}`)}
                    className="inline-flex items-center gap-1.5 text-[12px] text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    <span>View source Raw Post #{drawerLead.raw_post_id}</span>
                    <ExternalLink size={12} strokeWidth={1.5} />
                  </button>
                </div>
              )}
            </div>

            {/* Editable Fields */}
            <div className="space-y-3 pb-3 border-b border-[var(--hairline)]">
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label className="text-[11px] text-[var(--muted)]">Phone Number</label>
                  <button
                    type="button"
                    onClick={() => setEditExtraPhones((prev) => [...prev, ''])}
                    className="inline-flex items-center gap-1 text-[11.5px] text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    <Plus size={12} strokeWidth={1.5} />
                    <span>Add extra phone</span>
                  </button>
                </div>
                <Input
                  type="tel"
                  inputMode="tel"
                  value={editPhone}
                  onChange={(e) => {
                    setEditPhone(formatUsPhoneInput(e.target.value));
                    if (drawerSaveStatus === 'error') setDrawerSaveStatus('idle');
                  }}
                  onBlur={() => void handleSaveDrawerFields({ silent: true })}
                  placeholder="(512) 555-0142"
                  className="font-mono-tabular"
                />
                {editExtraPhones.length > 0 && (
                  <div className="mt-2 space-y-2">
                    {editExtraPhones.map((extra, idx) => (
                      <div key={idx} className="flex items-center gap-1.5">
                        <Input
                          type="tel"
                          inputMode="tel"
                          value={extra}
                          onChange={(e) => {
                            const formatted = formatUsPhoneInput(e.target.value);
                            setEditExtraPhones((prev) =>
                              prev.map((item, i) => (i === idx ? formatted : item)),
                            );
                          }}
                          onBlur={() => void handleSaveDrawerFields({ silent: true })}
                          placeholder="(512) 555-0199"
                          aria-label={`Extra phone number ${idx + 1}`}
                          className="font-mono-tabular"
                        />
                        {extra.trim() && (
                          <button
                            type="button"
                            aria-label={`Copy extra phone ${idx + 1}`}
                            onClick={() => void copyText(extra, 'Extra phone')}
                            className="inline-flex h-9 w-9 max-md:h-10 max-md:w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--hairline)] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-ui"
                          >
                            <Copy size={13} strokeWidth={1.75} />
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`Remove extra phone ${idx + 1}`}
                          onClick={() => {
                            const nextExtras = editExtraPhones.filter((_, i) => i !== idx);
                            setEditExtraPhones(nextExtras);
                            void handleSaveDrawerFields({
                              silent: true,
                              overrideExtraPhones: nextExtras,
                            });
                          }}
                          className="inline-flex h-9 w-9 max-md:h-10 max-md:w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--hairline)] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-ui"
                        >
                          <X size={13} strokeWidth={1.75} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11.5px] font-medium text-[var(--muted)]">Area</label>
                  <Input
                    value={editArea}
                    onChange={(e) => setEditArea(e.target.value)}
                    onBlur={() => void handleSaveDrawerFields({ silent: true })}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11.5px] font-medium text-[var(--muted)]">Service</label>
                  <ServiceCombobox
                    value={editService}
                    onChange={(next) => {
                      setEditService(next);
                      void handleSaveDrawerFields({ silent: true, overrideService: next });
                    }}
                  />
                </div>
              </div>

              {drawerLead.post_text && (
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="text-[11.5px] font-medium text-[var(--muted)]">Post Text</label>
                    <button
                      type="button"
                      onClick={() => void copyText(drawerLead.post_text, 'Post text')}
                      className="inline-flex items-center gap-1 text-[12px] text-[var(--muted)] hover:text-[var(--text)] cursor-pointer transition-ui"
                    >
                      <Copy size={12} strokeWidth={1.75} />
                      <span>Copy</span>
                    </button>
                  </div>
                  <div className="max-h-36 overflow-y-auto rounded-lg border border-[var(--hairline)] bg-[var(--surface-subtle)] p-3 text-[12.5px] leading-relaxed whitespace-pre-wrap text-[var(--text)]">
                    {drawerLead.post_text}
                  </div>
                </div>
              )}

              {(drawerLead.raw_posts?.post_images?.length ?? 0) > 0 && (
                <div className="border-t border-[var(--hairline)] pt-3">
                  <PostPicturesGallery
                    images={drawerLead.raw_posts?.post_images ?? []}
                    onCopyUrl={copyText}
                    showEmpty={false}
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-[11px] text-[var(--muted)]">Job Context</label>
                <Textarea
                  rows={3}
                  value={editJobContext}
                  onChange={(e) => setEditJobContext(e.target.value)}
                  onBlur={() => void handleSaveDrawerFields({ silent: true })}
                  placeholder="Notes on scope, timing, or customer details..."
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label htmlFor="lead-first-message" className="text-[11px] text-[var(--muted)]">First Message</label>
                  {editFirstMsg.trim() ? (
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        disabled={draftInProgress || savingDrawer || editFirstMsg.trim() !== drawerLead.first_message.trim()}
                        onClick={() => setRedraftTarget({ id: drawerLead.id, message: drawerLead.first_message })}
                      >
                        {draftProgress === 'failed' ? 'Retry draft' : 'Redraft with AI'}
                      </Button>
                      <button
                        type="button"
                        onClick={() => void copyText(editFirstMsg, 'First message')}
                        className="inline-flex items-center gap-1 text-[11.5px] text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
                      >
                        <Copy size={12} strokeWidth={1.5} />
                        <span>Copy</span>
                      </button>
                    </div>
                  ) : !drawerLead.first_message.trim() && (
                    <Button size="sm" disabled={draftInProgress} onClick={() => void requestFirstMessage()}>
                      {requestingDraft ? 'Queueing…'
                        : draftProgress === 'drafting' ? 'Drafting…'
                        : draftProgress === 'retrying' ? 'Retrying…'
                        : draftProgress === 'queued' ? 'Queued'
                        : draftProgress === 'failed' ? 'Retry draft' : 'Draft with AI'}
                    </Button>
                  )}
                </div>
                <Textarea
                  id="lead-first-message"
                  rows={4}
                  value={editFirstMsg}
                  onChange={(e) => setEditFirstMsg(e.target.value)}
                  onBlur={() => void handleSaveDrawerFields({ silent: true })}
                  placeholder="New leads get an AI draft here. Review before sending."
                />
                {draftStatusText && (
                  <p role="status" className="mt-1.5 flex items-center gap-1.5 text-[12px] text-[var(--muted)]">
                    {draftInProgress && <LoaderCircle aria-hidden="true" size={13} className="motion-safe:animate-spin" />}
                    {draftStatusText}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-tabular text-[11.5px] text-[var(--muted)]">
                  {drawerSaveStatus === 'saving' ? (
                    'Saving…'
                  ) : drawerSaveStatus === 'saved' ? (
                    <span className="text-[var(--status-olive)]">Saved</span>
                  ) : drawerSaveStatus === 'error' ? (
                    <span className="text-[var(--status-brick)]">Primary phone required</span>
                  ) : (
                    'Auto-saves on blur'
                  )}
                </span>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={savingDrawer}
                  onClick={() => void handleSaveDrawerFields()}
                >
                  {savingDrawer ? 'Saving...' : 'Save changes'}
                </Button>
              </div>
            </div>

            {/* Audit Trail */}
            <div className="space-y-2">
              <div className="text-[11px] font-medium text-[var(--muted)]">Status Audit Trail</div>
              {historyQuery.isLoading ? (
                <div className="text-[12px] text-[var(--muted)]">Loading history...</div>
              ) : (historyQuery.data ?? []).length === 0 ? (
                <div className="text-[12px] text-[var(--muted)]">No status changes recorded.</div>
              ) : (
                <ul className="space-y-2 text-[12px]">
                  {(historyQuery.data ?? []).map((entry) => (
                    <li
                      key={entry.id}
                      className="flex flex-col gap-0.5 border-b border-[var(--hairline)] pb-2 last:border-b-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[var(--text)]">
                          {entry.changed_by_name}
                        </span>
                        <span className="font-mono-tabular text-[11.5px] text-[var(--muted)]">
                          {formatDateTime(entry.changed_at)}
                        </span>
                      </div>
                      <div className="text-[var(--muted)]">
                        {entry.from_status ? (
                          <span>
                            {entry.from_status} → <strong className="text-[var(--text)]">{entry.to_status}</strong>
                          </span>
                        ) : (
                          <span>
                            Created as <strong className="text-[var(--text)]">{entry.to_status}</strong>
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </DetailDrawer>

      <NewLeadDialog
        open={newLeadOpen}
        onOpenChange={setNewLeadOpen}
        onCreated={() => {
          void queryClient.invalidateQueries({ queryKey: ['initial_leads_status_counts'] });
          void queryClient.invalidateQueries({ queryKey: ['initial_leads_list'] });
        }}
      />
      <ConfirmDialog
        open={redraftTarget !== null}
        onOpenChange={(open) => { if (!open) setRedraftTarget(null); }}
        title="Redraft first message?"
        description="When the new draft is ready, it will replace the saved First Message. Review the new wording before sending."
        confirmLabel="Redraft"
        variant="primary"
        onConfirm={() => { if (redraftTarget) void requestFirstMessage(redraftTarget); }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="Delete Lead"
        description={
          deleteTarget ? (
            <>
              Permanently delete <strong className="text-[var(--text)]">{deleteTarget.cust_name}</strong>{' '}
              ({deleteTarget.phone_number})? This action cannot be undone.
            </>
          ) : null
        }
        confirmLabel="Delete"
        confirmingLabel="Deleting..."
        variant="danger"
        busy={deletingLead}
        onConfirm={() => void handleConfirmDeleteLead()}
      />
    </div>
  );
}
