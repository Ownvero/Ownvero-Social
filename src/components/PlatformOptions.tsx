'use client';

import { useRef, useState, type ReactNode } from 'react';
import type { PostFormat, ProviderId, VariantSettings } from '@/shared/contracts';
import { YOUTUBE_CATEGORIES, YOUTUBE_TAGS_MAX, splitList, youtubeTagsLength } from '@/shared/post-form';
import type { MediaAsset } from './types';
import { uploadMedia } from './uploadMedia';

const inputClass =
  'mt-1 w-full rounded-lg border border-[#d4d3cb] bg-white px-2.5 py-1.5 text-xs text-[#141413] placeholder:text-[#5c5b56]';

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block text-xs font-medium text-[#4a4a46]">
      {label}
      {children}
      {hint && <span className="mt-1 block text-[11px] font-normal text-[#5c5b56]">{hint}</span>}
    </label>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-2 text-xs text-[#141413]">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 accent-[#0f766e]"
      />
      <span>
        {label}
        {hint && <span className="block text-[11px] text-[#5c5b56]">{hint}</span>}
      </span>
    </label>
  );
}

/** Keeps the raw text while typing, so a trailing comma or space is not eaten on every keystroke. */
function ListInput({
  value,
  placeholder,
  onChange,
}: {
  value: string[];
  placeholder: string;
  onChange: (value: string[]) => void;
}) {
  const [text, setText] = useState(value.join(', '));
  return (
    <input
      type="text"
      value={text}
      placeholder={placeholder}
      onChange={(e) => {
        setText(e.target.value);
        onChange(splitList(e.target.value));
      }}
      className={inputClass}
    />
  );
}

interface PlatformOptionsProps {
  provider: ProviderId;
  format: PostFormat;
  settings: VariantSettings;
  attachedKinds: Array<'image' | 'video'>;
  assetMap: Record<string, MediaAsset>;
  onChange: (patch: VariantSettings) => void;
  onAssetUploaded: (asset: MediaAsset) => void;
}

export function PlatformOptions(props: PlatformOptionsProps) {
  if (props.provider === 'youtube') return <YouTubeOptions {...props} />;
  if (props.provider === 'instagram-unified' || props.provider === 'instagram-standalone') {
    return <InstagramOptions {...props} />;
  }
  // Facebook and TikTok take no description for photos.
  const takesAltText = ['x', 'linkedin', 'threads', 'bluesky'].includes(props.provider);
  if (takesAltText && props.attachedKinds.length === 1 && props.attachedKinds[0] === 'image') {
    return (
      <section aria-label="Photo options" className="mt-4 rounded-lg border border-[#e5e4de] p-3">
        <AltTextField settings={props.settings} onChange={props.onChange} />
      </section>
    );
  }
  return null;
}

