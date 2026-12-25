'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  Check,
  Clock,
  FileText,
  Film,
  ImagePlus,
  MessageSquarePlus,
  Pencil,
  Plus,
  Repeat,
  Send,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  PROVIDER_CATALOG,
  countPostLength,
  validateVariantContent,
  type PostFormat,
  type RepeatInterval,
  type SlideItem,
  type VariantSettings,
} from '@/shared/contracts';
import { YOUTUBE_TAGS_MAX, YOUTUBE_TITLE_MAX, getPostForm, youtubeTagsLength } from '@/shared/post-form';
import type { ComposerPrefill, MediaAsset, SocialChannel } from './types';
import { PlatformOptions } from './PlatformOptions';
import { PlatformPreview } from './PlatformPreview';
import { ProviderIcon } from './ProviderBadge';
import { PAST_TIME_MESSAGE, isPastTime } from './calendarDates';
import { BestTimes } from './BestTimes';
import { postToDraft, type ChannelDraftState } from './postToDraft';
import { noticeFromPublish, type Notice } from './publishNotice';
import { StoryEditor } from './story/StoryEditor';
import type { StoryDoc } from './story/storyDoc';
import { uploadMedia } from './uploadMedia';

interface ComposerModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: (notice?: Notice) => void;
  onMediaUploaded?: () => void;
  channels: SocialChannel[];
  assets: MediaAsset[];
  tags: Array<{ id: string; name: string; color: string }>;
  signatures: Array<{ id: string; name: string; content: string }>;
  prefill?: ComposerPrefill | null;
}

