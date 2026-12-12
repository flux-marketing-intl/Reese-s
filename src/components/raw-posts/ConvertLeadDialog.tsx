import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Plus, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatUsPhoneInput, normalizePhone } from '../../lib/format';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import type { InitialLead, RawPost } from '../../types/database';
import { Button, Input, Textarea } from '../ui/Primitives';
import { StatusDot } from '../ui/StatusDot';

function extractPhoneFromText(text: string): string {
  const match = text.match(/(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/);
  return match ? formatUsPhoneInput(match[0].trim()) : '';
}

interface ConvertLeadDialogProps {
  post: RawPost | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConverted: () => void;
  onNumberNotFound?: (post: RawPost) => Promise<void> | void;
}

export function ConvertLeadDialog({
  post,
  open,
  onOpenChange,
  onConverted,
  onNumberNotFound,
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
      setPhoneNumber(extractPhoneFromText(post.post_text || ''));
      setExtraPhones([]);
      setArea(post.area || post.account_area || '');
      setService(post.included_keyword || '');
      setPostText(post.post_text || '');
      setJobContext('');
      setDuplicateMatch(null);
      setError(null);
    }
  }, [open, post]);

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
    if (!custName.trim() || !phoneNumber.trim()) {
      setError('Customer name and phone number are required.');
      return;
    }
    setError(null);
    setSubmitting(true);

    const leadStatus = markAsDuplicate ? 'Duplicate' : 'New to Contact';
    const nextSection = markAsDuplicate ? 'Duplicate' : 'Initial Leads';
    const cleanExtraPhones = extraPhones.map((p) => p.trim()).filter(Boolean);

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
              <label className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]">
                Cust Name
              </label>
              <Input value={custName} onChange={(e) => setCustName(e.target.value)} />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="block text-[12px] font-medium text-[var(--text-secondary)]">
                  Phone Number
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
              <Input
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
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                  Area
                </label>
                <Input value={area} onChange={(e) => setArea(e.target.value)} />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                  Service
                </label>
                <Input value={service} onChange={(e) => setService(e.target.value)} />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                Post Text
              </label>
              <Textarea
                rows={3}
                value={postText}
                onChange={(e) => setPostText(e.target.value)}
              />
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                Job Context
              </label>
              <Textarea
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
