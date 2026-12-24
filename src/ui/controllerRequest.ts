import type { Capabilities, Settings, SourceInfo } from '../core/types';
import { autoSettings } from '../core/autoSettings';
import { autoAudioExtract, validateAudioExtract } from '../core/audioExtract';
import { autoGifSettings, validateGifSettings } from '../core/gifExport';
import type { AppState } from './controllerTypes';
import { audioMixSource, validateSettings, preserveQuality } from './controllerSettings';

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

type Prepare = Extract<AppState, { kind: 'prepare' }>;

// Compare with the original defaults so reverting a control also restores automatic updates.
export function mergeMeasured(state: Prepare, source: SourceInfo): Prepare {
  const { caps, settings, audioSettings, gifSettings } = state;
  const auto = autoSettings(source, caps);
  const old = state.auto.settings;
  const next = auto.settings;
  const video =
    next.video && old.video && settings.video
      ? { ...next.video, ...changedValues(old.video, settings.video) }
      : settings.video;
  const audio =
    next.audio && old.audio && settings.audio
      ? { ...next.audio, ...changedValues(old.audio, settings.audio) }
      : settings.audio;
  const effective = audioMixSource(source, state.addedAudio);
  const audioAuto = state.audioAuto && autoAudioExtract(effective);
  const gifAuto = autoGifSettings(source);
  return {
    ...state,
    source,
    auto,
    measuring: false,
    settings:
      settings === old
        ? next
        : validateSettings(
            preserveQuality(next, { ...settings, video, audio }, source),
            auto,
            caps,
            source,
          ),
    audioAuto,
    audioSettings:
      audioSettings === state.audioAuto
        ? audioAuto
        : audioSettings && state.audioAuto && audioAuto
          ? validateAudioExtract(
              { ...audioAuto, ...changedValues(state.audioAuto, audioSettings) },
              audioAuto,
              effective,
              caps,
            )
          : null,
    gifAuto,
    gifSettings:
      gifSettings === state.gifAuto
        ? gifAuto
        : gifSettings && state.gifAuto && gifAuto
          ? validateGifSettings(
              { ...gifAuto, ...changedValues(state.gifAuto, gifSettings) },
              gifAuto,
              source,
              settings.transform,
            )
          : null,
  };
}
