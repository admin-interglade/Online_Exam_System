/**
 * Composable field validators for useForm. Each returns an error message or undefined.
 * Messages are user-facing; keep them short and specific.
 */
export type Validator<TValue, TValues = Record<string, unknown>> = (
  value: TValue,
  values: TValues,
) => string | undefined;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/** Fails on undefined, null, blank strings and empty arrays. `false` is a valid value. */
export const required =
  (message = 'This field is required.'): Validator<unknown> =>
  (value) =>
    isEmpty(value) ? message : undefined;

export const minLength =
  (min: number, message?: string): Validator<string> =>
  (value) =>
    value.length > 0 && value.length < min
      ? (message ?? `Must be at least ${min} characters.`)
      : undefined;

export const maxLength =
  (max: number, message?: string): Validator<string> =>
  (value) =>
    value.length > max ? (message ?? `Must be ${max} characters or fewer.`) : undefined;

export const pattern =
  (regex: RegExp, message: string): Validator<string> =>
  (value) =>
    value.length > 0 && !regex.test(value) ? message : undefined;

export const email = (message = 'Enter a valid email address.'): Validator<string> =>
  pattern(EMAIL_PATTERN, message);

export const minValue =
  (min: number, message?: string): Validator<number | null> =>
  (value) =>
    value !== null && value < min ? (message ?? `Must be at least ${min}.`) : undefined;

export const maxValue =
  (max: number, message?: string): Validator<number | null> =>
  (value) =>
    value !== null && value > max ? (message ?? `Must be ${max} or less.`) : undefined;

/** Runs validators in order and returns the first error. */
export function runValidators<TValue, TValues>(
  validators: ReadonlyArray<Validator<TValue, TValues>>,
  value: TValue,
  values: TValues,
): string | undefined {
  for (const validate of validators) {
    const error = validate(value, values);
    if (error) return error;
  }
  return undefined;
}
