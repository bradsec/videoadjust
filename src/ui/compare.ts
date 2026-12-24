import { LONG_EDGE_CAP } from '../core/autoSettings';
import { fitContent } from '../core/fit';
import { normalizeCrop, rotatedSize } from '../core/videoGeometry';
import type { CropRect, Settings, SourceInfo } from '../core/types';
import { el, icon } from './dom';
import { formatDuration } from './format';

/** Largest gap between the two videos, in seconds, before the follower is seeked back into step. */
export const DRIFT_SEC = 0.1;

export function needsResync(masterT: number, slaveT: number): boolean {
  return Math.abs(masterT - slaveT) > DRIFT_SEC;
}

/** Chromium answers '' for video/quicktime, so QuickTime files are asked about as MP4. */
export function playbackContainerMime(containerMime: string): string {
  return containerMime.replace(/^video\/quicktime(?=\s*(?:;|$))/i, 'video/mp4');
}

/**
 * Checks only the video codec when it is known: Chromium plays the video of a file whose audio
 * codec it lacks (E-AC-3 on desktop Linux), but answers '' for the MIME type that lists both.
 */
export function canPlaySource(
  video: HTMLVideoElement,
  source: { containerMime: string; video: { codecString?: string | null } | null },
): boolean {
  const mime = playbackContainerMime(source.containerMime);
  const videoCodec = source.video?.codecString;
  const playbackMime = videoCodec
    ? `${mime.split(';', 1)[0]!.trim()}; codecs="${videoCodec}"`
    : mime;
  return video.canPlayType(playbackMime) !== '';
}

/**
 * Two large videos decoding side by side make the new one stutter, so a source above 1080p, or
 * one that needed a preview copy, starts with the new video alone.
 */
export function compareByDefault(source: SourceInfo, previewCopy: boolean): boolean {
  const v = source.video;
  return !previewCopy && !(v && Math.max(v.displayWidth, v.displayHeight) > LONG_EDGE_CAP);
}

type Size = { width: number; height: number };

export function compareLayout(
  source: Size,
  size: Size,
  edit: Settings['transform'],
  fitted: boolean,
) {
  const rotate = edit?.rotate ?? 0;
  const frame = rotatedSize(source.width, source.height, rotate);
  const crop = normalizeCrop(frame.width, frame.height, edit?.crop ?? 'original', edit?.rect) ?? {
    ...frame,
    left: 0,
    top: 0,
  };
  const content = fitted ? fitContent(crop, size).content : { ...size, left: 0, top: 0 };
  // Undo each axis separately because export rounds both dimensions to even pixels.
  const x = crop.left - (content.left * crop.width) / content.width;
  const y = crop.top - (content.top * crop.height) / content.height;
  const width = (size.width * crop.width) / content.width;
  const height = (size.height * crop.height) / content.height;
  const left = Math.min(0, x);
  const top = Math.min(0, y);
  return {
    stage: {
      width: Math.max(frame.width, x + width) - left,
      height: Math.max(frame.height, y + height) - top,
    },
    original: {
      ...source,
      left: (frame.width - source.width) / 2 - left,
      top: (frame.height - source.height) / 2 - top,
    },
    output: { left: x - left, top: y - top, width, height },
    transform: `scaleX(${edit?.flip ? -1 : 1}) rotate(${rotate}deg)`,
  };
}

export interface CompareOptions {
  settings?: Pick<Settings, 'transform' | 'fit'>;
  /** Object URLs; the caller owns and revokes them. */
  original: string;
  output: string;
  originalInfo: SourceInfo;
  outputInfo: SourceInfo;
  /** The time in the original that matches a time in the output, past the trim start and cuts. */
  toSource(outputSec: number): number;
  /** Start with the new video alone and a Compare with original button. */
  compareOff?: boolean;
}

const KEY_STEP = 5;
const PAGE_STEP = 10;

const shortEdge = (info: SourceInfo) =>
  info.video ? `${Math.min(info.video.displayWidth, info.video.displayHeight)}p` : '';

