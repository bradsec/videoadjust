import { defaultOverlays, drawOverlays, ensureOverlayFonts, type Overlays } from './overlays';

export type Caption = { start: number; end: number; text: string };
export type CaptionSettings = {
  cues: Caption[];
  size: 'small' | 'medium' | 'large';
  position: 'bottom' | 'top';
  background: 'outline' | 'box';
};
export const DEFAULT_CAPTIONS: CaptionSettings = {
  cues: [],
  size: 'medium',
  position: 'bottom',
  background: 'outline',
};
export const MAX_CAPTIONS = 2000;
/** Largest captions file that can be imported or saved. */
export const MAX_CAPTION_BYTES = 2_000_000;
export const MAX_CAPTION_TEXT = 500;
// Font size as a fraction of the output's short edge, so portrait captions are not oversized.
const SIZES = { small: 0.045, medium: 0.06, large: 0.08 };

function oneOf<T extends string>(value: unknown, values: readonly T[], fallback: T): T {
  return values.includes(value as T) ? (value as T) : fallback;
}

function limitText(text: string): string {
  if (text.length <= MAX_CAPTION_TEXT) return text;
  // Some characters, such as emoji, take two units; do not keep half of one.
  return text.slice(0, MAX_CAPTION_TEXT).replace(/[\uD800-\uDBFF]$/, '');
}

export function normalizeCaptions(value?: {
  [K in keyof CaptionSettings]?: unknown;
}): CaptionSettings {
  const cues = (Array.isArray(value?.cues) ? (value.cues as Partial<Caption>[]) : [])
    .filter(
      (cue): cue is Caption =>
        Number.isFinite(cue?.start) &&
        Number.isFinite(cue?.end) &&
        cue.start! >= 0 &&
        cue.end! > cue.start! &&
        typeof cue.text === 'string' &&
        cue.text.trim().length > 0,
    )
    .map((cue) => ({ start: cue.start, end: cue.end, text: limitText(cue.text) }))
    .sort((a, b) => a.start - b.start)
    .slice(0, MAX_CAPTIONS);
  return {
    cues,
    size: oneOf(value?.size, ['small', 'medium', 'large'], DEFAULT_CAPTIONS.size),
    position: oneOf(value?.position, ['bottom', 'top'], DEFAULT_CAPTIONS.position),
    background: oneOf(value?.background, ['outline', 'box'], DEFAULT_CAPTIONS.background),
  };
}

export function hasCaptions(value?: Partial<CaptionSettings>): boolean {
  return !!value?.cues?.length;
}

/** Index of the cue shown at a source time, or -1. Later cues win where cues overlap. */
export function captionAt(value: CaptionSettings, time: number): number {
  for (let i = value.cues.length - 1; i >= 0; i--) {
    const cue = value.cues[i]!;
    if (time >= cue.start && time < cue.end) return i;
  }
  return -1;
}

const TIME = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;

function seconds(value: string): number | null {
  const match = TIME.exec(value.trim());
  if (!match) return null;
  const [, h, m, s, ms] = match;
  return Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s) + Number(ms!.padEnd(3, '0')) / 1000;
}

// WebVTT cue text must escape & < >; files also carry nbsp, direction marks and numeric refs.
const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  lrm: '\u200e',
  rlm: '\u200f',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, name: string) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? match;
    const code =
      name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

// Styling tags, karaoke times and `{\an8}` codes. A `<` before a space or number is text.
const TAGS = /<\/?[a-z][^<>]*>|<\/>|<[\d:.]+>|\{\\[^{}]*\}/gi;
const isNumber = (line = '') => /^\s*\d+\s*$/.test(line);
// Cue times with a mistyped arrow. Hours are required, so race times in dialogue stay text.
const TWO_TIMES = /^\s*\d+:\d{1,2}:\d{2}[.,]\d{1,3}[^\p{L}\p{N}]*\d+:\d{1,2}:\d{2}[.,]\d{1,3}/u;
const STARTS_WITH_TIME = /^\s*\d+:\d{1,2}:\d{2}/;

