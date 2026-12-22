/** The editable state of a Story. Positions are in output pixels; nothing here touches the DOM. */

export const STORY_WIDTH = 1080;
export const STORY_HEIGHT = 1920;
/** Areas Instagram covers with the account name and the reply bar. */
export const SAFE_TOP = 250;
export const SAFE_BOTTOM = 340;

export const MIN_SCALE = 0.2;
export const MAX_SCALE = 6;

export const FONTS = {
  clean: { label: 'Clean', css: "700 88px 'Inter Variable', sans-serif" },
  modern: { label: 'Modern', css: "800 88px 'Manrope Variable', sans-serif" },
  classic: { label: 'Classic', css: "700 88px Georgia, 'Times New Roman', serif" },
  poster: { label: 'Poster', css: "400 96px Impact, 'Arial Black', sans-serif" },
  typewriter: { label: 'Typewriter', css: "700 84px 'Courier New', monospace" },
  script: { label: 'Script', css: "700 100px 'Snell Roundhand', 'Brush Script MT', cursive" },
} as const;
export type FontId = keyof typeof FONTS;

export type TextBox = 'none' | 'solid' | 'soft';
export type TextAlign = 'left' | 'center' | 'right';

interface Placement {
  id: string;
  /** Centre of the layer. */
  x: number;
  y: number;
  scale: number;
  /** Degrees. */
  rotation: number;
}
export interface TextLayer extends Placement {
  type: 'text';
  text: string;
  font: FontId;
  color: string;
  box: TextBox;
  align: TextAlign;
}
export interface EmojiLayer extends Placement {
  type: 'emoji';
  emoji: string;
}
export interface ImageLayer extends Placement {
  type: 'image';
  image: HTMLCanvasElement;
}
export type Layer = TextLayer | EmojiLayer | ImageLayer;

export interface Stroke {
  color: string;
  width: number;
  points: Array<readonly [x: number, y: number]>;
}

export interface StoryDoc {
  /** zoom 1 shows the whole photo; x and y move it away from the centre. */
  photo: { zoom: number; x: number; y: number };
  /** What fills the space the photo leaves: a blurred copy, or a colour. */
  backdrop: 'blur' | (string & {});
  filter: FilterId;
  strokes: Stroke[];
  layers: Layer[];
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** The zoom at which a photo covers the whole Story. */
export function coverZoom(width: number, height: number): number {
  const a = STORY_WIDTH / width;
  const b = STORY_HEIGHT / height;
  return Math.max(a, b) / Math.min(a, b);
}

export function photoRect(photo: StoryDoc['photo'], width: number, height: number) {
  const scale = Math.min(STORY_WIDTH / width, STORY_HEIGHT / height) * photo.zoom;
  const w = width * scale;
  const h = height * scale;
  return { x: (STORY_WIDTH - w) / 2 + photo.x, y: (STORY_HEIGHT - h) / 2 + photo.y, w, h };
}

/** Moves the photo, always leaving part of it on screen. */
export function placePhoto(photo: StoryDoc['photo'], width: number, height: number): StoryDoc['photo'] {
  const { w, h } = photoRect(photo, width, height);
  const maxX = (w + STORY_WIDTH) / 2 - 100;
  const maxY = (h + STORY_HEIGHT) / 2 - 100;
  return { ...photo, x: clamp(photo.x, -maxX, maxX), y: clamp(photo.y, -maxY, maxY) };
}

export function createStoryDoc(width: number, height: number): StoryDoc {
  const cover = coverZoom(width, height);
  return {
    // A photo that is nearly 9:16 fills the screen; any other shape is shown whole.
    photo: { zoom: cover < 1.12 ? cover : 1, x: 0, y: 0 },
    backdrop: 'blur',
    filter: 'none',
    strokes: [],
    layers: [],
  };
}

/** Breaks text to fit maxWidth, splitting words that are too long to fit on a line of their own. */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(' ')) {
      const joined = line ? `${line} ${word}` : word;
      if (measure(joined) <= maxWidth) {
        line = joined;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const char of word) {
        if (line && measure(line + char) > maxWidth) {
          lines.push(line);
          line = '';
        }
        line += char;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Black or white, whichever reads better on the given #rrggbb colour. */
export function readableOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const luma = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return luma > 150 ? '#141413' : '#ffffff';
}

/** Rows are [red, green, blue, added brightness] for each output channel. */
type ColorMatrix = readonly (readonly [number, number, number, number])[];
export const FILTERS = {
  none: { label: 'Original', matrix: null },
  vivid: {
    label: 'Vivid',
    matrix: [
      [1.35, -0.2, -0.05, -8],
      [-0.1, 1.25, -0.05, -8],
      [-0.1, -0.2, 1.4, -8],
    ],
  },
  warm: {
    label: 'Warm',
    matrix: [
      [1.1, 0.04, 0, 8],
      [0, 1.02, 0, 3],
      [0, 0, 0.86, 0],
    ],
  },
  cool: {
    label: 'Cool',
    matrix: [
      [0.88, 0, 0, 0],
      [0, 1, 0.02, 2],
      [0, 0.04, 1.1, 8],
    ],
  },
  faded: {
    label: 'Faded',
    matrix: [
      [0.76, 0.06, 0.02, 34],
      [0.04, 0.78, 0.02, 32],
      [0.04, 0.06, 0.72, 36],
    ],
  },
  contrast: {
    label: 'Contrast',
    matrix: [
      [1.3, 0, 0, -38],
      [0, 1.3, 0, -38],
      [0, 0, 1.3, -38],
    ],
  },
  mono: {
    label: 'Black & white',
    matrix: [
      [0.3, 0.59, 0.11, 0],
      [0.3, 0.59, 0.11, 0],
      [0.3, 0.59, 0.11, 0],
    ],
  },
} as const satisfies Record<string, { label: string; matrix: ColorMatrix | null }>;
export type FilterId = keyof typeof FILTERS;

/** Recolours RGBA pixels in place. Done by hand because Safari has no canvas filter support. */
export function applyFilter(pixels: Uint8ClampedArray, filter: FilterId): void {
  const matrix: ColorMatrix | null = FILTERS[filter].matrix;
  if (!matrix) return;
  const [mr, mg, mb] = matrix as [ColorMatrix[number], ColorMatrix[number], ColorMatrix[number]];
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i]!;
    const g = pixels[i + 1]!;
    const b = pixels[i + 2]!;
    pixels[i] = mr[0] * r + mr[1] * g + mr[2] * b + mr[3];
    pixels[i + 1] = mg[0] * r + mg[1] * g + mg[2] * b + mg[3];
    pixels[i + 2] = mb[0] * r + mb[1] * g + mb[2] * b + mb[3];
  }
}

export interface StoryHistory {
  doc: StoryDoc;
  past: StoryDoc[];
  /** Consecutive edits with the same key, such as one drag, undo as a single step. */
  key: string | null;
}
export type StoryAction =
  { type: 'edit'; key?: string; change: (doc: StoryDoc) => StoryDoc } | { type: 'undo' };

export function storyReducer(state: StoryHistory, action: StoryAction): StoryHistory {
  if (action.type === 'undo') {
    const previous = state.past.at(-1);
    return previous ? { doc: previous, past: state.past.slice(0, -1), key: null } : state;
  }
  const doc = action.change(state.doc);
  if (doc === state.doc) return state;
  const key = action.key ?? null;
  const past = key !== null && key === state.key ? state.past : [...state.past, state.doc].slice(-100);
  return { doc, past, key };
}
