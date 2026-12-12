import { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatDateTime, formatRelativeTime } from '../../lib/format';
import { useToast } from '../../contexts/ToastContext';
import type {
  DuplicateMatchType,
  DuplicateOriginalDetails,
  DuplicateSnapshot,
  RawPost,
} from '../../types/database';
import { Button } from '../ui/Primitives';
import { StatusDot } from '../ui/StatusDot';

const MATCH_TYPE_LABELS: Record<DuplicateMatchType, string> = {
  post_id: 'Post ID',
  canonical_link: 'Canonical Link',
  details_all_four: 'Account + Area + Time + Text',
};

interface DuplicateDetailsDialogProps {
  post: RawPost | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenOriginal: (original: RawPost) => void;
  onSendToDuplicate: (post: RawPost) => Promise<void>;
  onResolved: () => void;
}

export function DuplicateDetailsDialog({
  post,
  open,
  onOpenChange,
  onOpenOriginal,
  onSendToDuplicate,
  onResolved,
}: DuplicateDetailsDialogProps) {
  const { toast } = useToast();
  const [submitting, setSubmitting] = useState(false);

  const detailsQuery = useQuery<
    (DuplicateOriginalDetails & { snapshot?: DuplicateSnapshot | null }) | null
  >({
    queryKey: ['duplicate_original_details', post?.id, post?.duplicate_of_post_id],
    enabled: open && Boolean(post),
    queryFn: async () => {
      if (!post) return null;
      let details: DuplicateOriginalDetails = { original: null, linked_lead: null };
      if (post.duplicate_of_post_id) {
        const { data, error } = await supabase.rpc('get_duplicate_original_details', {
          p_original_post_id: post.duplicate_of_post_id,
        });
        if (error) throw error;
        if (data) details = data as DuplicateOriginalDetails;
      }

      // Lazy-load heavy duplicate_snapshot only when the live original was deleted
      let fetchedSnapshot = post.duplicate_snapshot ?? null;
      if (!details.original && !fetchedSnapshot) {
        const { data: snapRow } = await supabase
          .from('raw_posts')
          .select('duplicate_snapshot')
          .eq('id', post.id)
          .maybeSingle();
        fetchedSnapshot = (snapRow?.duplicate_snapshot as DuplicateSnapshot | null) ?? null;
      }

      return { ...details, snapshot: fetchedSnapshot };
    },
  });

  const liveOriginal = detailsQuery.data?.original ?? null;
  const linkedLead = detailsQuery.data?.linked_lead ?? null;
  const snapshot = detailsQuery.data?.snapshot ?? post?.duplicate_snapshot ?? null;
  const origDisplay = liveOriginal ?? snapshot;
  const originalDeleted = Boolean(post && !detailsQuery.isLoading && !liveOriginal);

  const handleNotDuplicate = async () => {
    if (!post) return;
    setSubmitting(true);
    const { error } = await supabase.rpc('mark_raw_post_not_duplicate', { p_post_id: post.id });
    setSubmitting(false);

    if (error) {
      toast(error.message, 'error');
      return;
    }

    toast('Marked as not a duplicate and moved to All Posts');
    onOpenChange(false);
    onResolved();
  };

  const handleSendToDuplicate = async () => {
    if (!post) return;
    setSubmitting(true);
    await onSendToDuplicate(post);
    setSubmitting(false);
    onOpenChange(false);
  };

  const matchLabel = post?.duplicate_match_type
    ? MATCH_TYPE_LABELS[post.duplicate_match_type]
    : 'Unknown';

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-label="Duplicate Details"
          className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[min(880px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-5 text-[var(--text)]"
          style={{ boxShadow: 'var(--shadow-float)' }}
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-[var(--hairline)]">
            <div className="min-w-0">
              <Dialog.Title className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--text)]">
                Duplicate Details
              </Dialog.Title>
              {post && (
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-[var(--muted)]">
                  <span>
                    Matched by: <strong className="text-[var(--text)]">{matchLabel}</strong>
                  </span>
                  {post.duplicate_reason && <span>· {post.duplicate_reason}</span>}
                </div>
              )}
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close dialog"
                className="inline-flex h-8 w-8 max-md:h-10 max-md:w-10 items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-ui cursor-pointer shrink-0"
              >
                <X size={15} strokeWidth={1.75} />
              </button>
            </Dialog.Close>
          </div>

          {post && (
            <>
              {/* Two plain columns with hairline divider */}
              <div className="mt-3 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[var(--hairline)] border-b border-[var(--hairline)] pb-4">
                {/* Column 1: This post */}
                <div className="pb-4 md:pb-0 md:pr-4 space-y-2.5">
                  <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-1.5">
                    <span className="text-[12px] font-semibold text-[var(--text)]">This post</span>
                    <span className="font-mono-tabular text-[11.5px] text-[var(--muted)]">
                      #{post.id} · {post.section}
                    </span>
                  </div>

                  <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[12px]">
                    <div>
                      <dt className="text-[11px] text-[var(--muted)]">Name</dt>
                      <dd className="font-medium truncate">{post.name || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[var(--muted)]">Account</dt>
                      <dd className="truncate">{post.account || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[var(--muted)]">Area</dt>
                      <dd className="truncate">{post.area || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[var(--muted)]">Posted D&amp;T</dt>
                      <dd className="font-mono-tabular text-[11.5px]">
                        {formatDateTime(post.posted_at)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[var(--muted)]">Captured D&amp;T</dt>
                      <dd className="font-mono-tabular text-[11.5px]">
                        {formatDateTime(post.captured_at)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[var(--muted)]">Status</dt>
                      <dd>
                        <StatusDot status={post.status} />
                      </dd>
                    </div>
                  </dl>

                  <div>
                    <div className="mb-1 text-[11.5px] font-medium text-[var(--muted)]">Post Text</div>
                    <div className="max-h-44 overflow-y-auto rounded-lg border border-[var(--hairline)] bg-[var(--bg)] p-3 text-[12.5px] leading-relaxed whitespace-pre-wrap">
                      {post.post_text}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-[var(--muted)]">Post Link</div>
                    <a
                      href={post.post_link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-0.5 inline-flex items-center gap-1 font-mono-tabular text-[11.5px] text-[var(--accent)] hover:underline break-all"
                    >
                      <span>{post.post_link}</span>
                      <ExternalLink size={11} strokeWidth={1.5} className="shrink-0" />
                    </a>
                  </div>
                </div>

                {/* Column 2: Original */}
                <div className="pt-4 md:pt-0 md:pl-4 space-y-2.5">
                  <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-1.5">
                    <span className="text-[12px] font-semibold text-[var(--text)]">Original</span>
                    <span className="font-mono-tabular text-[11.5px] text-[var(--muted)]">
                      {detailsQuery.isLoading
                        ? 'Loading...'
                        : originalDeleted
                          ? 'Original no longer exists'
                          : `#${liveOriginal?.id}`}
                    </span>
                  </div>

                  {!origDisplay ? (
                    <div className="py-4 text-[12px] text-[var(--muted)]">
                      Original post snapshot unavailable.
                    </div>
                  ) : (
                    <>
                      {/* Where the original lives now */}
                      <div className="border-b border-[var(--hairline)] pb-2 text-[12px] space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[var(--muted)]">
                            Location:{' '}
                            <strong className="text-[var(--text)]">{origDisplay.section}</strong>
                          </span>
                          <StatusDot status={origDisplay.status} />
                        </div>
                        {liveOriginal?.section_changed_at && (
                          <div
                            className="text-[11.5px] text-[var(--muted)]"
                            title={formatDateTime(liveOriginal.section_changed_at)}
                          >
                            Moved by {liveOriginal.section_changed_by_name || 'System'} ·{' '}
                            {formatRelativeTime(liveOriginal.section_changed_at)}
                          </div>
                        )}
                        {linkedLead && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11.5px]">
                            <span className="text-[var(--muted)]">
                              Converted lead:{' '}
                              <strong className="text-[var(--text)]">{linkedLead.cust_name}</strong>
                            </span>
                            <StatusDot status={linkedLead.lead_status} />
                          </div>
                        )}
                      </div>

                      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[12px]">
                        <div>
                          <dt className="text-[11px] text-[var(--muted)]">Name</dt>
                          <dd className="font-medium truncate">{origDisplay.name || '—'}</dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-[var(--muted)]">Account</dt>
                          <dd className="truncate">{origDisplay.account || '—'}</dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-[var(--muted)]">Area</dt>
                          <dd className="truncate">{origDisplay.area || '—'}</dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-[var(--muted)]">Posted D&amp;T</dt>
                          <dd className="font-mono-tabular text-[11.5px]">
                            {formatDateTime(origDisplay.posted_at)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-[var(--muted)]">Captured D&amp;T</dt>
                          <dd className="font-mono-tabular text-[11.5px]">
                            {formatDateTime(origDisplay.captured_at)}
                          </dd>
                        </div>
                      </dl>

                      <div>
                        <div className="mb-1 text-[11.5px] font-medium text-[var(--muted)]">Post Text</div>
                        <div className="max-h-44 overflow-y-auto rounded-lg border border-[var(--hairline)] bg-[var(--bg)] p-3 text-[12.5px] leading-relaxed whitespace-pre-wrap">
                          {origDisplay.post_text}
                        </div>
                      </div>

                      <div>
                        <div className="text-[11px] text-[var(--muted)]">Post Link</div>
                        <a
                          href={origDisplay.post_link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-0.5 inline-flex items-center gap-1 font-mono-tabular text-[11.5px] text-[var(--accent)] hover:underline break-all"
                        >
                          <span>{origDisplay.post_link}</span>
                          <ExternalLink size={11} strokeWidth={1.5} className="shrink-0" />
                        </a>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Footer Actions */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {liveOriginal && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        onOpenChange(false);
                        onOpenOriginal(liveOriginal);
                      }}
                    >
                      Open original
                    </Button>
                  )}
                  {post.section !== 'Duplicate' && (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={submitting}
                      onClick={() => void handleSendToDuplicate()}
                    >
                      Send to Duplicate
                    </Button>
                  )}
                  {post.duplicate_detected && (
                    <Button
                      type="button"
                      variant="primary"
                      disabled={submitting}
                      onClick={() => void handleNotDuplicate()}
                    >
                      {submitting ? 'Updating...' : 'Not a duplicate'}
                    </Button>
                  )}
                </div>

                <Dialog.Close asChild>
                  <Button type="button" variant="ghost">
                    Close
                  </Button>
                </Dialog.Close>
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