/** True when a line of cue times also holds words, which are not part of any caption. */
function hasWordsBesideTimes(line: string): boolean {
  const [before, after = ''] = line.replace(TIME, '').replace(TIME, '').split('-->');
  return (
    /\p{L}/u.test(before!) ||
    // Position settings look like `X1:100` or `align:start`.
    after.split(/\s+/).some((word) => /[\p{L}\p{N}]/u.test(word) && !/^\w+:\S+$/.test(word))
  );
}

/**
 * Reads SRT or WebVTT text. Styling tags and position codes are removed; cue settings and notes are
 * ignored. `onSkipped` runs for each other piece of text left out, such as a cue with unreadable
 * times.
 *
 * SRT files often have missing or extra blank lines and mistyped arrows, so an SRT cue starts at a
 * line of times wherever it is: one with `-->`, one that starts with two times, or one that starts
 * with a time under a cue number that follows a blank line. Everything up to the next cue is its
 * text, except cue numbers.
 */
export function parseSubtitles(text: string, onSkipped?: () => void): Caption[] {
  const lines = text
    .replace(/^\uFEFF/, '')
    .replace(/\r+\n|\r/g, '\n')
    .split('\n');
  const vtt = lines[0]!.startsWith('WEBVTT');
  // `name` is the first line that is not text of the cue before.
  const starts: { name: number; times: number; number: number | null }[] = [];
  let blockStart = 0;
  let above = -1; // The last line that is not blank.
  let timed = false;
  lines.forEach((line, at) => {
    if (!line.trim()) {
      blockStart = at + 1;
      timed = false;
      return;
    }
    const last = starts.at(-1);
    const previous = above;
    above = at;
    const adjacent = previous === at - 1;
    const afterBlank = !lines[previous - 1]?.trim();
    const alone =
      afterBlank || (last && last.number !== null && Number(lines[previous]) === last.number + 1);
    // Inside a cue's text, or before a blank line, a number is only a cue number in a file that
    // numbers its cues. A number attached to dialogue and followed by a blank line stays text.
    const numbersCues = !last || last.number !== null;
    const numbered =
      isNumber(lines[previous]) &&
      (adjacent ? alone || numbersCues : !vtt && afterBlank && numbersCues);
    const mistyped =
      !vtt && (TWO_TIMES.test(line) || (numbered && afterBlank && STARTS_WITH_TIME.test(line)));
    if (!mistyped && (timed || !line.includes('-->'))) return;
    // The line above the times is the cue's number or name, not text of the cue before it.
    const name = numbered ? previous : timed ? at : Math.max(blockStart, at - 1);
    let number = numbered ? Number(lines[previous]) : null;
    timed = true;
    // A cue whose number is missing still counts.
    if (number === null && last && last.number !== null) number = last.number + 1;
    starts.push({ name, times: at, number });
  });
  const cues: Caption[] = [];
  if (!vtt && starts.length && lines.slice(0, starts[0]!.name).some((line) => line.trim()))
    onSkipped?.();
  starts.forEach(({ name, times, number }, index) => {
    if (!vtt && name < times && !isNumber(lines[name])) onSkipped?.();
    const own = lines.slice(times + 1, starts[index + 1]?.name);
    let body = own.join('\n');
    if (vtt) {
      // An empty line ends a WebVTT cue. Comment and style blocks may follow it.
      const parts = body.split(/\n{2,}/);
      const others = body.startsWith('\n') ? parts : parts.slice(1);
      body = body.startsWith('\n') ? '' : parts[0]!;
      for (const other of others)
        if (other.trim() && !/^\s*(NOTE|STYLE|REGION)\b/.test(other)) onSkipped?.();
    } else if (number !== null) {
      // A last line that continues the numbering belongs to a cue that is missing.
      while (own.length && !own.at(-1)!.trim()) own.pop();
      const last = own.pop();
      if (isNumber(last) && Number(last) === number + 1 && own.length && !own.at(-1)!.trim()) {
        body = own.join('\n');
        // With no other text it may have been the text, so it is not dropped silently.
        if (!body.trim()) onSkipped?.();
      }
    }
    const line = lines[times]!;
    const [from, to] = line.split('-->');
    const start = seconds(from ?? '');
    const end = seconds((to ?? '').trim().split(/\s+/)[0] ?? '');
    if (start === null || end === null || end <= start) return onSkipped?.();
    if (!vtt && hasWordsBesideTimes(line)) onSkipped?.();
    const cueText = decodeEntities(body.replace(TAGS, '')).trim();
    if (cueText) cues.push({ start, end, text: cueText });
  });
  return cues;
}

