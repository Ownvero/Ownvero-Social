'use client';

import {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  BringToFront,
  Image as ImageIcon,
  ImagePlus,
  Pencil,
  RotateCw,
  Smile,
  Trash2,
  Type,
  Undo2,
} from 'lucide-react';
import type { MediaAsset } from '../types';
import { uploadMedia } from '../uploadMedia';
import {
  createCanvas,
  decodeImage,
  exportStory,
  layerSize,
  loadPhoto,
  loadStoryFonts,
  preparePhoto,
  renderStory,
} from './renderStory';
import {
  FILTERS,
  FONTS,
  MAX_SCALE,
  MIN_SCALE,
  SAFE_BOTTOM,
  SAFE_TOP,
  STORY_HEIGHT,
  STORY_WIDTH,
  clamp,
  coverZoom,
  createStoryDoc,
  placePhoto,
  storyReducer,
  type FilterId,
  type FontId,
  type Layer,
  type StoryDoc,
  type TextAlign,
  type TextBox,
} from './storyDoc';

const COLORS = [
  ['#ffffff', 'White'],
  ['#141413', 'Black'],
  ['#e11d48', 'Red'],
  ['#f97316', 'Orange'],
  ['#facc15', 'Yellow'],
  ['#16a34a', 'Green'],
  ['#0ea5e9', 'Blue'],
  ['#7c3aed', 'Purple'],
  ['#f472b6', 'Pink'],
] as const;

const EMOJIS =
  '😀 😂 🥹 😍 😎 🤩 😭 😱 🤔 😴 🥳 😡 👀 👋 👍 👏 🙌 🙏 💪 👇 👉 🔥 ❤️ 💔 💯 ✨ ⭐ 🎉 🎬 🎥 📸 🎵 🎤 🏆 🚀 💡 💰 📍 ⏰ ✅ ❌ ❗ ❓ ⚡ 🌈 ☀️ 🌙 🌊 🌸 🍕 ☕ ⚽ 🎮 ✈️ 🏠 🐶 🐱 🦋 👑 💎'.split(
    ' '
  );

const TOOLS = [
  ['text', 'Text', Type],
  ['stickers', 'Stickers', Smile],
  ['draw', 'Draw', Pencil],
  ['photo', 'Photo', ImageIcon],
] as const;
type Tool = (typeof TOOLS)[number][0];

const buttonClass =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-50';
const idleClass = 'border-[#d4d3cb] bg-white text-[#141413] hover:bg-[#f8f7f2]';
const activeClass = 'border-[#141413] bg-[#141413] text-white';

