import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useToast } from '../../contexts/ToastContext';
import type { Technician } from '../../types/database';
import { ServiceCombobox } from '../service-combobox';
import { Button, Input, Textarea } from '../ui/Primitives';

interface TechnicianDialogProps {
  technician: Technician | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (saved: Technician) => void;
}

export function TechnicianDialog({
  technician,
  open,
  onOpenChange,
  onSaved,
}: TechnicianDialogProps) {
  const { toast } = useToast();
  const isEdit = Boolean(technician);

  const [techName, setTechName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [area, setArea] = useState('');
  const [service, setService] = useState('');
  const [chatLink, setChatLink] = useState('');
  const [remarks, setRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTechName(technician?.tech_name ?? '');
      setBusinessName(technician?.business_name ?? '');
      setPhoneNumber(technician?.phone_number ?? '');
      setArea(technician?.area ?? '');
      setService(technician?.service ?? '');
      setChatLink(technician?.chat_link ?? '');
      setRemarks(technician?.remarks ?? '');
      setError(null);
    }
  }, [open, technician]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!technician?.business_link && !techName.trim()) {
      setError('Technician name is required.');
      return;
    }
    if (technician?.business_link && !businessName.trim()) {
      setError('Business name is required.');
      return;
    }

    setError(null);
    setSubmitting(true);

    const payload = {
      tech_name: techName.trim(),
      business_name: businessName.trim(),
      phone_number: phoneNumber.trim(),
      area: area.trim(),
      service: service.trim(),
      chat_link: chatLink.trim(),
      remarks: remarks.trim(),
    };

    const res = isEdit && technician
      ? await supabase.from('technicians').update(payload).eq('id', technician.id).select('*').single()
      : await supabase.from('technicians').insert(payload).select('*').single();

    setSubmitting(false);
    if (res.error || !res.data) {
      setError(res.error?.message ?? 'Failed to save technician');
      return;
    }

    toast(isEdit ? 'Technician updated' : 'Technician added');
    onOpenChange(false);
    onSaved(res.data as Technician);
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-label={isEdit ? 'Edit Technician' : 'Add Technician'}
          className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[min(500px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-5 text-[var(--text)]"
          style={{ boxShadow: 'var(--shadow-float)' }}
        >
          <div className="flex items-center justify-between pb-3.5 border-b border-[var(--hairline)]">
            <Dialog.Title className="text-[15.5px] font-semibold tracking-[-0.015em]">
              {isEdit ? 'Edit Technician' : 'Add Technician'}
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

          <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                  Tech Name
                </label>
                <Input
                  autoFocus
                  required={!technician?.business_link}
                  value={techName}
                  onChange={(e) => setTechName(e.target.value)}
                  placeholder="Carlos Delgado"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                  Business Name
                </label>
                <Input
                  required={Boolean(technician?.business_link)}
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder="Delgado Plumbing"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                  Phone Number
                </label>
                <Input
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="+1 512-555-0201"
                  className="font-mono-tabular"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                  Chat Link
                </label>
                <Input
                  value={chatLink}
                  onChange={(e) => setChatLink(e.target.value)}
                  placeholder="https://wa.me/15125550201"
                  className="font-mono-tabular"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                  Area
                </label>
                <Input
                  value={area}
                  onChange={(e) => setArea(e.target.value)}
                  placeholder="North Austin, TX"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                  Service
                </label>
                <ServiceCombobox value={service} onChange={setService} />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                Remarks
              </label>
              <Textarea
                rows={3}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Performance notes, availability, pricing..."
              />
            </div>

            {error && (
              <p role="alert" className="text-[12px] text-[var(--status-brick)]">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--hairline)]">
              <Dialog.Close asChild>
                <Button type="button" variant="secondary">
                  Cancel
                </Button>
              </Dialog.Close>
              <Button type="submit" variant="primary" disabled={submitting}>
                {submitting ? 'Saving...' : isEdit ? 'Save changes' : 'Add Technician'}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