/** `HH:MM:SS,mmm` for whole milliseconds. */
function srtTime(ms: number): string {
  const pad = (value: number, length = 2) => String(value).padStart(length, '0');
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

/**
 * Writes cues as an SRT file at their source times. Throws an error with a message for the user
 * when parseSubtitles would not read the same cues back, rather than saving a changed copy.
 */
export function serializeSrt(cues: readonly Caption[]): Uint8Array<ArrayBuffer> {
  const ms = (time: number) => Math.round(time * 1000);
  const blocks = cues.map((cue, at) => {
    const name = `Caption ${at + 1}`;
    if (ms(cue.end) <= ms(cue.start))
      throw new Error(`${name} is under a millisecond long. Move its End later, then save again.`);
    const text = cue.text
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('{\\', '&#123;\\');
    const block = `${at + 1}\n${srtTime(ms(cue.start))} --> ${srtTime(ms(cue.end))}\n${text}\n`;
    const [read, ...rest] = parseSubtitles(block);
    // Other players end a cue at a blank line, and UTF-8 cannot hold half a character.
    if (
      /\n\n|\p{Surrogate}/u.test(cue.text) ||
      rest.length ||
      read?.text !== cue.text ||
      ms(read.start) !== ms(cue.start) ||
      ms(read.end) !== ms(cue.end)
    )
      throw new Error(
        `${name} cannot be saved exactly. Remove blank lines, lines that look like caption times, damaged characters, and spaces at the start or end of its text, then save again.`,
      );
    return block;
  });
  const bytes = new TextEncoder().encode(blocks.join('\n').replaceAll('\n', '\r\n'));
  if (bytes.length > MAX_CAPTION_BYTES)
    throw new Error('These captions are over 2 MB as SRT. Remove some captions, then save again.');
  return bytes;
}

export function captionOverlays(
  value: CaptionSettings,
  text: string,
  width: number,
  height: number,
): Overlays {
  const overlays = defaultOverlays();
  overlays.text = {
    ...overlays.text,
    enabled: true,
    content: text,
    fontSize: (SIZES[value.size] * Math.min(width, height)) / height,
    boxWidth: 0.9,
    maxHeight: 0.3,
    anchor: value.position === 'top' ? 'top-center' : 'bottom-center',
    margin: 0.05,
    legibility: value.background,
    legibilityOpacity: value.background === 'box' ? 0.6 : 0.8,
  };
  return overlays;
}

/**
 * Renders caption layers at one output size. Cues play in order, so a small cache keeps each
 * layer for the frames that show it without holding a canvas per cue.
 */
export function createCaptionRenderer(width: number, height: number, value: CaptionSettings) {
  const cache = new Map<number, OffscreenCanvas>();
  return async function layerAt(time: number): Promise<OffscreenCanvas | null> {
    const index = captionAt(value, time);
    if (index < 0) return null;
    let layer = cache.get(index);
    if (!layer) {
      const overlays = captionOverlays(value, value.cues[index]!.text, width, height);
      await ensureOverlayFonts(overlays);
      layer = new OffscreenCanvas(width, height);
      const context = layer.getContext('2d');
      if (!context) throw new Error('Canvas is unavailable for captions.');
      drawOverlays(context, width, height, overlays);
      if (cache.size >= 4) cache.delete(cache.keys().next().value!);
      cache.set(index, layer);
    }
    return layer;
  };
}
