import { useRef } from 'react';
import { Link } from 'react-router';
import { Mail, Phone, School, Send, User } from 'lucide-react';

import { type CaptchaConfig } from '@/app/configuration/env';
import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Captcha, type CaptchaHandle } from '@/components/captcha';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import { useTheme } from '@/context/theme-context';
import { useForm } from '@/hooks/use-form';
import { type EnquiryRequest } from '@/types/public-site';

import {
  EMPTY_ENQUIRY_FORM,
  ENQUIRY_LIMITS,
  ENQUIRY_VALIDATION,
  enquiryErrorMessage,
  type EnquiryFormValues,
  toEnquiryRequest,
} from './enquiry-form-model';
import { EnquiryTypePicker } from './EnquiryTypePicker';

import styles from './Contact.module.css';

export interface EnquiryFormProps {
  captcha: CaptchaConfig;
  /** Resolves once the backend has saved the enquiry; rejects on any failure. */
  onSubmit: (request: EnquiryRequest) => Promise<void>;
}

/**
 * Public enquiry form (OES-32). Validates input and collects a CAPTCHA token; the backend
 * re-validates everything and verifies the token before saving.
 */
export function EnquiryForm({ captcha, onSubmit }: EnquiryFormProps) {
  const { resolvedTheme } = useTheme();
  const captchaRef = useRef<CaptchaHandle>(null);

  const form = useForm<EnquiryFormValues>({
    initialValues: EMPTY_ENQUIRY_FORM,
    validate: ENQUIRY_VALIDATION,
    onSubmit: async (values) => {
      const request = toEnquiryRequest(values);
      if (!request) return;
      try {
        await onSubmit(request);
      } finally {
        // A token is single-use whether the request succeeded or not. Everything else the
        // visitor typed is kept when the request fails.
        captchaRef.current?.reset();
      }
      form.reset(EMPTY_ENQUIRY_FORM);
    },
  });

  const enquiryType = form.getFieldProps('enquiryType');
  const captchaToken = form.getFieldProps('captchaToken');

  return (
    <form
      noValidate
      aria-label="Enquiry"
      className={styles.form}
      onSubmit={(event) => void form.handleSubmit(event)}
    >
      <EnquiryTypePicker
        name={enquiryType.name}
        value={enquiryType.value}
        error={enquiryType.error}
        onChange={enquiryType.onChange}
        onBlur={enquiryType.onBlur}
      />
      <TextInput
        label="Name"
        placeholder="Your full name"
        autoComplete="name"
        prefix={<User aria-hidden="true" />}
        maxLength={ENQUIRY_LIMITS.name}
        required
        {...form.getInputProps('name')}
      />
      <div className={styles.fieldRow}>
        <TextInput
          label="Email address"
          type="email"
          inputMode="email"
          placeholder="name@example.com"
          autoComplete="email"
          prefix={<Mail aria-hidden="true" />}
          maxLength={ENQUIRY_LIMITS.email}
          required
          {...form.getInputProps('email')}
        />
        <TextInput
          label="Phone number"
          type="tel"
          inputMode="tel"
          placeholder="+91 98765 43210"
          autoComplete="tel"
          prefix={<Phone aria-hidden="true" />}
          maxLength={ENQUIRY_LIMITS.phone}
          required
          {...form.getInputProps('phone')}
        />
      </div>
      <TextInput
        label="School name"
        placeholder="Name of your school"
        helperText="Optional."
        autoComplete="organization"
        prefix={<School aria-hidden="true" />}
        maxLength={ENQUIRY_LIMITS.school}
        {...form.getInputProps('school')}
      />
      <Textarea
        label="Message"
        placeholder="How can we help?"
        rows={5}
        maxLength={ENQUIRY_LIMITS.message}
        required
        {...form.getInputProps('message')}
      />
      <Captcha
        ref={captchaRef}
        provider={captcha.provider}
        siteKey={captcha.siteKey}
        name={captchaToken.name}
        theme={resolvedTheme}
        required
        error={captchaToken.error}
        onTokenChange={(token) => {
          captchaToken.onChange(token ?? '');
        }}
      />
      {form.submitError !== null && (
        <Alert status="error" title="Your enquiry was not sent">
          {enquiryErrorMessage(form.submitError)}
        </Alert>
      )}
      <div className={styles.submit}>
        <Button
          type="submit"
          size="lg"
          fullWidth
          loading={form.isSubmitting}
          leadingIcon={<Send aria-hidden="true" />}
        >
          {form.isSubmitting ? 'Sending…' : 'Send enquiry'}
        </Button>
        <p className={styles.formNote}>
          Fields marked <span aria-hidden="true">*</span>
          <span className="srOnly">with an asterisk</span> are required. See our{' '}
          <Link to={ROUTES.PRIVACY_POLICY}>privacy policy</Link>.
        </p>
      </div>
    </form>
  );
}