function defaultLocalDatetime(at?: string | Date): string {
  const date = at ? new Date(at) : new Date(Date.now() + 2 * 3600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function ComposerModal({
  open,
  onClose,
  onSaved,
  onMediaUploaded,
  channels,
  assets,
  tags,
  signatures,
  prefill,
}: ComposerModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [localUploadedAssets, setLocalUploadedAssets] = useState<MediaAsset[]>([]);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const initialized = useRef(false);
  const [editingStoryId, setEditingStoryId] = useState<string | null>(null);
  /** Finished Story pictures by id, with what is needed to open them again with everything movable. */
  const [storyEdits, setStoryEdits] = useState<Record<string, { source: MediaAsset; doc: StoryDoc }>>({});
  const [draggingOver, setDraggingOver] = useState(false);
  const [selectedChannelIds, setSelectedChannelIds] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<string>('global');
  const [title, setTitle] = useState('');
  const [globalSlides, setGlobalSlides] = useState<SlideItem[]>([{ id: 'slide_1', text: '', mediaIds: [] }]);
  const [globalFirstComment, setGlobalFirstComment] = useState('');
  const [overrides, setOverrides] = useState<Record<string, ChannelDraftState>>({});
  const [scheduledLocal, setScheduledLocal] = useState(defaultLocalDatetime());
  const [repeatInterval, setRepeatInterval] = useState<RepeatInterval>('NONE');
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [showMediaPicker, setShowMediaPicker] = useState(false);
  const [showChecks, setShowChecks] = useState(false);
  const [busyMode, setBusyMode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      initialized.current = false;
      return;
    }
    // Channels are re-fetched after an upload; resetting then would wipe the draft and its media.
    if (initialized.current) return;
    initialized.current = true;
    setError(null);
    setEditingStoryId(null);
    setBusyMode(null);
    setActiveTab('global');
    setShowChecks(false);
    setTitle(prefill?.title ?? '');
    setScheduledLocal(defaultLocalDatetime(prefill?.scheduledAt));
    setRepeatInterval('NONE');
    setSelectedTagIds([]);
    setGlobalFirstComment('');

    const initialGlobalText = prefill?.globalContent ?? '';
    const initialMedia = prefill?.mediaIds ?? [];
    setGlobalSlides([{ id: 'slide_1', text: initialGlobalText, mediaIds: initialMedia }]);

    const connected = channels.filter((c) => c.status === 'CONNECTED');
    const nextOverrides: Record<string, ChannelDraftState> = {};
    const saved = prefill?.post ? postToDraft(prefill.post) : null;

    if (saved) {
      const time = prefill?.post?.scheduled_at;
      // A time that has passed would publish the moment it is saved.
      setScheduledLocal(defaultLocalDatetime(time && new Date(time) > new Date() ? time : undefined));
      setTitle(saved.title);
      setGlobalSlides(saved.slides);
      setGlobalFirstComment(saved.firstComment);
      setRepeatInterval(saved.repeatInterval);
      setSelectedTagIds(saved.tagIds);
      setSelectedChannelIds(saved.channelIds);
      Object.assign(nextOverrides, saved.overrides);
    } else if (prefill?.perProviderDrafts && prefill.perProviderDrafts.length > 0) {
      const matchedIds: string[] = [];
      for (const draft of prefill.perProviderDrafts) {
        const ch = connected.find((c) => c.provider === draft.provider);
        if (!ch) continue;
        matchedIds.push(ch.id);
        nextOverrides[ch.id] = {
          customized: true,
          format: draft.format,
          items: draft.slides.map((t, i) => ({
            id: `slide_${i + 1}`,
            text: t,
            mediaIds: i === 0 ? initialMedia : [],
          })),
          firstComment: draft.firstComment ?? '',
          settings: {},
        };
      }
      setSelectedChannelIds(matchedIds.length ? matchedIds : connected.slice(0, 6).map((c) => c.id));
    } else {
      setSelectedChannelIds(connected.slice(0, 6).map((c) => c.id));
    }

    for (const ch of connected) {
      if (!nextOverrides[ch.id]) {
        const cap = PROVIDER_CATALOG[ch.provider];
        nextOverrides[ch.id] = {
          customized: false,
          format: cap.formats[0] ?? 'POST',
          items: [{ id: 'slide_1', text: initialGlobalText, mediaIds: initialMedia }],
          firstComment: '',
          settings: {},
        };
      }
    }
    setOverrides(nextOverrides);
  }, [open, prefill, channels]);

  const allAssets = useMemo(() => {
    const seen = new Set<string>();
    const combined: MediaAsset[] = [];
    for (const a of [...localUploadedAssets, ...assets]) {
      if (!seen.has(a.id)) {
        seen.add(a.id);
        combined.push(a);
      }
    }
    return combined;
  }, [assets, localUploadedAssets]);

  const assetMap = useMemo(() => {
    const map: Record<string, MediaAsset> = {};
    for (const a of allAssets) map[a.id] = a;
    return map;
  }, [allAssets]);

  const selectedChannels = useMemo(
    () => channels.filter((c) => selectedChannelIds.includes(c.id)),
    [channels, selectedChannelIds]
  );

  const editingPost = prefill?.post ?? null;
  const isScheduled = editingPost?.status === 'QUEUED';

  if (!open) return null;

  /** Selecting a channel opens its own form; deselecting goes back to the shared one. */
  function toggleChannel(id: string) {
    const selecting = !selectedChannelIds.includes(id);
    setSelectedChannelIds((prev) => (selecting ? [...prev, id] : prev.filter((x) => x !== id)));
    setActiveTab(selecting ? id : 'global');
  }

  function getEffectiveChannelState(ch: SocialChannel): ChannelDraftState {
    const ov = overrides[ch.id];
    const cap = PROVIDER_CATALOG[ch.provider];
    if (ov && ov.customized) return ov;
    return {
      customized: false,
      format: ov?.format ?? cap.formats[0] ?? 'POST',
      items: globalSlides,
      firstComment: globalFirstComment,
      settings: ov?.settings ?? {},
    };
  }

  const soleChannel = selectedChannels.length === 1 ? selectedChannels[0]! : null;
  const activeChannel = soleChannel ?? selectedChannels.find((c) => c.id === activeTab) ?? null;
  // With one channel its form is the whole post, so keep the text shared in case more are added.
  const editsShared = !activeChannel || (soleChannel !== null && !overrides[soleChannel.id]?.customized);
  const channelForms = selectedChannels.map((c) =>
    getPostForm(c.provider, getEffectiveChannelState(c).format)
  );
  const activeForm = activeChannel
    ? getPostForm(activeChannel.provider, getEffectiveChannelState(activeChannel).format)
    : null;
  const fields = {
    title: activeForm ? activeForm.title : channelForms.some((f) => f.title),
    caption: activeForm
      ? activeForm.captionLabel
      : channelForms.some((f) => f.captionLabel)
        ? 'Caption'
        : null,
    firstComment: activeForm ? activeForm.firstComment : channelForms.some((f) => f.firstComment),
    media: activeForm !== null || channelForms.length > 0,
    videoOnly: activeForm ? activeForm.media === 'video' : false,
    multiple: activeForm ? activeForm.maxFiles > 1 : true,
    thread: activeChannel
      ? PROVIDER_CATALOG[activeChannel.provider].supportsThread
      : selectedChannels.length > 0 &&
        selectedChannels.every((c) => PROVIDER_CATALOG[c.provider].supportsThread),
  };
  const activeSlides = activeChannel ? getEffectiveChannelState(activeChannel).items : globalSlides;
  const isStory = activeChannel !== null && getEffectiveChannelState(activeChannel).format === 'STORY';
  const storyMedia = isStory ? assetMap[activeSlides[0]?.mediaIds[0] ?? ''] : undefined;
  const editingAsset = editingStoryId ? assetMap[editingStoryId] : undefined;
  const activeFirstComment = activeChannel
    ? getEffectiveChannelState(activeChannel).firstComment
    : globalFirstComment;

  function updateActiveSlides(updater: (prev: SlideItem[]) => SlideItem[]) {
    if (!activeChannel || editsShared) {
      setGlobalSlides((prev) => updater(prev));
    } else {
      setOverrides((prev) => {
        const current = getEffectiveChannelState(activeChannel);
        return {
          ...prev,
          [activeChannel.id]: {
            ...current,
            customized: true,
            items: updater(current.items),
          },
        };
      });
    }
  }

  function updateActiveFirstComment(val: string) {
    if (!activeChannel || editsShared) {
      setGlobalFirstComment(val);
    } else {
      setOverrides((prev) => {
        const current = getEffectiveChannelState(activeChannel);
        return {
          ...prev,
          [activeChannel.id]: { ...current, customized: true, firstComment: val },
        };
      });
    }
  }

  function updateChannelFormat(channelId: string, format: PostFormat) {
    setOverrides((prev) => {
      const ch = channels.find((c) => c.id === channelId)!;
      const current = getEffectiveChannelState(ch);
      return { ...prev, [channelId]: { ...current, format } };
    });
  }

  function updateChannelSettings(channelId: string, patch: VariantSettings) {
    setOverrides((prev) => {
      const ch = channels.find((c) => c.id === channelId)!;
      // Read from prev: a thumbnail upload can finish after other options were changed.
      const current = prev[channelId] ?? getEffectiveChannelState(ch);
      return { ...prev, [channelId]: { ...current, settings: { ...current.settings, ...patch } } };
    });
  }

  function attachAssetToFirstSlide(assetId: string) {
    updateActiveSlides((prev) =>
      prev.map((slide, idx) =>
        idx === 0
          ? {
              ...slide,
              mediaIds: slide.mediaIds.includes(assetId)
                ? slide.mediaIds.filter((id) => id !== assetId)
                : [...slide.mediaIds, assetId],
            }
          : slide
      )
    );
  }

  async function handleDirectUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    setError(null);
    setUploadingMedia(true);
    try {
      for (const file of Array.from(files)) {
        const uploaded = await uploadMedia(file, 'Uploads', setUploadPercent);
        setLocalUploadedAssets((prev) => [uploaded, ...prev]);
        updateActiveSlides((prev) =>
          prev.map((slide, idx) =>
            idx === 0 ? { ...slide, mediaIds: [...slide.mediaIds, uploaded.id] } : slide
          )
        );
      }
      onMediaUploaded?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed. Please try again.');
    } finally {
      setUploadingMedia(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  function handleStorySaved(edited: MediaAsset, doc: StoryDoc) {
    const replacedId = editingStoryId;
    if (!replacedId) return;
    const source = storyEdits[replacedId]?.source ?? assetMap[replacedId]!;
    setStoryEdits((prev) => ({ ...prev, [edited.id]: { source, doc } }));
    setLocalUploadedAssets((prev) => [edited, ...prev]);
    updateActiveSlides((prev) =>
      prev.map((slide) => ({
        ...slide,
        mediaIds: slide.mediaIds.map((id) => (id === replacedId ? edited.id : id)),
      }))
    );
    setEditingStoryId(null);
    onMediaUploaded?.();
  }

  function insertSignature(content: string) {
    updateActiveSlides((prev) =>
      prev.map((slide, idx) =>
        idx === prev.length - 1 ? { ...slide, text: `${slide.text.trimEnd()}\n\n${content}`.trim() } : slide
      )
    );
  }

  const previewChannel = activeChannel ?? selectedChannels[0] ?? null;
  const previewState = previewChannel ? getEffectiveChannelState(previewChannel) : null;
  const previewCap = previewChannel ? PROVIDER_CATALOG[previewChannel.provider] : null;

  const hasDraftInput =
    globalSlides.some((s) => s.text.trim().length > 0 || s.mediaIds.length > 0) ||
    Object.values(overrides).some(
      (o) => o.customized && o.items.some((s) => s.text.trim().length > 0 || s.mediaIds.length > 0)
    );

  const validationByChannel = selectedChannels.map((ch) => {
    const st = getEffectiveChannelState(ch);
    return {
      channel: ch,
      issues: validateVariantContent(ch.provider, st.format, st.items, assetMap),
    };
  });

  const blockingErrors = validationByChannel.flatMap((v) =>
    v.issues
      .filter((i) => i.severity === 'error')
      .map((i) => `${PROVIDER_CATALOG[v.channel.provider].shortName}: ${i.message}`)
  );

  const youtubeTooLong = selectedChannels.some((ch) => {
    if (ch.provider !== 'youtube') return false;
    return youtubeTagsLength(getEffectiveChannelState(ch).settings.tags ?? []) > YOUTUBE_TAGS_MAX;
  });
  if (youtubeTooLong) blockingErrors.push(`YouTube: tags can be ${YOUTUBE_TAGS_MAX} characters in total.`);

  async function submit(mode: 'DRAFT' | 'IN_REVIEW' | 'QUEUE' | 'SCHEDULE' | 'PUBLISH_NOW') {
    setError(null);
    setShowChecks(true);
    if (selectedChannels.length === 0) {
      setError('Select at least one channel.');
      return;
    }
    if (blockingErrors.length > 0 && mode !== 'DRAFT') {
      setError(blockingErrors[0]!);
      return;
    }
    if (uploadingMedia) {
      setError('Wait for the upload to finish first.');
      return;
    }
    if (mode === 'SCHEDULE' && isPastTime(scheduledLocal)) {
      setError(PAST_TIME_MESSAGE);
      return;
    }
    setBusyMode(mode);
    try {
      const variants = selectedChannels.map((ch) => {
        const st = getEffectiveChannelState(ch);
        const form = getPostForm(ch.provider, st.format);
        return {
          channelId: ch.id,
          format: st.format,
          items: form.captionLabel ? st.items : st.items.map((item) => ({ ...item, text: '' })),
          firstComment: (form.firstComment && st.firstComment.trim()) || null,
          firstCommentDelayMinutes: 0,
          settings: form.title ? { ...st.settings, title: title.trim() || undefined } : st.settings,
        };
      });

      const res = await fetch(editingPost ? `/api/v1/posts/${editingPost.id}` : '/api/v1/posts', {
        method: editingPost ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim() || globalSlides[0]?.text.slice(0, 64) || 'Scheduled post',
          globalContent: globalSlides.map((s) => s.text).join('\n\n'),
          mode,
          scheduledAt:
            mode === 'SCHEDULE' || mode === 'IN_REVIEW' ? new Date(scheduledLocal).toISOString() : null,
          repeatInterval,
          tagIds: selectedTagIds,
          variants,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not save post.');
        setBusyMode(null);
        return;
      }
      // The post is saved either way, so close the composer: submitting again would duplicate it.
      onSaved(noticeFromPublish(data.publish));
      onClose();
    } catch {
      setError('Network error while saving post.');
      setBusyMode(null);
    }
  }

  return (
    <>
      <div
        inert={editingAsset !== undefined}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
        role="dialog"
        aria-modal="true"
        aria-label={editingPost ? 'Edit post' : 'Create and schedule post'}
      >
        <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-[#e5e4de] bg-white shadow-xl">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-[#e5e4de] px-5 py-3.5">
            <h2 className="text-sm font-semibold text-[#141413]">
              {editingPost ? 'Edit Post' : 'Create Post'}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close composer"
              className="rounded-lg p-1.5 text-[#4a4a46] hover:bg-[#f1f0ea]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Channel Picker */}
          <div className="flex flex-wrap items-center gap-2 border-b border-[#e5e4de] bg-[#f8f7f2] px-5 py-2.5">
            <span className="text-xs font-medium text-[#5c5b56]">Publish to</span>
            {channels.map((ch) => {
              const active = selectedChannelIds.includes(ch.id);
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => toggleChannel(ch.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                    active
                      ? 'border-[#0f766e] bg-[#eef9f7] text-[#0f766e]'
                      : 'border-[#e5e4de] bg-white text-[#4a4a46] hover:border-[#d4d3cb]'
                  }`}
                >
                  <ProviderIcon provider={ch.provider} className="h-3.5 w-3.5" />
                  <span>
                    {PROVIDER_CATALOG[ch.provider].shortName} · @{ch.username}
                  </span>
                  {active && <Check className="h-3 w-3" />}
                </button>
              );
            })}
            {channels.length === 0 && (
              <span className="text-xs text-amber-800">Connect a channel first.</span>
            )}
          </div>

          {/* Main 2-column body */}
          <div className="grid flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-12">
            {/* Left: Editor */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDraggingOver(true);
              }}
              onDragLeave={() => setDraggingOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDraggingOver(false);
                void handleDirectUpload(e.dataTransfer.files);
              }}
              className={`flex flex-col border-b border-[#e5e4de] p-5 transition lg:col-span-7 lg:border-r lg:border-b-0 ${
                draggingOver ? 'bg-[#eef9f7]/50' : ''
              }`}
            >
              {!soleChannel && (
                <div className="flex flex-wrap items-center gap-1.5 border-b border-[#e5e4de] pb-3">
                  <button
                    type="button"
                    onClick={() => setActiveTab('global')}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                      activeTab === 'global'
                        ? 'bg-[#141413] text-white'
                        : 'bg-[#f1f0ea] text-[#4a4a46] hover:text-[#141413]'
                    }`}
                  >
                    All channels
                  </button>
                  {selectedChannels.map((ch) => {
                    const isCustom = overrides[ch.id]?.customized;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => setActiveTab(ch.id)}
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                          activeChannel?.id === ch.id
                            ? 'bg-[#0f766e] text-white'
                            : 'bg-[#f1f0ea] text-[#4a4a46] hover:text-[#141413]'
                        }`}
                      >
                        <ProviderIcon provider={ch.provider} className="h-3 w-3" />
                        <span>{PROVIDER_CATALOG[ch.provider].shortName}</span>
                        {isCustom && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {!activeChannel && selectedChannels.length > 1 && (
                <p className="mt-3 text-[11px] text-[#5c5b56]">
                  This is shared by every channel. Open a channel above for its own options.
                </p>
              )}

              {activeChannel && activeForm && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#f8f7f2] px-3 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-[#5c5b56]">Format</span>
                    {PROVIDER_CATALOG[activeChannel.provider].formats.map((fmt) => {
                      const currentFmt = getEffectiveChannelState(activeChannel).format;
                      return (
                        <button
                          key={fmt}
                          type="button"
                          onClick={() => updateChannelFormat(activeChannel.id, fmt)}
                          className={`rounded px-2 py-0.5 font-medium ${
                            currentFmt === fmt
                              ? 'bg-[#141413] text-white'
                              : 'border border-[#e5e4de] bg-white text-[#4a4a46]'
                          }`}
                        >
                          {getPostForm(activeChannel.provider, fmt).formatLabel}
                        </button>
                      );
                    })}
                  </div>
                  {activeForm.note && (
                    <p className="basis-full text-[11px] text-[#5c5b56]">{activeForm.note}</p>
                  )}
                </div>
              )}

              {fields.title && (
                <label className="mt-3 block text-xs font-medium text-[#4a4a46]">
                  {activeChannel ? 'Title' : 'YouTube title'}
                  <input
                    type="text"
                    value={title}
                    maxLength={YOUTUBE_TITLE_MAX}
                    onChange={(e) => setTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#d4d3cb] px-3 py-1.5 text-xs text-[#141413]"
                  />
                </label>
              )}

              <div className="mt-3 space-y-3">
                {activeSlides.map((slide, idx) => {
                  const limit = previewCap?.maxChars ?? 2200;
                  const length = previewCap ? countPostLength(previewCap.id, slide.text) : slide.text.length;
                  const over = length > limit;
                  return (
                    <div key={slide.id} className="rounded-lg border border-[#e5e4de] bg-white p-3">
                      <div className="mb-1.5 flex items-center justify-between text-[11px] text-[#5c5b56]">
                        <span>
                          {activeSlides.length > 1
                            ? `Part ${idx + 1} of ${activeSlides.length}`
                            : (fields.caption ?? 'Media')}
                        </span>
                        <div className="flex items-center gap-2">
                          {fields.caption && (
                            <span className={`tabular-nums ${over ? 'font-semibold text-red-600' : ''}`}>
                              {length} / {limit}
                            </span>
                          )}
                          {activeSlides.length > 1 && (
                            <button
                              type="button"
                              onClick={() => updateActiveSlides((prev) => prev.filter((_, i) => i !== idx))}
                              aria-label="Remove thread item"
                              className="text-red-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      {fields.caption && (
                        <textarea
                          rows={idx === 0 ? 5 : 3}
                          value={slide.text}
                          onChange={(e) =>
                            updateActiveSlides((prev) =>
                              prev.map((s, i) => (i === idx ? { ...s, text: e.target.value } : s))
                            )
                          }
                          aria-label={fields.caption}
                          placeholder={
                            fields.media
                              ? 'Write here, or drop your media anywhere in this panel'
                              : 'Write here'
                          }
                          className="w-full resize-none border-0 bg-transparent text-sm text-[#141413] focus:outline-none"
                        />
                      )}
                      {!fields.caption && slide.mediaIds.length === 0 && (
                        <p className="py-4 text-center text-xs text-[#5c5b56]">
                          Upload your media below or drop it here.
                        </p>
                      )}
                      {slide.mediaIds.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {slide.mediaIds.map((mid) => {
                            const asset = assetMap[mid];
                            if (!asset) return null;
                            return (
                              <div
                                key={mid}
                                className="group relative h-16 w-16 overflow-hidden rounded-md border border-[#e5e4de] bg-[#141413]"
                              >
                                {asset.kind === 'video' ? (
                                  <video
                                    src={asset.public_url}
                                    muted
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <img
                                    src={asset.public_url}
                                    alt={asset.filename}
                                    className="h-full w-full object-cover"
                                  />
                                )}
                                {asset.kind === 'video' && (
                                  <span className="absolute bottom-0.5 left-0.5 rounded bg-black/75 px-1 py-0.5 text-[9px] font-semibold text-white">
                                    VIDEO
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() => attachAssetToFirstSlide(mid)}
                                  className="absolute top-0.5 right-0.5 rounded bg-black/70 p-0.5 text-white"
                                  aria-label="Remove media"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={`video/mp4,video/quicktime,video/webm${fields.videoOnly ? '' : ',image/jpeg,image/png,image/webp,image/gif'}`}
                  multiple={fields.multiple}
                  onChange={(e) => handleDirectUpload(e.target.files)}
                  className="hidden"
                />
                {fields.media && (
                  <>
                    <button
                      type="button"
                      disabled={uploadingMedia}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0d5e58] disabled:opacity-60"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {uploadingMedia
                        ? `Uploading ${uploadPercent}%`
                        : fields.videoOnly
                          ? 'Upload video'
                          : 'Upload Video / Image'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowMediaPicker((s) => !s)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#e5e4de] bg-white px-2.5 py-1.5 text-xs font-medium text-[#141413] hover:bg-[#f8f7f2]"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      Library ({activeSlides[0]?.mediaIds.length ?? 0})
                    </button>
                    {storyMedia?.kind === 'image' && (
                      <button
                        type="button"
                        onClick={() => setEditingStoryId(storyMedia.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#0f766e] bg-[#eef9f7] px-2.5 py-1.5 text-xs font-semibold text-[#0f766e] hover:bg-teal-100"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit story
                      </button>
                    )}
                    {storyMedia?.kind === 'video' && (
                      <span className="text-[11px] text-[#5c5b56]">
                        Text and stickers can only be added to photos for now.
                      </span>
                    )}
                  </>
                )}
                {fields.thread && (
                  <button
                    type="button"
                    onClick={() =>
                      updateActiveSlides((prev) => [
                        ...prev,
                        { id: `slide_${Date.now()}`, text: '', mediaIds: [] },
                      ])
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#e5e4de] bg-white px-2.5 py-1.5 text-xs font-medium text-[#141413] hover:bg-[#f8f7f2]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Thread
                  </button>
                )}
                {fields.caption && signatures.length > 0 && (
                  <select
                    aria-label="Insert signature"
                    defaultValue=""
                    onChange={(e) => {
                      const sig = signatures.find((s) => s.id === e.target.value);
                      if (sig) insertSignature(sig.content);
                      e.target.value = '';
                    }}
                    className="rounded-lg border border-[#e5e4de] bg-white px-2.5 py-1.5 text-xs text-[#4a4a46]"
                  >
                    <option value="">Signature...</option>
                    {signatures.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {showMediaPicker && fields.media && (
                <div className="mt-3 rounded-lg border border-[#e5e4de] bg-[#f8f7f2] p-3">
                  {allAssets.length > 0 ? (
                    <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                      {allAssets
                        .filter((a) => !fields.videoOnly || a.kind === 'video')
                        .map((asset) => {
                          const picked = activeSlides[0]?.mediaIds.includes(asset.id);
                          return (
                            <button
                              key={asset.id}
                              type="button"
                              onClick={() => attachAssetToFirstSlide(asset.id)}
                              className={`relative aspect-square overflow-hidden rounded-md border-2 bg-[#141413] ${
                                picked ? 'border-[#0f766e]' : 'border-transparent'
                              }`}
                            >
                              {asset.kind === 'video' ? (
                                <div className="flex h-full w-full flex-col items-center justify-center text-white">
                                  <Film className="h-5 w-5" />
                                  <span className="mt-1 truncate px-1 text-[9px]">{asset.filename}</span>
                                </div>
                              ) : (
                                <img
                                  src={asset.public_url}
                                  alt={asset.filename}
                                  className="h-full w-full object-cover"
                                />
                              )}
                              {picked && (
                                <span className="absolute right-1 bottom-1 rounded-full bg-[#0f766e] p-0.5 text-white">
                                  <Check className="h-2.5 w-2.5" />
                                </span>
                              )}
                            </button>
                          );
                        })}
                    </div>
                  ) : (
                    <p className="text-xs text-[#5c5b56]">No uploaded files yet.</p>
                  )}
                </div>
              )}

              {activeChannel && (
                <PlatformOptions
                  key={activeChannel.id}
                  provider={activeChannel.provider}
                  format={getEffectiveChannelState(activeChannel).format}
                  settings={getEffectiveChannelState(activeChannel).settings}
                  attachedKinds={(activeSlides[0]?.mediaIds ?? []).flatMap((id) => assetMap[id]?.kind ?? [])}
                  assetMap={assetMap}
                  onChange={(patch) => updateChannelSettings(activeChannel.id, patch)}
                  onAssetUploaded={(asset) => setLocalUploadedAssets((prev) => [asset, ...prev])}
                />
              )}

              {fields.firstComment && (
                <div className="mt-4">
                  <label
                    className="flex items-center gap-1.5 text-xs font-medium text-[#4a4a46]"
                    htmlFor="first-cmt"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5 text-[#5c5b56]" />
                    First comment
                  </label>
                  <input
                    id="first-cmt"
                    type="text"
                    value={activeFirstComment}
                    onChange={(e) => updateActiveFirstComment(e.target.value)}
                    placeholder="Optional hashtags or link posted right after publish"
                    className="mt-1 w-full rounded-lg border border-[#e5e4de] bg-white px-3 py-1.5 text-xs text-[#141413]"
                  />
                </div>
              )}

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    className="flex items-center gap-1 text-xs font-medium text-[#4a4a46]"
                    htmlFor="sched-dt"
                  >
                    <CalendarClock className="h-3.5 w-3.5 text-[#5c5b56]" />
                    Schedule
                  </label>
                  <input
                    id="sched-dt"
                    type="datetime-local"
                    value={scheduledLocal}
                    onChange={(e) => setScheduledLocal(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#d4d3cb] px-2.5 py-1.5 text-xs text-[#141413] tabular-nums"
                  />
                </div>
                <div>
                  <label
                    className="flex items-center gap-1 text-xs font-medium text-[#4a4a46]"
                    htmlFor="repeat-sel"
                  >
                    <Repeat className="h-3.5 w-3.5 text-[#5c5b56]" />
                    Repeat
                  </label>
                  <select
                    id="repeat-sel"
                    value={repeatInterval}
                    onChange={(e) => setRepeatInterval(e.target.value as RepeatInterval)}
                    className="mt-1 w-full rounded-lg border border-[#d4d3cb] bg-white px-2.5 py-1.5 text-xs text-[#141413]"
                  >
                    <option value="NONE">Once</option>
                    <option value="WEEKLY">Weekly</option>
                    <option value="BIWEEKLY">Every 2 weeks</option>
                    <option value="MONTHLY">Monthly</option>
                  </select>
                </div>
              </div>
              <BestTimes
                channels={selectedChannels.map((c) => ({
                  id: c.id,
                  provider: c.provider,
                  format: getEffectiveChannelState(c).format,
                }))}
                postId={editingPost?.id}
                value={scheduledLocal}
                onPick={(time) => setScheduledLocal(defaultLocalDatetime(time))}
              />

              {tags.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {tags.map((t) => {
                    const active = selectedTagIds.includes(t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() =>
                          setSelectedTagIds((prev) =>
                            prev.includes(t.id) ? prev.filter((x) => x !== t.id) : [...prev, t.id]
                          )
                        }
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                          active
                            ? 'border-[#141413] bg-[#141413] text-white'
                            : 'border-[#e5e4de] bg-white text-[#4a4a46]'
                        }`}
                      >
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: t.color }} />
                        {t.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right: Live Preview */}
            <div className="flex flex-col bg-[#f8f7f2] p-5 lg:col-span-5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#4a4a46]">Preview</h3>
                {previewChannel && previewCap && (
                  <span className="text-xs font-medium text-[#141413]">
                    {previewCap.shortName}
                    {previewState &&
                      ` · ${getPostForm(previewChannel.provider, previewState.format).formatLabel}`}
                  </span>
                )}
              </div>

              {previewChannel && previewState ? (
                <div className="mt-3 space-y-3">
                  <PlatformPreview
                    channel={previewChannel}
                    form={getPostForm(previewChannel.provider, previewState.format)}
                    items={previewState.items}
                    firstComment={previewState.firstComment}
                    title={title}
                    settings={previewState.settings}
                    assetMap={assetMap}
                  />

                  {(showChecks || hasDraftInput) && validationByChannel.some((v) => v.issues.length > 0) && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <AlertCircle className="h-3.5 w-3.5" />
                        <span>Checks</span>
                      </div>
                      <ul className="mt-1.5 space-y-1">
                        {validationByChannel.flatMap((v) =>
                          v.issues.map((issue, i) => (
                            <li key={`${v.channel.id}-${i}`} className="text-[11px]">
                              <strong>{PROVIDER_CATALOG[v.channel.provider].shortName}:</strong>{' '}
                              {issue.message}
                            </li>
                          ))
                        )}
                      </ul>
                    </div>
                  )}
                </div>
              ) : (
                <div className="mt-6 rounded-lg border border-dashed border-[#d4d3cb] p-6 text-center text-xs text-[#5c5b56]">
                  Select a channel to preview.
                </div>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e5e4de] bg-white px-5 py-3">
            <div className="text-xs text-red-700">{error}</div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busyMode !== null}
                onClick={() => submit('DRAFT')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4d3cb] bg-white px-3 py-2 text-xs font-medium text-[#141413] hover:bg-[#f8f7f2]"
              >
                <FileText className="h-3.5 w-3.5" />
                {isScheduled ? 'Unschedule to Draft' : 'Save Draft'}
              </button>
              <button
                type="button"
                disabled={busyMode !== null}
                onClick={() => submit('IN_REVIEW')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4d3cb] bg-white px-3 py-2 text-xs font-medium text-[#141413] hover:bg-[#f8f7f2]"
              >
                Send for Review
              </button>
              <button
                type="button"
                disabled={busyMode !== null}
                onClick={() => submit('QUEUE')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#0f766e] bg-[#eef9f7] px-3 py-2 text-xs font-medium text-[#0f766e] hover:bg-teal-100"
              >
                <Clock className="h-3.5 w-3.5" />
                Add to Queue
              </button>
              <button
                type="button"
                disabled={busyMode !== null}
                onClick={() => submit('SCHEDULE')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#141413] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#2a2a28]"
              >
                <CalendarClock className="h-3.5 w-3.5" />
                {busyMode === 'SCHEDULE' ? 'Scheduling...' : isScheduled ? 'Save Changes' : 'Schedule'}
              </button>
              <button
                type="button"
                disabled={busyMode !== null}
                onClick={() => submit('PUBLISH_NOW')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0d5e58]"
              >
                <Send className="h-3.5 w-3.5" />
                {busyMode === 'PUBLISH_NOW' ? 'Publishing...' : 'Publish Now'}
              </button>
            </div>
          </div>
        </div>
      </div>
      {editingAsset && (
        <StoryEditor
          asset={storyEdits[editingAsset.id]?.source ?? editingAsset}
          initialDoc={storyEdits[editingAsset.id]?.doc}
          onCancel={() => setEditingStoryId(null)}
          onSaved={handleStorySaved}
        />
      )}
    </>
  );
}
