import { el, icon } from './dom';
import { inlineConfirm } from './inlineConfirm';
import { toast } from './toast';

/** One inline confirmation flow shared by the three export summaries. */
export function mountResetAll(host: HTMLElement, onReset?: () => void) {
  const row = el('div', 'setting-head reset-all');
  const count = el('strong', 'adjust-state');
  count.tabIndex = -1;
  const reset = el('button', 'setting-reset', 'Reset all');
  reset.type = 'button';
  reset.prepend(icon('i-reset'));
  const confirm = inlineConfirm(reset, {
    question: () => 'Reset settings for all tools? This cannot be undone. Confirm reset or Cancel.',
    confirmLabel: 'Confirm reset',
    cancelClass: 'setting-reset',
    onConfirm: () => onReset?.(),
    onCancel: () => toast('Reset cancelled. Settings unchanged.'),
  });
  confirm.status.classList.add('reset-all-status');
  row.append(count, reset, confirm.cancel);
  const header = el('div');
  header.append(row, confirm.status);
  host.prepend(header);

  return {
    destroy: confirm.destroy,
    update(changes: number, busy: boolean): void {
      count.textContent = changes
        ? `${changes} ${changes === 1 ? 'change' : 'changes'}`
        : 'All automatic';
      count.classList.toggle('is-changed', changes > 0);
      reset.disabled = !onReset || changes === 0 || busy;
      confirm.cancel.disabled = busy;
      if (busy || changes === 0) confirm.close();
    },
  };
}
