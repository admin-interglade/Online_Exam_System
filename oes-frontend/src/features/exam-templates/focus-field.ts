import { fieldId } from './template-model';

/** Moves keyboard focus to the control of a field path (an input, or the first radio of a group). */
export function focusField(path: string): void {
  const id = fieldId(path);
  const target =
    document.getElementById(id) ?? document.querySelector<HTMLElement>(`[name="${id}"]`);
  // jsdom does not implement scrollIntoView, so guard the call.
  if (typeof target?.scrollIntoView === 'function') target.scrollIntoView({ block: 'center' });
  target?.focus();
}
