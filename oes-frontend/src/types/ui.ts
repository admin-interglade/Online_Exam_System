/** Shared UI vocabulary so every component speaks the same prop language. */

export type Size = 'sm' | 'md' | 'lg';

/** Semantic status used by alerts, toasts, badges and feedback components. */
export type Status = 'success' | 'error' | 'warning' | 'info';

/** Badge/tag tones: statuses plus neutral brand tones. */
export type Tone = Status | 'neutral' | 'primary';

export interface Option<TValue extends string | number = string> {
  value: TValue;
  label: string;
  disabled?: boolean;
}
