import type { PostFormat, PostingSlot, ProviderId, RepeatInterval, SlideItem, WorkspaceRole, VariantSettings } from '@/shared/contracts';

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  requireApproval: boolean;
  role: WorkspaceRole;
}

export interface SessionData {
  authenticated: boolean;
  demoMode: boolean;
  user?: {
    id: string;
    email: string;
    name: string;
    isOperator: boolean;
  };
  workspace?: WorkspaceSummary;
  workspaces?: WorkspaceSummary[];
}

export interface SocialChannel {
  id: string;
  workspace_id: string;
  provider: ProviderId;
  external_account_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  profile_url: string | null;
  connection_mode: 'live' | 'sandbox';
  status: 'CONNECTED' | 'REFRESH_REQUIRED' | 'DISCONNECTED' | 'ERROR';
  token_expires_at: string | null;
  scopes: string[];
  posting_slots: PostingSlot[];
  default_signature_id: string | null;
  last_synced_at: string | null;
  last_error: string | null;
}

export interface ProviderReadiness {
  id: ProviderId;
  name: string;
  shortName: string;
  tagline: string;
  authBadge: string;
  authKind: 'oauth2' | 'app-password';
  configured: boolean;
  missingEnvVars: string[];
  redirectUri: string;
  docsSetupSummary: string;
}

export interface PostVariantRecord {
  id: string;
  post_id: string;
  channel_id: string;
  provider: ProviderId;
  format: PostFormat;
  items: SlideItem[];
  settings: VariantSettings;
  first_comment: string | null;
  first_comment_delay_minutes: number;
  status: string;
  scheduled_at: string | null;
  published_at: string | null;
  external_post_id: string | null;
  external_url: string | null;
  last_error: string | null;
  channel_username: string;
  channel_display_name: string;
}

export interface PostRecord {
  id: string;
  title: string;
  global_content: string;
  status: string;
  scheduled_at: string | null;
  published_at: string | null;
  repeat_interval: RepeatInterval;
  short_link_enabled: boolean;
  approval_note: string | null;
  created_at: string;
  variants: PostVariantRecord[];
  tags: Array<{ id: string; name: string; color: string }>;
}

export interface StorageUsage {
  usedBytes: number;
  quotaBytes: number | null;
}

export interface MediaAsset {
  id: string;
  filename: string;
  mime_type: string;
  kind: 'image' | 'video';
  bytes: number;
  width: number | null;
  height: number | null;
  public_url: string;
  folder: string;
  alt_text: string;
  created_at: string;
}

export interface AutoPlugRecord {
  id: string;
  channel_id: string | null;
  channel_provider: ProviderId | null;
  channel_name: string | null;
  name: string;
  trigger_type: 'AFTER_PUBLISH' | 'MIN_LIKES' | 'MIN_COMMENTS';
  trigger_threshold: number;
  delay_minutes: number;
  content: string;
  enabled: boolean;
  trigger_count: number;
  last_triggered_at: string | null;
}

/** Growth over the period. null means the platform does not report it, or nothing was synced yet. */
export interface AnalyticsResponse {
  days: number;
  lastSyncedOn: string | null;
  summary: { followers: number | null; followerDelta: number; views: number | null; likes: number | null };
  series: Array<{ date: string; views: number; likes: number }>;
  channels: Array<{
    channelId: string;
    provider: ProviderId;
    username: string;
    displayName: string;
    followers: number | null;
    followerDelta: number;
    views: number | null;
    likes: number | null;
  }>;
}

export interface SettingsResponse {
  origin: string;
  workspace: WorkspaceSummary;
  tags: Array<{ id: string; name: string; color: string }>;
  signatures: Array<{ id: string; name: string; content: string; auto_append: boolean }>;
  apiKeys: Array<{ id: string; name: string; key_prefix: string; last_used_at: string | null; created_at: string }>;
  webhooks: Array<{ id: string; name: string; url: string; events: string[]; enabled: boolean; last_status: number | null; last_triggered_at: string | null }>;
  members: Array<{ id: string; email: string; name: string; role: WorkspaceRole; created_at: string }>;
  invites: Array<{ id: string; email: string; role: WorkspaceRole; expires_at: string }>;
  providerReadiness: ProviderReadiness[];
  complianceUrls: { privacy: string; dataDeletion: string; terms: string };
}

export interface ComposerPrefill {
  title?: string;
  globalContent?: string;
  scheduledAt?: string;
  mediaIds?: string[];
  /** A saved post to edit in place, instead of starting a new one. */
  post?: PostRecord;
  perProviderDrafts?: Array<{
    provider: ProviderId;
    format: PostFormat;
    slides: string[];
    firstComment?: string;
  }>;
}
