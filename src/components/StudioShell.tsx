'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  BarChart3,
  Calendar,
  FolderOpen,
  Layers,
  Link2,
  LogOut,
  MessageSquarePlus,
  Plus,
  Send,
  Settings,
} from 'lucide-react';
import type {
  AutoPlugRecord,
  ComposerPrefill,
  MediaAsset,
  PostRecord,
  ProviderReadiness,
  SessionData,
  SettingsResponse,
  SocialChannel,
} from './types';
import { CalendarView } from './CalendarView';
import { ChannelsView } from './ChannelsView';
import { MediaView } from './MediaView';
import { AiStudioView } from './AiStudioView';
import { AnalyticsView } from './AnalyticsView';
import { PlugsAndApprovalsView } from './PlugsAndApprovalsView';
import { SettingsView } from './SettingsView';
import { ComposerModal } from './ComposerModal';

export type StudioTab =
  | 'calendar'
  | 'channels'
  | 'media'
  | 'studio'
  | 'analytics'
  | 'plugs'
  | 'settings';

export function StudioShell({ initialTab = 'calendar' }: { initialTab?: StudioTab }) {
  const router = useRouter();
  const [tab, setTab] = useState<StudioTab>(initialTab);
  const [settingsSubTab, setSettingsSubTab] = useState<'operator' | 'workspace' | 'api' | 'team'>('operator');
  const [session, setSession] = useState<SessionData | null>(null);
  const [channels, setChannels] = useState<SocialChannel[]>([]);
  const [readiness, setReadiness] = useState<ProviderReadiness[]>([]);
  const [posts, setPosts] = useState<PostRecord[]>([]);
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [plugs, setPlugs] = useState<AutoPlugRecord[]>([]);
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerPrefill, setComposerPrefill] = useState<ComposerPrefill | null>(null);
  const [oauthNotice, setOauthNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [loading, setLoading] = useState(true);

  const loadWorkspaceData = useCallback(async () => {
    const sesRes = await fetch('/api/v1/auth/session');
    const sesData = (await sesRes.json()) as SessionData;
    setSession(sesData);
    if (!sesData.authenticated) {
      setLoading(false);
      router.push('/login');
      return;
    }

    const [chRes, pstRes, medRes, plgRes, setRes] = await Promise.all([
      fetch('/api/v1/channels'),
      fetch('/api/v1/posts'),
      fetch('/api/v1/media'),
      fetch('/api/v1/plugs'),
      fetch('/api/v1/settings'),
    ]);

    if (chRes.ok) {
      const d = await chRes.json();
      setChannels(d.channels ?? []);
      setReadiness(d.readiness ?? []);
    }
    if (pstRes.ok) {
      const d = await pstRes.json();
      setPosts(d.posts ?? []);
    }
    if (medRes.ok) {
      const d = await medRes.json();
      setAssets(d.assets ?? []);
    }
    if (plgRes.ok) {
      const d = await plgRes.json();
      setPlugs(d.plugs ?? []);
    }
    if (setRes.ok) {
      const d = (await setRes.json()) as SettingsResponse;
      setSettings(d);
    }
    setLoading(false);
  }, [router]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const connected = params.get('connected');
    const handle = params.get('handle');
    const oauthError = params.get('oauthError');
    if (connected) {
      setTab('channels');
      setOauthNotice({
        type: 'success',
        text: `Connected ${connected}${handle ? ` (@${handle})` : ''} — ready to schedule and publish.`,
      });
    } else if (oauthError) {
      setTab('channels');
      setOauthNotice({ type: 'error', text: oauthError });
    }
  }, []);

  async function switchWorkspace(workspaceId: string) {
    await fetch('/api/v1/workspaces', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ switchToWorkspaceId: workspaceId }),
    });
    await loadWorkspaceData();
  }

  async function createWorkspace() {
    const name = window.prompt('New brand / client workspace name:');
    if (!name || name.trim().length < 2) return;
    await fetch('/api/v1/workspaces', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name.trim(), timezone: 'UTC' }),
    });
    await loadWorkspaceData();
  }

  async function logout() {
    await fetch('/api/v1/auth/session', { method: 'DELETE' });
    router.push('/login');
  }

  const pendingApprovals = posts.filter((p) => p.status === 'IN_REVIEW').length;

  const navItems: Array<{ id: StudioTab; label: string; icon: typeof Calendar; badge?: number }> = [
    { id: 'calendar', label: 'Calendar', icon: Calendar },
    { id: 'channels', label: 'Channels', icon: Link2, badge: channels.length },
    { id: 'media', label: 'Media Library', icon: FolderOpen },
    { id: 'studio', label: 'Content Studio', icon: Layers },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'plugs', label: 'Plugs & Approvals', icon: MessageSquarePlus, badge: pendingApprovals || undefined },
    { id: 'settings', label: 'Settings & API', icon: Settings },
  ];

  const pageTitles: Record<StudioTab, { title: string; subtitle: string }> = {
    calendar: {
      title: 'Publishing Calendar',
      subtitle: 'Schedule, drag to reschedule, approve, and publish across all connected channels.',
    },
    channels: {
      title: 'Connected Social Channels',
      subtitle: '1-click Instagram Login (no Facebook Page required) plus TikTok, YouTube, X, LinkedIn, Threads, Facebook, and Bluesky.',
    },
    media: {
      title: 'Media Library',
      subtitle: 'Upload and organize reusable images, carousels, Reels, and Shorts assets.',
    },
    studio: {
      title: 'Content Repurposing Studio',
      subtitle: 'Turn one brief or script into tailored captions, threads, hooks, and first comments.',
    },
    analytics: {
      title: 'Analytics & Insights',
      subtitle: 'Track impressions, reach, follower growth, and engagement across every network.',
    },
    plugs: {
      title: 'Auto-Plugs & Team Approvals',
      subtitle: 'Automate first comments and review scheduled drafts before publication.',
    },
    settings: {
      title: 'Workspace Settings, API & OAuth Console',
      subtitle: 'Configure SaaS OAuth keys once for 1-click user login, manage API keys, webhooks, and team roles.',
    },
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f8f8f6] text-xs text-[#5c5b56]">
        Loading Ownvero Social Studio...
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[#f8f8f6] text-[#141413]">
      {/* Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-[#e5e4de] bg-white md:flex">
        <div className="border-b border-[#e5e4de] p-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#141413] text-white">
              <Send className="h-4 w-4" />
            </div>
            <div>
              <p className="text-sm font-bold leading-tight text-[#141413]">Ownvero Social</p>
              <p className="text-[11px] text-[#5c5b56]">
                {session?.demoMode ? 'Demo Workspace' : 'Publishing Cloud'}
              </p>
            </div>
          </div>

          {/* Workspace Switcher */}
          {session?.workspaces && (
            <div className="mt-3 flex items-center gap-1">
              <select
                aria-label="Active workspace"
                value={session.workspace?.id ?? ''}
                onChange={(e) => switchWorkspace(e.target.value)}
                className="w-full rounded-lg border border-[#e5e4de] bg-[#f8f8f6] px-2 py-1.5 text-xs font-medium text-[#141413]"
              >
                {session.workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={createWorkspace}
                title="Create new workspace"
                aria-label="Create new workspace"
                className="rounded-lg border border-[#e5e4de] p-1.5 text-[#52524e] hover:bg-[#f2f1ed]"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setComposerPrefill(null);
              setComposerOpen(true);
            }}
            className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0f766e] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#0d5e58]"
          >
            <Plus className="h-4 w-4" />
            New Post
          </button>
        </div>

        <nav className="flex-1 space-y-0.5 p-2.5" aria-label="Studio sections">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-medium transition ${
                  active
                    ? 'bg-[#141413] text-white'
                    : 'text-[#52524e] hover:bg-[#f2f1ed] hover:text-[#141413]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" />
                  {item.label}
                </span>
                {item.badge !== undefined && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-[#f2f1ed] text-[#52524e]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[#e5e4de] p-3 text-xs">
          <div className="flex items-center justify-between">
            <div className="min-w-0">
              <p className="truncate font-semibold text-[#141413]">{session?.user?.name}</p>
              <p className="truncate text-[11px] text-[#5c5b56]">{session?.user?.email}</p>
            </div>
            <button
              type="button"
              onClick={logout}
              title="Sign out"
              aria-label="Sign out"
              className="rounded-md p-1.5 text-[#5c5b56] hover:bg-[#f2f1ed] hover:text-[#141413]"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-2 flex gap-3 text-[10px] text-[#5c5b56]">
            <Link href="/privacy" className="hover:underline">
              Privacy
            </Link>
            <Link href="/data-deletion" className="hover:underline">
              Data deletion
            </Link>
            <Link href="/terms" className="hover:underline">
              Terms
            </Link>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e5e4de] bg-white px-6 py-4">
          <div>
            <h1 className="text-lg font-bold text-[#141413]">{pageTitles[tab].title}</h1>
            <p className="text-xs text-[#5c5b56]">{pageTitles[tab].subtitle}</p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('channels')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4d3cb] bg-white px-3 py-2 text-xs font-medium text-[#141413] hover:bg-[#f8f8f6]"
            >
              <Link2 className="h-3.5 w-3.5 text-[#0f766e]" />
              Connect Channel
            </button>
            <button
              type="button"
              onClick={() => {
                setComposerPrefill(null);
                setComposerOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0d5e58]"
            >
              <Plus className="h-3.5 w-3.5" />
              New Post
            </button>
          </div>
        </header>

        {/* Mobile Tab Strip */}
        <div className="flex gap-1 overflow-x-auto border-b border-[#e5e4de] bg-white px-4 py-2 md:hidden">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium ${
                tab === item.id ? 'bg-[#141413] text-white' : 'text-[#52524e]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Active View */}
        <main className="mx-auto w-full max-w-7xl flex-1 p-6">
          {tab === 'calendar' && (
            <CalendarView
              posts={posts}
              channels={channels}
              onRefresh={loadWorkspaceData}
              onOpenComposer={(dateIso) => {
                setComposerPrefill(dateIso ? { scheduledAt: dateIso } : null);
                setComposerOpen(true);
              }}
            />
          )}

          {tab === 'channels' && (
            <ChannelsView
              channels={channels}
              readiness={readiness}
              demoMode={Boolean(session?.demoMode)}
              oauthNotice={oauthNotice}
              onRefresh={loadWorkspaceData}
              onOpenOperatorSetup={() => {
                setSettingsSubTab('operator');
                setTab('settings');
              }}
            />
          )}

          {tab === 'media' && (
            <MediaView
              assets={assets}
              onRefresh={loadWorkspaceData}
              onUseAssetInComposer={(assetId) => {
                setComposerPrefill({ mediaIds: [assetId] });
                setComposerOpen(true);
              }}
            />
          )}

          {tab === 'studio' && (
            <AiStudioView
              onLoadIntoComposer={(prefill) => {
                setComposerPrefill(prefill);
                setComposerOpen(true);
              }}
            />
          )}

          {tab === 'analytics' && <AnalyticsView channels={channels} />}

          {tab === 'plugs' && (
            <PlugsAndApprovalsView
              plugs={plugs}
              posts={posts}
              channels={channels}
              onRefresh={loadWorkspaceData}
            />
          )}

          {tab === 'settings' && (
            <SettingsView
              settings={settings}
              initialSubTab={settingsSubTab}
              onRefresh={loadWorkspaceData}
            />
          )}
        </main>
      </div>

      {/* Multi-Channel Post Composer Modal */}
      <ComposerModal
        open={composerOpen}
        onClose={() => setComposerOpen(false)}
        onSaved={loadWorkspaceData}
        onMediaUploaded={loadWorkspaceData}
        channels={channels}
        assets={assets}
        tags={settings?.tags ?? []}
        signatures={settings?.signatures ?? []}
        prefill={composerPrefill}
      />
    </div>
  );
}
