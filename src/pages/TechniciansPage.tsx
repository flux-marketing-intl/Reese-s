import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import * as Dialog from '@radix-ui/react-dialog';
import * as Popover from '@radix-ui/react-popover';
import {
  Copy,
  ExternalLink,
  Filter,
  Pencil,
  Plus,
  Rows3,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatDateTime, formatShortUrl } from '../lib/format';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { useGridPreferences } from '../hooks/useGridPreferences';
import { DataGrid, TruncatedCell } from '../components/grid/DataGrid';
import { DetailDrawer } from '../components/grid/DetailDrawer';
import { QuickChatButton } from '../components/chat/QuickChatButton';
import { PaginationBar } from '../components/grid/PaginationBar';
import { ColumnVisibilityMenu } from '../components/grid/ColumnVisibilityMenu';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { Button, Textarea } from '../components/ui/Primitives';
import { TechnicianDialog } from '../components/technicians/TechnicianDialog';
import { SERVICE_CATEGORIES } from '../data/service-options';
import type { Technician } from '../types/database';

type TechnicianRow = Technician & { import_area?: string };

const PAGE_SIZE = 200;
const EMPTY_SELECTION = new Set<number | string>();

const COLUMN_OPTIONS = [
  { id: 'tech_name', label: 'Tech Name' },
  { id: 'business_name', label: 'Business Name' },
  { id: 'phone_number', label: 'Phone Number' },
  { id: 'area', label: 'Area' },
  { id: 'service', label: 'Service' },
  { id: 'chat_link', label: 'Chat Link' },
  { id: 'remarks', label: 'Remarks' },
];

const IMPORT_COLUMNS = [
  { id: 'business_name', label: 'Business Name' },
  { id: 'phone_number', label: 'Phone Number' },
  { id: 'area', label: 'Location' },
  { id: 'service', label: 'Services' },
  { id: 'business_link', label: 'Business Link' },
];

function RemarksCell({
  tech,
  justSaved,
  onSave,
}: {
  tech: Technician;
  justSaved: boolean;
  onSave: (tech: Technician, nextRemarks: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(tech.remarks);

  useEffect(() => {
    setDraft(tech.remarks);
  }, [tech.remarks]);

  const commit = () => {
    if (draft !== tech.remarks) {
      void onSave(tech, draft);
    }
  };

  return (
    <div className="flex items-center gap-1.5 min-w-0" onClick={(e) => e.stopPropagation()}>
      <input
        type="text"
        value={draft}
        aria-label={`Remarks for ${tech.tech_name}`}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            setDraft(tech.remarks);
            e.currentTarget.blur();
          }
        }}
        placeholder="Add remarks..."
        className="h-6 w-full min-w-0 rounded-[4px] border border-transparent bg-transparent px-1.5 -ml-1.5 text-[12.5px] text-[var(--text)] placeholder:text-[var(--muted)] hover:border-[var(--hairline)] focus:border-[var(--accent)] focus:bg-[var(--surface)] transition-ui"
      />
      {justSaved && (
        <span className="font-mono-tabular text-[11px] text-[var(--status-olive)] shrink-0">
          saved
        </span>
      )}
    </div>
  );
}

