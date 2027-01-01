import { useQuery } from '@tanstack/react-query';
import type { SortingState } from '@tanstack/react-table';
import { supabase } from '../../lib/supabase';
import type { RawPost, RawPostSection } from '../../types/database';

export const RAW_POST_PAGE_SIZE = 200;

const LIST_COLUMNS = [
  'id', 'name', 'area', 'neighborhood_name', 'post_text', 'post_link', 'post_images', 'canonical_post_id',
  'canonical_post_link', 'status', 'section', 'posted_at', 'captured_at', 'included_keyword',
  'account', 'account_area', 'ai_classified_at', 'duplicate_detected', 'duplicate_match_type',
  'duplicate_reason', 'duplicate_of_post_id', 'section_changed_by', 'section_changed_by_name',
  'section_changed_at', 'previous_section', 'phone_lookup_status', 'phone_lookup_results',
  'phone_lookup_at', 'phone_lookup_error', 'mm_run_id', 'author_profile_url', 'enrichment_status',
  'enrichment_error', 'enriched_at', 'profile_phone_numbers', 'historical_areas',
  'profile_posts_scanned', 'created_at', 'updated_at',
].join(', ');

interface RawPostPage {
  rows: RawPost[];
  total: number | null;
}

interface RawPostListOptions {
  activeSection: RawPostSection;
  debouncedSearch: string;
  statusFilter: string;
  areaFilter: string;
  keywordFilter: string;
  accountFilter: string;
  dateFrom: string;
  dateTo: string;
  page: number;
  sorting: SortingState;
  needsExactCount: boolean;
}

export function useRawPostList({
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
  needsExactCount,
}: RawPostListOptions) {
  return useQuery<RawPostPage>({
    queryKey: [
      'raw_posts_list',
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
      needsExactCount,
    ],
    queryFn: async ({ signal }) => {
      let query = supabase
        .from('raw_posts')
        .select(LIST_COLUMNS, needsExactCount ? { count: 'exact' } : undefined)
        .abortSignal(signal);

      query = query.eq('section', activeSection);
      if (statusFilter) {
        query = query.eq('status', statusFilter);
      }
      if (areaFilter) {
        query = query.eq('area', areaFilter);
      }
      if (keywordFilter) {
        query = query.eq('included_keyword', keywordFilter);
      }
      if (accountFilter) {
        query = query.eq('account', accountFilter);
      }
      if (dateFrom) {
        query = query.gte('captured_at', new Date(`${dateFrom}T00:00:00`).toISOString());
      }
      if (dateTo) {
        query = query.lte('captured_at', new Date(`${dateTo}T23:59:59.999`).toISOString());
      }
      if (debouncedSearch) {
        const escaped = debouncedSearch.replace(/[,()]/g, '');
        query = query.or(
          `post_text.ilike.%${escaped}%,name.ilike.%${escaped}%,account.ilike.%${escaped}%`,
        );
      }

      const sortCol = sorting[0]?.id || 'captured_at';
      const sortAsc = sorting[0] ? !sorting[0].desc : false;
      query = query.order(sortCol, { ascending: sortAsc }).order('id', { ascending: sortAsc });

      const from = (page - 1) * RAW_POST_PAGE_SIZE;
      const { data, count, error } = await query
        .range(from, from + RAW_POST_PAGE_SIZE - 1)
        .overrideTypes<RawPost[], { merge: false }>();
      if (error) throw error;
      return { rows: data ?? [], total: count ?? null };
    },
  });
}
