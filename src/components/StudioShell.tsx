'use client';
import { AppIcon } from '@/components/brand/app-icon';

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
  StorageUsage,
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
import type { Notice } from './publishNotice';
import { ComposerModal } from './ComposerModal';
import { BulkScheduleModal } from './BulkScheduleModal';
import { PROVIDER_CATALOG } from '@/shared/contracts';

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
  const [storage, setStorage] = useState<StorageUsage | null>(null);
  const [practiceChannels, setPracticeChannels] = useState(false);
  const [plugs, setPlugs] = useState<AutoPlugRecord[]>([]);
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerPrefill, setComposerPrefill] = useState<ComposerPrefill | null>(null);
  const [oauthNotice, setOauthNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [publishNotice, setPublishNotice] = useState<Notice | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [showFailed, setShowFailed] = useState(0);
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
      setPracticeChannels(Boolean(d.practiceChannels));
    }
    if (pstRes.ok) {
      const d = await pstRes.json();
      setPosts(d.posts ?? []);
    }
    if (medRes.ok) {
      const d = await medRes.json();
      setAssets(d.assets ?? []);
      setStorage(d.storage ?? null);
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
        text: `Connected ${connected}${handle ? ` (@${handle})` : ''}.`,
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
    const name = window.prompt('Workspace name:');
    if (!name || name.trim().length < 2) return;
    const res = await fetch('/api/v1/workspaces', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name.trim(), timezone: 'UTC' }),
    });
    if (!res.ok) window.alert((await res.json().catch(() => null))?.error ?? 'Could not create the workspace.');
    await loadWorkspaceData();
  }

  async function logout() {
    await fetch('/api/v1/auth/session', { method: 'DELETE' });
    router.push('/login');
  }

  const weekAgo = Date.now() - 7 * 86_400_000;
  const failedPosts = posts.filter(
    (p) =>
      (p.status === 'FAILED' || p.status === 'PARTIAL') &&
      new Date(p.scheduled_at ?? p.created_at).getTime() > weekAgo
  ).length;
  // Instagram's direct login and Threads renew themselves, and Facebook Page logins do not run out.
  const endingLogins = channels.filter(
    (c) =>
      c.connection_mode === 'live' &&
      (c.status === 'REFRESH_REQUIRED' ||
        ((c.provider === 'instagram-unified' || c.provider === 'linkedin') &&
          c.token_expires_at !== null &&
          new Date(c.token_expires_at).getTime() < Date.now() + 10 * 86_400_000))
  );

  function openTab(id: StudioTab) {
    setShowFailed(0);
    setTab(id);
  }

  const pendingApprovals = posts.filter((p) => p.status === 'IN_REVIEW').length;

  const navItems: Array<{ id: StudioTab; label: string; icon: typeof Calendar; badge?: number }> = [
    { id: 'calendar', label: 'Calendar', icon: Calendar },
    { id: 'channels', label: 'Channels', icon: Link2, badge: channels.length },
    { id: 'media', label: 'Media', icon: FolderOpen },
    { id: 'studio', label: 'Studio', icon: Layers },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'plugs', label: 'Automation', icon: MessageSquarePlus, badge: pendingApprovals || undefined },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const pageTitles: Record<StudioTab, string> = {
    calendar: 'Calendar',
    channels: 'Channels',
    media: 'Media',
    studio: 'Studio',
    analytics: 'Analytics',
    plugs: 'Automation',
    settings: 'Settings',
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f8f7f2] text-xs text-[#5c5b56]">
        Loading...
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[#f8f7f2] text-[#141413]">
      {/* Sidebar */}
      <aside className="hidden w-56 shrink-0 flex-col border-r border-[#e5e4de] bg-white md:flex">
        <div className="border-b border-[#e5e4de] px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <AppIcon size={28} />
            <span className="text-sm font-bold tracking-tight text-[#141413]">Ownvero Social</span>
          </div>

          {session?.workspaces && (
            <div className="mt-3 flex items-center gap-1">
              <select
                aria-label="Active workspace"
                value={session.workspace?.id ?? ''}
                onChange={(e) => switchWorkspace(e.target.value)}
                className="w-full rounded-lg border border-[#e5e4de] bg-[#f8f7f2] px-2 py-1.5 text-xs font-medium text-[#141413]"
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
                title="New workspace"
                aria-label="Create new workspace"
                className="rounded-lg border border-[#e5e4de] p-1.5 text-[#4a4a46] hover:bg-[#f1f0ea]"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        <nav className="flex-1 space-y-0.5 p-2.5" aria-label="Primary navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => openTab(item.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-[13px] font-medium transition ${
                  active
                    ? 'bg-[#141413] text-white'
                    : 'text-[#4a4a46] hover:bg-[#f1f0ea] hover:text-[#141413]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" />
                  {item.label}
                </span>
                {item.badge !== undefined && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-[#f1f0ea] text-[#5c5b56]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[#e5e4de] px-3.5 py-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate font-medium text-[#141413]">{session?.user?.name}</p>
              <p className="truncate text-[11px] text-[#5c5b56]">{session?.user?.email}</p>
            </div>
            <button
              type="button"
              onClick={logout}
              title="Sign out"
              aria-label="Sign out"
              className="rounded-md p-1.5 text-[#5c5b56] hover:bg-[#f1f0ea] hover:text-[#141413]"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-2 flex gap-3 text-[11px] text-[#5c5b56]">
            <Link href="/privacy" className="hover:text-[#141413]">
              Privacy
            </Link>
            <Link href="/data-deletion" className="hover:text-[#141413]">
              Data deletion
            </Link>
            <Link href="/terms" className="hover:text-[#141413]">
              Terms
            </Link>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-[#e5e4de] bg-white px-6 py-3.5">
          <h1 className="text-base font-bold text-[#141413]">{pageTitles[tab]}</h1>

          <button
            type="button"
            onClick={() => {
              setComposerPrefill(null);
              setComposerOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#0d5e58]"
          >
            <Plus className="h-3.5 w-3.5" />
            New Post
          </button>
        </header>

        {/* Mobile Tab Strip */}
        <div className="flex gap-1 overflow-x-auto border-b border-[#e5e4de] bg-white px-4 py-2 md:hidden">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => openTab(item.id)}
              className={`shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium ${
                tab === item.id ? 'bg-[#141413] text-white' : 'text-[#4a4a46]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <main className="mx-auto w-full max-w-6xl flex-1 p-6">
          {publishNotice && (
            <div
              role={publishNotice.type === 'error' ? 'alert' : 'status'}
              className={`mb-4 flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-xs ${
                publishNotice.type === 'error'
                  ? 'border-red-200 bg-red-50 text-red-700'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
            >
              <span>{publishNotice.text}</span>
              <button type="button" onClick={() => setPublishNotice(null)} className="font-medium underline">
                Dismiss
              </button>
            </div>
          )}
          {(failedPosts > 0 || endingLogins.length > 0) && (
            <div className="mb-4 space-y-2">
              {failedPosts > 0 && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  <span>
                    {failedPosts === 1 ? '1 post' : `${failedPosts} posts`} from the last 7 days did not go out
                    everywhere.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setShowFailed((n) => n + 1);
                      setTab('calendar');
                    }}
                    className="font-medium underline"
                  >
                    See why
                  </button>
                </div>
              )}
              {endingLogins.length > 0 && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <span>
                    Reconnect {endingLogins.map((c) => `${PROVIDER_CATALOG[c.provider].shortName} @${c.username}`).join(', ')}{' '}
                    so posts keep going out. The login has ended or is about to.
                  </span>
                  <button type="button" onClick={() => setTab('channels')} className="font-medium underline">
                    Channels
                  </button>
                </div>
              )}
            </div>
          )}
          {tab === 'calendar' && (
            <CalendarView
              key={showFailed}
              posts={posts}
              channels={channels}
              assets={assets}
              showFailed={showFailed > 0}
              onBulkSchedule={() => setBulkOpen(true)}
              onRefresh={loadWorkspaceData}
              onNotice={setPublishNotice}
              onOpenComposer={(dateIso) => {
                setComposerPrefill(dateIso ? { scheduledAt: dateIso } : null);
                setComposerOpen(true);
              }}
              onEditPost={(post) => {
                setComposerPrefill({ post });
                setComposerOpen(true);
              }}
            />
          )}

          {tab === 'channels' && (
            <ChannelsView
              channels={channels}
              readiness={readiness}
              practiceChannels={practiceChannels}
              isOperator={Boolean(session?.user?.isOperator)}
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
              storage={storage}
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

          {tab === 'analytics' && <AnalyticsView channels={channels} assets={assets} />}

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
              userId={session?.user?.id}
              isOperator={Boolean(session?.user?.isOperator)}
              initialSubTab={settingsSubTab}
              onRefresh={loadWorkspaceData}
            />
          )}
        </main>
      </div>

      {bulkOpen && (
        <BulkScheduleModal
          channels={channels}
          assets={assets}
          onClose={() => setBulkOpen(false)}
          onSaved={() => void loadWorkspaceData()}
        />
      )}

      <ComposerModal
        open={composerOpen}
        onClose={() => setComposerOpen(false)}
        onSaved={(notice) => {
          setPublishNotice(notice ?? null);
          void loadWorkspaceData();
        }}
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
