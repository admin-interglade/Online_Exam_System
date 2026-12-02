import { type useForm } from '@/hooks/use-form';
import { type RegistrationOptions } from '@/types/registration';

import { type RegistrationFormValues } from './registration-form-model';

/** The `useForm` instance the registration sections share. */
export type RegistrationFormApi = ReturnType<typeof useForm<RegistrationFormValues>>;

export interface RegistrationSectionProps {
  form: RegistrationFormApi;
  options: RegistrationOptions;
}
