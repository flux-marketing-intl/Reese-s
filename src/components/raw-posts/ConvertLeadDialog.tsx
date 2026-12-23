import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Phone, Plus, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { extractUsPhonesFromText, formatUsPhoneInput, normalizePhone } from '../../lib/format';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import type { InitialLead, RawPost, RawPostWirelessPhone } from '../../types/database';
import { suggestServiceFromRawPost } from '../../data/service-options';
import { ServiceCombobox } from '../service-combobox';
import { Button, Input, Textarea } from '../ui/Primitives';
import { StatusDot } from '../ui/StatusDot';
import { validateLeadForm } from '../leads/validateLeadForm';

interface ConvertLeadDialogProps {
  post: RawPost | null;
  initialPhone?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConverted: () => void;
  onNumberNotFound?: (post: RawPost) => Promise<void> | void;
  onLookupPhones?: (post: RawPost) => Promise<RawPost | null>;
  phoneLookupState?: 'idle' | 'active' | 'queued';
}

export function ConvertLeadDialog({
  post,
  initialPhone,
  open,
  onOpenChange,
  onConverted,
  onNumberNotFound,
  onLookupPhones,
  phoneLookupState = 'idle',
}: ConvertLeadDialogProps) {
  const { user } = useAuth();
  const { toast } = useToast();

  const [custName, setCustName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [extraPhones, setExtraPhones] = useState<string[]>([]);
  const [area, setArea] = useState('');
  const [service, setService] = useState('');
  const [postText, setPostText] = useState('');
  const [jobContext, setJobContext] = useState('');
  const [duplicateMatch, setDuplicateMatch] = useState<Pick<
    InitialLead,
    'id' | 'cust_name' | 'phone_number' | 'lead_status'
  > | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open && post) {
      setCustName(post.name || '');
      const textPhones = extractUsPhonesFromText(post.post_text || '');
      const firstActiveWireless = (post.phone_lookup_results ?? [])
        .flatMap((c) => c.phones)
        .find((ph) => !ph.isInactive)?.number;
      const primary = initialPhone || textPhones[0]?.number || firstActiveWireless || '';
      const primaryNorm = normalizePhone(primary);
      const extraFromText = textPhones
        .map((ph) => ph.number)
        .filter((num) => normalizePhone(num) !== primaryNorm);
      setPhoneNumber(primary);
      setExtraPhones(extraFromText);
      setArea(post.area || post.account_area || '');
      setService(suggestServiceFromRawPost(post.included_keyword, post.post_text));
      setPostText(post.post_text || '');
      setJobContext('');
      setDuplicateMatch(null);
      setError(null);
    }
  }, [open, post, initialPhone]);

  const applySuggestedPhone = (phone: RawPostWirelessPhone) => {
    const formatted = formatUsPhoneInput(phone.number);
    const currentNorm = normalizePhone(phoneNumber);
    const nextNorm = normalizePhone(formatted);
    if (!currentNorm || currentNorm === nextNorm) {
      setPhoneNumber(formatted);
      return;
    }
    if (!extraPhones.some((ep) => normalizePhone(ep) === nextNorm)) {
      setExtraPhones((prev) => [...prev, formatted]);
    }
  };

  const isLookupBusy = phoneLookupState !== 'idle';

  const handleFindPhonesClick = async () => {
    if (!post || !onLookupPhones || isLookupBusy) return;
    const requestedPostId = post.id;
    const updated = await onLookupPhones(post);
    if (!updated || post.id !== requestedPostId) return;
    const firstActive = (updated.phone_lookup_results ?? [])
      .flatMap((c) => c.phones)
      .find((ph) => !ph.isInactive)?.number;
    if (firstActive && !normalizePhone(phoneNumber)) {
      setPhoneNumber(formatUsPhoneInput(firstActive));
    }
  };

  useEffect(() => {
    if (!open) return;
    const candidates = [phoneNumber, ...extraPhones].filter(
      (p) => normalizePhone(p).replace(/\D/g, '').length >= 7,
    );
    if (candidates.length === 0) {
      setDuplicateMatch(null);
      return;
    }

    const timer = window.setTimeout(async () => {
      for (const candidate of candidates) {
        const { data } = await supabase.rpc('find_duplicate_lead_by_phone', {
          p_phone: candidate,
        });
        const match = Array.isArray(data) ? data[0] : null;
        if (match) {
          setDuplicateMatch(match as typeof duplicateMatch);
          return;
        }
      }
      setDuplicateMatch(null);
    }, 200);

    return () => window.clearTimeout(timer);
  }, [open, phoneNumber, extraPhones]);

  const handleSave = async (markAsDuplicate: boolean) => {
    if (!post) return;
    if (submitting) return;
    const validationError = validateLeadForm({
      custName, phoneNumber, extraPhones, area, service, jobContext, postText,
    });
    if (validationError) {
      setError(validationError);
      return;
    }
    setError(null);
    setSubmitting(true);

    const leadStatus = markAsDuplicate ? 'Duplicate' : 'New to Contact';
    const nextSection = markAsDuplicate ? 'Duplicate' : 'Initial Leads';
    const cleanExtraPhones = extraPhones.map((p) => p.trim());

    const { error: insertErr } = await supabase.from('initial_leads').insert({
      raw_post_id: post.id,
      cust_name: custName.trim(),
      phone_number: phoneNumber.trim(),
      extra_phones: cleanExtraPhones,
      area: area.trim(),
      service: service.trim(),
      lead_status: leadStatus,
      first_message: '',
      post_text: postText.trim(),
      job_context: jobContext.trim(),
      created_by: user?.id ?? null,
    });

    if (insertErr) {
      setSubmitting(false);
      setError(insertErr.message);
      return;
    }

    await supabase.from('raw_posts').update({ section: nextSection }).eq('id', post.id);

    setSubmitting(false);
    toast(markAsDuplicate ? 'Marked as Duplicate lead' : 'Converted to Initial Lead');
    onOpenChange(false);
    onConverted();
  };

  const handleNumberNotFound = async () => {
    if (!post || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      if (onNumberNotFound) {
        await onNumberNotFound(post);
      } else {
        const { error: moveErr } = await supabase
          .from('raw_posts')
          .update({ section: 'Number Not Found' })
          .eq('id', post.id);
        if (moveErr) throw moveErr;
        toast('Moved post to Number Not Found');
        onConverted();
      }
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to move post');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-label="Convert to Initial Lead"
          className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[min(500px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-5 text-[var(--text)]"
          style={{ boxShadow: 'var(--shadow-float)' }}
        >
          <div className="flex items-center justify-between pb-3.5 border-b border-[var(--hairline)]">
            <Dialog.Title className="text-[15.5px] font-semibold tracking-[-0.015em]">
              Convert to Initial Lead
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close dialog"
                className="inline-flex h-8 w-8 max-md:h-10 max-md:w-10 items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-ui cursor-pointer"
              >
                <X size={15} strokeWidth={1.75} />
              </button>
            </Dialog.Close>
          </div>

          <div className="mt-4 space-y-3.5">
            <div>
              <label htmlFor="convert-lead-name" className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]">
                Customer Name (required)
              </label>
              <Input id="convert-lead-name" required value={custName} onChange={(e) => setCustName(e.target.value)} />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label htmlFor="convert-lead-phone" className="block text-[12px] font-medium text-[var(--text-secondary)]">
                  Phone Number (required)
                </label>
                <button
                  type="button"
                  onClick={() => setExtraPhones((prev) => [...prev, ''])}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                >
                  <Plus size={12} strokeWidth={2} />
                  <span>Add extra phone</span>
                </button>
              </div>
              <Input id="convert-lead-phone" required
                type="tel"
                inputMode="tel"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(formatUsPhoneInput(e.target.value))}
                placeholder="(512) 555-0142"
                className="font-mono-tabular"
              />
              {extraPhones.length > 0 && (
                <div className="mt-2 space-y-2">
                  {extraPhones.map((extra, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      <Input
                        type="tel"
                        inputMode="tel"
                        required
                        value={extra}
                        onChange={(e) => {
                          const formatted = formatUsPhoneInput(e.target.value);
                          setExtraPhones((prev) =>
                            prev.map((item, i) => (i === idx ? formatted : item)),
                          );
                        }}
                        placeholder="(512) 555-0199"
                        aria-label={`Extra phone number ${idx + 1}`}
                        className="font-mono-tabular"
                      />
                      <button
                        type="button"
                        aria-label={`Remove extra phone ${idx + 1}`}
                        onClick={() =>
                          setExtraPhones((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="inline-flex h-9 w-9 max-md:h-10 max-md:w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--hairline)] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-ui cursor-pointer"
                      >
                        <X size={14} strokeWidth={1.75} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {duplicateMatch && (
                <div className="mt-2 rounded-lg border border-[var(--status-ochre)]/40 bg-[var(--status-ochre)]/8 px-3 py-2.5 text-[12.5px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Existing lead with this phone: <strong>{duplicateMatch.cust_name}</strong>
                    </span>
                    <StatusDot status={duplicateMatch.lead_status} />
                  </div>
                </div>
              )}

              {post &&
                (() => {
                  const textPhones = extractUsPhonesFromText(post.post_text || '');
                  if (textPhones.length === 0) return null;
                  return (
                    <div className="mt-2 rounded-[4px] border border-[var(--hairline)] bg-[var(--bg)] p-2 text-[12px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-[var(--muted)]">
                          Phone in Post Text
                        </span>
                        <span className="font-mono-tabular text-[11px] font-semibold text-[var(--status-ochre)]">
                          #{textPhones.length}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {textPhones.map((ph) => {
                          const isSelectedPrimary =
                            normalizePhone(phoneNumber) === normalizePhone(ph.number);
                          const isSelectedExtra = extraPhones.some(
                            (ep) => normalizePhone(ep) === normalizePhone(ph.number),
                          );
                          return (
                            <button
                              key={ph.e164}
                              type="button"
                              onClick={() => {
                                const currentNorm = normalizePhone(phoneNumber);
                                const nextNorm = normalizePhone(ph.number);
                                if (!currentNorm || currentNorm === nextNorm) {
                                  setPhoneNumber(ph.number);
                                  return;
                                }
                                if (!extraPhones.some((ep) => normalizePhone(ep) === nextNorm)) {
                                  setExtraPhones((prev) => [...prev, ph.number]);
                                }
                              }}
                              className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2 py-1 font-mono-tabular text-[12px] transition-ui cursor-pointer ${
                                isSelectedPrimary || isSelectedExtra
                                  ? 'border-[var(--status-ochre)] bg-[var(--status-ochre)]/10 text-[var(--text)] font-medium'
                                  : 'border-[var(--hairline)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-hover)]'
                              }`}
                            >
                              {ph.number}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

              {post && (post.status === 'Qualified' || (post.phone_lookup_results?.length ?? 0) > 0) && (
                <div className="mt-2 rounded-[4px] border border-[var(--hairline)] bg-[var(--bg)] p-2 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-[var(--muted)]">
                      TruePeopleSearch Wireless
                    </span>
                    {onLookupPhones && post.status === 'Qualified' && !post.duplicate_detected && (
                      <button
                        type="button"
                        disabled={isLookupBusy}
                        onClick={() => void handleFindPhonesClick()}
                        className="inline-flex items-center gap-1 text-[11.5px] text-[var(--accent)] hover:underline disabled:opacity-50 cursor-pointer"
                      >
                        <Phone size={11} strokeWidth={1.5} />
                        <span>
                          {phoneLookupState === 'active'
                            ? 'Searching…'
                            : phoneLookupState === 'queued'
                              ? 'Queued…'
                              : post.phone_lookup_status === 'idle'
                                ? 'Find Wireless Phones'
                                : 'Re-check'}
                        </span>
                      </button>
                    )}
                  </div>
                  {post.phone_lookup_status === 'error' && post.phone_lookup_error && (
                    <p className="mt-1 text-[11.5px] text-[var(--status-brick)]">
                      {post.phone_lookup_error}
                    </p>
                  )}
                  {(post.phone_lookup_results?.length ?? 0) === 0 ? (
                    <p className="mt-1 text-[11.5px] text-[var(--muted)]">
                      {post.phone_lookup_status === 'not_found'
                        ? 'No wireless numbers found.'
                        : 'Click Find Wireless Phones to search by name and area.'}
                    </p>
                  ) : (
                    <div className="mt-1.5 space-y-1.5">
                      {post.phone_lookup_results.map((cand, cIdx) => (
                        <div key={`${cand.personId || cand.fullName}-${cIdx}`} className="space-y-1">
                          <div className="text-[11px] text-[var(--muted)] truncate">
                            <span className="font-medium text-[var(--text)]">{cand.fullName}</span>
                            {cand.age !== null ? ` · ${cand.age}` : ''}
                            {cand.livesIn ? ` · ${cand.livesIn}` : ''}
                          </div>
                          <div className="space-y-1">
                            {cand.phones.map((ph) => {
                              const isSelectedPrimary =
                                normalizePhone(phoneNumber) === normalizePhone(ph.number);
                              const isSelectedExtra = extraPhones.some(
                                (ep) => normalizePhone(ep) === normalizePhone(ph.number),
                              );
                              return (
                                <button
                                  key={ph.e164}
                                  type="button"
                                  onClick={() => applySuggestedPhone(ph)}
                                  className={`flex w-full items-center justify-between gap-2 rounded-[4px] border px-2 py-1 text-left transition-ui cursor-pointer ${
                                    isSelectedPrimary || isSelectedExtra
                                      ? 'border-[var(--accent)] bg-[var(--surface-selected)]'
                                      : 'border-[var(--hairline)] bg-[var(--surface)] hover:bg-[var(--surface-hover)]'
                                  }`}
                                >
                                  <span
                                    className={`font-mono-tabular text-[12px] ${
                                      ph.isInactive
                                        ? 'text-[var(--muted)] line-through'
                                        : 'text-[var(--text)] font-medium'
                                    }`}
                                  >
                                    {ph.number}
                                  </span>
                                  <span className="font-mono-tabular text-[11px] text-[var(--muted)] truncate">
                                    {ph.lastReported ? `Last ${ph.lastReported}` : 'No date'}
                                    {ph.carrier ? ` · ${ph.carrier}` : ''}
                                    {ph.isPrimary ? ' · Primary' : ''}
                                    {ph.isInactive ? ' · Inactive' : ''}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="convert-lead-area" className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                  Area (required)
                </label>
                <Input id="convert-lead-area" required value={area} onChange={(e) => setArea(e.target.value)} />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                  Service (required)
                </label>
                <ServiceCombobox value={service} onChange={setService} ariaLabel="Service (required)" />
              </div>
            </div>

            <div>
              <label htmlFor="convert-lead-post-text" className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                Post Text (required)
              </label>
              <Textarea id="convert-lead-post-text" required
                rows={3}
                value={postText}
                onChange={(e) => setPostText(e.target.value)}
              />
            </div>

            <div>
              <label htmlFor="convert-lead-job-context" className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                Job Context (required)
              </label>
              <Textarea id="convert-lead-job-context" required
                rows={2}
                value={jobContext}
                onChange={(e) => setJobContext(e.target.value)}
                placeholder="Notes on scope, timing, or customer details..."
              />
            </div>

            {error && (
              <p role="alert" className="text-[12px] text-[var(--status-brick)]">
                {error}
              </p>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--hairline)]">
            <Button
              type="button"
              variant="secondary"
              disabled={submitting || post?.section === 'Number Not Found'}
              onClick={() => void handleNumberNotFound()}
            >
              Number Not Found
            </Button>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Dialog.Close asChild>
                <Button type="button" variant="secondary">
                  Cancel
                </Button>
              </Dialog.Close>
              {duplicateMatch && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={submitting}
                  onClick={() => void handleSave(true)}
                >
                  Mark as Duplicate
                </Button>
              )}
              <Button
                type="button"
                variant="primary"
                disabled={submitting}
                onClick={() => void handleSave(false)}
              >
                {submitting ? 'Saving...' : duplicateMatch ? 'Create anyway' : 'Create Initial Lead'}
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
