import { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { downloadCsv, normalizeSheetHeader, parseCsvRecords } from '../../lib/csv';
import { formatDateTime } from '../../lib/format';
import { useToast } from '../../contexts/ToastContext';
import type { BrowserProfile, LaunchHistoryEntry, ProfilePriority } from '../../types/database';
import { Button, Input, Textarea } from '../ui/Primitives';

type FileFormat = 'xlsx' | 'csv';

const PROFILE_SHEET_HEADERS = [
  'account name',
  'profile id',
  'account area',
  'latitude',
  'longitude',
] as const;

type ProfileSheetRow = Record<(typeof PROFILE_SHEET_HEADERS)[number], string | number>;

function toSheetRow(profile: BrowserProfile): ProfileSheetRow {
  return {
    'account name': profile.profile_name,
    'profile id': profile.ix_profile_id,
    'account area': profile.account_area ?? '',
    latitude: profile.latitude ?? '',
    longitude: profile.longitude ?? '',
  };
}

function validateSheetRows(rawRows: Record<string, unknown>[]) {
  if (rawRows.length === 0) throw new Error('The selected file has no profile rows.');
  const missingHeaders = PROFILE_SHEET_HEADERS.filter((h) => !(h in rawRows[0]));
  if (missingHeaders.length > 0) {
    throw new Error(`Missing required column header: ${missingHeaders.join(', ')}`);
  }

  return rawRows.map((row, index) => {
    const rowNumber = index + 2;
    const accountName = String(row['account name'] ?? '').trim();
    const profileId = String(row['profile id'] ?? '').trim();
    const accountArea = String(row['account area'] ?? '').trim();
    const latitude = Number(row.latitude);
    const longitude = Number(row.longitude);

    if (!accountName) throw new Error(`Row ${rowNumber}: account name is required.`);
    if (!profileId) throw new Error(`Row ${rowNumber}: profile id is required.`);
    if (!accountArea) throw new Error(`Row ${rowNumber}: account area is required.`);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
      throw new Error(`Row ${rowNumber}: latitude must be between -90 and 90.`);
    }
    if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      throw new Error(`Row ${rowNumber}: longitude must be between -180 and 180.`);
    }

    return {
      profile_name: accountName,
      ix_profile_id: profileId,
      account_area: accountArea,
      latitude,
      longitude,
    };
  });
}

