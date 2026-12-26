import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Dialog from '@radix-ui/react-dialog';
import { Copy, KeyRound, Play, Plus, RefreshCw, X } from 'lucide-react';
import { SUPABASE_URL, supabase } from '../lib/supabase';
import { formatDateTime } from '../lib/format';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { Button, Input, Textarea } from '../components/ui/Primitives';
import { StatusDot } from '../components/ui/StatusDot';
import type {
  ActivityLogRow,
  AiAutoRun,
  AiAutoStatus,
  AppRole,
  SettingsRow,
  TeamUser,
} from '../types/database';

type SettingsTab = 'users' | 'ai' | 'ingestion' | 'activity';

const SETTINGS_TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: 'users', label: 'Users' },
  { id: 'ai', label: 'AI Classification' },
  { id: 'ingestion', label: 'Extension / Ingestion' },
  { id: 'activity', label: 'Activity Log' },
];

export function SettingsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const activeTab: SettingsTab = SETTINGS_TABS.some((t) => t.id === tabParam)
    ? (tabParam as SettingsTab)
    : 'users';

  const setActiveTab = (tab: SettingsTab) => {
    const next = new URLSearchParams(searchParams);
    if (tab === 'users') next.delete('tab');
    else next.set('tab', tab);
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
      <div className="shrink-0 px-4 md:px-6 pt-5 pb-3 border-b border-[var(--hairline)] flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-[19px] font-semibold tracking-[-0.02em] text-[var(--text)]">
          Settings
        </h1>
        <span className="font-mono-tabular text-[12px] text-[var(--muted)]">
          Admin configuration
        </span>
      </div>

      {/* Mobile horizontal tabs */}
      <div className="shrink-0 md:hidden border-b border-[var(--hairline)] px-4 overflow-x-auto no-scrollbar">
        <div role="tablist" aria-label="Settings sections" className="flex items-center gap-5 min-w-max">
          {SETTINGS_TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`relative py-2.5 max-md:min-h-[44px] inline-flex items-center text-[13px] whitespace-nowrap cursor-pointer transition-ui ${
                  isActive
                    ? 'font-semibold text-[var(--accent)]'
                    : 'font-medium text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                {tab.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-0 right-0 h-[2px] rounded-full bg-[var(--accent)]"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-1 min-h-0">
        {/* Desktop left sub-navigation */}
        <aside className="hidden md:flex w-[224px] shrink-0 flex-col border-r border-[var(--hairline)] p-3 gap-1 bg-[var(--surface)]">
          {SETTINGS_TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center rounded-lg px-3 py-2 text-left text-[13px] cursor-pointer transition-ui ${
                  isActive
                    ? 'bg-[var(--surface-selected)] text-[var(--accent)] font-semibold'
                    : 'font-medium text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </aside>

        {/* Content surface */}
        <div className="flex-1 min-w-0 overflow-y-auto p-4 md:p-6">
          {activeTab === 'users' && <UsersSection />}
          {activeTab === 'ai' && <AiSettingsSection />}
          {activeTab === 'ingestion' && <IngestionSection />}
          {activeTab === 'activity' && <ActivityLogSection />}
        </div>
      </div>
    </div>
  );
}

function UsersSection() {
  const { user: currentUser, profile: currentProfile } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<AppRole>('lead_updater');
  const [newPassword, setNewPassword] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [pwdTarget, setPwdTarget] = useState<TeamUser | null>(null);
  const [pwdValue, setPwdValue] = useState('');
  const [savingPwd, setSavingPwd] = useState(false);

  const usersQuery = useQuery<TeamUser[]>({
    queryKey: ['admin_users_list'],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke('admin-users', {
        body: { action: 'list' },
      });
      if (error) throw new Error(error.message);
      if (data?.error) throw new Error(data.error);
      return (data?.users ?? []) as TeamUser[];
    },
  });

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setCreating(true);
    const { data, error } = await supabase.functions.invoke('admin-users', {
      body: {
        action: 'create',
        fullName: newName,
        email: newEmail,
        role: newRole,
        password: newPassword,
      },
    });
    setCreating(false);

    if (error || data?.error) {
      setCreateError(data?.error || error?.message || 'Failed to create user');
      return;
    }

    toast(`Created user ${newEmail}`);
    setCreateOpen(false);
    setNewName('');
    setNewEmail('');
    setNewPassword('');
    setNewRole('lead_updater');
    void queryClient.invalidateQueries({ queryKey: ['admin_users_list'] });
    void queryClient.invalidateQueries({ queryKey: ['activity_log_list'] });
  };

  const handleRoleChange = async (target: TeamUser, role: AppRole) => {
    const { data, error } = await supabase.functions.invoke('admin-users', {
      body: { action: 'update_role', userId: target.id, role },
    });
    if (error || data?.error) {
      toast(data?.error || error?.message || 'Failed to update role', 'error');
      return;
    }
    toast(`Updated role for ${target.full_name}`);
    void queryClient.invalidateQueries({ queryKey: ['admin_users_list'] });
    void queryClient.invalidateQueries({ queryKey: ['activity_log_list'] });
  };

  const handleToggleActive = async (target: TeamUser) => {
    const nextActive = !target.is_active;
    const { data, error } = await supabase.functions.invoke('admin-users', {
      body: { action: 'toggle_active', userId: target.id, isActive: nextActive },
    });
    if (error || data?.error) {
      toast(data?.error || error?.message || 'Failed to update status', 'error');
      return;
    }
    toast(nextActive ? `Reactivated ${target.full_name}` : `Deactivated ${target.full_name}`);
    void queryClient.invalidateQueries({ queryKey: ['admin_users_list'] });
    void queryClient.invalidateQueries({ queryKey: ['activity_log_list'] });
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pwdTarget) return;
    setSavingPwd(true);
    const { data, error } = await supabase.functions.invoke('admin-users', {
      body: { action: 'update_password', userId: pwdTarget.id, password: pwdValue },
    });
    setSavingPwd(false);

    if (error || data?.error) {
      toast(data?.error || error?.message || 'Failed to update password', 'error');
      return;
    }
    toast(`Password updated for ${pwdTarget.email}`);
    setPwdTarget(null);
    setPwdValue('');
    void queryClient.invalidateQueries({ queryKey: ['activity_log_list'] });
  };

  const users = usersQuery.data ?? [];

  return (
    <div className="space-y-4 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-[var(--text)]">Users</h2>
          <p className="text-[12.5px] text-[var(--muted)] mt-0.5">
            Manage team accounts, roles, passwords, and active access.
          </p>
        </div>
        <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>
          <Plus size={14} strokeWidth={1.75} />
          <span>Add User</span>
        </Button>
      </div>

      <div
        className="overflow-x-auto rounded-xl border border-[var(--hairline)] bg-[var(--surface)]"
        style={{ boxShadow: 'var(--shadow-xs)' }}
      >
        <table className="w-full border-collapse text-[13px] tabular-nums min-w-[680px]">
          <thead>
            <tr className="h-[40px] border-b border-[var(--hairline)] bg-[var(--surface-subtle)] text-left text-[12px] font-medium text-[var(--muted)]">
              <th className="px-3.5">Name</th>
              <th className="px-3.5">Email</th>
              <th className="px-3.5">Role</th>
              <th className="px-3.5">Status</th>
              <th className="px-3.5">Created</th>
              <th className="px-3.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {usersQuery.isLoading && (
              <tr className="h-[44px] border-b border-[var(--hairline)]">
                <td colSpan={6} className="px-3.5 text-[var(--muted)]">
                  Loading users...
                </td>
              </tr>
            )}
            {usersQuery.isError && (
              <tr className="h-[44px] border-b border-[var(--hairline)]">
                <td colSpan={6} className="px-3.5 text-[var(--status-brick)]">
                  {(usersQuery.error as Error).message}{' '}
                  <button
                    type="button"
                    onClick={() => void usersQuery.refetch()}
                    className="underline text-[var(--accent)] cursor-pointer ml-1"
                  >
                    Retry
                  </button>
                </td>
              </tr>
            )}
            {!usersQuery.isLoading &&
              !usersQuery.isError &&
              users.map((u) => {
                const isSelf = u.id === (currentUser?.id || currentProfile?.id);
                return (
                  <tr
                    key={u.id}
                    className="h-[44px] border-b border-[var(--hairline)] last:border-b-0 hover:bg-[var(--surface-hover)] transition-ui"
                  >
                    <td className="px-3.5 font-medium text-[var(--text)]">{u.full_name}</td>
                    <td className="px-3.5 font-mono-tabular text-[12px] text-[var(--muted)]">
                      {u.email}
                    </td>
                    <td className="px-3.5">
                      <select
                        aria-label={`Role for ${u.full_name}`}
                        value={u.role}
                        disabled={isSelf}
                        onChange={(e) => void handleRoleChange(u, e.target.value as AppRole)}
                        className="h-8 max-md:h-9 rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-[12.5px] text-[var(--text)] disabled:opacity-60 focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
                      >
                        <option value="admin">Admin</option>
                        <option value="lead_updater">Lead Updater</option>
                      </select>
                    </td>
                    <td className="px-3.5">
                      <StatusDot status={u.is_active ? 'Active' : 'Inactive'} />
                    </td>
                    <td className="px-3.5 font-mono-tabular text-[12px] text-[var(--muted)]">
                      {formatDateTime(u.created_at)}
                    </td>
                    <td className="px-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setPwdTarget(u);
                            setPwdValue('');
                          }}
                        >
                          <KeyRound size={12} strokeWidth={1.75} />
                          <span>Password</span>
                        </Button>
                        <Button
                          size="sm"
                          variant={u.is_active ? 'danger' : 'secondary'}
                          disabled={isSelf}
                          onClick={() => void handleToggleActive(u)}
                        >
                          {u.is_active ? 'Deactivate' : 'Reactivate'}
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>

      {/* Add User Dialog */}
      <Dialog.Root open={createOpen} onOpenChange={setCreateOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px]" />
          <Dialog.Content
            aria-label="Add User"
            className="fixed left-1/2 top-1/2 z-50 w-[min(440px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-5 text-[var(--text)]"
            style={{ boxShadow: 'var(--shadow-float)' }}
          >
            <div className="flex items-center justify-between pb-3.5 border-b border-[var(--hairline)]">
              <Dialog.Title className="text-[15.5px] font-semibold tracking-[-0.015em]">
                Add User
              </Dialog.Title>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Close"
                  className="inline-flex h-7 w-7 max-md:h-10 max-md:w-10 items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-ui"
                >
                  <X size={15} strokeWidth={1.75} />
                </button>
              </Dialog.Close>
            </div>
            <form onSubmit={handleCreateUser} className="mt-4 space-y-3.5">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">Name</label>
                <Input
                  required
                  autoFocus
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Jordan Lee"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">Email</label>
                <Input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="jordan@reeses.app"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">Role</label>
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as AppRole)}
                  className="h-9 max-md:h-10 w-full rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-3 text-[13px] text-[var(--text)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
                >
                  <option value="lead_updater">Lead Updater</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                  Initial Password
                </label>
                <Input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                />
              </div>
              {createError && (
                <p role="alert" className="text-[12.5px] text-[var(--status-brick)]">
                  {createError}
                </p>
              )}
              <div className="flex justify-end gap-2 pt-3.5 border-t border-[var(--hairline)]">
                <Dialog.Close asChild>
                  <Button type="button" variant="secondary">
                    Cancel
                  </Button>
                </Dialog.Close>
                <Button type="submit" variant="primary" disabled={creating}>
                  {creating ? 'Creating...' : 'Create User'}
                </Button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Change Password Dialog */}
      <Dialog.Root
        open={Boolean(pwdTarget)}
        onOpenChange={(open) => {
          if (!open) setPwdTarget(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px]" />
          <Dialog.Content
            aria-label="Change User Password"
            className="fixed left-1/2 top-1/2 z-50 w-[min(410px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-5 text-[var(--text)]"
            style={{ boxShadow: 'var(--shadow-float)' }}
          >
            <Dialog.Title className="text-[15.5px] font-semibold tracking-[-0.015em]">
              Change Password · {pwdTarget?.full_name}
            </Dialog.Title>
            <form onSubmit={handlePasswordSubmit} className="mt-4 space-y-3.5">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[var(--muted)]">
                  New Password (min 8 chars)
                </label>
                <Input
                  type="password"
                  required
                  minLength={8}
                  autoFocus
                  value={pwdValue}
                  onChange={(e) => setPwdValue(e.target.value)}
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Dialog.Close asChild>
                  <Button type="button" variant="secondary">
                    Cancel
                  </Button>
                </Dialog.Close>
                <Button type="submit" variant="primary" disabled={savingPwd}>
                  {savingPwd ? 'Saving...' : 'Update Password'}
                </Button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

function AiSettingsSection() {
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const settingsQuery = useQuery<SettingsRow>({
    queryKey: ['admin_settings'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('settings')
        .select(
          'id, ai_system_prompt, ai_auto_enabled, ai_auto_interval_minutes, ai_auto_batch_size, ai_auto_last_run_at, ai_auto_last_result, ai_auto_consecutive_failures, ai_auto_disabled_reason, ingest_api_key_preview, updated_at, updated_by',
        )
        .eq('id', 1)
        .single();
      if (error) throw error;
      return data as SettingsRow;
    },
  });

  const autoStatusQuery = useQuery<AiAutoStatus>({
    queryKey: ['ai_auto_status'],
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_ai_auto_status');
      if (error) throw error;
      return data as AiAutoStatus;
    },
  });

  const autoRunsQuery = useQuery<AiAutoRun[]>({
    queryKey: ['ai_auto_runs'],
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('ai_auto_runs')
        .select('*')
        .order('started_at', { ascending: false })
        .limit(10);
      if (error) throw error;
      return (data ?? []) as AiAutoRun[];
    },
  });

  const [prompt, setPrompt] = useState('');
  const [autoEnabled, setAutoEnabled] = useState(false);
  const [intervalMinutes, setIntervalMinutes] = useState('5');
  const [batchSize, setBatchSize] = useState('50');
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const savedTimerRef = useRef<number | null>(null);
  const [runningNow, setRunningNow] = useState(false);

  useEffect(() => {
    if (settingsQuery.data) {
      setPrompt(settingsQuery.data.ai_system_prompt);
      setAutoEnabled(Boolean(settingsQuery.data.ai_auto_enabled));
      setIntervalMinutes(String(settingsQuery.data.ai_auto_interval_minutes ?? 5));
      setBatchSize(String(settingsQuery.data.ai_auto_batch_size ?? 50));
    }
  }, [settingsQuery.data]);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current) window.clearTimeout(savedTimerRef.current);
    };
  }, []);

  const persistAiSettings = async (opts?: { silent?: boolean; overrideAutoEnabled?: boolean }) => {
    const silent = Boolean(opts?.silent);
    const nextEnabled =
      opts?.overrideAutoEnabled !== undefined ? opts.overrideAutoEnabled : autoEnabled;
    const trimmedPrompt = prompt.trim();
    const parsedInterval = Number(intervalMinutes);
    const parsedBatch = Number(batchSize);

    if (!Number.isInteger(parsedInterval) || parsedInterval < 1 || parsedInterval > 60) {
      const msg = 'Interval must be a whole number between 1 and 60 minutes';
      setSaveStatus('error');
      setSaveError(msg);
      if (!silent) toast(msg, 'error');
      return;
    }
    if (!Number.isInteger(parsedBatch) || parsedBatch < 10 || parsedBatch > 50) {
      const msg = 'Batch size must be a whole number between 10 and 50 posts';
      setSaveStatus('error');
      setSaveError(msg);
      if (!silent) toast(msg, 'error');
      return;
    }

    const current = settingsQuery.data;
    if (
      silent &&
      current &&
      trimmedPrompt === current.ai_system_prompt.trim() &&
      nextEnabled === Boolean(current.ai_auto_enabled) &&
      parsedInterval === (current.ai_auto_interval_minutes ?? 5) &&
      parsedBatch === (current.ai_auto_batch_size ?? 50)
    ) {
      return;
    }

    setSaving(true);
    setSaveStatus('saving');
    setSaveError(null);
    const { error } = await supabase
      .from('settings')
      .update({
        ai_system_prompt: trimmedPrompt,
        ai_auto_enabled: nextEnabled,
        ai_auto_interval_minutes: parsedInterval,
        ai_auto_batch_size: parsedBatch,
        updated_by: user?.id ?? null,
      })
      .eq('id', 1);

    if (!error) {
      await supabase.from('activity_log').insert({
        actor_id: user?.id ?? null,
        actor_name: profile?.full_name || profile?.email || 'Admin',
        action: 'ai_settings_updated',
        entity_type: 'settings',
        entity_id: '1',
        details: {
          ai_auto_enabled: nextEnabled,
          ai_auto_interval_minutes: parsedInterval,
          ai_auto_batch_size: parsedBatch,
        },
      });
    }
    setSaving(false);

    if (error) {
      setSaveStatus('error');
      setSaveError(error.message);
      toast(error.message, 'error');
      return;
    }

    setSaveStatus('saved');
    if (savedTimerRef.current) window.clearTimeout(savedTimerRef.current);
    savedTimerRef.current = window.setTimeout(() => {
      setSaveStatus((cur) => (cur === 'saved' ? 'idle' : cur));
    }, 2200);
    if (!silent) toast('AI classification settings saved');
    void queryClient.invalidateQueries({ queryKey: ['admin_settings'] });
    void queryClient.invalidateQueries({ queryKey: ['ai_auto_status'] });
    void queryClient.invalidateQueries({ queryKey: ['ai_auto_runs'] });
    void queryClient.invalidateQueries({ queryKey: ['activity_log_list'] });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistAiSettings({ silent: false });
  };

  const handleRunNow = async () => {
    setRunningNow(true);
    const { data, error } = await supabase.rpc('admin_trigger_auto_ai');
    setRunningNow(false);

    if (error) {
      toast(error.message || 'Failed to trigger auto AI run', 'error');
      return;
    }

    const res = (data ?? {}) as { fired?: boolean; reason?: string };
    if (!res.fired) {
      toast(res.reason || 'Auto classification skipped', 'error');
      void queryClient.invalidateQueries({ queryKey: ['ai_auto_runs'] });
      return;
    }

    toast('Auto classification run started');
    void queryClient.invalidateQueries({ queryKey: ['ai_auto_runs'] });
    for (const delay of [1000, 3000, 6000]) {
      window.setTimeout(() => {
        void queryClient.invalidateQueries({ queryKey: ['admin_settings'] });
        void queryClient.invalidateQueries({ queryKey: ['ai_auto_status'] });
        void queryClient.invalidateQueries({ queryKey: ['ai_auto_runs'] });
        void queryClient.invalidateQueries({ queryKey: ['activity_log_list'] });
        void queryClient.invalidateQueries({ queryKey: ['raw_posts_summary'] });
        void queryClient.invalidateQueries({ queryKey: ['raw_posts_pending_count'] });
        void queryClient.invalidateQueries({ queryKey: ['raw_posts_summary'] });
      }, delay);
    }
  };

  if (settingsQuery.isLoading) {
    return <div className="text-[12.5px] text-[var(--muted)]">Loading AI settings...</div>;
  }

  return (
    <form onSubmit={handleSave} className="max-w-3xl space-y-5">
      <div>
        <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-[var(--text)]">
          AI Classification
        </h2>
        <p className="text-[12.5px] text-[var(--muted)] mt-0.5">
          System prompt and automatic classification schedule.
        </p>
      </div>

      <div
        className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-5 space-y-5"
        style={{ boxShadow: 'var(--shadow-xs)' }}
      >
        <div>
          <label htmlFor="ai-prompt" className="mb-1.5 block text-[12.5px] font-medium text-[var(--muted)]">
            System Prompt
          </label>
          <Textarea
            id="ai-prompt"
            rows={10}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onBlur={() => void persistAiSettings({ silent: true })}
          />
        </div>

        <div className="pt-5 border-t border-[var(--hairline)] space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[14px] font-semibold text-[var(--text)]">Auto Mode (Server-side)</h3>
              <p className="text-[12.5px] text-[var(--muted)] mt-0.5">
                Automatically classifies newly ingested posts via pg_cron even when no browser is open.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={runningNow || saving}
              onClick={() => void handleRunNow()}
            >
              <Play size={12} strokeWidth={1.75} className="text-[var(--muted)]" />
              <span>{runningNow ? 'Starting…' : 'Run now'}</span>
            </Button>
          </div>

          {(settingsQuery.data?.ai_auto_consecutive_failures ?? 0) >= 5 && (
            <div
              className="rounded-lg border px-3.5 py-2.5 text-[12.5px]"
              style={{
                borderColor: 'var(--status-brick)',
                color: 'var(--status-brick)',
                backgroundColor: 'var(--surface-subtle)',
              }}
            >
              {settingsQuery.data?.ai_auto_disabled_reason ||
                'Auto mode was disabled after 5 consecutive failures. Check OpenAI API key/settings and re-enable it below.'}
            </div>
          )}

          <label className="inline-flex items-center gap-2 text-[13px] font-medium text-[var(--text)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoEnabled}
              onChange={(e) => {
                const next = e.target.checked;
                setAutoEnabled(next);
                void persistAiSettings({ silent: true, overrideAutoEnabled: next });
              }}
              className="h-4 w-4 rounded accent-[var(--accent)]"
            />
            <span>Enable automatic classification</span>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label
                htmlFor="ai-auto-interval"
                className="mb-1 block text-[12px] font-medium text-[var(--muted)]"
              >
                Interval (1–60 min)
              </label>
              <Input
                id="ai-auto-interval"
                type="number"
                min={1}
                max={60}
                value={intervalMinutes}
                onChange={(e) => {
                  setIntervalMinutes(e.target.value);
                  if (saveStatus === 'error') {
                    setSaveStatus('idle');
                    setSaveError(null);
                  }
                }}
                onBlur={() => void persistAiSettings({ silent: true })}
                className="font-mono-tabular"
              />
            </div>

            <div>
              <label
                htmlFor="ai-auto-batch"
                className="mb-1 block text-[12px] font-medium text-[var(--muted)]"
              >
                Batch size (10–50 posts)
              </label>
              <Input
                id="ai-auto-batch"
                type="number"
                min={10}
                max={50}
                value={batchSize}
                onChange={(e) => {
                  setBatchSize(e.target.value);
                  if (saveStatus === 'error') {
                    setSaveStatus('idle');
                    setSaveError(null);
                  }
                }}
                onBlur={() => void persistAiSettings({ silent: true })}
                className="font-mono-tabular"
              />
            </div>
          </div>

          <div className="rounded-lg border border-[var(--hairline)] bg-[var(--surface-subtle)] px-3.5 py-2.5 space-y-1 font-mono-tabular text-[12px] text-[var(--muted)]">
            <div>
              Checked today: <span className="text-[var(--text)] font-medium">{(autoStatusQuery.data?.checked_today ?? 0).toLocaleString()}</span>
              {(settingsQuery.data?.ai_auto_consecutive_failures ?? 0) > 0 &&
                ` · ${settingsQuery.data?.ai_auto_consecutive_failures} consecutive failure(s)`}
            </div>
            <div>
              Last auto run:{' '}
              {settingsQuery.data?.ai_auto_last_run_at
                ? `${formatDateTime(settingsQuery.data.ai_auto_last_run_at)} · ${JSON.stringify(settingsQuery.data.ai_auto_last_result)}`
                : 'Never'}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-4 border-t border-[var(--hairline)]">
          <span className="font-mono-tabular text-[11.5px] text-[var(--muted)]">
            {saveStatus === 'saving' ? (
              'Saving…'
            ) : saveStatus === 'saved' ? (
              <span className="text-[var(--status-olive)]">Saved</span>
            ) : saveStatus === 'error' ? (
              <span className="text-[var(--status-brick)]">{saveError || 'Invalid value'}</span>
            ) : (
              'Auto-saves on blur'
            )}
          </span>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? 'Saving...' : 'Save Configuration'}
          </Button>
        </div>
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-semibold text-[var(--text)]">
            Recent Auto Runs (last 10)
          </span>
          <button
            type="button"
            onClick={() => void autoRunsQuery.refetch()}
            className="text-[12px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
          >
            Refresh
          </button>
        </div>
        <div
          className="overflow-x-auto rounded-xl border border-[var(--hairline)] bg-[var(--surface)]"
          style={{ boxShadow: 'var(--shadow-xs)' }}
        >
          <table className="w-full border-collapse text-[12.5px] tabular-nums min-w-[540px]">
            <thead>
              <tr className="h-[36px] border-b border-[var(--hairline)] bg-[var(--surface-subtle)] text-left text-[11.5px] font-medium text-[var(--muted)]">
                <th className="px-3">Started</th>
                <th className="px-3">Outcome</th>
                <th className="px-3">Analyzed / Yes / No</th>
                <th className="px-3">Source</th>
                <th className="px-3">Error</th>
              </tr>
            </thead>
            <tbody>
              {autoRunsQuery.isLoading && (
                <tr className="h-[38px] border-b border-[var(--hairline)]">
                  <td colSpan={5} className="px-3 text-[var(--muted)]">
                    Loading runs...
                  </td>
                </tr>
              )}
              {!autoRunsQuery.isLoading && (autoRunsQuery.data?.length ?? 0) === 0 && (
                <tr className="h-[38px] border-b border-[var(--hairline)]">
                  <td colSpan={5} className="px-3 text-[var(--muted)]">
                    No auto runs recorded yet.
                  </td>
                </tr>
              )}
              {(autoRunsQuery.data ?? []).map((run) => (
                <tr
                  key={run.id}
                  className="h-[38px] border-b border-[var(--hairline)] last:border-b-0 hover:bg-[var(--surface-hover)] transition-ui"
                >
                  <td className="px-3 font-mono-tabular text-[var(--muted)] whitespace-nowrap">
                    {formatDateTime(run.started_at)}
                  </td>
                  <td className="px-3">
                    <StatusDot status={run.outcome} />
                  </td>
                  <td className="px-3 font-mono-tabular">
                    {run.analyzed} / {run.yes} / {run.no}
                  </td>
                  <td className="px-3 font-mono-tabular text-[var(--muted)]">{run.source}</td>
                  <td
                    className="px-3 font-mono-tabular text-[var(--muted)] truncate max-w-[220px]"
                    title={run.error ?? undefined}
                  >
                    {run.error ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </form>
  );
}

function IngestionSection() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [regenerating, setRegenerating] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);

  const settingsQuery = useQuery<Pick<SettingsRow, 'id' | 'ingest_api_key_preview'>>({
    queryKey: ['admin_settings_ingest'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('settings')
        .select('id, ingest_api_key_preview')
        .eq('id', 1)
        .single();
      if (error) throw error;
      return data as Pick<SettingsRow, 'id' | 'ingest_api_key_preview'>;
    },
  });

  const endpointUrl = `${SUPABASE_URL.replace(/\/$/, '')}/functions/v1/ingest-raw-post`;

  const samplePayload = useMemo(
    () =>
      JSON.stringify(
        {
          name: 'Hannah Kowalski',
          area: 'Round Rock, TX',
          post_text:
            'AC unit is blowing warm air even with the thermostat set to 68. Anyone have an honest HVAC tech available this afternoon?',
          post_link: 'https://nextdoor.com/p/example-post-1042',
          post_images: ['https://us1-photo.nextdoor.com/post_photos/example.png'],
          posted_at: '2026-12-06T18:15:00Z',
          captured_at: '2026-12-06T18:22:10Z',
          included_keyword: 'hvac',
          account: 'Austin Scout 01',
          account_area: 'Round Rock',
        },
        null,
        2,
      ),
    [],
  );

  const copy = async (val: string, label: string) => {
    try {
      await navigator.clipboard.writeText(val);
      toast(`${label} copied`);
    } catch {
      toast('Copy failed', 'error');
    }
  };

  const handleRegenerate = async () => {
    setRegenerating(true);
    const { data, error } = await supabase.functions.invoke('admin-users', {
      body: { action: 'regenerate_ingest_key' },
    });
    setRegenerating(false);
    setConfirmOpen(false);

    if (error || data?.error) {
      toast(data?.error || error?.message || 'Failed to regenerate key', 'error');
      return;
    }

    setRevealedKey(data.apiKey);
    toast('New ingestion API key generated');
    void queryClient.invalidateQueries({ queryKey: ['admin_settings_ingest'] });
    void queryClient.invalidateQueries({ queryKey: ['activity_log_list'] });
  };

  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-[var(--text)]">
          Extension / Ingestion
        </h2>
        <p className="text-[12.5px] text-[var(--muted)] mt-0.5">
          POST scraped posts from the Chrome extension. Requests are idempotent on{' '}
          <code className="font-mono-tabular text-[var(--text)]">post_link</code>.
        </p>
      </div>

      <div
        className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-5 space-y-4"
        style={{ boxShadow: 'var(--shadow-xs)' }}
      >
        <div>
          <div className="mb-1.5 text-[12px] font-medium text-[var(--muted)]">Endpoint URL</div>
          <div className="flex items-center gap-2">
            <Input readOnly value={endpointUrl} className="font-mono-tabular text-[12px]" />
            <Button
              type="button"
              variant="secondary"
              onClick={() => void copy(endpointUrl, 'Endpoint URL')}
            >
              <Copy size={13} strokeWidth={1.75} />
              <span>Copy</span>
            </Button>
          </div>
        </div>

        <div>
          <div className="mb-1.5 text-[12px] font-medium text-[var(--muted)]">
            API Key Header (<code className="font-mono-tabular">x-api-key</code>)
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              readOnly
              value={revealedKey || settingsQuery.data?.ingest_api_key_preview || 'Not generated'}
              className="flex-1 min-w-[220px] font-mono-tabular text-[12px]"
            />
            {revealedKey && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => void copy(revealedKey, 'API key')}
              >
                <Copy size={13} strokeWidth={1.75} />
                <span>Copy Key</span>
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              onClick={() => setConfirmOpen(true)}
            >
              <RefreshCw size={13} strokeWidth={1.75} />
              <span>Regenerate</span>
            </Button>
          </div>
          {revealedKey && (
            <p className="mt-2 text-[12px] text-[var(--status-ochre)]">
              Copy this key now. For security, only the masked preview is shown after leaving this
              view.
            </p>
          )}
        </div>
      </div>

      <div
        className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-5 space-y-3"
        style={{ boxShadow: 'var(--shadow-xs)' }}
      >
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-semibold text-[var(--text)]">
            Sample JSON Payload
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void copy(samplePayload, 'Sample JSON payload')}
          >
            <Copy size={13} strokeWidth={1.75} />
            <span>Copy JSON</span>
          </Button>
        </div>
        <pre className="overflow-x-auto rounded-lg border border-[var(--hairline)] bg-[var(--surface-subtle)] p-3.5 font-mono-tabular text-[12px] leading-relaxed text-[var(--text)]">
          {samplePayload}
        </pre>
      </div>

      <Dialog.Root open={confirmOpen} onOpenChange={setConfirmOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px]" />
          <Dialog.Content
            aria-label="Regenerate API Key"
            className="fixed left-1/2 top-1/2 z-50 w-[min(410px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-5 text-[var(--text)]"
            style={{ boxShadow: 'var(--shadow-float)' }}
          >
            <Dialog.Title className="text-[15.5px] font-semibold tracking-[-0.015em]">
              Regenerate Ingestion API Key
            </Dialog.Title>
            <Dialog.Description className="mt-2 text-[13px] leading-relaxed text-[var(--muted)]">
              The current extension key will stop working immediately. Update your Chrome extension
              with the new key after regenerating.
            </Dialog.Description>
            <div className="mt-5 flex justify-end gap-2">
              <Dialog.Close asChild>
                <Button type="button" variant="secondary">
                  Cancel
                </Button>
              </Dialog.Close>
              <Button
                type="button"
                variant="primary"
                disabled={regenerating}
                onClick={() => void handleRegenerate()}
              >
                {regenerating ? 'Generating...' : 'Regenerate Key'}
              </Button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

const ACTIVITY_ACTION_LABELS: Record<string, string> = {
  'raw_post.section.all_posts': 'Moved post to All Posts',
  'raw_post.section.initial_leads': 'Moved post to Initial Leads',
  'raw_post.section.duplicate': 'Moved post to Duplicate',
  'raw_post.section.wrong_posts': 'Moved post to Wrong Posts',
  'raw_post.section.number_not_found': 'Moved post to Number Not Found',
  'raw_post.section.bulk_move': 'Bulk section move',
  ai_classification_run: 'Ran AI classification',
  ai_classification_auto_run: 'Auto AI run',
  ai_classification_auto_disabled: 'Auto AI paused (failures)',
  ai_classification_auto_stale: 'Auto AI timed out (stale)',
  apify_phone_lookup: 'Ran TruePeopleSearch phone lookup',
  lead_created: 'Created Initial Lead',
  lead_status_changed: 'Changed lead status',
  user_created: 'Created user',
  user_password_changed: 'Updated user password',
  user_role_changed: 'Changed user role',
  user_deactivated: 'Deactivated user',
  user_reactivated: 'Reactivated user',
  ingest_key_regenerated: 'Regenerated ingestion key',
  ai_settings_updated: 'Updated AI settings',
};

function formatActivityAction(action: string): string {
  return ACTIVITY_ACTION_LABELS[action] ?? action;
}

function ActivityLogSection() {
  const logsQuery = useQuery<ActivityLogRow[]>({
    queryKey: ['activity_log_list'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('activity_log')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(150);
      if (error) throw error;
      return (data ?? []) as ActivityLogRow[];
    },
  });

  const rows = logsQuery.data ?? [];

  return (
    <div className="space-y-4 max-w-5xl">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-[var(--text)]">
            Activity Log
          </h2>
          <p className="text-[12.5px] text-[var(--muted)] mt-0.5">
            Recent AI classification runs, user management changes, and lead status updates.
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => void logsQuery.refetch()}>
          <RefreshCw size={13} strokeWidth={1.75} />
          <span>Refresh</span>
        </Button>
      </div>

      <div
        className="overflow-x-auto rounded-xl border border-[var(--hairline)] bg-[var(--surface)]"
        style={{ boxShadow: 'var(--shadow-xs)' }}
      >
        <table className="w-full border-collapse text-[13px] tabular-nums min-w-[680px]">
          <thead>
            <tr className="h-[40px] border-b border-[var(--hairline)] bg-[var(--surface-subtle)] text-left text-[12px] font-medium text-[var(--muted)]">
              <th className="px-3.5 w-40">When</th>
              <th className="px-3.5 w-36">Actor</th>
              <th className="px-3.5 w-44">Action</th>
              <th className="px-3.5 w-36">Entity</th>
              <th className="px-3.5">Details</th>
            </tr>
          </thead>
          <tbody>
            {logsQuery.isLoading && (
              <tr className="h-[42px] border-b border-[var(--hairline)]">
                <td colSpan={5} className="px-3.5 text-[var(--muted)]">
                  Loading activity log...
                </td>
              </tr>
            )}
            {!logsQuery.isLoading && rows.length === 0 && (
              <tr className="h-[42px] border-b border-[var(--hairline)]">
                <td colSpan={5} className="px-3.5 text-[var(--muted)]">
                  No activity recorded yet.
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr
                key={row.id}
                className="h-[40px] border-b border-[var(--hairline)] last:border-b-0 hover:bg-[var(--surface-hover)] transition-ui"
              >
                <td className="px-3.5 font-mono-tabular text-[12px] text-[var(--muted)] whitespace-nowrap">
                  {formatDateTime(row.created_at)}
                </td>
                <td className="px-3.5 font-medium text-[var(--text)] truncate">{row.actor_name}</td>
                <td className="px-3.5 text-[12.5px]" title={row.action}>
                  {formatActivityAction(row.action)}
                </td>
                <td className="px-3.5 font-mono-tabular text-[12px] text-[var(--muted)]">
                  {row.entity_type} {row.entity_id ? `#${row.entity_id}` : ''}
                </td>
                <td className="px-3.5 font-mono-tabular text-[11.5px] text-[var(--muted)] truncate max-w-[340px]">
                  {JSON.stringify(row.details)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
