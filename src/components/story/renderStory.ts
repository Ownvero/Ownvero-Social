import {
  FONTS,
  STORY_HEIGHT,
  STORY_WIDTH,
  applyFilter,
  photoRect,
  readableOn,
  wrapText,
  type FilterId,
  type Layer,
  type StoryDoc,
  type TextLayer,
} from './storyDoc';

const TEXT_MAX_WIDTH = 900;
const LINE_HEIGHT = 112;
const PAD_X = 32;
const PAD_Y = 16;
const EMOJI_SIZE = 220;
const EMOJI_FONT = `${EMOJI_SIZE}px 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif`;
const STICKER_WIDTH = 420;
const PHOTO_MAX_SIDE = 2160;

export function createCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser could not open the editor. Close some tabs and try again.');
  return { canvas, ctx };
}

/** Decodes an image and caps its size, so very large photos do not exhaust memory. */
export async function decodeImage(blob: Blob, maxSide = PHOTO_MAX_SIDE): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('This image could not be opened. Try a JPG or PNG.'));
      image.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
    const { canvas, ctx } = createCanvas(image.naturalWidth * scale, image.naturalHeight * scale);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function loadPhoto(publicUrl: string): Promise<HTMLCanvasElement> {
  // Our own files are read from the current address, so the canvas stays exportable on any domain.
  const url = publicUrl.match(/\/api\/v1\/media\/file\/[^/?#]+$/)?.[0] ?? publicUrl;
  const res = await fetch(url).catch(() => null);
  if (res?.status === 404) throw new Error('This photo is no longer on the server. Upload it again.');
  if (!res?.ok) throw new Error('Could not load the photo. Check your connection and try again.');
  return decodeImage(await res.blob());
}

/** Canvas text silently falls back to another font unless web fonts are loaded first. */
export async function loadStoryFonts(): Promise<void> {
  await Promise.allSettled(Object.values(FONTS).map((f) => document.fonts.load(f.css)));
}

export interface PreparedPhoto {
  photo: HTMLCanvasElement;
  blurred: HTMLCanvasElement;
}

/** The slow, per-filter work, kept apart so dragging only has to redraw. */
export function preparePhoto(source: HTMLCanvasElement, filter: FilterId): PreparedPhoto {
  let photo = source;
  if (filter !== 'none') {
    const copy = createCanvas(source.width, source.height);
    copy.ctx.drawImage(source, 0, 0);
    const pixels = copy.ctx.getImageData(0, 0, source.width, source.height);
    applyFilter(pixels.data, filter);
    copy.ctx.putImageData(pixels, 0, 0);
    photo = copy.canvas;
  }
  // Shrinking in steps and stretching back up is a blur that works in every browser.
  const scale = Math.max(STORY_WIDTH / photo.width, STORY_HEIGHT / photo.height);
  let blurred = photo;
  for (const size of [0.25, 0.06, 0.025]) {
    const step = createCanvas(STORY_WIDTH * size, STORY_HEIGHT * size);
    step.ctx.imageSmoothingQuality = 'high';
    if (blurred === photo) {
      const w = photo.width * scale * size;
      const h = photo.height * scale * size;
      step.ctx.drawImage(photo, (step.canvas.width - w) / 2, (step.canvas.height - h) / 2, w, h);
    } else {
      step.ctx.drawImage(blurred, 0, 0, step.canvas.width, step.canvas.height);
    }
    blurred = step.canvas;
  }
  return { photo, blurred };
}

function layoutText(ctx: CanvasRenderingContext2D, layer: TextLayer) {
  ctx.font = FONTS[layer.font].css;
  const lines = wrapText(layer.text || 'Text', TEXT_MAX_WIDTH, (s) => ctx.measureText(s).width);
  const width = Math.max(40, ...lines.map((l) => ctx.measureText(l).width));
  return { lines, w: width + PAD_X * 2, h: lines.length * LINE_HEIGHT + PAD_Y * 2 };
}

/** Size of a layer before its own scale is applied. */
export function layerSize(ctx: CanvasRenderingContext2D, layer: Layer): { w: number; h: number } {
  if (layer.type === 'text') {
    const { w, h } = layoutText(ctx, layer);
    return { w, h };
  }
  if (layer.type === 'emoji') return { w: EMOJI_SIZE * 1.15, h: EMOJI_SIZE * 1.15 };
  return { w: STICKER_WIDTH, h: (STICKER_WIDTH * layer.image.height) / layer.image.width };
}

function drawLayer(ctx: CanvasRenderingContext2D, layer: Layer): void {
  ctx.save();
  ctx.translate(layer.x, layer.y);
  ctx.rotate((layer.rotation * Math.PI) / 180);
  ctx.scale(layer.scale, layer.scale);
  ctx.textBaseline = 'middle';

  if (layer.type === 'image') {
    const { w, h } = layerSize(ctx, layer);
    ctx.drawImage(layer.image, -w / 2, -h / 2, w, h);
  } else if (layer.type === 'emoji') {
    ctx.font = EMOJI_FONT;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#141413';
    ctx.fillText(layer.emoji, 0, EMOJI_SIZE * 0.05);
  } else if (layer.text.trim()) {
    const { lines, w, h } = layoutText(ctx, layer);
    if (layer.box !== 'none') {
      ctx.fillStyle = layer.box === 'solid' ? layer.color : 'rgba(0, 0, 0, 0.5)';
      ctx.beginPath();
      ctx.roundRect(-w / 2, -h / 2, w, h, 24);
      ctx.fill();
    }
    ctx.fillStyle = layer.box === 'solid' ? readableOn(layer.color) : layer.color;
    ctx.textAlign = layer.align;
    const x = layer.align === 'left' ? -w / 2 + PAD_X : layer.align === 'right' ? w / 2 - PAD_X : 0;
    lines.forEach((line, i) => {
      ctx.fillText(line, x, -h / 2 + PAD_Y + LINE_HEIGHT * (i + 0.5));
    });
  }
  ctx.restore();
}

/** Draws the finished Story. The editor's preview and the exported file both come from here. */
export function renderStory(ctx: CanvasRenderingContext2D, doc: StoryDoc, prepared: PreparedPhoto): void {
  ctx.imageSmoothingQuality = 'high';
  if (doc.backdrop === 'blur') {
    ctx.drawImage(prepared.blurred, 0, 0, STORY_WIDTH, STORY_HEIGHT);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
  } else {
    ctx.fillStyle = doc.backdrop;
  }
  ctx.fillRect(0, 0, STORY_WIDTH, STORY_HEIGHT);

  const rect = photoRect(doc.photo, prepared.photo.width, prepared.photo.height);
  ctx.drawImage(prepared.photo, rect.x, rect.y, rect.w, rect.h);

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const stroke of doc.strokes) {
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width;
    ctx.beginPath();
    stroke.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    // A single tap still leaves a dot.
    if (stroke.points.length === 1) ctx.lineTo(stroke.points[0]![0] + 0.1, stroke.points[0]![1]);
    ctx.stroke();
  }

  for (const layer of doc.layers) drawLayer(ctx, layer);
}

/** Instagram only documents JPEG for photos, so that is what is always produced. */
export async function exportStory(doc: StoryDoc, prepared: PreparedPhoto, name: string): Promise<File> {
  const { canvas, ctx } = createCanvas(STORY_WIDTH, STORY_HEIGHT);
  renderStory(ctx, doc, prepared);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.93));
  if (!blob) throw new Error('Could not create the finished image. Please try again.');
  return new File([blob], `${name.replace(/\.[^.]+$/, '')}-story.jpg`, { type: 'image/jpeg' });
}
