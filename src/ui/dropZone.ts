import { allSettingsChangeCount, type AppAction, type AppState } from './controller';
import { el, icon } from './dom';
import { inlineConfirm } from './inlineConfirm';

const ACCEPT = 'video/*,.mp4,.m4v,.mov,.webm,.mkv';

/** The hidden file input behind Choose video and Choose another video. */
function videoFileInput(onFile: (file: File) => void): HTMLInputElement {
  const input = el('input', 'sr');
  input.type = 'file';
  input.id = 'file';
  input.accept = ACCEPT;
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = ''; // lets the same file be chosen again after an error
    if (file) onFile(file);
  });
  return input;
}

/**
 * Renders the hero and drop zone into `container` and reports the chosen file.
 * The zone opens the native picker from a real button (keyboard, and iOS needs
 * the picker opened inside a user gesture) and also accepts drag and drop.
 */
export function mountDropZone(
  container: HTMLElement,
  onFile: (file: File) => void,
): { focusPicker(): void } {
  const grid = document.createElement('div');
  grid.className = 'drop-grid';
  grid.innerHTML = `
    <div class="hero">
      <h1>Edit videos privately, <span class="hl">right in your browser</span>.</h1>
      <p>Shrink, trim, crop and convert videos, correct colour or apply a style, add text or a watermark, add music and balance or normalize the audio, or turn clips into GIFs and still frames. Your videos are processed on this device and never uploaded.</p>
      <ul class="tool-tags" aria-label="Tools">
        <li>Shrink</li><li>Trim</li><li>Crop</li><li>Convert</li><li>Colour</li><li>Styles</li><li>Text and watermark</li><li>Add music</li><li>Normalize audio</li><li>Extract audio</li><li>GIF</li><li>Save frames</li>
      </ul>
    </div>
    <div class="dropzone">
      <span class="drop-art" aria-hidden="true"></span>
      <button class="btn btn-primary" type="button"></button>
      <p class="hint">or drop a video file here</p>
      <p class="formats">MP4, MOV, WebM, MKV. Over 2&nbsp;GB works best in desktop Chrome or Edge, which save straight to disk.</p>
    </div>`;
  const zone = grid.querySelector<HTMLElement>('.dropzone')!;
  zone.querySelector('button')!.append(icon('i-film'), 'Choose video');
  zone.querySelector('.drop-art')!.append(icon('i-film'));

  const input = videoFileInput(onFile);
  zone.append(input);

  const button = zone.querySelector<HTMLButtonElement>('button')!;
  button.addEventListener('click', () => input.click());

  const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;
  zone.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    zone.classList.add('is-over');
  });
  zone.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    zone.classList.add('is-over');
  });
  zone.addEventListener('dragleave', (e) => {
    if (e.relatedTarget instanceof Node && zone.contains(e.relatedTarget)) return;
    zone.classList.remove('is-over');
  });
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('is-over');
    const file = e.dataTransfer?.files[0];
    if (file) onFile(file);
  });

  container.replaceChildren(grid);
  return { focusPicker: () => button.focus() };
}

/** Choose another video: the current one stays until a file is chosen, and edits ask first. */
export function mountChooseAnother(
  host: HTMLElement,
  current: () => Extract<AppState, { kind: 'prepare' }>,
  dispatch: (a: AppAction) => void,
): { destroy(): void } {
  const button = el('button', 'btn btn-text', 'Choose another video');
  button.type = 'button';
  const input = videoFileInput((file) => dispatch({ type: 'pick', file }));
  const confirm = inlineConfirm(button, {
    question: () =>
      allSettingsChangeCount(current()) > 0
        ? 'Your edits to this video will be lost once you choose another.'
        : null,
    confirmLabel: 'Discard edits and choose',
    cancelClass: 'btn btn-text',
    onConfirm: () => input.click(),
  });
  const node = el('div', 'another');
  node.append(button, confirm.cancel, confirm.status, input);
  host.append(node);
  return { destroy: confirm.destroy };
}
