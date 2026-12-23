import type { Capabilities, Settings, SourceInfo } from '../core/types';
import { preserveQuality } from './controllerSettings';

/** Undo target-size reductions in `requested`, except where the user changed the value. */
function restoreChosen(previous: Settings, requested: Settings): Settings {
  const base = previous.targetBase;
  if (!base) return requested;
  const { video: oldVideo, audio: oldAudio } = previous;
  let { video, audio } = requested;
  const changed =
    requested.container !== previous.container ||
    JSON.stringify([video, audio]) !== JSON.stringify([oldVideo, oldAudio]);
  if (video && oldVideo && base.video) {
    const resized = video.width !== oldVideo.width || video.height !== oldVideo.height;
    const { width, height } = resized ? video : base.video;
    video = { ...base.video, ...changedValues(oldVideo, video), width, height };
  }
  if (audio && oldAudio && base.audio) audio = { ...base.audio, ...changedValues(oldAudio, audio) };
  return {
    ...requested,
    targetBase: undefined,
    video,
    audio,
    passthrough:
      changed || requested.passthrough !== previous.passthrough
        ? requested.passthrough
        : base.passthrough,
  };
}

function changedValues<T extends object>(previous: T, next: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(next).filter(([key, value]) => value !== previous[key as keyof T]),
  ) as Partial<T>;
}

/** Turn a settings change from the controls into the settings to validate. */
export function resolveRequest(
  previous: Settings,
  requested: Settings,
  caps: Capabilities,
  source: SourceInfo,
): Settings {
  let next = restoreChosen(previous, requested);
  // WebM forces Opus; MP4 returns to its automatic codec, which more players support.
  if (previous.container === 'webm' && next.container === 'mp4' && next.audio && caps.audio.aac)
    next = { ...next, audio: { ...next.audio, codec: 'aac' } };
  return preserveQuality({ ...previous, ...previous.targetBase }, next, source);
}