function YouTubeOptions({ format, settings, assetMap, onChange, onAssetUploaded }: PlatformOptionsProps) {
  const tagsLength = youtubeTagsLength(settings.tags ?? []);
  return (
    <section aria-label="YouTube options" className="mt-4 space-y-3 rounded-lg border border-[#e5e4de] p-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Visibility">
          <select
            value={settings.privacyStatus ?? 'public'}
            onChange={(e) => onChange({ privacyStatus: e.target.value as VariantSettings['privacyStatus'] })}
            className={inputClass}
          >
            <option value="public">Public</option>
            <option value="unlisted">Unlisted</option>
            <option value="private">Private</option>
          </select>
        </Field>
        <Field label="Category">
          <select
            value={settings.categoryId ?? '22'}
            onChange={(e) => onChange({ categoryId: e.target.value })}
            className={inputClass}
          >
            {YOUTUBE_CATEGORIES.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field
        label="Tags"
        hint={
          <span className={tagsLength > YOUTUBE_TAGS_MAX ? 'font-semibold text-red-700' : 'tabular-nums'}>
            Separate with commas. {tagsLength} / {YOUTUBE_TAGS_MAX}
          </span>
        }
      >
        <ListInput
          value={settings.tags ?? []}
          placeholder="short film, behind the scenes"
          onChange={(tags) => onChange({ tags })}
        />
      </Field>
      {format !== 'SHORT' && (
        <ThumbnailPicker
          asset={settings.thumbnailMediaId ? assetMap[settings.thumbnailMediaId] : undefined}
          onPick={(asset) => {
            if (asset) onAssetUploaded(asset);
            onChange({ thumbnailMediaId: asset?.id });
          }}
        />
      )}
      <Field label="Audience">
        <select
          value={settings.madeForKids ? 'yes' : 'no'}
          onChange={(e) => onChange({ madeForKids: e.target.value === 'yes' })}
          className={inputClass}
        >
          <option value="no">Not made for kids</option>
          <option value="yes">Made for kids</option>
        </select>
      </Field>
      <div className="space-y-2">
        <Toggle
          label="Notify subscribers"
          checked={settings.notifySubscribers !== false}
          onChange={(notifySubscribers) => onChange({ notifySubscribers })}
        />
        <Toggle
          label="Contains paid promotion"
          checked={settings.paidPromotion === true}
          onChange={(paidPromotion) => onChange({ paidPromotion })}
        />
        <Toggle
          label="Contains realistic altered or AI-generated content"
          checked={settings.containsSyntheticMedia === true}
          onChange={(containsSyntheticMedia) => onChange({ containsSyntheticMedia })}
        />
      </div>
    </section>
  );
}

function ThumbnailPicker({ asset, onPick }: { asset?: MediaAsset; onPick: (asset: MediaAsset | null) => void }) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (!['image/jpeg', 'image/png'].includes(file.type)) return setError('Use a JPG or PNG image.');
    if (file.size > 2 * 1024 * 1024) return setError('Use an image under 2 MB.');
    setBusy(true);
    try {
      onPick(await uploadMedia(file, 'Thumbnails'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not upload the thumbnail.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <div className="text-xs">
      <p className="font-medium text-[#4a4a46]">Thumbnail</p>
      <div className="mt-1 flex items-center gap-3">
        {asset && (
          <img src={asset.public_url} alt="Chosen thumbnail" className="aspect-video w-28 rounded-md object-cover" />
        )}
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png"
          aria-label="Thumbnail image"
          onChange={(e) => void pick(e.target.files?.[0])}
          className="hidden"
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          className="rounded-lg border border-[#d4d3cb] bg-white px-2.5 py-1.5 font-medium text-[#141413] hover:bg-[#f8f7f2] disabled:opacity-60"
        >
          {busy ? 'Uploading...' : asset ? 'Replace' : 'Upload thumbnail'}
        </button>
        {asset && (
          <button type="button" onClick={() => onPick(null)} className="text-[#4a4a46] underline">
            Remove
          </button>
        )}
      </div>
      <p className={`mt-1 text-[11px] ${error ? 'text-red-700' : 'text-[#5c5b56]'}`}>
        {error ?? '1280 × 720 works best. Your YouTube channel must be phone-verified.'}
      </p>
    </div>
  );
}

function AltTextField({ settings, onChange }: Pick<PlatformOptionsProps, 'settings' | 'onChange'>) {
  return (
    <Field label="Alt text" hint="Describes the photo for people using a screen reader.">
      <input
        type="text"
        maxLength={1000}
        value={settings.altText ?? ''}
        onChange={(e) => onChange({ altText: e.target.value })}
        className={inputClass}
      />
    </Field>
  );
}

function InstagramOptions({ format, settings, attachedKinds, onChange }: PlatformOptionsProps) {
  if (format === 'STORY') return null;
  const isReel = format === 'REEL' || (format === 'POST' && attachedKinds.length === 1 && attachedKinds[0] === 'video');
  const isSingleImage = attachedKinds.length === 1 && attachedKinds[0] === 'image';
  return (
    <section aria-label="Instagram options" className="mt-4 space-y-3 rounded-lg border border-[#e5e4de] p-3">
      <Field label="Collaborators" hint="Up to 3 usernames, separated by commas. They have to accept the invite.">
        <ListInput
          value={settings.collaborators ?? []}
          placeholder="username, username"
          onChange={(collaborators) => onChange({ collaborators })}
        />
      </Field>
      {isSingleImage && <AltTextField settings={settings} onChange={onChange} />}
      {isReel && (
        <>
          <Field label="Cover frame (seconds into the video)">
            <input
              type="number"
              min={0}
              step={0.1}
              value={settings.coverSeconds ?? 0}
              onChange={(e) => onChange({ coverSeconds: Math.max(0, Number(e.target.value) || 0) })}
              className={inputClass}
            />
          </Field>
          <Toggle
            label="Trial reel"
            hint="Shown to people who don't follow you first. You choose in Instagram whether to share it with followers. Not every account has this."
            checked={settings.trialReel === true}
            onChange={(trialReel) => onChange({ trialReel })}
          />
          {!settings.trialReel && (
            <Toggle
              label="Also show in the main feed"
              checked={settings.shareToFeed !== false}
              onChange={(shareToFeed) => onChange({ shareToFeed })}
            />
          )}
        </>
      )}
    </section>
  );
}
