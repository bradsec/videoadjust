import { el } from './dom';

/**
 * Makes a button ask inline before it acts: the first press shows the question, the second
 * confirms, and Cancel or Escape puts the button back. A null question acts at once.
 */
export function inlineConfirm(
  button: HTMLButtonElement,
  opts: {
    question(): string | null;
    confirmLabel: string;
    cancelClass: string;
    onConfirm(): void;
    onCancel?(): void;
  },
) {
  const idle = [...button.childNodes];
  const cancel = el('button', opts.cancelClass, 'Cancel');
  cancel.type = 'button';
  cancel.hidden = true;
  const status = el('p', 'setting-help');
  status.setAttribute('role', 'status');
  let confirming = false;

  function close(): void {
    if (!confirming) return;
    confirming = false;
    document.removeEventListener('keydown', onKey);
    button.replaceChildren(...idle);
    cancel.hidden = true;
    status.textContent = '';
  }
  function onCancel(): void {
    close();
    opts.onCancel?.();
    button.focus();
  }
  function onKey(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onCancel();
  }
  button.addEventListener('click', () => {
    const question = confirming ? null : opts.question();
    if (question === null) {
      close();
      opts.onConfirm();
      return;
    }
    confirming = true;
    document.addEventListener('keydown', onKey);
    button.replaceChildren(...idle.filter((node) => node instanceof SVGElement), opts.confirmLabel);
    cancel.hidden = false;
    status.textContent = question;
    button.focus();
  });
  cancel.addEventListener('click', onCancel);

  return {
    cancel,
    status,
    close,
    destroy: () => document.removeEventListener('keydown', onKey),
  };
}