/**
 * Wipe comparison: the new video stacked over the original and clipped to the right of the
 * divider. The new video leads; the original follows it at the matching source time.
 */
export function mountCompare(host: HTMLElement, opts: CompareOptions): { destroy(): void } {
  const fps = opts.outputInfo.video?.fps || 30;

  const stage = el('div', 'stage compare-stage');
  stage.setAttribute('role', 'group');
  stage.setAttribute('aria-label', 'Compare original and new');
  const ov = opts.outputInfo.video;
  if (ov) stage.style.aspectRatio = `${ov.displayWidth} / ${ov.displayHeight}`;

  const original = el('video', 'compare-video');
  original.muted = true;
  original.playsInline = true;
  original.preload = 'auto';
  original.setAttribute('aria-label', 'Original video');
  const output = el('video', 'compare-video compare-new');
  output.playsInline = true;
  output.preload = 'auto';
  output.loop = true;
  output.setAttribute('aria-label', 'New video');

  const tagOriginal = el('span', 'side-tag l', `Original · ${shortEdge(opts.originalInfo)}`);
  const tagNew = el('span', 'side-tag r', `New · ${shortEdge(opts.outputInfo)}`);
  const line = el('span', 'wipe-line');
  const knob = el('div', 'wipe-knob');
  knob.tabIndex = 0;
  knob.setAttribute('role', 'slider');
  knob.setAttribute('aria-label', 'Wipe position');
  knob.setAttribute('aria-valuemin', '0');
  knob.setAttribute('aria-valuemax', '100');
  knob.title = 'Drag to compare original and new';
  knob.append(icon('i-wipe'));
  const source = opts.originalInfo.video;
  const { transform, fit } = opts.settings ?? {};
  const fitted = !!fit && fit.aspect !== 'off';
  const edited =
    fitted ||
    transform?.rotate ||
    transform?.flip ||
    transform?.rect ||
    (transform && transform.crop !== 'original');
  const layout =
    source && ov && edited
      ? compareLayout(
          { width: source.displayWidth, height: source.displayHeight },
          { width: ov.displayWidth, height: ov.displayHeight },
          transform,
          fitted,
        )
      : null;
  const wipe = layout ? el('div', 'compare-wipe') : output;
  if (layout) wipe.append(output);

  function applyLayout(active: boolean) {
    if (!layout || !ov) return;
    const { width, height } = layout.stage;
    stage.style.aspectRatio = active
      ? `${width} / ${height}`
      : `${ov.displayWidth} / ${ov.displayHeight}`;
    stage.style.setProperty('--compare-ratio', active ? String(width / height) : '');
    stage.classList.toggle('aligned', active);
    function place(video: HTMLVideoElement, rect: CropRect) {
      video.style.left = active ? `${(100 * rect.left) / width}%` : '';
      video.style.top = active ? `${(100 * rect.top) / height}%` : '';
      video.style.width = active ? `${(100 * rect.width) / width}%` : '';
      video.style.height = active ? `${(100 * rect.height) / height}%` : '';
    }
    place(original, layout.original);
    place(output, layout.output);
    original.style.transform = active ? layout.transform : '';
  }
  stage.append(original, wipe, tagOriginal, tagNew, line, knob);

  const note = el('p', 'compare-note');
  note.hidden = true;
  const compareOn = el('button', 'btn compare-on', 'Compare with original');
  compareOn.type = 'button';
  compareOn.hidden = true;

  const bar = el('div', 'compare-bar');
  const seg = el('div', 'seg');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', 'Compare mode');
  const playbackMode = el('button', undefined, 'Playback');
  const frameMode = el('button', undefined, 'Frame');
  for (const b of [playbackMode, frameMode]) b.type = 'button';
  seg.append(playbackMode, frameMode);

  const scrub = el('div', 'scrub');
  const play = el('button', 'btn');
  play.type = 'button';
  const prev = el('button', 'btn', 'Previous frame');
  const next = el('button', 'btn', 'Next frame');
  prev.prepend(icon('i-prev'));
  next.append(icon('i-next'));
  for (const b of [prev, next]) b.type = 'button';
  const range = el('input', 'scrub-range');
  range.type = 'range';
  range.min = '0';
  range.step = 'any';
  range.value = '0';
  range.setAttribute('aria-label', 'Position');
  const time = el('span', 'num scrub-time');
  scrub.append(play, prev, range, next, time);
  bar.append(seg, scrub);
  host.replaceChildren(stage, note, compareOn, bar);

  let position = 50;
  let originalPlayable = true;

  function setPosition(value: number): void {
    position = Math.min(100, Math.max(0, value));
    wipe.style.clipPath = originalPlayable ? `inset(0 0 0 ${position}%)` : 'none';
    line.style.left = `${position}%`;
    knob.style.left = `${position}%`;
    placeTags();
    knob.setAttribute('aria-valuenow', String(Math.round(position)));
    knob.setAttribute(
      'aria-valuetext',
      `${Math.round(position)}% original, ${100 - Math.round(position)}% new`,
    );
  }

  // Labels ride beside the wipe line so each always names the side it sits on; one fades out
  // when its side is too narrow to hold it, rather than spilling onto the other video.
  const TAG_GAP = 8;
  function placeTags(): void {
    if (!originalPlayable) {
      tagNew.style.removeProperty('left');
      tagNew.style.removeProperty('right');
      tagNew.classList.remove('is-tucked');
      return;
    }
    tagOriginal.style.right = `calc(${100 - position}% + ${TAG_GAP}px)`;
    tagNew.style.left = `calc(${position}% + ${TAG_GAP}px)`;
    tagNew.style.right = 'auto';
    const width = stage.clientWidth;
    if (!width) return;
    const left = (width * position) / 100;
    tagOriginal.classList.toggle('is-tucked', left < tagOriginal.offsetWidth + 2 * TAG_GAP);
    tagNew.classList.toggle('is-tucked', width - left < tagNew.offsetWidth + 2 * TAG_GAP);
  }
  const tagObserver = new ResizeObserver(placeTags);
  tagObserver.observe(stage);

  function hideOriginal(message: string): void {
    originalPlayable = false;
    applyLayout(false);
    original.pause();
    original.removeAttribute('src');
    original.load();
    original.hidden = true;
    for (const node of [tagOriginal, line, knob]) node.hidden = true;
    note.textContent = message;
    note.hidden = false;
    setPosition(position);
  }

  function showOriginalUnplayable(): void {
    if (!originalPlayable) return;
    hideOriginal(
      'This browser cannot play the original for comparison, so only the new video is shown. The table still compares both.',
    );
  }

  function showOriginal(): void {
    compareOn.hidden = true;
    originalPlayable = true;
    // The MIME type carries the codecs, so an empty answer catches e.g. HEVC on Chromium before
    // any bytes load; the error listener catches the rest.
    if (!canPlaySource(original, opts.originalInfo)) return showOriginalUnplayable();
    applyLayout(true);
    original.hidden = false;
    for (const node of [tagOriginal, line, knob]) node.hidden = false;
    note.hidden = true;
    original.src = opts.original;
    setPosition(position);
  }

  function setMode(frames: boolean): void {
    playbackMode.setAttribute('aria-pressed', String(!frames));
    frameMode.setAttribute('aria-pressed', String(frames));
    play.hidden = frames;
    prev.hidden = !frames;
    next.hidden = !frames;
    if (frames) output.pause();
  }

  function renderClock(): void {
    const duration = Number.isFinite(output.duration)
      ? output.duration
      : opts.outputInfo.durationSec;
    range.max = String(duration);
    range.value = String(output.currentTime);
    time.textContent = `${formatDuration(output.currentTime, { tenths: true })} / ${formatDuration(duration, { tenths: true })}`;
    const paused = output.paused;
    // A visible label, not an icon alone, so playback reads as part of the control row.
    play.replaceChildren(icon(paused ? 'i-play' : 'i-pause'), paused ? 'Play' : 'Pause');
  }

  function follow(exact: boolean): void {
    if (!originalPlayable || original.readyState === 0) return;
    const target = opts.toSource(output.currentTime);
    if (exact ? original.currentTime !== target : needsResync(target, original.currentTime))
      original.currentTime = target;
    if (output.paused && !original.paused) original.pause();
    if (!output.paused && original.paused) void original.play().catch(() => {});
  }

  // requestVideoFrameCallback checks drift on every presented frame; timeupdate (about 4 Hz) is the fallback.
  let frameHandle: number | undefined;
  const onFrame = () => {
    follow(false);
    renderClock();
    frameHandle = output.requestVideoFrameCallback(onFrame);
  };
  const onTimeUpdate = () => {
    follow(false);
    renderClock();
  };
  // Older Safari and Firefox lack requestVideoFrameCallback even though the DOM types always declare it.
  if (typeof HTMLVideoElement.prototype.requestVideoFrameCallback === 'function')
    frameHandle = output.requestVideoFrameCallback(onFrame);
  else output.addEventListener('timeupdate', onTimeUpdate);

  output.addEventListener('play', () => {
    follow(false);
    renderClock();
  });
  output.addEventListener('pause', () => {
    follow(true);
    renderClock();
  });
  output.addEventListener('seeked', () => {
    follow(true);
    renderClock();
  });
  output.addEventListener('loadedmetadata', renderClock);
  original.addEventListener('loadedmetadata', () => follow(true));
  original.addEventListener('error', showOriginalUnplayable);

  play.addEventListener('click', () => {
    if (output.paused)
      void output.play().catch((err: unknown) => console.warn('playback did not start', err));
    else output.pause();
  });
  const step = (frames: number) => {
    output.pause();
    const duration = Number.isFinite(output.duration)
      ? output.duration
      : opts.outputInfo.durationSec;
    output.currentTime = Math.min(duration, Math.max(0, output.currentTime + frames / fps));
  };
  prev.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));
  range.addEventListener('input', () => {
    output.currentTime = Number(range.value);
  });
  playbackMode.addEventListener('click', () => setMode(false));
  frameMode.addEventListener('click', () => setMode(true));

  knob.addEventListener('keydown', (e) => {
    const moves: Record<string, number> = {
      ArrowLeft: position - KEY_STEP,
      ArrowDown: position - KEY_STEP,
      ArrowRight: position + KEY_STEP,
      ArrowUp: position + KEY_STEP,
      PageDown: position - PAGE_STEP,
      PageUp: position + PAGE_STEP,
      Home: 0,
      End: 100,
    };
    const value = moves[e.key];
    if (value === undefined) return;
    e.preventDefault();
    setPosition(value);
  });

  const fromPointer = (e: PointerEvent) => {
    const rect = stage.getBoundingClientRect();
    if (rect.width > 0) setPosition(((e.clientX - rect.left) / rect.width) * 100);
  };
  stage.addEventListener('pointerdown', (e) => {
    if (!originalPlayable || e.button !== 0) return;
    stage.setPointerCapture(e.pointerId);
    fromPointer(e);
    knob.focus({ preventScroll: true });
  });
  stage.addEventListener('pointermove', (e) => {
    if (stage.hasPointerCapture(e.pointerId)) fromPointer(e);
  });
  // The knob stays neutral until it is in use, so the footage stays the focal point.
  stage.addEventListener('gotpointercapture', () => stage.classList.add('is-wiping'));
  stage.addEventListener('lostpointercapture', () => stage.classList.remove('is-wiping'));

  compareOn.addEventListener('click', showOriginal);
  if (opts.compareOff) {
    hideOriginal('Comparison is off for this large video, so the new video plays smoothly.');
    compareOn.hidden = false;
  } else showOriginal();
  output.src = opts.output;
  setPosition(50);
  setMode(false);
  renderClock();

  return {
    destroy() {
      tagObserver.disconnect();
      if (frameHandle !== undefined) output.cancelVideoFrameCallback(frameHandle);
      output.removeEventListener('timeupdate', onTimeUpdate);
      for (const v of [original, output]) {
        v.pause();
        v.removeAttribute('src');
        v.load();
      }
    },
  };
}