async function downloadProfilesSheet(
  filenameBase: string,
  format: FileFormat,
  rows: ProfileSheetRow[],
) {
  if (format === 'csv') {
    const headers = [...PROFILE_SHEET_HEADERS];
    downloadCsv(
      `${filenameBase}.csv`,
      headers,
      rows.map((r) => headers.map((h) => r[h] ?? '')),
    );
    return;
  }

  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Browser Profiles');
  worksheet.columns = PROFILE_SHEET_HEADERS.map((h) => ({ header: h, key: h }));
  rows.forEach((row) => worksheet.addRow(row));
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filenameBase}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function ProfileFormDialog({
  userId,
  profile,
  open,
  onOpenChange,
  onSaved,
}: {
  userId: string | null;
  profile: BrowserProfile | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const [profileId, setProfileId] = useState(profile?.ix_profile_id ?? '');
  const [profileName, setProfileName] = useState(profile?.profile_name ?? '');
  const [groupName, setGroupName] = useState(profile?.group_name ?? '');
  const [accountArea, setAccountArea] = useState(profile?.account_area ?? '');
  const [latitude, setLatitude] = useState(profile?.latitude?.toString() ?? '');
  const [longitude, setLongitude] = useState(profile?.longitude?.toString() ?? '');
  const [priority, setPriority] = useState<ProfilePriority>(profile?.profile_priority ?? 'none');
  const [isActive, setIsActive] = useState<boolean>(profile?.is_active ?? true);
  const [notes, setNotes] = useState(profile?.notes ?? '');
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = profileId.trim();
    const name = profileName.trim();
    const area = accountArea.trim();
    const lat = parseFloat(latitude.trim());
    const lng = parseFloat(longitude.trim());

    if (!id) return toast('ixBrowser Profile ID is required', 'error');
    if (!name) return toast('Profile name is required', 'error');
    if (!area) return toast('Account Area is required', 'error');
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      return toast('Latitude must be between -90 and 90', 'error');
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      return toast('Longitude must be between -180 and 180', 'error');
    }

    setSaving(true);
    const values = {
      ix_profile_id: id,
      profile_name: name,
      group_name: groupName.trim() || null,
      account_area: area,
      latitude: lat,
      longitude: lng,
      profile_priority: priority,
      is_active: isActive,
      notes: notes.trim() || null,
    };

    const { error } = profile
      ? await supabase.from('browser_profiles').update(values).eq('id', profile.id)
      : await supabase.from('browser_profiles').insert({
          ...values,
          created_by: userId,
        });
    setSaving(false);

    if (error) {
      toast(error.message, 'error');
      return;
    }

    toast(profile ? 'Profile updated' : 'Profile saved');
    onOpenChange(false);
    onSaved();
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-label={profile ? 'Edit ixBrowser Profile' : 'Add ixBrowser Profile'}
          className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[min(460px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-5 text-[var(--text)]"
          style={{ boxShadow: 'var(--shadow-float)' }}
        >
          <div className="flex items-center justify-between pb-3 border-b border-[var(--hairline)]">
            <Dialog.Title className="text-[15.5px] font-semibold tracking-[-0.015em]">
              {profile ? 'Edit ixBrowser Profile' : 'Add ixBrowser Profile'}
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close dialog"
                className="inline-flex h-8 w-8 max-md:h-10 max-md:w-10 items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-ui cursor-pointer"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </Dialog.Close>
          </div>

          <p className="mt-2.5 text-[12px] text-[var(--muted)]">
            Only Group is optional. Coordinates plot the profile on Coverage Map with a 50-mile radius.
          </p>

          <form onSubmit={(e) => void handleSave(e)} className="mt-3 space-y-3">
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                ixBrowser Profile ID *
              </label>
              <Input
                autoFocus
                value={profileId}
                onChange={(e) => setProfileId(e.target.value)}
                placeholder="e.g. 1042"
                className="font-mono-tabular"
              />
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                Profile Name *
              </label>
              <Input
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="e.g. Grady Law"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                  Group (optional)
                </label>
                <Input
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="e.g. Morning Batch"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                  Account Area *
                </label>
                <Input
                  value={accountArea}
                  onChange={(e) => setAccountArea(e.target.value)}
                  placeholder="e.g. Springfield, MO"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                  Status
                </label>
                <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Profile status">
                  <button
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setIsActive(true)}
                    className={`flex h-9 max-md:h-10 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[12.5px] font-medium cursor-pointer transition-ui ${
                      isActive
                        ? 'border-[var(--status-olive)]/50 bg-[var(--status-olive)]/12 text-[var(--text)]'
                        : 'border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="h-[6px] w-[6px] rounded-full"
                      style={{ backgroundColor: 'var(--status-olive)' }}
                    />
                    <span>Active</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={!isActive}
                    onClick={() => setIsActive(false)}
                    className={`flex h-9 max-md:h-10 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[12.5px] font-medium cursor-pointer transition-ui ${
                      !isActive
                        ? 'border-[var(--border-strong)] bg-[var(--surface-selected)] text-[var(--text)]'
                        : 'border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="h-[6px] w-[6px] rounded-full"
                      style={{ backgroundColor: 'var(--status-stone)' }}
                    />
                    <span>Inactive</span>
                  </button>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                  Priority
                </label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as ProfilePriority)}
                  className="h-9 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-3 text-[13px] text-[var(--text)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none transition-ui"
                >
                  <option value="none">No priority</option>
                  <option value="first">1st Priority</option>
                  <option value="second">2nd Priority</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                  Latitude *
                </label>
                <Input
                  value={latitude}
                  onChange={(e) => setLatitude(e.target.value)}
                  placeholder="37.2090"
                  inputMode="decimal"
                  className="font-mono-tabular"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                  Longitude *
                </label>
                <Input
                  value={longitude}
                  onChange={(e) => setLongitude(e.target.value)}
                  placeholder="-93.2923"
                  inputMode="decimal"
                  className="font-mono-tabular"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                Notes
              </label>
              <Textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional notes about this profile..."
              />
            </div>

            <div className="pt-3 border-t border-[var(--hairline)] flex items-center justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={saving}>
                {saving ? 'Saving...' : profile ? 'Save Changes' : 'Save Profile'}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ImportProfilesDialog({
  open,
  userId,
  onOpenChange,
  onImported,
}: {
  open: boolean;
  userId: string | null;
  onOpenChange: (open: boolean) => void;
  onImported: () => void;
}) {
  const { toast } = useToast();
  const [format, setFormat] = useState<FileFormat>('xlsx');
  const [file, setFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);

  const readRows = async (): Promise<Record<string, unknown>[]> => {
    if (!file) throw new Error('Choose a file to import.');
    if (format === 'csv') return parseCsvRecords(await file.text());

    const buffer = await file.arrayBuffer();
    const ExcelJS = (await import('exceljs')).default;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const worksheet = workbook.worksheets[0];
    if (!worksheet) throw new Error('The workbook does not contain any sheets.');

    const rows: Record<string, unknown>[] = [];
    const headers: string[] = [];
    worksheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) {
        const values = row.values as unknown[];
        for (let i = 1; i < values.length; i++) {
          headers.push(normalizeSheetHeader(values[i]));
        }
      } else {
        const obj: Record<string, unknown> = {};
        for (let i = 0; i < headers.length; i++) {
          const cellValue = row.getCell(i + 1).value;
          let val: unknown = cellValue;
          if (cellValue && typeof cellValue === 'object') {
            if ('result' in cellValue) val = (cellValue as { result: unknown }).result;
            else if ('text' in cellValue) val = (cellValue as { text: unknown }).text;
          }
          obj[headers[i]] = val ?? '';
        }
        rows.push(obj);
      }
    });
    return rows;
  };

  const handleImport = async () => {
    setImporting(true);
    try {
      if (!userId) throw new Error('You must be signed in to import profiles.');
      const parsed = validateSheetRows(await readRows());

      const dedup = new Map<string, (typeof parsed)[number] & { created_by: string }>();
      let skippedDupes = 0;
      for (const row of parsed) {
        if (dedup.has(row.ix_profile_id)) {
          skippedDupes++;
        } else {
          dedup.set(row.ix_profile_id, { ...row, created_by: userId });
        }
      }

      const rows = Array.from(dedup.values());
      for (let i = 0; i < rows.length; i += 50) {
        const batch = rows.slice(i, i + 50);
        const { error } = await supabase.from('browser_profiles').upsert(batch, {
          onConflict: 'ix_profile_id',
          ignoreDuplicates: false,
        });
        if (error) throw new Error(error.message);
      }

      toast(
        skippedDupes > 0
          ? `Imported ${rows.length} · skipped ${skippedDupes} duplicate profile IDs`
          : `Imported ${rows.length} ${rows.length === 1 ? 'profile' : 'profiles'}`,
      );
      setFile(null);
      onOpenChange(false);
      onImported();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Import failed', 'error');
    } finally {
      setImporting(false);
    }
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!importing) onOpenChange(next);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-label="Import Profiles"
          className="fixed left-1/2 top-1/2 z-50 w-[min(440px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-5 text-[var(--text)]"
          style={{ boxShadow: 'var(--shadow-float)' }}
        >
          <div className="flex items-center justify-between pb-3 border-b border-[var(--hairline)]">
            <Dialog.Title className="text-[15.5px] font-semibold tracking-[-0.015em]">Import Profiles</Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close dialog"
                className="inline-flex h-8 w-8 max-md:h-10 max-md:w-10 items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-ui cursor-pointer"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </Dialog.Close>
          </div>

          <div className="mt-3 space-y-3">
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">Format</label>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value as FileFormat)}
                className="h-9 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-3 text-[13px] text-[var(--text)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none transition-ui"
              >
                <option value="xlsx">XLSX</option>
                <option value="csv">CSV</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">File</label>
              <input
                type="file"
                accept={format === 'xlsx' ? '.xlsx' : '.csv,text/csv'}
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="block w-full text-[12px] text-[var(--muted)] file:mr-3 file:rounded-[4px] file:border file:border-[var(--hairline)] file:bg-[var(--bg)] file:px-2.5 file:py-1.5 file:text-[12px] file:text-[var(--text)] cursor-pointer"
              />
            </div>
            <div className="rounded-[4px] border border-[var(--hairline)] bg-[var(--bg)] px-2.5 py-2 text-[11.5px] text-[var(--muted)] font-mono-tabular">
              Required headers: account name, profile id, account area, latitude, longitude
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-[var(--hairline)] flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={importing}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={importing || !file}
              onClick={() => void handleImport()}
            >
              {importing ? 'Importing...' : 'Import'}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ExportProfilesDialog({
  open,
  profiles,
  groups,
  onOpenChange,
}: {
  open: boolean;
  profiles: BrowserProfile[];
  groups: string[];
  onOpenChange: (open: boolean) => void;
}) {
  const { toast } = useToast();
  const [group, setGroup] = useState('__all__');
  const [format, setFormat] = useState<FileFormat>('xlsx');
  const [exporting, setExporting] = useState(false);

  const handleExport = async () => {
    setExporting(true);
    try {
      const rows =
        group === '__all__' ? profiles : profiles.filter((p) => (p.group_name ?? '') === group);
      if (rows.length === 0) {
        toast('No profiles in this group', 'error');
        return;
      }
      await downloadProfilesSheet(`ixbrowser-${group}`, format, rows.map(toSheetRow));
      toast(`Exported ${rows.length} ${rows.length === 1 ? 'profile' : 'profiles'}`);
      onOpenChange(false);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Export failed', 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!exporting) onOpenChange(next);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-label="Export Profiles"
          className="fixed left-1/2 top-1/2 z-50 w-[min(420px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-5 text-[var(--text)]"
          style={{ boxShadow: 'var(--shadow-float)' }}
        >
          <div className="flex items-center justify-between pb-3 border-b border-[var(--hairline)]">
            <Dialog.Title className="text-[15.5px] font-semibold tracking-[-0.015em]">Export Profiles</Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close dialog"
                className="inline-flex h-8 w-8 max-md:h-10 max-md:w-10 items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-ui cursor-pointer"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </Dialog.Close>
          </div>

          <div className="mt-3 space-y-3">
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">Group</label>
              <select
                value={group}
                onChange={(e) => setGroup(e.target.value)}
                className="h-9 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-3 text-[13px] text-[var(--text)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none transition-ui"
              >
                <option value="__all__">All profiles</option>
                {groups.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">Format</label>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value as FileFormat)}
                className="h-9 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-3 text-[13px] text-[var(--text)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none transition-ui"
              >
                <option value="xlsx">XLSX</option>
                <option value="csv">CSV</option>
              </select>
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-[var(--hairline)] flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={exporting}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={exporting}
              onClick={() => void handleExport()}
            >
              {exporting ? 'Exporting...' : 'Export'}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function NoteProfileDialog({
  profile,
  onOpenChange,
  onSaveNote,
}: {
  profile: BrowserProfile | null;
  onOpenChange: (open: boolean) => void;
  onSaveNote: (profile: BrowserProfile, note: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(profile?.notes ?? '');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!profile) return;
    setSaving(true);
    await onSaveNote(profile, draft.trim());
    setSaving(false);
    onOpenChange(false);
  };

  return (
    <Dialog.Root open={Boolean(profile)} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-label="Profile Note"
          className="fixed left-1/2 top-1/2 z-50 w-[min(440px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-5 text-[var(--text)]"
          style={{ boxShadow: 'var(--shadow-float)' }}
        >
          <div className="flex items-center justify-between pb-3 border-b border-[var(--hairline)]">
            <Dialog.Title className="text-[15.5px] font-semibold tracking-[-0.015em] truncate">
              Note · {profile?.profile_name}
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close dialog"
                className="inline-flex h-8 w-8 max-md:h-10 max-md:w-10 items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-ui cursor-pointer"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </Dialog.Close>
          </div>

          <div className="mt-3">
            <Textarea
              autoFocus
              rows={4}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Notes about this ixBrowser account..."
            />
          </div>

          <div className="mt-4 pt-3 border-t border-[var(--hairline)] flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={saving}
              onClick={() => void handleSave()}
            >
              {saving ? 'Saving...' : 'Save Note'}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function LaunchHistoryDialog({
  profile,
  onOpenChange,
}: {
  profile: BrowserProfile | null;
  onOpenChange: (open: boolean) => void;
}) {
  const history: LaunchHistoryEntry[] = Array.isArray(profile?.launch_history)
    ? profile.launch_history.slice(0, 5)
    : [];

  return (
    <Dialog.Root open={Boolean(profile)} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-label="Recent launches"
          className="fixed left-1/2 top-1/2 z-50 w-[min(420px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-5 text-[var(--text)]"
          style={{ boxShadow: 'var(--shadow-float)' }}
        >
          <div className="flex items-center justify-between pb-3 border-b border-[var(--hairline)]">
            <Dialog.Title className="text-[15.5px] font-semibold tracking-[-0.015em] truncate">
              Last 5 launches · {profile?.profile_name}
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close dialog"
                className="inline-flex h-8 w-8 max-md:h-10 max-md:w-10 items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-ui cursor-pointer"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </Dialog.Close>
          </div>

          <div className="mt-3">
            {history.length === 0 ? (
              <div className="text-[12.5px] text-[var(--muted)] py-2">No launches recorded yet.</div>
            ) : (
              <ul className="divide-y divide-[var(--hairline)]">
                {history.map((entry, idx) => (
                  <li key={`${entry.at}-${idx}`} className="flex items-center justify-between py-2 text-[12px]">
                    <span className="font-medium text-[var(--text)]">{entry.by || 'Unknown'}</span>
                    <span className="font-mono-tabular text-[var(--muted)]">
                      {formatDateTime(entry.at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function HowToFindProfileIdDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-label="How to find ixBrowser Profile ID"
          className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[min(480px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-5 text-[var(--text)]"
          style={{ boxShadow: 'var(--shadow-float)' }}
        >
          <div className="flex items-center justify-between pb-3 border-b border-[var(--hairline)]">
            <Dialog.Title className="text-[15.5px] font-semibold tracking-[-0.015em]">
              How to find your ixBrowser Profile ID
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close dialog"
                className="inline-flex h-8 w-8 max-md:h-10 max-md:w-10 items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-ui cursor-pointer"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </Dialog.Close>
          </div>

          <div className="mt-3 space-y-3 text-[12.5px]">
            <div>
              <div className="font-medium text-[var(--text)]">Method 1 — From ixBrowser Desktop</div>
              <ol className="mt-1 list-decimal pl-5 space-y-1 text-[var(--muted)]">
                <li>Open the ixBrowser desktop app and enable Local API in Settings (port 53200).</li>
                <li>Look at the numeric ID column (or Profile Detail) for the profile you want to launch.</li>
                <li>Download and run the local Bridge once on the PC so Chrome allows HTTPS launch calls.</li>
              </ol>
            </div>

            <div>
              <div className="font-medium text-[var(--text)]">Method 2 — From ixBrowser Local API</div>
              <p className="mt-1 text-[var(--muted)]">
                POST to{' '}
                <code className="font-mono-tabular rounded-[3px] border border-[var(--hairline)] bg-[var(--bg)] px-1 py-0.5 text-[11.5px] text-[var(--text)]">
                  http://127.0.0.1:53200/api/v2/profile-list
                </code>{' '}
                and copy each profile&apos;s <code className="font-mono-tabular">profile_id</code>.
              </p>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
