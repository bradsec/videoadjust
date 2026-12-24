import {
  DEFAULT_CAPTIONS,
  MAX_CAPTION_BYTES,
  MAX_CAPTION_TEXT,
  MAX_CAPTIONS,
  normalizeCaptions,
  parseSubtitles,
  serializeSrt,
  type Caption,
  type CaptionSettings,
} from '../core/captions';
import { el, icon, INSPECTOR_GROUP } from './dom';
import { mountTimeRows, timeField, type TimeField } from './timeRows';

const SRT_NAME = 'captions-source.srt';
const CORRECT_TIME = 'Correct the caption time marked below, then save again.';

interface CaptionRow {
  node: HTMLElement;
  cue: Caption;
  show(index: number): void;
}

const cueKey = (cue: Caption) => JSON.stringify([cue.start, cue.end, cue.text]);

function select<T extends string>(label: string, options: [T, string][], hint: string) {
  const node = el('select', 'setting-select');
  node.setAttribute('aria-label', `Caption ${label.toLowerCase()}`);
  for (const [value, text] of options) {
    const option = el('option', undefined, text);
    option.value = value;
    node.append(option);
  }
  const wrap = el('label', 'setting-label');
  wrap.title = hint;
  wrap.append(el('span', undefined, label), node);
  return { node, wrap };
}

