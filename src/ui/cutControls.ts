import { keptDuration, normalizeCuts, type Cut, type CutSettings } from '../core/cuts';
import { el } from './dom';
import { formatDuration } from './format';
import { parseTimecode } from './timelineTicks';
import type { Trim } from './trimBar';

export type { Cut, CutSettings };

export function mountCutControls(
  video: HTMLVideoElement,
  duration: number,
  initialTrim: Trim,
  initial: CutSettings = { cuts: [], fade: 0 },
  onSettings?: (value: CutSettings) => void,
) {
  let trim = initialTrim;
  let cuts = initial.cuts;
  let fade = initial.fade;
  const onChange = onSettings && ((next: Cut[]) => onSettings({ cuts: next, fade }));
  const section = el('section', 'cut-sections');
  section.setAttribute('aria-label', 'Cut sections');
  const heading = el('h3', undefined, 'Cut sections');
  const help = el(
    'p',
    'setting-help',
    'Remove ranges inside the trim. Export joins the kept parts. Cuts require exact encoding.',
  );
  const list = el('div', 'cut-list');
  const marks = el('div', 'trim-cut-marks');
  marks.setAttribute('aria-hidden', 'true');
  const add = el('button', 'btn btn-cue', 'Add cut');
  add.type = 'button';
  add.title = 'Add a one-second cut at the playhead';
  add.addEventListener('click', () => {
    if (!onChange || cuts.length >= 20) return;
    const start = Math.min(Math.max(video.currentTime, trim.start), trim.end - 0.1);
    onChange([...cuts, { start, end: Math.min(trim.end, start + 1) }]);
  });
  const transition = el('select', 'setting-select');
  transition.setAttribute('aria-label', 'Cut transition');
  const fadeLength = el('select', 'setting-select');
  fadeLength.setAttribute('aria-label', 'Fade duration');
  for (const [node, options] of [
    [
      transition,
      [
        ['none', 'Hard cut'],
        ['fade', 'Fade through black'],
      ],
    ],
    [fadeLength, [0.25, 0.5, 0.75, 1].map((seconds) => [String(seconds), `${seconds} s`])],
  ] as const)
    for (const [value, text] of options) {
      const option = el('option', undefined, text);
      option.value = value;
      node.append(option);
    }
  const transitionLabel = el('label', 'setting-label', 'Transition');
  transitionLabel.title = 'Fade the picture and sound through black at each cut';
  transitionLabel.append(transition);
  const fadeLabel = el('label', 'setting-label', 'Fade duration');
  fadeLabel.title = 'Total length of each fade: half out before the cut, half in after it';
  fadeLabel.append(fadeLength);
  const transitionRow = el('div', 'cut-transition');
  const fadeHelp = el(
    'p',
    'setting-help',
    'Fade duration is the total: half before each cut, half after it.',
  );
  transitionRow.append(transitionLabel, fadeLabel, fadeHelp);
  transition.addEventListener('change', () =>
    onSettings?.({ cuts, fade: transition.value === 'fade' ? Number(fadeLength.value) || 0.5 : 0 }),
  );
  fadeLength.addEventListener('change', () =>
    onSettings?.({ cuts, fade: Number(fadeLength.value) }),
  );
  const head = el('div', 'cut-head');
  head.append(heading, add);
  section.append(head, help, list, transitionRow);

  function render() {
    marks.replaceChildren(
      ...normalizeCuts(cuts, trim).map((cut) => {
        const mark = el('span', 'trim-cut-mark');
        mark.style.left = `${duration > 0 ? (cut.start / duration) * 100 : 0}%`;
        mark.style.width = `${duration > 0 ? ((cut.end - cut.start) / duration) * 100 : 0}%`;
        return mark;
      }),
    );
    list.replaceChildren();
    const visibleCuts = normalizeCuts(cuts, trim).map((cut) => ({
      cut,
      indices: cuts.flatMap((item, index) =>
        item.start < cut.end && item.end > cut.start ? [index] : [],
      ),
    }));
    visibleCuts.forEach(({ cut, indices }, rowIndex) => {
      const row = el('div', 'cut-row');
      row.append(el('span', 'cut-row-label', `Cut ${rowIndex + 1}`));
      const error = el(
        'span',
        'setting-reason trim-error',
        'Enter a time inside the trim, keeping this cut at least 0.1 seconds.',
      );
      error.hidden = true;
      for (const side of ['start', 'end'] as const) {
        const input = el('input', 'trim-input num') as HTMLInputElement;
        input.type = 'text';
        input.inputMode = 'text';
        input.value = formatDuration(cut[side], { tenths: true });
        input.setAttribute('aria-label', `Cut ${rowIndex + 1} ${side}`);
        const commit = (time: number | null) => {
          const next = { ...cut, [side]: time };
          // Moving one edge past the other carries the cut along at its current length, so
          // setting Start first on a new cut does not fail against its default End.
          const length = cut.end - cut.start;
          if (time !== null && side === 'start' && time > cut.end - 0.1)
            next.end = Math.min(trim.end, time + length);
          if (time !== null && side === 'end' && time < cut.start + 0.1)
            next.start = Math.max(trim.start, time - length);
          if (
            time === null ||
            time < trim.start ||
            time > trim.end ||
            next.end - next.start < 0.1
          ) {
            input.setAttribute('aria-invalid', 'true');
            error.hidden = false;
            return;
          }
          error.hidden = true;
          input.setAttribute('aria-invalid', 'false');
          onChange?.(
            cuts.flatMap((item, at) =>
              at === indices[0] ? [next as Cut] : indices.includes(at) ? [] : [item],
            ),
          );
        };
        input.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit(parseTimecode(input.value));
          }
          if (event.key === 'Escape') {
            input.value = formatDuration(cut[side], { tenths: true });
            input.blur();
          }
        });
        input.addEventListener('blur', () => {
          if (input.getAttribute('aria-invalid') !== 'true') commit(parseTimecode(input.value));
        });
        input.addEventListener('input', () => {
          error.hidden = true;
          input.setAttribute('aria-invalid', 'false');
        });
        const set = el('button', 'btn btn-cue', 'Set');
        set.type = 'button';
        set.title = `Set cut ${rowIndex + 1} ${side} to playhead`;
        set.setAttribute('aria-label', set.title);
        set.addEventListener('click', () => commit(video.currentTime));
        const group = el('span', `cut-time cut-time-${side}`);
        group.append(el('span', 'trim-label', side === 'start' ? 'Start' : 'End'), input, set);
        row.append(group);
      }
      const remove = el('button', 'btn btn-cue cut-remove', 'Remove');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove cut ${rowIndex + 1}`);
      remove.addEventListener('click', () =>
        onChange?.(cuts.filter((_, at) => !indices.includes(at))),
      );
      row.append(remove, error);
      list.append(row);
    });
    add.disabled = !onChange || cuts.length >= 20 || trim.end - trim.start < 0.2;
    transitionRow.hidden = !visibleCuts.length;
    transition.value = fade > 0 ? 'fade' : 'none';
    fadeLength.value = String(fade > 0 ? fade : 0.5);
    fadeLabel.hidden = fadeHelp.hidden = fade <= 0;
  }
  render();
  return {
    node: section,
    marks,
    cuts: () => cuts,
    kept: () => keptDuration(trim, cuts),
    update(nextTrim: Trim, next: CutSettings = { cuts, fade }) {
      if (JSON.stringify([trim, cuts, fade]) === JSON.stringify([nextTrim, next.cuts, next.fade]))
        return;
      trim = nextTrim;
      cuts = next.cuts;
      fade = next.fade;
      render();
    },
  };
}

export function previewSkip(time: number, trim: Trim, cuts: Cut[]): number | null {
  if (time >= trim.end || time < trim.start) return trim.start;
  const cut = normalizeCuts(cuts, trim).find((item) => time >= item.start && time < item.end);
  return cut ? (cut.end < trim.end ? cut.end : trim.start) : null;
}