function Choice({
  active,
  onClick,
  label,
  children,
}: {
  active: boolean;
  onClick: () => void;
  label?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      onClick={onClick}
      className={`${buttonClass} ${active ? activeClass : idleClass}`}
    >
      {children}
    </button>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <p className="mb-1.5 text-xs font-medium text-[#4a4a46]">{label}</p>
      <div className="flex flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

function Colors({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (color: string) => void;
}) {
  return (
    <Group label={label}>
      {COLORS.map(([hex, name]) => (
        <button
          key={hex}
          type="button"
          aria-label={name}
          aria-pressed={value === hex}
          onClick={() => onChange(hex)}
          style={{ backgroundColor: hex }}
          className={`h-7 w-7 rounded-full border border-[#8a8983] ${
            value === hex ? 'ring-2 ring-[#0f766e] ring-offset-2' : ''
          }`}
        />
      ))}
      <input
        type="color"
        aria-label={`${label}, custom`}
        value={value.startsWith('#') ? value : '#ffffff'}
        onChange={(e) => onChange(e.target.value)}
        className="h-7 w-9 cursor-pointer rounded border border-[#d4d3cb] bg-white"
      />
    </Group>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block text-xs font-medium text-[#4a4a46]">
      {label}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1 block w-full accent-[#0f766e]"
      />
    </label>
  );
}

export interface StoryEditorProps {
  asset: MediaAsset;
  /** Given when an already edited Story is opened again. */
  initialDoc?: StoryDoc;
  onCancel: () => void;
  onSaved: (asset: MediaAsset, doc: StoryDoc) => void;
}

/** Loads the photo and fonts, then hands over to the editor itself. */
export function StoryEditor(props: StoryEditorProps) {
  const { asset, onCancel } = props;
  const [source, setSource] = useState<HTMLCanvasElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    Promise.all([loadPhoto(asset.public_url), loadStoryFonts()]).then(
      ([photo]) => current && setSource(photo),
      (err) => current && setError(err instanceof Error ? err.message : 'Could not open the photo.')
    );
    return () => {
      current = false;
    };
  }, [asset.public_url]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Edit story"
      className="fixed inset-0 z-[60] flex flex-col bg-[#f8f7f2]"
    >
      {source ? (
        <Editor {...props} source={source} />
      ) : (
        <div className="m-auto space-y-3 p-6 text-center text-sm text-[#141413]">
          <p role={error ? 'alert' : 'status'}>{error ?? 'Opening your photo...'}</p>
          <button type="button" autoFocus onClick={onCancel} className={`${buttonClass} ${idleClass}`}>
            {error ? 'Close' : 'Cancel'}
          </button>
        </div>
      )}
    </div>
  );
}

function Editor({
  asset,
  initialDoc,
  onCancel,
  onSaved,
  source,
}: StoryEditorProps & { source: HTMLCanvasElement }) {
  const [{ doc, past }, dispatch] = useReducer(storyReducer, null, () => ({
    doc: initialDoc ?? createStoryDoc(source.width, source.height),
    past: [],
    key: null,
  }));
  const [tool, setTool] = useState<Tool>('text');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusTextId, setFocusTextId] = useState<string | null>(null);
  const [pen, setPen] = useState({ color: '#ffffff', width: 14 });
  const [showSafeArea, setShowSafeArea] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const stickerInputRef = useRef<HTMLInputElement | null>(null);
  const gestureCount = useRef(0);
  /** Handles moves for the gesture in progress, in Story pixels. */
  const gesture = useRef<{ pointerId: number; move: (x: number, y: number) => void } | null>(null);

  const prepared = useMemo(() => preparePhoto(source, doc.filter), [source, doc.filter]);
  const measureCtx = useMemo(() => createCanvas(1, 1).ctx, []);
  const selected = doc.layers.find((l) => l.id === selectedId) ?? null;

  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const frame = requestAnimationFrame(() => renderStory(ctx, doc, prepared));
    return () => cancelAnimationFrame(frame);
  }, [doc, prepared]);

  function edit(change: (doc: StoryDoc) => StoryDoc, key?: string) {
    dispatch({ type: 'edit', change, key });
  }

  function patchLayer(id: string, patch: Partial<Layer>, key?: string) {
    edit(
      (d) => ({ ...d, layers: d.layers.map((l) => (l.id === id ? ({ ...l, ...patch } as Layer) : l)) }),
      key
    );
  }

  function addLayer(layer: Layer) {
    edit((d) => ({ ...d, layers: [...d.layers, layer] }));
    setSelectedId(layer.id);
  }

  function placement() {
    // Slight offsets keep new layers from landing exactly on top of each other.
    const offset = (doc.layers.length % 5) * 60;
    return {
      id: crypto.randomUUID(),
      x: STORY_WIDTH / 2,
      y: STORY_HEIGHT / 2 + offset,
      scale: 1,
      rotation: 0,
    };
  }

  function addText() {
    const layer: Layer = {
      ...placement(),
      type: 'text',
      text: '',
      font: 'clean',
      color: '#ffffff',
      box: 'none',
      align: 'center',
    };
    addLayer(layer);
    setFocusTextId(layer.id);
  }

  async function addImage(file: File | undefined) {
    if (stickerInputRef.current) stickerInputRef.current.value = '';
    if (!file) return;
    setError(null);
    try {
      addLayer({ ...placement(), type: 'image', image: await decodeImage(file, STORY_WIDTH) });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'This image could not be opened.');
    }
  }

  function removeLayer(id: string) {
    edit((d) => ({ ...d, layers: d.layers.filter((l) => l.id !== id) }));
    setSelectedId(null);
    stageRef.current?.focus();
  }

  function toStory(e: PointerEvent): [number, number] {
    const box = stageRef.current!.getBoundingClientRect();
    return [
      ((e.clientX - box.left) / box.width) * STORY_WIDTH,
      ((e.clientY - box.top) / box.height) * STORY_HEIGHT,
    ];
  }

  function beginGesture(e: PointerEvent, move: (x: number, y: number) => void) {
    gesture.current = { pointerId: e.pointerId, move };
    stageRef.current!.setPointerCapture(e.pointerId);
    setDragging(true);
  }

  function startMove(e: PointerEvent, layer: Layer) {
    if (e.button !== 0 || gesture.current || saving) return;
    e.stopPropagation();
    // Safari does not focus buttons on click, and the arrow and Delete keys need focus.
    (e.currentTarget as HTMLElement).focus();
    setSelectedId(layer.id);
    if (layer.type === 'text') setTool('text');
    const [startX, startY] = toStory(e);
    const key = `gesture-${++gestureCount.current}`;
    let moved = false;
    beginGesture(e, (x, y) => {
      // Ignore the tiny movement of an ordinary click.
      if (!moved && Math.hypot(x - startX, y - startY) < 8) return;
      moved = true;
      const nextX = clamp(layer.x + x - startX, 0, STORY_WIDTH);
      const nextY = clamp(layer.y + y - startY, 0, STORY_HEIGHT);
      const snapped = Math.abs(nextX - STORY_WIDTH / 2) < 14 ? STORY_WIDTH / 2 : nextX;
      patchLayer(layer.id, { x: snapped, y: nextY }, key);
    });
  }

  /** One handle both resizes and rotates, following the pointer around the layer's centre. */
  function startTransform(e: PointerEvent, layer: Layer) {
    if (e.button !== 0 || gesture.current || saving) return;
    e.stopPropagation();
    const [startX, startY] = toStory(e);
    const startDistance = Math.max(1, Math.hypot(startX - layer.x, startY - layer.y));
    const startAngle = Math.atan2(startY - layer.y, startX - layer.x);
    const key = `gesture-${++gestureCount.current}`;
    beginGesture(e, (x, y) => {
      const turn = ((Math.atan2(y - layer.y, x - layer.x) - startAngle) * 180) / Math.PI;
      const degrees = ((((layer.rotation + turn + 180) % 360) + 360) % 360) - 180;
      const nearest = Math.round(degrees / 90) * 90;
      patchLayer(
        layer.id,
        {
          scale: clamp(
            (layer.scale * Math.hypot(x - layer.x, y - layer.y)) / startDistance,
            MIN_SCALE,
            MAX_SCALE
          ),
          rotation: Math.abs(degrees - nearest) < 4 ? nearest : degrees,
        },
        key
      );
    });
  }

  function startOnStage(e: PointerEvent) {
    if (e.button !== 0 || gesture.current || saving) return;
    const [startX, startY] = toStory(e);
    const key = `gesture-${++gestureCount.current}`;
    setSelectedId(null);
    if (tool === 'draw') {
      const points: Array<readonly [number, number]> = [[startX, startY]];
      edit((d) => ({ ...d, strokes: [...d.strokes, { ...pen, points }] }), key);
      beginGesture(e, (x, y) => {
        edit((d) => {
          const last = d.strokes.at(-1)!;
          return {
            ...d,
            strokes: [...d.strokes.slice(0, -1), { ...last, points: [...last.points, [x, y]] }],
          };
        }, key);
      });
    } else if (tool === 'photo') {
      const start = doc.photo;
      beginGesture(e, (x, y) => {
        const photo = { ...start, x: start.x + x - startX, y: start.y + y - startY };
        edit((d) => ({ ...d, photo: placePhoto(photo, source.width, source.height) }), key);
      });
    }
  }

  function endGesture(e: PointerEvent) {
    if (gesture.current?.pointerId !== e.pointerId) return;
    gesture.current = null;
    setDragging(false);
  }

  function onLayerKey(e: KeyboardEvent, layer: Layer) {
    const step = e.shiftKey ? 60 : 10;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = moves[e.key];
    if (move) {
      e.preventDefault();
      patchLayer(
        layer.id,
        { x: clamp(layer.x + move[0], 0, STORY_WIDTH), y: clamp(layer.y + move[1], 0, STORY_HEIGHT) },
        `keys-${layer.id}`
      );
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeLayer(layer.id);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSelectedId(layer.id);
    }
  }

  function cancel() {
    if (past.length === 0 || window.confirm('Discard the changes to this story?')) onCancel();
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const file = await exportStory(doc, prepared, asset.filename);
      onSaved(await uploadMedia(file, 'Stories'), doc);
    } catch (err) {
      // The editor stays open, so nothing is lost and the user can try again.
      setError(err instanceof Error ? err.message : 'Could not save the story. Please try again.');
      setSaving(false);
    }
  }

  const cover = coverZoom(source.width, source.height);
  const setZoom = (zoom: number, key?: string) =>
    edit((d) => ({ ...d, photo: placePhoto({ ...d.photo, zoom }, source.width, source.height) }), key);

  return (
    <>
      <header className="flex items-center gap-2 border-b border-[#e5e4de] bg-white px-4 py-2.5">
        <h2 className="mr-auto text-sm font-semibold text-[#141413]">Edit story</h2>
        <button
          type="button"
          disabled={past.length === 0 || saving}
          onClick={() => dispatch({ type: 'undo' })}
          className={`${buttonClass} ${idleClass}`}
        >
          <Undo2 className="h-3.5 w-3.5" />
          Undo
        </button>
        <button type="button" disabled={saving} onClick={cancel} className={`${buttonClass} ${idleClass}`}>
          Cancel
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => void save()}
          className={`${buttonClass} border-[#0f766e] bg-[#0f766e] font-semibold text-white hover:bg-[#0d5e58]`}
        >
          {saving ? 'Saving...' : 'Done'}
        </button>
      </header>
      {error && (
        <p role="alert" className="border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-800">
          {error}
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="flex shrink-0 items-center justify-center p-3 md:flex-1 md:p-5">
          <div
            ref={stageRef}
            data-testid="story-stage"
            tabIndex={-1}
            onPointerDown={startOnStage}
            onPointerMove={(e) => {
              if (gesture.current?.pointerId === e.pointerId) gesture.current.move(...toStory(e));
            }}
            onPointerUp={endGesture}
            onPointerCancel={endGesture}
            className={`relative aspect-[9/16] h-[46vh] touch-none overflow-hidden rounded-xl bg-[#141413] shadow-lg outline-none select-none md:h-[calc(100vh-110px)] ${
              tool === 'draw' ? 'cursor-crosshair' : tool === 'photo' ? 'cursor-move' : ''
            }`}
          >
            <canvas
              ref={canvasRef}
              width={STORY_WIDTH}
              height={STORY_HEIGHT}
              role="img"
              aria-label="Story preview"
              className="pointer-events-none h-full w-full"
            />
            {showSafeArea && (
              <div aria-hidden className="pointer-events-none absolute inset-0 text-[10px] text-white">
                <div
                  style={{ height: `${(SAFE_TOP / STORY_HEIGHT) * 100}%` }}
                  className="absolute inset-x-0 top-0 border-b border-dashed border-white/80 bg-black/25 p-2"
                >
                  Instagram covers this area
                </div>
                <div
                  style={{ height: `${(SAFE_BOTTOM / STORY_HEIGHT) * 100}%` }}
                  className="absolute inset-x-0 bottom-0 border-t border-dashed border-white/80 bg-black/25"
                />
              </div>
            )}
            {dragging && selected?.x === STORY_WIDTH / 2 && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-[#5eead4]"
              />
            )}
            {doc.layers.map((layer, index) => {
              const size = layerSize(measureCtx, layer);
              const isSelected = layer.id === selectedId;
              const name =
                layer.type === 'text'
                  ? `Text: ${layer.text || 'empty'}`
                  : layer.type === 'emoji'
                    ? `Emoji ${layer.emoji}`
                    : `Image ${index + 1}`;
              return (
                <div
                  key={layer.id}
                  style={{
                    left: `${(layer.x / STORY_WIDTH) * 100}%`,
                    top: `${(layer.y / STORY_HEIGHT) * 100}%`,
                    width: `${((size.w * layer.scale) / STORY_WIDTH) * 100}%`,
                    height: `${((size.h * layer.scale) / STORY_HEIGHT) * 100}%`,
                    transform: `translate(-50%, -50%) rotate(${layer.rotation}deg)`,
                  }}
                  className={`absolute ${tool === 'draw' ? 'pointer-events-none' : ''}`}
                >
                  <button
                    type="button"
                    aria-label={name}
                    aria-pressed={isSelected}
                    onPointerDown={(e) => startMove(e, layer)}
                    onKeyDown={(e) => onLayerKey(e, layer)}
                    className={`h-full w-full cursor-move rounded-sm text-white/70 ${
                      isSelected ? 'outline-2 outline-[#5eead4]' : 'outline-offset-2'
                    }`}
                  >
                    {layer.type === 'text' && !layer.text.trim() && 'Type your text'}
                  </button>
                  {isSelected && (
                    <span
                      aria-hidden
                      data-testid="transform-handle"
                      onPointerDown={(e) => startTransform(e, layer)}
                      className="absolute -right-3.5 -bottom-3.5 flex h-7 w-7 cursor-nwse-resize items-center justify-center rounded-full bg-white text-[#141413] shadow"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto border-t border-[#e5e4de] bg-white p-4 md:w-[340px] md:flex-none md:border-t-0 md:border-l">
          <div role="group" aria-label="Tools" className="flex flex-wrap gap-1.5 [&>button]:grow [&>button]:px-2">
            {TOOLS.map(([id, label, Icon]) => (
              <Choice
                key={id}
                active={tool === id}
                onClick={() => {
                  setTool(id);
                  if (id === 'draw' || id === 'photo') setSelectedId(null);
                }}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                {label}
              </Choice>
            ))}
          </div>

          {tool === 'text' && (
            <>
              <button type="button" onClick={addText} className={`${buttonClass} ${idleClass} w-full`}>
                <Type className="h-3.5 w-3.5" />
                Add text
              </button>
              {selected?.type === 'text' ? (
                <>
                  <label className="block text-xs font-medium text-[#4a4a46]">
                    Your text
                    <textarea
                      key={selected.id}
                      rows={3}
                      autoFocus={focusTextId === selected.id}
                      maxLength={500}
                      value={selected.text}
                      onChange={(e) =>
                        patchLayer(selected.id, { text: e.target.value }, `text-${selected.id}`)
                      }
                      className="mt-1 w-full rounded-lg border border-[#d4d3cb] px-2.5 py-1.5 text-sm text-[#141413]"
                    />
                  </label>
                  <Group label="Font">
                    {(Object.keys(FONTS) as FontId[]).map((id) => (
                      <Choice
                        key={id}
                        active={selected.font === id}
                        onClick={() => patchLayer(selected.id, { font: id })}
                      >
                        <span style={{ font: FONTS[id].css, fontSize: 13 }}>{FONTS[id].label}</span>
                      </Choice>
                    ))}
                  </Group>
                  <Colors
                    label="Colour"
                    value={selected.color}
                    onChange={(color) => patchLayer(selected.id, { color }, `color-${selected.id}`)}
                  />
                  <Group label="Background">
                    {(
                      [
                        ['none', 'None'],
                        ['solid', 'Solid'],
                        ['soft', 'See-through'],
                      ] as Array<[TextBox, string]>
                    ).map(([box, label]) => (
                      <Choice
                        key={box}
                        active={selected.box === box}
                        onClick={() => patchLayer(selected.id, { box })}
                      >
                        {label}
                      </Choice>
                    ))}
                  </Group>
                  <Group label="Alignment">
                    {(
                      [
                        ['left', AlignLeft],
                        ['center', AlignCenter],
                        ['right', AlignRight],
                      ] as Array<[TextAlign, typeof AlignLeft]>
                    ).map(([align, Icon]) => (
                      <Choice
                        key={align}
                        label={`Align ${align}`}
                        active={selected.align === align}
                        onClick={() => patchLayer(selected.id, { align })}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </Choice>
                    ))}
                  </Group>
                </>
              ) : (
                <p className="text-xs text-[#5c5b56]">Add text, or tap text on the photo to change it.</p>
              )}
            </>
          )}

          {tool === 'stickers' && (
            <>
              <input
                ref={stickerInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                aria-label="Sticker image"
                onChange={(e) => void addImage(e.target.files?.[0])}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => stickerInputRef.current?.click()}
                className={`${buttonClass} ${idleClass} w-full`}
              >
                <ImagePlus className="h-3.5 w-3.5" />
                Add your logo or an image
              </button>
              <div role="group" aria-label="Emojis" className="grid grid-cols-8 gap-1">
                {EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    aria-label={`Add ${emoji}`}
                    onClick={() => addLayer({ ...placement(), type: 'emoji', emoji })}
                    className="rounded-md py-1 text-xl hover:bg-[#f1f0ea]"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-[#5c5b56]">
                Polls, links, music and other tappable stickers can only be added in the Instagram app.
              </p>
            </>
          )}

          {tool === 'draw' && (
            <>
              <p className="text-xs text-[#5c5b56]">Draw on the photo with your mouse or finger.</p>
              <Colors
                label="Pen colour"
                value={pen.color}
                onChange={(color) => setPen((p) => ({ ...p, color }))}
              />
              <Slider
                label="Pen size"
                min={4}
                max={80}
                step={2}
                value={pen.width}
                onChange={(width) => setPen((p) => ({ ...p, width }))}
              />
              <button
                type="button"
                disabled={doc.strokes.length === 0}
                onClick={() => edit((d) => ({ ...d, strokes: [] }))}
                className={`${buttonClass} ${idleClass}`}
              >
                Clear drawing
              </button>
            </>
          )}

          {tool === 'photo' && (
            <>
              <p className="text-xs text-[#5c5b56]">Drag the photo to move it.</p>
              <Slider
                label="Zoom"
                min={0.5}
                max={Math.max(3, cover * 2)}
                step={0.01}
                value={doc.photo.zoom}
                onChange={(zoom) => setZoom(zoom, 'zoom')}
              />
              <Group label="Size">
                <button
                  type="button"
                  onClick={() => edit((d) => ({ ...d, photo: { zoom: 1, x: 0, y: 0 } }))}
                  className={`${buttonClass} ${idleClass}`}
                >
                  Show whole photo
                </button>
                <button
                  type="button"
                  onClick={() => edit((d) => ({ ...d, photo: { zoom: cover, x: 0, y: 0 } }))}
                  className={`${buttonClass} ${idleClass}`}
                >
                  Fill the screen
                </button>
              </Group>
              <Group label="Filter">
                {(Object.keys(FILTERS) as FilterId[]).map((filter) => (
                  <Choice
                    key={filter}
                    active={doc.filter === filter}
                    onClick={() => edit((d) => ({ ...d, filter }))}
                  >
                    {FILTERS[filter].label}
                  </Choice>
                ))}
              </Group>
              <Group label="Behind the photo">
                <Choice
                  active={doc.backdrop === 'blur'}
                  onClick={() => edit((d) => ({ ...d, backdrop: 'blur' }))}
                >
                  Blurred photo
                </Choice>
              </Group>
              <Colors
                label="Or a colour"
                value={doc.backdrop}
                onChange={(backdrop) => edit((d) => ({ ...d, backdrop }), 'backdrop')}
              />
            </>
          )}

          {selected && (
            <div className="space-y-3 border-t border-[#e5e4de] pt-4">
              <Slider
                label="Size"
                min={MIN_SCALE}
                max={MAX_SCALE}
                step={0.05}
                value={selected.scale}
                onChange={(scale) => patchLayer(selected.id, { scale }, `size-${selected.id}`)}
              />
              <Slider
                label="Rotation"
                min={-180}
                max={180}
                step={1}
                value={selected.rotation}
                onChange={(rotation) => patchLayer(selected.id, { rotation }, `rotation-${selected.id}`)}
              />
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    edit((d) => ({
                      ...d,
                      layers: [...d.layers.filter((l) => l.id !== selected.id), selected],
                    }))
                  }
                  className={`${buttonClass} ${idleClass}`}
                >
                  <BringToFront className="h-3.5 w-3.5" />
                  Bring to front
                </button>
                <button
                  type="button"
                  onClick={() => removeLayer(selected.id)}
                  className={`${buttonClass} border-red-200 bg-white text-red-700 hover:bg-red-50`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              </div>
            </div>
          )}

          <label className="flex items-center gap-2 border-t border-[#e5e4de] pt-4 text-xs text-[#141413]">
            <input
              type="checkbox"
              checked={showSafeArea}
              onChange={(e) => setShowSafeArea(e.target.checked)}
              className="accent-[#0f766e]"
            />
            Show the areas Instagram covers (never saved in the picture)
          </label>
        </div>
      </div>
    </>
  );
}