export function TechniciansPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const showImports = searchParams.get('view') === 'imports';
  const { isAdmin, profile } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [areaFilter, setAreaFilter] = useState('');
  const [serviceFilter, setServiceFilter] = useState('');
  const [newBusinessesOnly, setNewBusinessesOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [sorting, setSorting] = useState<SortingState>([{ id: 'created_at', desc: true }]);

  const [activeRowId, setActiveRowId] = useState<number | string | null>(null);
  const [drawerTech, setDrawerTech] = useState<TechnicianRow | null>(null);
  const [dialogOpen, setDialogOpen] = useState(() => searchParams.get('action') === 'new');
  const [editingTech, setEditingTech] = useState<Technician | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Technician | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [importSelection, setImportSelection] = useState<{ scope: string; ids: Set<number | string> }>();
  const [bulkDeleteIds, setBulkDeleteIds] = useState<number[]>([]);
  const [deletingImports, setDeletingImports] = useState(false);
  const [sendingImportMessages, setSendingImportMessages] = useState(false);
  const [selectingAll, setSelectingAll] = useState(false);
  const selectAllRequest = useRef<AbortController | null>(null);

  const searchTerm = debouncedSearch.replace(/[,()]/g, '');
  const importFilters = {
    p_search: debouncedSearch,
    p_area: areaFilter,
    p_service: serviceFilter,
    p_new_only: newBusinessesOnly,
  };
  const selectionScope = JSON.stringify([showImports, importFilters]);
  const canSelectImports = showImports && isAdmin;
  const selectedImports = importSelection?.scope === selectionScope ? importSelection.ids : EMPTY_SELECTION;

  const [savedIndicatorId, setSavedIndicatorId] = useState<number | null>(null);
  const [savingRemarksId, setSavingRemarksId] = useState<number | null>(null);
  const [drawerRemarks, setDrawerRemarks] = useState('');

  const directoryGrid = useGridPreferences('technicians', COLUMN_OPTIONS.map((c) => c.id));
  const importsGrid = useGridPreferences('technician_imports', IMPORT_COLUMNS.map((c) => c.id));
  const {
    density,
    toggleDensity,
    columnVisibility,
    setColumnVisibility,
    columnOrder,
    setColumnOrder,
    columnSizing,
    setColumnSizing,
  } = showImports ? importsGrid : directoryGrid;

  const changeView = (imports: boolean) => {
    const next = new URLSearchParams(searchParams);
    if (imports) next.set('view', 'imports');
    else next.delete('view');
    next.delete('openId');
    setSearchParams(next);
  };

  useEffect(() => {
    setPage(1);
    setSorting([{ id: 'created_at', desc: true }]);
    setAreaFilter('');
    setServiceFilter('');
    setNewBusinessesOnly(false);
    setActiveRowId(null);
  }, [showImports]);

  useEffect(() => {
    setImportSelection(undefined);
    setSelectingAll(false);
    return () => selectAllRequest.current?.abort();
  }, [selectionScope]);

  useEffect(() => {
    if (searchParams.get('action') === 'new') {
      setEditingTech(null);
      setDialogOpen(true);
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
    if (drawerTech) {
      setDrawerRemarks(drawerTech.remarks || '');
    }
  }, [drawerTech]);

  const filterOptionsQuery = useQuery<{ areas: string[]; services: string[] }>({
    queryKey: ['technicians_filter_options', showImports, showImports ? areaFilter : ''],
    staleTime: 5 * 60_000,
    placeholderData: (previous, query) =>
      showImports && query?.queryKey[1] === true && previous
        ? { areas: previous.areas, services: [] }
        : undefined,
    queryFn: async ({ signal }) => {
      const request = showImports
        ? supabase.rpc('get_technician_import_filter_options', { p_area: areaFilter })
        : supabase.rpc('get_technician_filter_options');
      const { data, error } = await request.abortSignal(signal);
      if (error) throw error;
      return (data ?? { areas: [], services: [] }) as { areas: string[]; services: string[] };
    },
  });

  const techsQuery = useQuery<{ rows: TechnicianRow[]; total: number }>({
    queryKey: ['technicians_list', showImports, showImports && newBusinessesOnly, debouncedSearch, areaFilter, serviceFilter, page, sorting],
    placeholderData: (previous, query) =>
      query?.queryKey[1] === showImports ? keepPreviousData(previous) : undefined,
    refetchInterval: showImports && newBusinessesOnly ? 60_000 : false,
    queryFn: async ({ signal }) => {
      let query = showImports
        ? supabase.rpc('filter_technician_imports', importFilters, { count: 'exact' })
        : supabase.from('technicians').select('*', { count: 'exact' }).is('business_link', null);
      if (!showImports) {
        if (areaFilter) query = query.eq('area', areaFilter);
        if (serviceFilter) query = query.eq('service', serviceFilter);
        if (debouncedSearch) {
          query = query.or(
            `tech_name.ilike.%${searchTerm}%,business_name.ilike.%${searchTerm}%,phone_number.ilike.%${searchTerm}%,area.ilike.%${searchTerm}%,service.ilike.%${searchTerm}%,remarks.ilike.%${searchTerm}%`,
          );
        }
      }

      const sortId = sorting[0]?.id || 'created_at';
      const sortCol = showImports && sortId === 'area' ? 'import_area' : sortId;
      const sortAsc = sorting[0] ? !sorting[0].desc : false;
      query = query.order(sortCol, { ascending: sortAsc }).order('id', { ascending: sortAsc });

      const from = (page - 1) * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;
      query = query.range(from, to);

      const { data, count, error } = await query.abortSignal(signal);
      if (error) throw error;
      return { rows: (data ?? []) as TechnicianRow[], total: count ?? 0 };
    },
  });

  const openIdParam = searchParams.get('openId');
  useEffect(() => {
    if (!openIdParam) return;
    const idNum = Number(openIdParam);
    if (!Number.isInteger(idNum)) return;
    const existing = techsQuery.data?.rows.find((r) => r.id === idNum);
    if (existing) {
      setDrawerTech(existing);
      setActiveRowId(existing.id);
      return;
    }
    supabase
      .from(showImports ? 'technician_imports' : 'technicians')
      .select('*')
      .eq('id', idNum)
      .maybeSingle()
      .then(({ data }) => {
        if (data) {
          setDrawerTech(data as TechnicianRow);
          setActiveRowId(data.id);
        }
      });
  }, [openIdParam, showImports, techsQuery.data?.rows]);

  useEffect(() => {
    const channel = supabase
      .channel('technicians-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'technicians' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['technicians_list'] });
          void queryClient.invalidateQueries({ queryKey: ['technicians_filter_options'] });
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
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

  const handleSaveRemarks = useCallback(
    async (tech: Technician, nextRemarks: string) => {
      const prevLists = queryClient.getQueriesData<{ rows: Technician[]; total: number }>({
        queryKey: ['technicians_list'],
      });
      const nowIso = new Date().toISOString();
      const editorName = profile?.full_name || profile?.email || 'Team Member';

      setSavingRemarksId(tech.id);

      queryClient.setQueriesData<{ rows: Technician[]; total: number }>(
        { queryKey: ['technicians_list'] },
        (old) =>
          old
            ? {
                ...old,
                rows: old.rows.map((r) =>
                  r.id === tech.id
                    ? {
                        ...r,
                        remarks: nextRemarks,
                        remarks_updated_by_name: editorName,
                        remarks_updated_at: nowIso,
                      }
                    : r,
                ),
              }
            : old,
      );

      if (drawerTech?.id === tech.id) {
        setDrawerTech({
          ...drawerTech,
          remarks: nextRemarks,
          remarks_updated_by_name: editorName,
          remarks_updated_at: nowIso,
        });
      }

      const { data, error } = await supabase
        .from('technicians')
        .update({ remarks: nextRemarks })
        .eq('id', tech.id)
        .select('*')
        .single();

      setSavingRemarksId((cur) => (cur === tech.id ? null : cur));

      if (error) {
        prevLists.forEach(([key, val]) => queryClient.setQueryData(key, val));
        toast(error.message, 'error');
        return;
      }

      if (data && drawerTech?.id === tech.id) {
        setDrawerTech({ ...data, import_area: drawerTech.import_area });
      }

      setSavedIndicatorId(tech.id);
      window.setTimeout(() => {
        setSavedIndicatorId((cur) => (cur === tech.id ? null : cur));
      }, 2000);
    },
    [drawerTech, profile?.email, profile?.full_name, queryClient, toast],
  );

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    const { error } = await supabase.from('technicians').delete().eq('id', deleteTarget.id);
    setDeleting(false);

    if (error) {
      toast(error.message, 'error');
      return;
    }

    if (drawerTech?.id === deleteTarget.id) setDrawerTech(null);
    if (selectedImports.has(deleteTarget.id)) {
      const remaining = new Set(selectedImports);
      remaining.delete(deleteTarget.id);
      setImportSelection({ scope: selectionScope, ids: remaining });
    }
    setDeleteTarget(null);
    toast('Technician deleted');
    void queryClient.invalidateQueries({ queryKey: ['technicians_list'] });
    void queryClient.invalidateQueries({ queryKey: ['technicians_filter_options'] });
  };

  const handleSelectAllImports = async () => {
    const controller = new AbortController();
    selectAllRequest.current?.abort();
    selectAllRequest.current = controller;
    setSelectingAll(true);
    try {
      const { data, error } = await supabase
        .rpc('get_filtered_technician_import_ids', importFilters)
        .abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (error) throw error;
      setImportSelection({ scope: selectionScope, ids: new Set<number>(data ?? []) });
    } catch {
      if (!controller.signal.aborted) toast('Could not select all imported businesses.', 'error');
    } finally {
      if (selectAllRequest.current === controller) {
        selectAllRequest.current = null;
        setSelectingAll(false);
      }
    }
  };

  const handleDeleteImports = async () => {
    if (!isAdmin || !bulkDeleteIds.length || deletingImports) return;
    setDeletingImports(true);
    try {
      const { data, error } = await supabase.rpc('delete_technician_imports', { p_ids: bulkDeleteIds });
      if (error) throw error;
      const deleted = Number(data);
      setBulkDeleteIds([]);
      setImportSelection(undefined);
      if (drawerTech && bulkDeleteIds.includes(drawerTech.id)) setDrawerTech(null);
      if (typeof activeRowId === 'number' && bulkDeleteIds.includes(activeRowId)) setActiveRowId(null);
      toast(deleted === 1 ? '1 imported business deleted' : `${deleted.toLocaleString()} imported businesses deleted`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['technicians_list'] }),
        queryClient.invalidateQueries({ queryKey: ['technicians_filter_options'] }),
      ]);
    } catch {
      toast('Could not delete the selected imports. Try again.', 'error');
    } finally {
      setDeletingImports(false);
    }
  };

  const handleSendImportMessages = async () => {
    if (!canSelectImports || !selectedImports.size || selectionBusy) return;
    const ids = Array.from(selectedImports, Number);
    setSendingImportMessages(true);
    try {
      const { data, error } = await supabase.rpc('chat_queue_technician_first_messages', { p_ids: ids });
      if (error) throw error;
      const queued = Number(data);
      const skipped = ids.length - queued;
      if (!queued) {
        toast('No first messages queued. Check for a valid number and an unsent first message.', 'error');
        return;
      }
      const message = queued === 1 ? '1 first message queued' : `${queued.toLocaleString()} first messages queued`;
      toast(skipped ? `${message}. ${skipped.toLocaleString()} businesses skipped.` : message);
      setImportSelection((current) => current?.scope === selectionScope ? undefined : current);
      void queryClient.invalidateQueries({ queryKey: ['chat', 'conversation'] });
      void queryClient.invalidateQueries({ queryKey: ['chat', 'outbox'] });
    } catch {
      toast('Could not queue first messages. Try again.', 'error');
    } finally {
      setSendingImportMessages(false);
    }
  };

  const columns = useMemo<ColumnDef<TechnicianRow, unknown>[]>(
    () => [
      {
        id: 'tech_name',
        accessorKey: 'tech_name',
        header: 'Tech Name',
        size: 155,
        cell: ({ row }) => (
          <span className="font-medium text-[var(--text)] block truncate">
            {row.original.tech_name}
          </span>
        ),
      },
      {
        id: 'business_name',
        accessorKey: 'business_name',
        header: 'Business Name',
        size: 185,
        cell: ({ row }) => <TruncatedCell text={row.original.business_name} />,
      },
      {
        id: 'phone_number',
        accessorKey: 'phone_number',
        header: 'Phone Number',
        size: 220,
        cell: ({ row }) => (
          <div
            className="flex items-center justify-between gap-1 min-w-0"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="font-mono-tabular text-[12px] truncate">
              {row.original.phone_number || '—'}
            </span>
            {row.original.phone_number && (
              <div className="flex items-center gap-0.5 shrink-0">
                <QuickChatButton
                  phone={row.original.phone_number}
                  name={row.original.tech_name || row.original.business_name}
                  showFirstMessageStatus
                />
                <button
                  type="button"
                  aria-label="Copy phone number"
                  onClick={() => void copyText(row.original.phone_number, 'Phone number')}
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-ui shrink-0"
                >
                  <Copy size={13} strokeWidth={1.5} />
                </button>
              </div>
            )}
          </div>
        ),
      },
      {
        id: 'area',
        accessorKey: 'area',
        header: 'Area',
        size: 145,
        cell: ({ row }) => <TruncatedCell text={row.original.import_area ?? row.original.area} />,
      },
      {
        id: 'service',
        accessorKey: 'service',
        header: 'Service',
        size: 165,
        cell: ({ row }) => <TruncatedCell text={row.original.service} />,
      },
      {
        id: 'chat_link',
        accessorKey: 'chat_link',
        header: 'Chat Link',
        size: 185,
        enableSorting: false,
        cell: ({ row }) =>
          row.original.chat_link ? (
            <div
              className="flex items-center justify-between gap-1 min-w-0"
              onClick={(e) => e.stopPropagation()}
            >
              <a
                href={row.original.chat_link}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono-tabular text-[12px] text-[var(--accent)] hover:underline truncate"
              >
                {formatShortUrl(row.original.chat_link)}
              </a>
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  aria-label="Copy chat link"
                  onClick={() => void copyText(row.original.chat_link, 'Chat link')}
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-ui"
                >
                  <Copy size={13} strokeWidth={1.5} />
                </button>
                <a
                  href={row.original.chat_link}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Open chat link"
                  className="p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)]"
                >
                  <ExternalLink size={13} strokeWidth={1.5} />
                </a>
              </div>
            </div>
          ) : (
            <span className="text-[var(--muted)]">—</span>
          ),
      },
      {
        id: 'remarks',
        accessorKey: 'remarks',
        header: 'Remarks',
        size: 290,
        enableSorting: false,
        cell: ({ row }) => (
          <RemarksCell
            tech={row.original}
            justSaved={savedIndicatorId === row.original.id}
            onSave={handleSaveRemarks}
          />
        ),
      },
      {
        id: 'business_link',
        accessorKey: 'business_link',
        header: 'Business Link',
        size: 225,
        enableSorting: false,
        cell: ({ row }) => {
          const link = row.original.business_link;
          return link ? (
            <a
              href={link}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => event.stopPropagation()}
              className="inline-flex items-center gap-1.5 max-w-full text-[var(--accent)] hover:underline"
            >
              <span className="truncate">{formatShortUrl(link)}</span>
              <ExternalLink aria-hidden="true" size={13} className="shrink-0" />
            </a>
          ) : null;
        },
      },
    ],
    [copyText, handleSaveRemarks, savedIndicatorId],
  );

  const visibleColumnOptions = showImports ? IMPORT_COLUMNS : COLUMN_OPTIONS;
  const visibleColumns = useMemo(() => visibleColumnOptions.map(({ id, label }) => ({
    ...columns.find((column) => column.id === id)!,
    header: label,
  })), [columns, visibleColumnOptions]);
  const rows = techsQuery.data?.rows ?? [];
  const totalRows = techsQuery.data?.total ?? 0;
  const activeFiltersCount = [areaFilter, serviceFilter, showImports && newBusinessesOnly].filter(Boolean).length;
  const selectionBusy = selectingAll || deletingImports || sendingImportMessages || techsQuery.isPlaceholderData
    || searchInput.trim() !== debouncedSearch;

  useEffect(() => {
    if (!techsQuery.data || techsQuery.isPlaceholderData) return;
    const lastPage = Math.max(1, Math.ceil(techsQuery.data.total / PAGE_SIZE));
    if (page > lastPage) setPage(lastPage);
  }, [page, techsQuery.data, techsQuery.isPlaceholderData]);

  return (
    <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
      {/* Page Header */}
      <div className="shrink-0 px-4 md:px-6 pt-5 pb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-[19px] font-semibold tracking-[-0.02em] text-[var(--text)]">
            Technicians
          </h1>
          <span className="font-mono-tabular text-[12px] text-[var(--muted)]">
            {showImports
              ? `${totalRows.toLocaleString()} imported businesses`
              : `${totalRows.toLocaleString()} technicians · ${(filterOptionsQuery.data?.areas ?? []).length} areas`}
          </span>
        </div>

        {!showImports && <Button
          size="sm"
          variant="primary"
          onClick={() => {
            setEditingTech(null);
            setDialogOpen(true);
          }}
        >
          <Plus size={14} strokeWidth={1.75} />
          <span>Add Technician</span>
        </Button>}
      </div>

      <div className="shrink-0 flex items-center gap-2 px-4 md:px-6 pb-2" role="group" aria-label="Technician sections">
        <Button size="sm" variant={showImports ? 'ghost' : 'secondary'} aria-pressed={!showImports} onClick={() => changeView(false)}>
          Directory
        </Button>
        <Button size="sm" variant={showImports ? 'secondary' : 'ghost'} aria-pressed={showImports} onClick={() => changeView(true)}>
          Extension Imports
        </Button>
      </div>

      {/* Toolbar */}
      <div className="shrink-0 px-4 md:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-[var(--bg)] border-t border-[var(--hairline)]">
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
              placeholder={showImports ? 'Search imported businesses (/)' : 'Search name, business, remarks (/)'}
              aria-label={showImports ? 'Search imported businesses' : 'Search technicians'}
              className="h-8 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--surface)] pl-8 pr-2.5 text-[13px] text-[var(--text)] placeholder:text-[var(--muted)] transition-ui hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
            />
          </div>

          <Popover.Root>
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
                className="z-50 w-[min(296px,calc(100vw-24px))] rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3.5 space-y-3 text-[12.5px]"
                style={{ boxShadow: 'var(--shadow-float)' }}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--text)]">{showImports ? 'Filter imports' : 'Filter Technicians'}</span>
                  {activeFiltersCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setAreaFilter('');
                        setServiceFilter('');
                        setNewBusinessesOnly(false);
                        setPage(1);
                      }}
                      className="text-[11.5px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                    >
                      Clear all
                    </button>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-[11.5px] font-medium text-[var(--muted)]">{showImports ? 'Location' : 'Area'}</label>
                  <select
                    value={areaFilter}
                    onChange={(e) => {
                      setAreaFilter(e.target.value);
                      if (showImports) setServiceFilter('');
                      setPage(1);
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
                  <label className="mb-1 block text-[11.5px] font-medium text-[var(--muted)]">Service</label>
                  <select
                    value={serviceFilter}
                    onChange={(e) => {
                      setServiceFilter(e.target.value);
                      setPage(1);
                    }}
                    className="h-8 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--bg)] px-2.5 text-[12.5px] text-[var(--text)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
                  >
                    <option value="">All services</option>
                    {showImports ? (filterOptionsQuery.data?.services ?? []).map((service) => (
                      <option key={service} value={service}>{service}</option>
                    )) : SERVICE_CATEGORIES.map((cat) => (
                      <optgroup key={cat.category} label={cat.category}>
                        {cat.services.map((s) => (
                          <option key={`${cat.category}-${s}`} value={s}>
                            {s}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                    {!showImports && (filterOptionsQuery.data?.services ?? []).some(
                      (s) =>
                        !SERVICE_CATEGORIES.some((cat) =>
                          cat.services.some((cs) => cs === s),
                        ),
                    ) && (
                      <optgroup label="Other / Existing">
                        {(filterOptionsQuery.data?.services ?? [])
                          .filter(
                            (s) =>
                              !SERVICE_CATEGORIES.some((cat) =>
                                cat.services.some((cs) => cs === s),
                              ),
                          )
                          .map((s) => (
                            <option key={`custom-${s}`} value={s}>
                              {s}
                            </option>
                          ))}
                      </optgroup>
                    )}
                  </select>
                </div>
                {showImports && (
                  <label className="flex cursor-pointer items-center gap-2 text-[var(--text)]">
                    <input
                      type="checkbox"
                      checked={newBusinessesOnly}
                      onChange={(e) => {
                        setNewBusinessesOnly(e.target.checked);
                        setPage(1);
                      }}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    New businesses
                  </label>
                )}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>

          {areaFilter && (
            <button
              type="button"
              onClick={() => {
                setAreaFilter('');
                setPage(1);
              }}
              className="inline-flex h-8 max-md:h-10 items-center gap-1.5 rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-[12px] cursor-pointer hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] transition-ui"
            >
              <span className="text-[var(--muted)]">Area:</span>
              <span className="font-medium">{areaFilter}</span>
              <X size={12} strokeWidth={1.75} className="text-[var(--muted)]" />
            </button>
          )}
          {serviceFilter && (
            <button
              type="button"
              onClick={() => {
                setServiceFilter('');
                setPage(1);
              }}
              className="inline-flex h-8 max-md:h-10 items-center gap-1.5 rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-[12px] cursor-pointer hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] transition-ui"
            >
              <span className="text-[var(--muted)]">Service:</span>
              <span className="font-medium">{serviceFilter}</span>
              <X size={12} strokeWidth={1.75} className="text-[var(--muted)]" />
            </button>
          )}
          {showImports && newBusinessesOnly && (
            <button
              type="button"
              onClick={() => {
                setNewBusinessesOnly(false);
                setPage(1);
              }}
              className="inline-flex h-8 max-md:h-10 items-center gap-1.5 rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-[12px] cursor-pointer hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] transition-ui"
              aria-label="Remove New businesses filter"
            >
              <span className="font-medium">New businesses</span>
              <X size={12} strokeWidth={1.75} className="text-[var(--muted)]" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <ColumnVisibilityMenu
            columns={visibleColumnOptions}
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

      {canSelectImports && (
        <div className="shrink-0 flex flex-wrap items-center gap-2 px-4 md:px-6 pb-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={selectionBusy || !totalRows}
            onClick={() => void handleSelectAllImports()}
            title="Select all matching imports across every page"
          >
            {selectingAll ? 'Selecting…' : 'Select all'}
          </Button>
          <Button
            size="sm"
            variant="danger"
            disabled={selectionBusy || !selectedImports.size}
            onClick={() => setBulkDeleteIds(Array.from(selectedImports, Number))}
          >
            <Trash2 size={13} aria-hidden="true" />
            Delete selected
          </Button>
          {selectedImports.size > 0 && (
            <>
              <Button
                size="sm"
                disabled={selectionBusy}
                onClick={() => void handleSendImportMessages()}
                title="Send Hi, Is this [Business name]? to selected businesses with no first message"
              >
                <Send size={13} aria-hidden="true" />
                {sendingImportMessages ? 'Queuing…' : 'Send first message'}
              </Button>
              <span className="text-[12px] text-[var(--muted)]" role="status">
                {selectedImports.size.toLocaleString()} selected
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={selectingAll || deletingImports || sendingImportMessages}
                onClick={() => setImportSelection(undefined)}
              >
                Clear selection
              </Button>
            </>
          )}
        </div>
      )}

      {/* Data Grid */}
      <DataGrid
        data={rows}
        columns={visibleColumns}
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
        enableSelection={canSelectImports}
        selectedIds={canSelectImports ? selectedImports : undefined}
        onSelectedIdsChange={canSelectImports && !selectionBusy
          ? (ids) => setImportSelection({ scope: selectionScope, ids })
          : undefined}
        activeRowId={activeRowId}
        onActiveRowChange={(r) => setActiveRowId(r?.id ?? null)}
        onOpenRow={(r) => {
          setActiveRowId(r.id);
          setDrawerTech(r);
        }}
        onFocusSearch={() => searchInputRef.current?.focus()}
        loading={techsQuery.isLoading}
        error={techsQuery.isError ? (techsQuery.error as Error).message : null}
        onRetry={() => void techsQuery.refetch()}
        emptyMessage={showImports && !searchInput.trim() && !activeFiltersCount
          ? 'Businesses sent from Cherry Pie will appear here.'
          : showImports ? 'No imported businesses match the current filters.' : 'No technicians match the current filters.'}
        emptyActionLabel={
          searchInput.trim() || activeFiltersCount ? 'Reset search & filters' : undefined
        }
        onEmptyAction={
          searchInput.trim() || activeFiltersCount
            ? () => {
                setSearchInput('');
                setDebouncedSearch('');
                setAreaFilter('');
                setServiceFilter('');
                setNewBusinessesOnly(false);
                setPage(1);
              }
            : undefined
        }
        renderMobileRow={(tech, isSelected) => (
          <div className="flex items-start gap-2">
            {canSelectImports && (
              <label className="-my-2 -ml-2.5 flex h-11 w-11 shrink-0 items-center justify-center" onClick={(event) => event.stopPropagation()}>
                <input
                  type="checkbox"
                  checked={isSelected}
                  disabled={selectionBusy}
                  aria-label={`Select ${tech.business_name}`}
                  onChange={(event) => {
                    const next = new Set(selectedImports);
                    if (event.currentTarget.checked) next.add(tech.id);
                    else next.delete(tech.id);
                    setImportSelection({ scope: selectionScope, ids: next });
                  }}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </label>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-[13px] text-[var(--text)] truncate">
                  {showImports ? tech.business_name : tech.tech_name}
                </span>
                <span className="max-w-[45%] text-[12px] text-[var(--muted)] truncate shrink-0">
                  {tech.service || '—'}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[12px] text-[var(--muted)] min-w-0 truncate">
                  {!showImports && tech.business_name && <span className="truncate">{tech.business_name}</span>}
                  {tech.phone_number && (
                    <span className="font-mono-tabular shrink-0">· {tech.phone_number}</span>
                  )}
                  {(tech.import_area ?? tech.area) && <span className="truncate">· {tech.import_area ?? tech.area}</span>}
                </div>
                {tech.phone_number && (
                  <div className="shrink-0 -mr-1" onClick={(e) => e.stopPropagation()}>
                    <QuickChatButton
                      phone={tech.phone_number}
                      name={tech.tech_name || tech.business_name}
                      showFirstMessageStatus
                    />
                  </div>
                )}
              </div>
              {showImports && tech.business_link && (
                <a
                  href={tech.business_link}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => event.stopPropagation()}
                  className="mt-1 inline-flex items-center gap-1.5 text-[12px] text-[var(--accent)] hover:underline"
                >
                  Business Link <ExternalLink aria-hidden="true" size={12} />
                </a>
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
        open={Boolean(drawerTech)}
        onClose={() => {
          if (drawerTech && drawerRemarks !== (drawerTech.remarks || '')) {
            void handleSaveRemarks(drawerTech, drawerRemarks);
          }
          setDrawerTech(null);
          if (searchParams.has('openId')) {
            const next = new URLSearchParams(searchParams);
            next.delete('openId');
            setSearchParams(next, { replace: true });
          }
        }}
        title={drawerTech?.tech_name || drawerTech?.business_name || 'Technician'}
        subtitle={drawerTech?.tech_name ? drawerTech.business_name || drawerTech.service : drawerTech?.service}
        headerActions={
          drawerTech && (
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setEditingTech(drawerTech);
                  setDialogOpen(true);
                }}
              >
                <Pencil size={13} strokeWidth={1.5} />
                <span>Edit</span>
              </Button>
              {isAdmin && (
                <Button
                  size="sm"
                  variant="danger"
                  aria-label="Delete technician"
                  onClick={() => setDeleteTarget(drawerTech)}
                >
                  <Trash2 size={13} strokeWidth={1.5} />
                </Button>
              )}
            </>
          )
        }
      >
        {drawerTech && (
          <>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-[12.5px] pb-3 border-b border-[var(--hairline)]">
              {drawerTech.business_link && (
                <div className="col-span-2">
                  <dt className="text-[11px] text-[var(--muted)]">Business Link</dt>
                  <dd>
                    <a
                      href={drawerTech.business_link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--accent)] hover:underline break-all"
                    >
                      {formatShortUrl(drawerTech.business_link)}
                    </a>
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-[11px] text-[var(--muted)]">Business Name</dt>
                <dd>{drawerTech.business_name || '—'}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--muted)]">Service</dt>
                <dd>{drawerTech.service || '—'}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--muted)]">Area</dt>
                <dd>{(drawerTech.import_area ?? drawerTech.area) || '—'}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--muted)]">Phone Number</dt>
                <dd className="flex items-center gap-1.5 font-mono-tabular">
                  <span>{drawerTech.phone_number || '—'}</span>
                  {drawerTech.phone_number && (
                    <button
                      type="button"
                      aria-label="Copy phone"
                      onClick={() => void copyText(drawerTech.phone_number, 'Phone number')}
                      className="p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Copy size={13} strokeWidth={1.5} />
                    </button>
                  )}
                  <QuickChatButton
                    phone={drawerTech.phone_number}
                    name={drawerTech.tech_name || drawerTech.business_name}
                    showFirstMessageStatus
                  />
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-[11px] text-[var(--muted)]">Chat Link</dt>
                <dd className="mt-0.5 flex items-center gap-2">
                  {drawerTech.chat_link ? (
                    <>
                      <a
                        href={drawerTech.chat_link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-mono-tabular text-[12px] text-[var(--accent)] hover:underline break-all"
                      >
                        {drawerTech.chat_link}
                      </a>
                      <button
                        type="button"
                        aria-label="Copy chat link"
                        onClick={() => void copyText(drawerTech.chat_link, 'Chat link')}
                        className="p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
                      >
                        <Copy size={13} strokeWidth={1.5} />
                      </button>
                    </>
                  ) : (
                    <span>—</span>
                  )}
                </dd>
              </div>
            </dl>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-medium text-[var(--muted)]">Remarks</label>
                {savingRemarksId === drawerTech.id ? (
                  <span className="font-mono-tabular text-[11px] text-[var(--muted)]">
                    Saving…
                  </span>
                ) : savedIndicatorId === drawerTech.id ? (
                  <span className="font-mono-tabular text-[11px] text-[var(--status-olive)]">
                    Saved
                  </span>
                ) : (
                  <span className="font-mono-tabular text-[11px] text-[var(--muted)]">
                    Auto-saves on blur
                  </span>
                )}
              </div>
              <Textarea
                rows={4}
                value={drawerRemarks}
                onChange={(e) => setDrawerRemarks(e.target.value)}
                onBlur={() => {
                  if (drawerRemarks !== drawerTech.remarks) {
                    void handleSaveRemarks(drawerTech, drawerRemarks);
                  }
                }}
                placeholder="Performance notes..."
              />
              <div className="text-[11.5px] text-[var(--muted)]">
                {drawerTech.remarks_updated_at
                  ? `Last edited by ${drawerTech.remarks_updated_by_name || 'Team Member'} · ${formatDateTime(drawerTech.remarks_updated_at)}`
                  : 'Not edited yet'}
              </div>
            </div>
          </>
        )}
      </DetailDrawer>

      <TechnicianDialog
        technician={editingTech}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={(saved) => {
          if (drawerTech?.id === saved.id) {
            setDrawerTech({ ...saved, import_area: saved.area === drawerTech.area ? drawerTech.import_area : undefined });
          }
          void queryClient.invalidateQueries({ queryKey: ['technicians_list'] });
          void queryClient.invalidateQueries({ queryKey: ['technicians_filter_options'] });
        }}
      />

      <ConfirmDialog
        open={bulkDeleteIds.length > 0}
        onOpenChange={(open) => { if (!open) setBulkDeleteIds([]); }}
        title="Delete imported businesses?"
        description={`Permanently remove ${bulkDeleteIds.length.toLocaleString()} selected ${bulkDeleteIds.length === 1 ? 'business' : 'businesses'} from Extension Imports.`}
        confirmLabel="Delete imports"
        confirmingLabel="Deleting…"
        busy={deletingImports}
        onConfirm={handleDeleteImports}
      />

      {/* Admin Delete Confirm Dialog */}
      <Dialog.Root
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px]" />
          <Dialog.Content
            aria-label="Confirm technician deletion"
            className="fixed left-1/2 top-1/2 z-50 w-[min(410px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-5 text-[var(--text)]"
            style={{ boxShadow: 'var(--shadow-float)' }}
          >
            <Dialog.Title className="text-[15.5px] font-semibold tracking-[-0.015em]">
              Delete Technician
            </Dialog.Title>
            <Dialog.Description className="mt-2 text-[13px] leading-relaxed text-[var(--muted)]">
              Remove <strong className="text-[var(--text)]">{deleteTarget?.tech_name || deleteTarget?.business_name}</strong> from
              {deleteTarget?.business_link ? ' Extension Imports' : ' the directory'}? This action cannot be undone.
            </Dialog.Description>
            <div className="mt-5 flex justify-end gap-2">
              <Dialog.Close asChild>
                <Button type="button" variant="secondary">
                  Cancel
                </Button>
              </Dialog.Close>
              <Button
                type="button"
                variant="danger"
                disabled={deleting}
                onClick={() => void handleDeleteConfirm()}
              >
                {deleting ? 'Deleting...' : 'Delete'}
              </Button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
