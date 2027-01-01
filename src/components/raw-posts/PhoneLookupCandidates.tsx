import { Copy, ExternalLink, MapPin } from 'lucide-react';
import { normalizePhone } from '../../lib/format';
import type { RawPostPhoneCandidate, RawPostWirelessPhone } from '../../types/database';

function isWirelessType(type: string | null | undefined): boolean {
  return /wireless|mobile|cell/i.test(type ?? '');
}

function getPhoneTypeLabel(type: string | null | undefined): string {
  const trimmed = (type ?? '').trim();
  if (!trimmed) return 'Unknown';
  if (/wireless|mobile|cell/i.test(trimmed)) return 'Wireless';
  if (/voip/i.test(trimmed)) return 'Voip';
  if (/landline|fixed/i.test(trimmed)) return 'Landline';
  return trimmed;
}

function getPhoneTypeBadgeStyle(typeLabel: string): { color: string; borderColor: string } {
  if (typeLabel === 'Wireless') {
    return { color: 'var(--status-olive)', borderColor: 'var(--status-olive)' };
  }
  if (typeLabel === 'Voip') {
    return { color: 'var(--status-ochre)', borderColor: 'var(--status-ochre)' };
  }
  return { color: 'var(--status-stone)', borderColor: 'var(--hairline)' };
}

export function pickPreferredLookupPhone(
  candidates: RawPostPhoneCandidate[],
): string | undefined {
  const allPhones = candidates.flatMap((c) => c.phones);
  return (
    allPhones.find((ph) => !ph.isInactive && isWirelessType(ph.type))?.number ??
    allPhones.find((ph) => !ph.isInactive)?.number
  );
}

export function summarizeLookupPhones(candidates: RawPostPhoneCandidate[]) {
  let total = 0;
  let wireless = 0;
  let voip = 0;
  let landline = 0;

  for (const cand of candidates) {
    for (const ph of cand.phones) {
      total++;
      const label = getPhoneTypeLabel(ph.type);
      if (label === 'Wireless') wireless++;
      else if (label === 'Voip') voip++;
      else if (label === 'Landline') landline++;
    }
  }

  return { profiles: candidates.length, total, wireless, voip, landline };
}

export function formatPhoneLookupSummaryTitle(candidates: RawPostPhoneCandidate[]): string {
  const s = summarizeLookupPhones(candidates);
  const typeParts: string[] = [];
  if (s.wireless) typeParts.push(`${s.wireless} Wireless`);
  if (s.voip) typeParts.push(`${s.voip} Voip`);
  if (s.landline) typeParts.push(`${s.landline} Landline`);
  const base = `${s.total} phone number${s.total === 1 ? '' : 's'} across ${s.profiles} profile${s.profiles === 1 ? '' : 's'}`;
  return typeParts.length > 0 ? `${base} (${typeParts.join(', ')})` : base;
}

interface PhoneLookupCandidatesProps {
  candidates: RawPostPhoneCandidate[];
  mode: 'drawer' | 'picker';
  selectedPrimaryPhone?: string;
  selectedExtraPhones?: string[];
  onSelectPhone?: (phone: RawPostWirelessPhone) => void;
  onCopyText?: (text: string, label: string) => void;
  onUsePhone?: (phone: RawPostWirelessPhone) => void;
}

