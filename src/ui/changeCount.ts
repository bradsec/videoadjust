import { audioExtractChangeCount, autoAudioExtract } from '../core/audioExtract';
import type { GifSettings } from '../core/gifExport';
import { normalizeOverlays } from '../core/overlays';
import { hasStyleEffects, normalizeStyle } from '../core/style';
import { settingsChangeCount } from './controllerSettings';
import type { AppState, Loaded } from './controllerTypes';

/** Count all tools, including settings on tabs that are not currently visible. */
export function allSettingsChangeCount(state: Loaded & { addingAudio?: boolean }): number {
  const { settings, auto, caps, source, audioSettings, gifSettings, gifAuto } = state;
  const audioAuto = autoAudioExtract(source, state.measuring);
  const audioChanges =
    audioSettings && audioAuto
      ? audioExtractChangeCount(
          {
            ...audioSettings,
            trim: audioAuto.trim,
            cuts: undefined,
            audioProcessing: undefined,
            mix: undefined,
          },
          audioAuto,
          source,
          caps,
        )
      : 0;
  const gifChanges = gifSettings && gifAuto ? gifChangeCount(gifSettings, gifAuto) : 0;
  const overlays = normalizeOverlays(settings.overlays);
  const defaultOverlays = normalizeOverlays(auto.settings.overlays);
  // Disabled effects can still hold edited settings that Reset all must clear.
  const inactiveChanges =
    Number(
      !hasStyleEffects(settings.style) &&
        JSON.stringify(normalizeStyle(settings.style)) !==
          JSON.stringify(normalizeStyle(auto.settings.style)),
    ) +
    (['text', 'image'] as const).filter(
      (key) =>
        !overlays[key].enabled &&
        JSON.stringify(overlays[key]) !== JSON.stringify(defaultOverlays[key]),
    ).length;
  const shrinkChanges = settingsChangeCount(settings, auto, caps, source);
  return (
    shrinkChanges +
    audioChanges +
    gifChanges +
    inactiveChanges +
    // Re-encode anyway on its own; other changes already turn passthrough off.
    Number(state.auto.alreadyOptimal && !settings.passthrough && shrinkChanges === 0) +
    Number(!!state.addedAudio && !settings.mix?.added) +
    Number(!!state.addingAudio) +
    Number(!!state.overlayAssets?.image && !settings.overlays?.image.enabled)
  );
}

/** Changes shown on the GIF Output section. */
export function gifChangeCount(value: GifSettings, auto: GifSettings): number {
  return (['size', 'fps', 'loop', 'colors', 'compression'] as const).filter(
    (key) => value[key] !== auto[key],
  ).length;
}

/** Whether leaving the page now would lose an export, a file not yet downloaded, or edits. */
export function hasUnsavedWork(state: AppState): boolean {
  switch (state.kind) {
    case 'drop':
      return false;
    case 'prepare':
      return !!state.exporting || allSettingsChangeCount(state) > 0;
    case 'working':
      return true;
    case 'result':
      return state.sinkKind === 'memory' && !state.saved;
  }
}
