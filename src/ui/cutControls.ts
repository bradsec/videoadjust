import {
  cutsFit,
  keptDuration,
  keptRanges,
  MAX_CUTS,
  MIN_CUT,
  normalizeCuts,
  type Cut,
  type CutSettings,
} from '../core/cuts';
import { el } from './dom';
import { mountTimeRows, timeField, type TimeField } from './timeRows';
import { toast } from './toast';
import type { Trim } from './trimBar';

export type { Cut, CutSettings };

export const NO_FOOTAGE = 'This would leave no footage. Keep at least 0.1 seconds of the trim.';
/** Seconds of footage played before a cut when checking its join. */
const LEAD_IN = 1;

interface CutRow {
  node: HTMLElement;
  /** The cut on screen, and the stored cuts merged into it. */
  cut: Cut;
  parts: Cut[];
  show(index: number, cut: Cut, parts: Cut[]): void;
}

const sameCut = (a: Cut, b: Cut) => a.start === b.start && a.end === b.end;
const overlaps = (a: Cut, b: Cut) => a.start < b.end && a.end > b.start;

export function mountCutControls(
  video: HTMLVideoElement,
  duration: number,
  initialTrim: Trim,
  initial: CutSettings = { cuts: [], fade: 0 },
  onSettings?: (value: CutSettings) => void,
  onJump?: (time: number) => void,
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
    if (!onChange || full()) return;
    let start = Math.min(Math.max(video.currentTime, trim.start), trim.end - 0.1);
    const inside = normalizeCuts(cuts, trim).find((cut) => start >= cut.start && start < cut.end);
    if (inside) start = inside.end;
    const next = [...cuts, { start, end: Math.min(trim.end, start + 1) }];
    if (trim.end - start < MIN_CUT || !cutsFit(trim, next))
      toast('No room for a cut here. Move the playhead or widen the trim, then try again.');
    else onChange(next);
  });
  const limit = el('p', 'setting-reason', `${MAX_CUTS} cuts maximum. Remove one to add another.`);
  limit.setAttribute('role', 'status');
  // Overlapping cuts count once, as they do on export.
  const full = () => normalizeCuts(cuts, { start: 0, end: duration }).length >= MAX_CUTS;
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
  section.append(head, help, limit, list, transitionRow);
  const timeRows = mountTimeRows(list, add);
  let rows: CutRow[] = [];
  let previewPlayable = true;

  function createRow(first: Cut): CutRow {
    const node = el('div', 'cut-row');
    const label = el('span', 'cut-row-label');
    const error = el('span', 'setting-reason trim-error');
    error.hidden = true;
    const fields = {} as Record<'start' | 'end', TimeField>;
    const sets = {} as Record<'start' | 'end', HTMLButtonElement>;
    node.append(label);
    const commit = (side: 'start' | 'end', time: number | null) => {
      const { cut, parts } = row;
      const next = { ...cut, [side]: time };
      // Moving one edge past the other carries the cut along at its current length, so
      // setting Start first on a new cut does not fail against its default End.
      const length = cut.end - cut.start;
      if (time !== null && side === 'start' && time > cut.end - MIN_CUT)
        next.end = Math.min(trim.end, time + length);
      if (time !== null && side === 'end' && time < cut.start + MIN_CUT)
        next.start = Math.max(trim.start, time - length);
      if (
        time === null ||
        time < trim.start ||
        time > trim.end ||
        next.end - next.start < MIN_CUT
      ) {
        fields[side].refuse('Enter a time inside the trim, keeping this cut at least 0.1 seconds.');
        return;
      }
      const at = cuts.findIndex((item) => parts.some((part) => sameCut(item, part)));
      const nextCuts = cuts.flatMap((item, index) =>
        index === at ? [next as Cut] : parts.some((part) => sameCut(item, part)) ? [] : [item],
      );
      if (!cutsFit(trim, nextCuts)) {
        fields[side].refuse(NO_FOOTAGE);
        return;
      }
      row.cut = next as Cut;
      row.parts = [row.cut];
      fields[side].set(time);
      onChange?.(nextCuts);
    };
    for (const side of ['start', 'end'] as const) {
      const field = timeField(error, (time) => commit(side, time), timeRows.later);
      const set = el('button', 'btn btn-cue', 'Set');
      set.type = 'button';
      set.addEventListener('click', () => commit(side, video.currentTime));
      const group = el('span', `cut-time cut-time-${side}`);
      group.append(el('span', 'trim-label', side === 'start' ? 'Start' : 'End'), field.input, set);
      node.append(group);
      fields[side] = field;
      sets[side] = set;
    }
    const before = el('button', 'btn btn-cue cut-before', 'Before cut');
    before.type = 'button';
    before.title = 'Pause the preview up to a second before this cut. Play then skips the cut';
    before.addEventListener('click', () => {
      const target = leadIn(row.cut);
      if (target !== null) onJump?.(target);
    });
    const remove = el('button', 'btn btn-cue cut-remove', 'Remove');
    remove.type = 'button';
    remove.addEventListener('click', () =>
      onChange?.(cuts.filter((item) => !row.parts.some((part) => sameCut(item, part)))),
    );
    node.append(before, remove, error);
    const row: CutRow = {
      node,
      cut: first,
      parts: [],
      show(index, cut, parts) {
        const name = `Cut ${index + 1}`;
        row.cut = cut;
        row.parts = parts;
        label.textContent = name;
        for (const side of ['start', 'end'] as const) {
          fields[side].input.setAttribute('aria-label', `${name} ${side}`);
          fields[side].update(cut[side]);
          sets[side].title = `Set cut ${index + 1} ${side} to playhead`;
          sets[side].setAttribute('aria-label', sets[side].title);
        }
        before.setAttribute('aria-label', `Before cut ${index + 1}`);
        before.hidden = leadIn(cut) === null;
        before.disabled = !previewPlayable;
        remove.setAttribute('aria-label', `Remove cut ${index + 1}`);
      },
    };
    return row;
  }

  /** Where to start checking a join, or null when either side of the cut has no footage. */
  function leadIn(cut: Cut): number | null {
    const kept = keptRanges(trim, cuts);
    const before = kept.find((range) => range.end === cut.start);
    if (!before || !kept.some((range) => range.start === cut.end)) return null;
    return Math.max(before.start, cut.start - LEAD_IN);
  }

  function renderRows(): void {
    const visible = normalizeCuts(cuts, trim);
    // Keep each cut's row, and the focused one when cuts merge, so focus and typing survive.
    const active = document.activeElement;
    const spare = [...rows].sort(
      (a, b) => Number(b.node.contains(active)) - Number(a.node.contains(active)),
    );
    const take = (fits: (row: CutRow) => boolean) => {
      const at = spare.findIndex(fits);
      return at < 0 ? undefined : spare.splice(at, 1)[0];
    };
    const matched = visible.map((cut) => take((row) => sameCut(row.cut, cut)));
    rows = visible.map(
      (cut, index) => matched[index] ?? take((row) => overlaps(row.cut, cut)) ?? createRow(cut),
    );
    rows.forEach((row, index) =>
      row.show(
        index,
        visible[index]!,
        cuts.filter((item) => overlaps(item, visible[index]!)),
      ),
    );
    limit.hidden = !full();
    timeRows.place(rows.map((row) => row.node));
  }

  function render() {
    const visible = normalizeCuts(cuts, trim);
    marks.replaceChildren(
      ...visible.map((cut) => {
        const mark = el('span', 'trim-cut-mark');
        mark.style.left = `${duration > 0 ? (cut.start / duration) * 100 : 0}%`;
        mark.style.width = `${duration > 0 ? ((cut.end - cut.start) / duration) * 100 : 0}%`;
        return mark;
      }),
    );
    add.disabled = !onChange || full() || trim.end - trim.start < 0.2;
    transitionRow.hidden = !visible.length;
    transition.value = fade > 0 ? 'fade' : 'none';
    fadeLength.value = String(fade > 0 ? fade : 0.5);
    fadeLabel.hidden = fadeHelp.hidden = fade <= 0;
    timeRows.later(renderRows);
  }
  render();
  return {
    node: section,
    marks,
    cuts: () => cuts,
    kept: () => keptDuration(trim, cuts),
    setPreviewPlayable(value: boolean) {
      previewPlayable = value;
      timeRows.later(renderRows);
    },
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