export function PhoneLookupCandidates({
  candidates,
  mode,
  selectedPrimaryPhone = '',
  selectedExtraPhones = [],
  onSelectPhone,
  onCopyText,
  onUsePhone,
}: PhoneLookupCandidatesProps) {
  const visibleCandidates = candidates.slice(0, 5);
  const isPicker = mode === 'picker';

  return (
    <div
      className={
        isPicker
          ? 'mt-1.5 space-y-2 max-h-64 overflow-y-auto pr-0.5'
          : 'space-y-2.5'
      }
    >
      {visibleCandidates.map((cand, idx) => {
        const showStreetAddress =
          Boolean(cand.currentAddress) &&
          cand.currentAddress!.trim().toLowerCase() !== cand.livesIn.trim().toLowerCase();

        return (
          <div
            key={`${cand.personId || cand.fullName}-${idx}`}
            className="rounded-[4px] border border-[var(--hairline)] bg-[var(--bg)] p-2.5 space-y-1.5"
          >
            <div className="flex items-start justify-between gap-2 text-[12px]">
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {visibleCandidates.length > 1 && (
                    <span className="font-mono-tabular text-[10.5px] font-semibold text-[var(--muted)]">
                      #{idx + 1}
                    </span>
                  )}
                  <span className="font-medium text-[var(--text)]">{cand.fullName}</span>
                  {cand.age !== null && (
                    <span className="text-[var(--muted)]">· {cand.age}</span>
                  )}
                  {cand.livesIn && (
                    <span className="text-[var(--muted)]">· {cand.livesIn}</span>
                  )}
                </div>

                {showStreetAddress && cand.currentAddress && (
                  <div className="flex items-center gap-1 text-[11px] text-[var(--muted)]">
                    <MapPin size={11} strokeWidth={1.5} className="shrink-0" />
                    <span className="truncate" title={cand.currentAddress}>
                      {cand.currentAddress}
                    </span>
                    {!isPicker && onCopyText && (
                      <button
                        type="button"
                        aria-label={`Copy address ${cand.currentAddress}`}
                        onClick={() => onCopyText(cand.currentAddress!, 'Address')}
                        className="p-0.5 rounded text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer shrink-0"
                      >
                        <Copy size={11} strokeWidth={1.5} />
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0 font-mono-tabular text-[11px] text-[var(--muted)]">
                {cand.mostLikely && (
                  <span className="text-[var(--accent)]">Most likely</span>
                )}
                {cand.matchConfidence !== null && (
                  <span>{cand.matchConfidence}%</span>
                )}
                {cand.profileUrl && (
                  <a
                    href={cand.profileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Open TruePeopleSearch profile"
                    className="text-[var(--muted)] hover:text-[var(--accent)]"
                  >
                    <ExternalLink size={12} strokeWidth={1.5} />
                  </a>
                )}
              </div>
            </div>

            <ul className={isPicker ? 'space-y-1' : 'divide-y divide-[var(--hairline)]'}>
              {cand.phones.map((ph) => {
                const typeLabel = getPhoneTypeLabel(ph.type);
                const badgeStyle = getPhoneTypeBadgeStyle(typeLabel);
                const isSelectedPrimary =
                  isPicker &&
                  normalizePhone(selectedPrimaryPhone) === normalizePhone(ph.number);
                const isSelectedExtra =
                  isPicker &&
                  selectedExtraPhones.some(
                    (ep) => normalizePhone(ep) === normalizePhone(ph.number),
                  );

                const metadataBlock = (
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`font-mono-tabular text-[12.5px] ${
                          ph.isInactive
                            ? 'text-[var(--muted)] line-through'
                            : 'text-[var(--text)] font-medium'
                        }`}
                      >
                        {ph.number}
                      </span>
                      <span
                        className="rounded-[3px] border px-1.5 py-[1px] font-mono-tabular text-[10px] font-medium leading-tight"
                        style={badgeStyle}
                      >
                        {typeLabel}
                      </span>
                      <span
                        className="font-mono-tabular text-[10.5px] font-medium"
                        style={{
                          color: ph.isInactive
                            ? 'var(--status-brick)'
                            : 'var(--status-olive)',
                        }}
                      >
                        {ph.isInactive ? 'Inactive' : 'Active'}
                      </span>
                      <span className="font-mono-tabular text-[11px] text-[var(--muted)]">
                        {ph.lastReported ? `· Last ${ph.lastReported}` : '· No year'}
                      </span>
                      {ph.isPrimary && (
                        <span className="font-mono-tabular text-[10.5px] font-medium text-[var(--accent)]">
                          · Primary
                        </span>
                      )}
                    </div>
                    {ph.carrier && (
                      <div className="text-[11px] text-[var(--muted)] truncate">
                        {ph.carrier}
                      </div>
                    )}
                  </div>
                );

                if (isPicker) {
                  return (
                    <li key={ph.e164}>
                      <button
                        type="button"
                        onClick={() => onSelectPhone?.(ph)}
                        className={`flex w-full items-center justify-between gap-2 rounded-[4px] border px-2 py-1.5 text-left transition-ui cursor-pointer ${
                          isSelectedPrimary || isSelectedExtra
                            ? 'border-[var(--accent)] bg-[var(--surface-selected)]'
                            : 'border-[var(--hairline)] bg-[var(--surface)] hover:bg-[var(--surface-hover)]'
                        }`}
                      >
                        {metadataBlock}
                      </button>
                    </li>
                  );
                }

                return (
                  <li
                    key={ph.e164}
                    className="flex items-center justify-between gap-2 py-1.5 first:pt-1 last:pb-0"
                  >
                    {metadataBlock}
                    <div className="flex items-center gap-1.5 shrink-0">
                      {onCopyText && (
                        <button
                          type="button"
                          aria-label={`Copy ${ph.number}`}
                          onClick={() => onCopyText(ph.number, 'Phone number')}
                          className="p-1 rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
                        >
                          <Copy size={12} strokeWidth={1.5} />
                        </button>
                      )}
                      {onUsePhone && (
                        <button
                          type="button"
                          onClick={() => onUsePhone(ph)}
                          className="text-[11.5px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                        >
                          Use
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