export function mountCaptionPanel(
  video: HTMLVideoElement,
  duration: number,
  onChange: (captions: CaptionSettings) => void,
  onJump: (time: number) => void,
) {
  const details = el('details', 'adjust caption-adjust');
  details.name = INSPECTOR_GROUP;
  const heading = el('summary');
  const state = el('span', 'adjust-state');
  heading.append('Captions', state, icon('i-chev'));
  const controls = el('div', 'settings-controls');
  const reset = el('button', 'setting-reset', 'Clear');
  reset.type = 'button';
  reset.setAttribute('aria-label', 'Clear captions');
  reset.prepend(icon('i-reset'));
  const head = el('div', 'setting-head');
  head.append(el('span', 'setting-auto', 'Auto: Off'), reset);
  const setting = el('div', 'setting');
  setting.title = 'Burn timed captions into Shrink and GIF exports';
  const help = el(
    'p',
    'setting-help',
    'Import an SRT or WebVTT file, or add captions at the playhead. Times follow the source video, and captions in trimmed or cut parts are not exported.',
  );
  const file = el('input');
  file.type = 'file';
  file.accept = '.srt,.vtt,text/vtt,application/x-subrip';
  file.setAttribute('aria-label', 'Import captions file');
  const status = el('p', 'setting-reason');
  status.setAttribute('role', 'status');
  status.hidden = true;
  const add = el('button', 'btn caption-add', 'Add caption');
  add.type = 'button';
  add.title = 'Add a two-second caption at the playhead';
  const save = el('button', 'btn', 'Save source captions (.srt)');
  save.type = 'button';
  const saveHelp = el(
    'p',
    'setting-help',
    'Saves every caption at its source time, including captions in trimmed or cut parts, so you can import them again with this video. Size, position and background are not saved.',
  );
  const link = el('p');
  const saveGroup = el('div', 'caption-save');
  saveGroup.append(saveHelp, save, link);
  const size = select(
    'Size',
    [
      ['small', 'Small'],
      ['medium', 'Medium'],
      ['large', 'Large'],
    ],
    'Caption text size, scaled to the output frame',
  );
  const position = select(
    'Position',
    [
      ['bottom', 'Bottom'],
      ['top', 'Top'],
    ],
    'Where captions sit in the frame',
  );
  const background = select(
    'Background',
    [
      ['outline', 'Outline'],
      ['box', 'Box'],
    ],
    'Outline the text, or draw a dark box behind it',
  );
  const list = el('div', 'caption-list');
  setting.append(
    head,
    help,
    file,
    status,
    add,
    size.wrap,
    position.wrap,
    background.wrap,
    saveGroup,
    list,
  );
  controls.append(setting);
  details.append(heading, controls);

  let current = DEFAULT_CAPTIONS;
  let shown = '';
  const commit = (next: Partial<CaptionSettings>) =>
    onChange(normalizeCaptions({ ...current, ...next }));
  // Counts imports, so a file still being read when a newer one, a reset or another video
  // replaces it is dropped.
  let importToken = 0;
  let reading = -1;
  /** A manual change made while a file is being read wins over the file. */
  const stopImport = () => {
    if (reading !== importToken) return;
    importToken++;
    report(
      'The import stopped because you changed the captions. Choose the file again to import it.',
    );
  };
  let savedUrl: string | undefined;
  let messages = 0;
  let saveMessage = 0;
  /** Withdraws the saved file at once, but keeps the layout still until a press has ended. */
  const dropSaved = () => {
    if (savedUrl) {
      URL.revokeObjectURL(savedUrl);
      savedUrl = undefined;
      link.querySelector('a')?.removeAttribute('href');
    }
    const stale = saveMessage === messages ? saveMessage : null;
    timeRows.later(() => {
      if (!savedUrl) link.replaceChildren();
      if (stale === messages) report('');
    });
  };
  const report = (text: string) => {
    messages++;
    status.textContent = text;
    status.hidden = !text;
  };
  const reportSave = (text: string) => {
    report(text);
    saveMessage = messages;
  };
  reset.addEventListener('click', () => {
    importToken++;
    report('');
    onChange(DEFAULT_CAPTIONS);
  });
  file.addEventListener('change', async () => {
    const selected = file.files?.[0];
    file.value = '';
    if (!selected) return;
    const token = ++importToken;
    if (selected.size > MAX_CAPTION_BYTES) return report('Choose a captions file under 2 MB.');
    reading = token;
    try {
      const contents = await selected.text();
      if (token !== importToken) return;
      reading = -1;
      let skipped = 0;
      const cues = parseSubtitles(contents, () => skipped++);
      if (!cues.length) return report('No captions found in that file.');
      commit({ cues });
      const cut = cues.filter((cue) => cue.text.length > MAX_CAPTION_TEXT).length;
      report(
        (cues.length > MAX_CAPTIONS
          ? `Imported the first ${MAX_CAPTIONS} of ${cues.length} captions.`
          : `Imported ${cues.length} caption${cues.length === 1 ? '' : 's'}.`) +
          (cut ? ` Shortened to ${MAX_CAPTION_TEXT} characters: ${cut}.` : '') +
          (skipped ? ` Left out because the file does not give readable times: ${skipped}.` : ''),
      );
    } catch {
      if (token !== importToken) return;
      reading = -1;
      report('Could not read that captions file.');
    }
  });
  add.addEventListener('click', () => {
    stopImport();
    const start = Math.min(video.currentTime || 0, Math.max(0, duration - 0.1));
    commit({
      cues: [...current.cues, { start, end: Math.min(duration, start + 2), text: 'Caption' }],
    });
  });
  save.addEventListener('click', () => {
    dropSaved();
    const refused = list.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (refused) {
      reportSave(CORRECT_TIME);
      refused.focus();
      return;
    }
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = serializeSrt(current.cues);
    } catch (error) {
      reportSave(error instanceof Error ? error.message : 'Could not save the captions.');
      return;
    }
    savedUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/x-subrip' }));
    const download = el('a', 'btn btn-text', 'Download captions');
    download.href = savedUrl;
    download.download = SRT_NAME;
    link.replaceChildren(download);
    download.click();
    reportSave(`${SRT_NAME} is ready. If it did not download, choose Download captions.`);
  });
  size.node.addEventListener('change', () =>
    commit({ size: size.node.value as CaptionSettings['size'] }),
  );
  position.node.addEventListener('change', () =>
    commit({ position: position.node.value as CaptionSettings['position'] }),
  );
  background.node.addEventListener('change', () =>
    commit({ background: background.node.value as CaptionSettings['background'] }),
  );

  const timeRows = mountTimeRows(list, add, setting);
  let rows: CaptionRow[] = [];
  const clearCorrected = () => {
    if (status.textContent === CORRECT_TIME && !list.querySelector('[aria-invalid="true"]'))
      report('');
  };
  list.addEventListener('input', () => {
    stopImport();
    timeRows.later(clearCorrected);
  });
  // Escape restores a refused time without a change to the captions.
  list.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') timeRows.later(clearCorrected);
  });
  let previewPlayable = true;

  function createRow(first: Caption): CaptionRow {
    const node = el('div', 'caption-row');
    const label = el('span', 'caption-row-label');
    const error = el('p', 'setting-reason trim-error');
    error.hidden = true;
    node.append(label);
    const replace = (next: Caption | null) => {
      const at = current.cues.findIndex((cue) => cueKey(cue) === cueKey(row.cue));
      if (at < 0) return;
      stopImport();
      if (next) row.cue = next;
      commit({ cues: current.cues.flatMap((cue, i) => (i !== at ? [cue] : next ? [next] : [])) });
    };
    const fields = {} as Record<'start' | 'end', TimeField>;
    for (const side of ['start', 'end'] as const) {
      const field = timeField(
        error,
        (time) => {
          const next = { ...row.cue, [side]: time };
          if (time === null || time > duration || next.end <= next.start) {
            field.refuse('Enter a time within the video, with End after Start.');
            return;
          }
          field.set(time);
          replace(next);
        },
        timeRows.later,
      );
      node.append(el('span', 'trim-label', side === 'start' ? 'Start' : 'End'), field.input);
      fields[side] = field;
    }
    const text = el('textarea', 'caption-text');
    text.rows = 2;
    text.maxLength = 500;
    text.value = first.text;
    text.addEventListener('change', () =>
      replace(text.value.trim() ? { ...row.cue, text: text.value } : null),
    );
    const go = el('button', 'btn btn-cue', 'Go to start');
    go.type = 'button';
    go.addEventListener('click', () => onJump(row.cue.start));
    const remove = el('button', 'btn btn-cue', 'Remove');
    remove.type = 'button';
    remove.addEventListener('click', () => replace(null));
    node.append(error, text, go, remove);
    const row: CaptionRow = {
      node,
      cue: first,
      show(index) {
        const name = `Caption ${index + 1}`;
        label.textContent = name;
        for (const side of ['start', 'end'] as const) {
          fields[side].input.setAttribute('aria-label', `${name} ${side}`);
          fields[side].update(row.cue[side]);
        }
        text.setAttribute('aria-label', `${name} text`);
        go.setAttribute('aria-label', `Go to start of caption ${index + 1}`);
        const past = row.cue.start >= duration;
        go.disabled = !previewPlayable || past;
        go.title = past
          ? 'This caption starts after the video ends'
          : 'Pause the preview at the start of this caption';
        remove.setAttribute('aria-label', `Remove caption ${index + 1}`);
      },
    };
    return row;
  }

  function renderRows(): void {
    // Rows follow their caption when times sort them elsewhere, so focus and clicks stay on it.
    const spare = new Map<string, CaptionRow[]>();
    for (const row of rows) {
      const key = cueKey(row.cue);
      spare.set(key, [...(spare.get(key) ?? []), row]);
    }
    rows = current.cues.map((cue) => spare.get(cueKey(cue))?.shift() ?? createRow(cue));
    rows.forEach((row, index) => row.show(index));
    timeRows.place(rows.map((row) => row.node));
  }

  return {
    node: details,
    update(value: CaptionSettings | undefined, visible: boolean) {
      current = normalizeCaptions(value);
      details.hidden = !visible;
      size.node.value = current.size;
      position.node.value = current.position;
      background.node.value = current.background;
      add.disabled = current.cues.length >= MAX_CAPTIONS;
      const count = current.cues.length;
      const changed = JSON.stringify(current) !== JSON.stringify(DEFAULT_CAPTIONS);
      reset.setAttribute('aria-disabled', String(!changed));
      state.textContent = count ? `${count} caption${count === 1 ? '' : 's'}` : 'Off';
      state.classList.toggle('is-changed', count > 0);
      const key = JSON.stringify(current.cues);
      if (key === shown) return;
      shown = key;
      saveGroup.hidden = !count;
      dropSaved();
      timeRows.later(renderRows);
    },
    setPreviewPlayable(value: boolean) {
      previewPlayable = value;
      timeRows.later(renderRows);
    },
    /** Drops a captions file still being read. */
    cancelImport() {
      importToken++;
    },
    destroy() {
      importToken++;
      dropSaved();
    },
  };
}
