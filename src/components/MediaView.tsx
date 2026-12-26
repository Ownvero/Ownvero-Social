'use client';

import { useRef, useState } from 'react';
import { Film, Folder, Image as ImageIcon, Send, Trash2, Upload } from 'lucide-react';
import type { MediaAsset, StorageUsage } from './types';
import { uploadMedia } from './uploadMedia';

interface MediaViewProps {
  assets: MediaAsset[];
  storage: StorageUsage | null;
  onRefresh: () => void;
  onUseAssetInComposer: (assetId: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MediaView({ assets, storage, onRefresh, onUseAssetInComposer }: MediaViewProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [folderFilter, setFolderFilter] = useState<string>('ALL');
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const folders = ['ALL', ...new Set(assets.map((a) => a.folder))];
  const visible =
    folderFilter === 'ALL' ? assets : assets.filter((a) => a.folder === folderFilter);

  async function handleFileSelect(files: FileList | null) {
    if (!files || files.length === 0) return;
    setError(null);
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        await uploadMedia(file, folderFilter === 'ALL' ? 'Uploads' : folderFilter, setPercent);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed. Please try again.');
    } finally {
      onRefresh();
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function deleteAsset(id: string) {
    if (!window.confirm('Delete this file? Any draft or scheduled post that uses it will lose it.')) return;
    setError(null);
    const res = await fetch(`/api/v1/media?id=${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) setError('Could not delete the file. Please try again.');
    onRefresh();
  }

  const full = storage?.quotaBytes ? Math.min(100, Math.round((storage.usedBytes / storage.quotaBytes) * 100)) : null;

  return (
    <div className="space-y-5">
      {storage && storage.quotaBytes !== null && full !== null && (
        <div className="max-w-sm">
          <p className={`text-xs tabular-nums ${full >= 90 ? 'font-medium text-red-700' : 'text-[#5c5b56]'}`}>
            {formatBytes(storage.usedBytes)} of {formatBytes(storage.quotaBytes)} used
            {full >= 90 ? '. Delete files you no longer need to make room.' : ''}
          </p>
          <div
            role="meter"
            aria-label="Storage used"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={full}
            className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#e5e4de]"
          >
            <div className={`h-full ${full >= 90 ? 'bg-red-600' : 'bg-[#0f766e]'}`} style={{ width: `${full}%` }} />
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {folders.map((folder) => (
            <button
              key={folder}
              type="button"
              onClick={() => setFolderFilter(folder)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                folderFilter === folder
                  ? 'bg-[#141413] text-white'
                  : 'border border-[#e5e4de] bg-white text-[#4a4a46] hover:text-[#141413]'
              }`}
            >
              <Folder className="h-3.5 w-3.5" />
              {folder === 'ALL' ? `All (${assets.length})` : folder}
            </button>
          ))}
        </div>

        <div>
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
            multiple
            onChange={(e) => handleFileSelect(e.target.files)}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0d5e58]"
          >
            <Upload className="h-3.5 w-3.5" />
            {uploading ? `Uploading ${percent}%` : 'Upload files'}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      {visible.length === 0 ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void handleFileSelect(e.dataTransfer.files);
          }}
          className={`flex min-h-72 flex-col items-center justify-center rounded-xl border border-dashed bg-white p-10 text-center transition ${
            dragging ? 'border-[#0f766e] bg-[#eef9f7]' : 'border-[#d4d3cb]'
          }`}
        >
          <Upload className="h-6 w-6 text-[#5c5b56]" />
          <p className="mt-3 text-sm font-medium text-[#141413]">Drop videos or images here</p>
          <p className="mt-1 text-xs text-[#5c5b56]">MP4, MOV, WebM, JPG, PNG, WebP up to 2 GB</p>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="mt-4 rounded-lg bg-[#141413] px-3.5 py-2 text-xs font-medium text-white"
          >
            Choose files
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {visible.map((asset) => (
            <div
              key={asset.id}
              className="flex flex-col overflow-hidden rounded-xl border border-[#e5e4de] bg-white"
            >
              <div className="relative aspect-square bg-[#141413]">
                {asset.kind === 'video' ? (
                  <video src={asset.public_url} controls className="h-full w-full object-cover" />
                ) : (
                  <img
                    src={asset.public_url}
                    alt={asset.alt_text || asset.filename}
                    className="h-full w-full object-cover"
                  />
                )}
                <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded bg-black/75 px-2 py-0.5 text-[10px] font-medium text-white">
                  {asset.kind === 'video' ? (
                    <Film className="h-3 w-3" />
                  ) : (
                    <ImageIcon className="h-3 w-3" />
                  )}
                  {asset.folder}
                </span>
              </div>

              <div className="flex flex-1 flex-col justify-between p-3">
                <div>
                  <p className="truncate text-xs font-semibold text-[#141413]">{asset.filename}</p>
                  <p className="mt-0.5 text-[11px] text-[#5c5b56] tabular-nums">
                    {formatBytes(asset.bytes)}
                    {asset.width && asset.height ? ` · ${asset.width}×${asset.height}` : ''}
                  </p>
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onUseAssetInComposer(asset.id)}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#141413] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#2a2a28]"
                  >
                    <Send className="h-3 w-3" />
                    Use in post
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteAsset(asset.id)}
                    aria-label={`Delete ${asset.filename}`}
                    className="rounded-lg border border-[#e5e4de] p-1.5 text-[#5c5b56] hover:bg-red-50 hover:text-red-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
