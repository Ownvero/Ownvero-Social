'use client';

import {
  AtSign,
  Briefcase,
  Camera,
  Cloud,
  Film,
  Globe,
  MessageSquare,
  PlaySquare,
  Share2,
} from 'lucide-react';
import { PROVIDER_CATALOG, type ProviderId } from '@/shared/contracts';

export function ProviderIcon({ provider, className = 'h-3.5 w-3.5' }: { provider: ProviderId; className?: string }) {
  switch (provider) {
    case 'instagram-standalone':
    case 'instagram-unified':
      return <Camera className={className} />;
    case 'tiktok':
      return <Film className={className} />;
    case 'youtube':
      return <PlaySquare className={className} />;
    case 'x':
      return <MessageSquare className={className} />;
    case 'linkedin':
      return <Briefcase className={className} />;
    case 'threads':
      return <AtSign className={className} />;
    case 'facebook':
      return <Globe className={className} />;
    case 'bluesky':
      return <Cloud className={className} />;
    default:
      return <Share2 className={className} />;
  }
}

export function ProviderPill({
  provider,
  label,
  size = 'sm',
}: {
  provider: ProviderId;
  label?: string;
  size?: 'xs' | 'sm';
}) {
  const cap = PROVIDER_CATALOG[provider];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border border-[#e5e4de] bg-white font-medium text-[#141413] ${
        size === 'xs' ? 'px-1.5 py-0.5 text-[11px]' : 'px-2 py-0.5 text-xs'
      }`}
    >
      <span
        className="inline-block h-2 w-2 rounded-full"
        style={{ backgroundColor: cap?.accentColor ?? '#141413' }}
      />
      <span>{label ?? cap?.shortName ?? provider}</span>
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    PUBLISHED: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    QUEUED: 'border-teal-200 bg-teal-50 text-teal-800',
    APPROVED: 'border-teal-200 bg-teal-50 text-teal-800',
    PUBLISHING: 'border-sky-200 bg-sky-50 text-sky-800',
    IN_REVIEW: 'border-amber-200 bg-amber-50 text-amber-800',
    DRAFT: 'border-[#d4d3cb] bg-[#f2f1ed] text-[#52524e]',
    PARTIAL: 'border-amber-200 bg-amber-50 text-amber-800',
    FAILED: 'border-red-200 bg-red-50 text-red-800',
    CONNECTED: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    REFRESH_REQUIRED: 'border-amber-200 bg-amber-50 text-amber-800',
    DISCONNECTED: 'border-red-200 bg-red-50 text-red-800',
  };

  const labels: Record<string, string> = {
    PUBLISHED: 'Published',
    QUEUED: 'Scheduled',
    APPROVED: 'Approved',
    PUBLISHING: 'Publishing',
    IN_REVIEW: 'In Review',
    DRAFT: 'Draft',
    PARTIAL: 'Partial',
    FAILED: 'Failed',
    CONNECTED: 'Connected',
    REFRESH_REQUIRED: 'Reconnect Needed',
    DISCONNECTED: 'Disconnected',
  };

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${
        styles[status] ?? 'border-[#e5e4de] bg-[#f2f1ed] text-[#52524e]'
      }`}
    >
      {labels[status] ?? status}
    </span>
  );
}
