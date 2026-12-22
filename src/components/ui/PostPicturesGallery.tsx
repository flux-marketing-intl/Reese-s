import { Copy } from 'lucide-react';
import { formatShortUrl } from '../../lib/format';

interface PostPicturesGalleryProps {
  images: string[];
  onCopyUrl: (url: string, label: string) => Promise<void> | void;
  showEmpty?: boolean;
  emptyText?: string;
}

/** Displays post image thumbnails, external links, and one-click URL copy buttons. */
export function PostPicturesGallery({
  images,
  onCopyUrl,
  showEmpty = true,
  emptyText = 'No pictures attached.',
}: PostPicturesGalleryProps) {
  if (images.length === 0 && !showEmpty) {
    return null;
  }

  return (
    <div className="space-y-2.5">
      <div className="text-[11.5px] font-medium text-[var(--muted)]">
        Pictures ({images.length})
      </div>
      {images.length === 0 ? (
        <div className="text-[12.5px] text-[var(--muted)]">{emptyText}</div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {images.map((imgUrl, idx) => (
              <a
                key={imgUrl}
                href={imgUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="block h-20 w-20 overflow-hidden rounded-lg border border-[var(--hairline)] bg-[var(--surface-subtle)] hover:border-[var(--accent)] transition-ui"
                title={imgUrl}
              >
                <img
                  src={imgUrl}
                  alt={`Post attachment ${idx + 1}`}
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              </a>
            ))}
          </div>
          <ul className="space-y-1">
            {images.map((imgUrl) => (
              <li key={imgUrl} className="flex items-center justify-between gap-2 min-w-0">
                <a
                  href={imgUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono-tabular text-[11.5px] text-[var(--accent)] hover:underline truncate"
                  title={imgUrl}
                >
                  {formatShortUrl(imgUrl)}
                </a>
                <button
                  type="button"
                  aria-label="Copy image URL"
                  onClick={() => void onCopyUrl(imgUrl, 'Image URL')}
                  className="shrink-0 p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Copy size={12} strokeWidth={1.5} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
