import { useEffect, useMemo, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Search } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { RAW_POST_SECTIONS } from '../types/database';
import { StatusDot } from './ui/StatusDot';

interface GlobalSearchResults {
  raw_posts: Array<{
    id: number;
    name: string;
    area: string;
    snippet: string;
    status: string;
    section: string;
  }>;
  initial_leads: Array<{
    id: number;
    cust_name: string;
    phone_number: string;
    area: string;
    service: string;
    lead_status: string;
  }>;
  technicians: Array<{
    id: number;
    tech_name: string;
    business_name: string;
    phone_number: string;
    area: string;
    service: string;
  }>;
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GlobalSearchResults>({
    raw_posts: [],
    initial_leads: [],
    technicians: [],
  });
  const [searching, setSearching] = useState(false);
  const { isAdmin, signOut } = useAuth();
  const { toggleTheme, theme } = useTheme();
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) {
      setQuery('');
      setResults({ raw_posts: [], initial_leads: [], technicians: [] });
      return;
    }
  }, [open]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults({ raw_posts: [], initial_leads: [], technicians: [] });
      return;
    }

    const timer = window.setTimeout(async () => {
      setSearching(true);
      const { data } = await supabase.rpc('search_global', { p_query: trimmed });
      if (data) {
        setResults(data as GlobalSearchResults);
      }
      setSearching(false);
    }, 180);

    return () => window.clearTimeout(timer);
  }, [query]);

  const staticCommands = useMemo(() => {
    const items = [
      { id: 'nav-raw', group: 'Pages', label: 'Raw Posts', action: () => navigate('/raw-posts') },
      { id: 'nav-leads', group: 'Pages', label: 'Initial Leads', action: () => navigate('/initial-leads') },
      { id: 'nav-tech', group: 'Pages', label: 'Technicians', action: () => navigate('/technicians') },
      { id: 'nav-profiles', group: 'Pages', label: 'Browser Profiles', action: () => navigate('/browser-profiles') },
      { id: 'nav-map', group: 'Pages', label: 'Coverage Map', action: () => navigate('/map') },
      ...(isAdmin
        ? [{ id: 'nav-settings', group: 'Pages', label: 'Settings', action: () => navigate('/settings') }]
        : []),
      ...RAW_POST_SECTIONS.map((sec) => ({
        id: `sec-${sec}`,
        group: 'Raw Post Sections',
        label: `Raw Posts / ${sec}`,
        action: () => navigate(`/raw-posts?section=${encodeURIComponent(sec)}`),
      })),
      {
        id: 'act-add-lead',
        group: 'Actions',
        label: 'New Initial Lead',
        action: () => navigate('/initial-leads?action=new'),
      },
      {
        id: 'act-add-tech',
        group: 'Actions',
        label: 'New Technician',
        action: () => navigate('/technicians?action=new'),
      },
      {
        id: 'act-theme',
        group: 'Actions',
        label: `Switch to ${theme === 'light' ? 'dark' : 'light'} theme`,
        action: () => toggleTheme(),
      },
      {
        id: 'act-signout',
        group: 'Actions',
        label: 'Sign out',
        action: () => {
          void signOut().then(() => navigate('/login'));
        },
      },
    ];

    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => item.label.toLowerCase().includes(q));
  }, [isAdmin, navigate, query, signOut, theme, toggleTheme]);

  const runAndClose = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-label="Command palette"
          className="fixed left-1/2 top-[8dvh] sm:top-[13%] z-50 w-[min(600px,calc(100vw-24px))] -translate-x-1/2 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] text-[var(--text)] overflow-hidden"
          style={{ boxShadow: 'var(--shadow-float)' }}
        >
          <div className="flex items-center gap-3 border-b border-[var(--hairline)] px-4 h-12">
            <Search size={16} strokeWidth={1.75} className="text-[var(--muted)] shrink-0" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Jump to page, search posts, leads, technicians, or run action..."
              className="h-full w-full bg-transparent text-[13.5px] text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none"
            />
            <kbd className="hidden sm:inline-flex rounded border border-[var(--hairline)] bg-[var(--bg)] px-1.5 py-0.5 font-mono-tabular text-[10.5px] text-[var(--muted)] shrink-0">
              ESC
            </kbd>
          </div>

          <div className="max-h-[min(420px,68dvh)] overflow-y-auto p-2 space-y-2">
            {searching && (
              <div className="px-3 py-2 text-[12.5px] text-[var(--muted)]">Searching workspace...</div>
            )}

            {results.raw_posts.length > 0 && (
              <div>
                <div className="px-3 py-1.5 text-[11.5px] font-semibold text-[var(--muted)]">
                  Raw Posts
                </div>
                {results.raw_posts.map((post) => (
                  <button
                    key={`rp-${post.id}`}
                    type="button"
                    onClick={() =>
                      runAndClose(() =>
                        navigate(`/raw-posts?openId=${post.id}&section=${encodeURIComponent(post.section)}`),
                      )
                    }
                    className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left hover:bg-[var(--surface-hover)] transition-ui cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium">
                        {post.name || 'Unnamed'} {post.area ? `· ${post.area}` : ''}
                      </div>
                      <div className="truncate text-[12px] text-[var(--muted)]">{post.snippet}</div>
                    </div>
                    <StatusDot status={post.status} />
                  </button>
                ))}
              </div>
            )}

            {results.initial_leads.length > 0 && (
              <div>
                <div className="px-3 py-1.5 text-[11.5px] font-semibold text-[var(--muted)]">
                  Initial Leads
                </div>
                {results.initial_leads.map((lead) => (
                  <button
                    key={`il-${lead.id}`}
                    type="button"
                    onClick={() => runAndClose(() => navigate(`/initial-leads?openId=${lead.id}`))}
                    className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left hover:bg-[var(--surface-hover)] transition-ui cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium">{lead.cust_name}</div>
                      <div className="truncate font-mono-tabular text-[11.5px] text-[var(--muted)]">
                        {lead.phone_number} {lead.area ? `· ${lead.area}` : ''} {lead.service ? `· ${lead.service}` : ''}
                      </div>
                    </div>
                    <StatusDot status={lead.lead_status} />
                  </button>
                ))}
              </div>
            )}

            {results.technicians.length > 0 && (
              <div>
                <div className="px-3 py-1.5 text-[11.5px] font-semibold text-[var(--muted)]">
                  Technicians
                </div>
                {results.technicians.map((tech) => (
                  <button
                    key={`tech-${tech.id}`}
                    type="button"
                    onClick={() => runAndClose(() => navigate(`/technicians?openId=${tech.id}`))}
                    className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left hover:bg-[var(--surface-hover)] transition-ui cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium">
                        {tech.tech_name} {tech.business_name ? `· ${tech.business_name}` : ''}
                      </div>
                      <div className="truncate font-mono-tabular text-[11.5px] text-[var(--muted)]">
                        {tech.phone_number} {tech.area ? `· ${tech.area}` : ''} {tech.service ? `· ${tech.service}` : ''}
                      </div>
                    </div>
                    <ArrowRight size={14} strokeWidth={1.75} className="text-[var(--muted)] shrink-0" />
                  </button>
                ))}
              </div>
            )}

            {staticCommands.length > 0 && (
              <div>
                <div className="px-3 py-1.5 text-[11.5px] font-semibold text-[var(--muted)]">
                  Navigation &amp; Actions
                </div>
                {staticCommands.map((cmd) => (
                  <button
                    key={cmd.id}
                    type="button"
                    onClick={() => runAndClose(cmd.action)}
                    className="flex w-full items-center justify-between rounded-lg px-3 py-2 max-md:py-2.5 text-left text-[13px] hover:bg-[var(--surface-hover)] transition-ui cursor-pointer"
                  >
                    <span className="font-medium">{cmd.label}</span>
                    <span className="text-[11.5px] text-[var(--muted)]">{cmd.group}</span>
                  </button>
                ))}
              </div>
            )}

            {staticCommands.length === 0 &&
              results.raw_posts.length === 0 &&
              results.initial_leads.length === 0 &&
              results.technicians.length === 0 &&
              !searching && (
                <div className="px-3 py-8 text-center text-[13px] text-[var(--muted)]">
                  No matching commands or records.
                </div>
              )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
