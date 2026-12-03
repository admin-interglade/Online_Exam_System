import { type FieldBinding, type InputBinding } from '@/hooks/use-form';

import { type SchoolDetailsValues } from './school-form-model';

type TextFieldName = 'name' | 'address' | 'city' | 'contactPerson' | 'email' | 'phone';

/** The bindings these fields need; build them with `bindDetails(form)`. */
export interface SchoolDetailsForm {
  getInputProps: (name: TextFieldName) => InputBinding;
  board: FieldBinding<string | null>;
  state: FieldBinding<string | null>;
  grades: FieldBinding<string[]>;
  logoId: FieldBinding<string | null>;
}

/** Bindings for any `useForm` whose values include the school details (onboarding or edit). */
export function bindDetails<TValues extends SchoolDetailsValues>(form: {
  getInputProps: (name: keyof TValues & string) => InputBinding;
  getFieldProps: <K extends keyof TValues & string>(name: K) => FieldBinding<TValues[K]>;
}): SchoolDetailsForm {
  return {
    getInputProps: form.getInputProps,
    board: form.getFieldProps('board'),
    state: form.getFieldProps('state'),
    grades: form.getFieldProps('grades'),
    logoId: form.getFieldProps('logoId'),
  };
}
