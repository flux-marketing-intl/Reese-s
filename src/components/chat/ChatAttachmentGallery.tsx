import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, Paperclip, X, ZoomIn } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import type { ChatAttachmentMeta } from '../../types/database';

function isImageAttachment(att: ChatAttachmentMeta): boolean {
  if (!att.storage_path) return false;
  if (!att.mime) return true;
  return att.mime.toLowerCase().startsWith('image/');
}

function formatAttachmentBytes(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function useSignedAttachmentUrl(storagePath?: string) {
  return useQuery<string | null>({
    queryKey: ['chat', 'attachment-url', storagePath],
    enabled: Boolean(storagePath),
    staleTime: 45 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
    retry: 1,
    queryFn: async () => {
      const { data, error } = await supabase.storage
        .from('chat-attachments')
        .createSignedUrl(storagePath as string, 3600);
      if (error || !data?.signedUrl) {
        throw error ?? new Error('Failed to sign attachment URL');
      }
      return data.signedUrl;
    },
  });
}

function AttachmentThumbnail({
  attachment,
  outgoing,
  onOpen,
}: {
  attachment: ChatAttachmentMeta;
  outgoing: boolean;
  onOpen: () => void;
}) {
  const isImg = isImageAttachment(attachment);
  const urlQuery = useSignedAttachmentUrl(isImg ? attachment.storage_path : undefined);
  const [imgFailed, setImgFailed] = useState(false);

  if (!isImg || imgFailed || urlQuery.isError) {
    return (
      <span className="inline-flex items-center gap-1 text-[11.5px] opacity-90">
        <Paperclip size={11} />
        {attachment.name || attachment.mime || 'Attachment'}
      </span>
    );
  }

  const aspectRatio =
    attachment.width && attachment.height ? `${attachment.width} / ${attachment.height}` : undefined;

  if (urlQuery.isPending || !urlQuery.data) {
    return (
      <div
        aria-label="Loading chat photo"
        style={aspectRatio ? { aspectRatio, width: 180 } : { width: 180, height: 135 }}
        className={`max-h-[210px] max-w-full animate-pulse rounded-xl ${
          outgoing ? 'bg-white/20' : 'bg-[var(--surface-hover)]'
        }`}
      />
    );
  }

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`View ${attachment.name || 'image'}`}
      className={`group relative block overflow-hidden rounded-xl border text-left cursor-pointer focus:outline-none focus:ring-2 focus:ring-[var(--accent)] ${
        outgoing ? 'border-white/20 bg-black/10' : 'border-[var(--hairline)] bg-[var(--surface)]'
      }`}
    >
      <img
        src={urlQuery.data}
        alt={attachment.name || 'Chat photo'}
        loading="lazy"
        onError={() => setImgFailed(true)}
        style={aspectRatio ? { aspectRatio } : undefined}
        className="block max-h-[220px] max-w-[215px] w-auto object-cover transition-transform duration-150 group-hover:scale-[1.02]"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute right-1.5 bottom-1.5 inline-flex h-6 w-6 items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100"
      >
        <ZoomIn size={12} />
      </span>
    </button>
  );
}

function ChatImageLightbox({
  items,
  initialIndex,
  onClose,
}: {
  items: ChatAttachmentMeta[];
  initialIndex: number;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(initialIndex);
  const current = items[index] ?? items[0];
  const urlQuery = useSignedAttachmentUrl(current?.storage_path);
  const hasMultiple = items.length > 1;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (hasMultiple && e.key === 'ArrowLeft') {
        e.preventDefault();
        setIndex((i) => (i - 1 + items.length) % items.length);
      } else if (hasMultiple && e.key === 'ArrowRight') {
        e.preventDefault();
        setIndex((i) => (i + 1) % items.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasMultiple, items.length, onClose]);

  if (!current) return null;

  const sizeLabel = formatAttachmentBytes(current.size);
  const dimsLabel = current.width && current.height ? `${current.width}×${current.height}` : '';
  const metaLabel = [dimsLabel, sizeLabel].filter(Boolean).join(' · ');

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={current.name || 'Image preview'}
      onClick={onClose}
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-black/85 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="mb-3 flex w-full max-w-4xl items-center justify-between gap-3 text-white"
      >
        <div className="min-w-0">
          <div className="truncate text-[13.5px] font-medium">
            {current.name || 'Chat photo'}
          </div>
          {(metaLabel || hasMultiple) && (
            <div className="font-mono-tabular text-[11px] text-white/70">
              {[hasMultiple ? `${index + 1} / ${items.length}` : '', metaLabel]
                .filter(Boolean)
                .join(' · ')}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {urlQuery.data && (
            <a
              href={urlQuery.data}
              download={current.name || 'chat-image.jpg'}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white/10 px-2.5 text-[12px] text-white hover:bg-white/20"
            >
              <Download size={14} />
              Open
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close image preview"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[82vh] max-w-4xl items-center justify-center"
      >
        {hasMultiple && (
          <button
            type="button"
            aria-label="Previous image"
            onClick={() => setIndex((i) => (i - 1 + items.length) % items.length)}
            className="mr-2 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 cursor-pointer"
          >
            <ChevronLeft size={18} />
          </button>
        )}

        {urlQuery.data ? (
          <img
            src={urlQuery.data}
            alt={current.name || 'Chat photo'}
            className="max-h-[82vh] max-w-[85vw] rounded-lg object-contain shadow-2xl"
          />
        ) : (
          <div className="flex h-48 w-64 items-center justify-center rounded-lg bg-white/10 text-[12.5px] text-white/75">
            {urlQuery.isError ? 'Failed to load image' : 'Loading…'}
          </div>
        )}

        {hasMultiple && (
          <button
            type="button"
            aria-label="Next image"
            onClick={() => setIndex((i) => (i + 1) % items.length)}
            className="ml-2 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 cursor-pointer"
          >
            <ChevronRight size={18} />
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}

export function ChatAttachmentList({
  attachments,
  outgoing,
  hasBody,
}: {
  attachments: ChatAttachmentMeta[];
  outgoing: boolean;
  hasBody: boolean;
}) {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const imageItems = attachments.filter(isImageAttachment);

  if (attachments.length === 0) return null;

  return (
    <>
      <div className={`flex flex-col gap-1.5 ${hasBody ? 'mt-1.5' : ''}`}>
        {attachments.map((att, i) => {
          const imgIdx = imageItems.indexOf(att);
          return (
            <AttachmentThumbnail
              key={att.attachment_id || att.storage_path || `${att.name ?? 'att'}-${i}`}
              attachment={att}
              outgoing={outgoing}
              onOpen={() => {
                if (imgIdx >= 0) setLightboxIndex(imgIdx);
              }}
            />
          );
        })}
      </div>
      {lightboxIndex !== null && imageItems.length > 0 && (
        <ChatImageLightbox
          items={imageItems}
          initialIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </>
  );
}
