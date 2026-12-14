import {
  type ChangeEvent,
  type SyntheticEvent,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react';

import { runValidators, type Validator } from '@/utils/validators';

type FieldErrors<TValues> = Partial<Record<keyof TValues, string>>;
type Touched<TValues> = Partial<Record<keyof TValues, boolean>>;

export type ValidationSchema<TValues> = {
  [K in keyof TValues]?: ReadonlyArray<Validator<TValues[K], TValues>>;
};

export interface UseFormOptions<TValues extends Record<string, unknown>> {
  initialValues: TValues;
  /** Per-field validators, run on blur and on submit. */
  validate?: ValidationSchema<TValues>;
  /** Cross-field validation run on submit, merged over per-field errors. */
  validateForm?: (values: TValues) => FieldErrors<TValues>;
  onSubmit: (values: TValues) => Promise<void> | void;
}

/** Props for native text-like inputs (TextInput, Textarea). */
export interface InputBinding {
  name: string;
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onBlur: () => void;
  error: string | undefined;
}

/** Props for value-based controls (Select, DatePicker, Checkbox via `checked`). */
export interface FieldBinding<TValue> {
  name: string;
  value: TValue;
  onChange: (value: TValue) => void;
  onBlur: () => void;
  error: string | undefined;
}

/**
 * Form state with manual validation: validates a field on blur (and re-validates on change
 * once it has been touched), validates everything on submit, focuses the first invalid
 * field, blocks double submission and keeps the user's input when submission fails.
 */
export function useForm<TValues extends Record<string, unknown>>({
  initialValues,
  validate,
  validateForm,
  onSubmit,
}: UseFormOptions<TValues>) {
  const [values, setValues] = useState<TValues>(initialValues);
  // The latest values, so several `setFieldValue` calls in one event all take effect.
  const valuesRef = useRef<TValues>(initialValues);
  const [errors, setErrors] = useState<FieldErrors<TValues>>({});
  const [touched, setTouched] = useState<Touched<TValues>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [baseline, setBaseline] = useState<TValues>(initialValues);
  // A ref, not state, so a second click in the same tick is rejected before re-render.
  const submittingRef = useRef(false);

  const validateField = useCallback(
    (name: keyof TValues, nextValues: TValues): string | undefined => {
      const validators = validate?.[name];
      return validators ? runValidators(validators, nextValues[name], nextValues) : undefined;
    },
    [validate],
  );

  const setFieldValue = useCallback(
    <K extends keyof TValues>(name: K, value: TValues[K]) => {
      const next = { ...valuesRef.current, [name]: value };
      valuesRef.current = next;
      setValues(next);
      if (touched[name]) setErrors((prev) => ({ ...prev, [name]: validateField(name, next) }));
    },
    [touched, validateField],
  );

  const touchField = useCallback(
    (name: keyof TValues) => {
      setTouched((prev) => ({ ...prev, [name]: true }));
      setErrors((prev) => ({ ...prev, [name]: validateField(name, values) }));
    },
    [validateField, values],
  );

  /** Sets an error from outside, e.g. a server-side validation response. */
  const setFieldError = useCallback((name: keyof TValues, message: string | undefined) => {
    setErrors((prev) => ({ ...prev, [name]: message }));
  }, []);

  const validateAll = useCallback((): FieldErrors<TValues> => {
    const next: FieldErrors<TValues> = {};
    for (const name of Object.keys(values) as Array<keyof TValues>) {
      const error = validateField(name, values);
      if (error) next[name] = error;
    }
    return { ...next, ...validateForm?.(values) };
  }, [validateField, validateForm, values]);

  /**
   * Validates (and marks touched) only the given fields, e.g. one step of a multi-step form.
   * Returns the invalid ones in the order given, so the caller can focus the first.
   */
  const validateFields = useCallback(
    (names: ReadonlyArray<keyof TValues>): Array<keyof TValues> => {
      const formErrors: FieldErrors<TValues> = validateForm?.(values) ?? {};
      const next: FieldErrors<TValues> = {};
      for (const name of names) next[name] = formErrors[name] ?? validateField(name, values);
      setErrors((prev) => ({ ...prev, ...next }));
      setTouched((prev) => ({
        ...prev,
        ...(Object.fromEntries(names.map((name) => [name, true])) as Touched<TValues>),
      }));
      return names.filter((name) => next[name]);
    },
    [validateField, validateForm, values],
  );

  const handleSubmit = useCallback(
    async (event?: SyntheticEvent<HTMLFormElement>) => {
      event?.preventDefault();
      if (submittingRef.current) return;

      const nextErrors = validateAll();
      setErrors(nextErrors);
      setTouched(
        Object.fromEntries(Object.keys(values).map((key) => [key, true])) as Touched<TValues>,
      );
      const firstInvalid = Object.keys(nextErrors).find((key) => nextErrors[key as keyof TValues]);
      if (firstInvalid) {
        event?.currentTarget
          .querySelector<HTMLElement>(`[name="${CSS.escape(firstInvalid)}"]`)
          ?.focus();
        return;
      }

      submittingRef.current = true;
      setIsSubmitting(true);
      setSubmitError(null);
      try {
        await onSubmit(values);
        setBaseline(values);
      } catch (error: unknown) {
        // Exposed to the caller (not swallowed); input is preserved for correction.
        setSubmitError(error);
      } finally {
        submittingRef.current = false;
        setIsSubmitting(false);
      }
    },
    [onSubmit, validateAll, values],
  );

  /** Restores the last saved values, or adopts `nextValues` as the new baseline. */
  const reset = useCallback(
    (nextValues?: TValues) => {
      const target = nextValues ?? baseline;
      setBaseline(target);
      valuesRef.current = target;
      setValues(target);
      setErrors({});
      setTouched({});
      setSubmitError(null);
    },
    [baseline],
  );

  const isDirty = useMemo(
    () =>
      (Object.keys(values) as Array<keyof TValues>).some(
        (key) => !Object.is(values[key], baseline[key]),
      ),
    [values, baseline],
  );

  const getInputProps = useCallback(
    (name: keyof TValues & string): InputBinding => ({
      name,
      value: String(values[name] ?? ''),
      onChange: (event) => {
        setFieldValue(name, event.target.value as TValues[typeof name]);
      },
      onBlur: () => {
        touchField(name);
      },
      error: touched[name] ? errors[name] : undefined,
    }),
    [errors, setFieldValue, touchField, touched, values],
  );

  const getFieldProps = useCallback(
    <K extends keyof TValues & string>(name: K): FieldBinding<TValues[K]> => ({
      name,
      value: values[name],
      onChange: (value) => {
        setFieldValue(name, value);
      },
      onBlur: () => {
        touchField(name);
      },
      error: touched[name] ? errors[name] : undefined,
    }),
    [errors, setFieldValue, touchField, touched, values],
  );

  return {
    values,
    errors,
    touched,
    isSubmitting,
    isDirty,
    submitError,
    handleSubmit,
    validateFields,
    setFieldValue,
    setFieldError,
    reset,
    getInputProps,
    getFieldProps,
  };
}
