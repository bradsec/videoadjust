import { el } from './dom';
import { formatDuration } from './format';
import { parseTimecode } from './timelineTicks';

export interface TimeField {
  input: HTMLInputElement;
  /** Shows a committed time, replacing whatever was typed. */
  set(time: number): void;
  /** Shows a time that changed elsewhere; text still being typed stays when it did not. */
  update(time: number): void;
  /** Keeps the typed text, marks it invalid and shows the reason in the row's error line. */
  refuse(reason: string): void;
}

let errorCount = 0;

/**
 * A time input that commits edited text on Enter or on leaving; Escape restores the time.
 * `later` delays the error line, which moves the controls below it.
 */
export function timeField(
  error: HTMLElement,
  commit: (time: number | null) => void,
  later: (run: () => void) => void = (run) => run(),
): TimeField {
  error.id ||= `time-error-${++errorCount}`;
  const input = el('input', 'trim-input num');
  input.type = 'text';
  input.inputMode = 'text';
  input.setAttribute('aria-invalid', 'false');
  let current = 0;
  let shown = '';
  const invalid = () => input.getAttribute('aria-invalid') === 'true';
  const showError = () => {
    error.hidden = !error.parentElement?.querySelector('[aria-invalid="true"]');
  };
  const accept = () => {
    input.setAttribute('aria-invalid', 'false');
    input.removeAttribute('aria-describedby');
    later(showError);
  };
  const set = (time: number) => {
    current = time;
    shown = input.value = formatDuration(time, { tenths: true });
    if (invalid()) accept();
  };
  // The field shows tenths, so committing unedited text would round the stored time.
  const apply = () => {
    if (input.value !== shown) commit(parseTimecode(input.value));
  };
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      apply();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      set(current);
      input.blur();
    }
  });
  input.addEventListener('blur', () => {
    if (!invalid()) apply();
  });
  input.addEventListener('input', () => {
    if (invalid()) accept();
  });
  return {
    input,
    set,
    update(time) {
      if (time !== current || input.value === shown) set(time);
    },
    refuse(reason) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', error.id);
      error.textContent = reason;
      later(showError);
    },
  };
}

const PRESS = ['pointerdown', 'mousedown'] as const;
const RELEASE = ['pointerup', 'pointercancel', 'mouseup'] as const;

/**
 * Edit rows with time fields. Leaving a field commits it before focus reaches the next control
 * and before a click is delivered, so row changes wait until both have happened. Otherwise the
 * rebuilt rows would swallow the click or drop the focus. `pressArea` covers controls that a row
 * change would move.
 */
export function mountTimeRows(list: HTMLElement, fallbackFocus: HTMLElement, pressArea = list) {
  const waiting = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pressed = false;
  function schedule(): void {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const runs = [...waiting];
      waiting.clear();
      for (const run of runs) run();
    });
  }
  function release(): void {
    pressed = false;
    for (const type of RELEASE) window.removeEventListener(type, release, true);
    // The click follows in the same task, so a timer runs after it.
    schedule();
  }
  // Touch sends its mouse events after pointerup, so both kinds of press count.
  for (const type of PRESS)
    pressArea.addEventListener(type, () => {
      pressed = true;
      clearTimeout(timer);
      for (const end of RELEASE) window.addEventListener(end, release, true);
    });
  function later(run: () => void): void {
    waiting.add(run);
    if (!pressed) schedule();
  }

  return {
    later,
    /** Shows these rows in order, keeping focus. A removed row passes focus to the next one. */
    place(rows: HTMLElement[]): void {
      const old = [...list.children];
      if (old.length === rows.length && old.every((row, at) => row === rows[at])) return;
      const active = document.activeElement;
      const at = old.findIndex((row) => row.contains(active));
      list.replaceChildren(...rows);
      if (at < 0) return;
      const next = rows[Math.min(at, rows.length - 1)];
      const target = list.contains(active)
        ? (active as HTMLElement)
        : ([...(next?.querySelectorAll('button') ?? [])].at(-1) ?? fallbackFocus);
      target.focus({ preventScroll: true });
    },
  };
}
