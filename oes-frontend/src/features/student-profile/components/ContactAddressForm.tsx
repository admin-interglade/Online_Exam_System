import { useState } from 'react';
import { Mail, Phone, Save, UserRound } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import { useForm } from '@/hooks/use-form';
import { type StudentProfile, type UpdateStudentProfileRequest } from '@/types/student-profile';

import {
  CONTACT_LIMITS,
  CONTACT_VALIDATION,
  type ContactFormValues,
  contactServerErrors,
  PROFILE_MESSAGES,
  saveErrorMessage,
  toContactUpdate,
  toContactValues,
} from '../profile-model';

import styles from '../StudentProfile.module.css';

export interface ContactAddressFormProps {
  profile: StudentProfile;
  /** Resolves with the backend's updated profile; rejects with an ApiError. */
  /** Null without `student-profile:update`: details are shown read-only. */
  onSave: ((request: UpdateStudentProfileRequest) => Promise<StudentProfile>) | null;
}

function VerifiedBadge({ verified }: { verified: boolean | null }) {
  if (verified === null) return null;
  return verified ? (
    <Badge tone="success" size="sm">
      Verified
    </Badge>
  ) : (
    <Badge tone="warning" size="sm">
      Not verified
    </Badge>
  );
}

/** Editable contact details and address. Only changed fields are sent (R9). */
export function ContactAddressForm({ profile, onSave }: ContactAddressFormProps) {
  const [saved, setSaved] = useState(false);
  const form = useForm<ContactFormValues>({
    initialValues: toContactValues(profile),
    validate: CONTACT_VALIDATION,
    onSubmit: async (values) => {
      setSaved(false);
      const request = toContactUpdate(values, profile);
      if (!request || !onSave) return;
      try {
        const updated = await onSave(request);
        form.reset(toContactValues(updated));
        setSaved(true);
      } catch (error: unknown) {
        const errors = contactServerErrors(error);
        for (const [field, message] of Object.entries(errors)) {
          form.setFieldError(field as keyof ContactFormValues, message);
        }
        throw error;
      }
    },
  });
  const unchanged = toContactUpdate(form.values, profile) === null;

  return (
    <Card as="section" aria-label="Contact details and address" title="Contact details and address">
      <form
        noValidate
        aria-label="Contact details and address"
        className={styles.form}
        onSubmit={(event) => {
          setSaved(false);
          void form.handleSubmit(event);
        }}
      >
        <div className={styles.fields}>
          <TextInput
            label="Email address"
            type="email"
            inputMode="email"
            autoComplete="email"
            prefix={<Mail aria-hidden="true" />}
            suffix={<VerifiedBadge verified={profile.contact.emailVerified} />}
            maxLength={CONTACT_LIMITS.email}
            required
            readOnly={!onSave}
            {...form.getInputProps('email')}
          />
          <TextInput
            label="Mobile number"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            prefix={<Phone aria-hidden="true" />}
            suffix={<VerifiedBadge verified={profile.contact.mobileVerified} />}
            maxLength={CONTACT_LIMITS.mobile}
            required
            readOnly={!onSave}
            {...form.getInputProps('mobile')}
          />
          <TextInput
            label="Parent or guardian name"
            autoComplete="off"
            prefix={<UserRound aria-hidden="true" />}
            maxLength={CONTACT_LIMITS.parentGuardianName}
            required
            className={styles.full}
            readOnly={!onSave}
            {...form.getInputProps('parentGuardianName')}
          />
          <Textarea
            label="Address"
            rows={3}
            autoComplete="street-address"
            maxLength={CONTACT_LIMITS.address}
            required
            className={styles.full}
            readOnly={!onSave}
            {...form.getInputProps('address')}
          />
        </div>
        <p className={styles.note}>
          If you change your email address or mobile number, you may be asked to verify it again.
        </p>
        {form.submitError !== null && (
          <Alert status="error" title="Changes not saved">
            {saveErrorMessage(form.submitError, 'contact details')}
          </Alert>
        )}
        {saved && <Alert status="success">Your contact details and address were updated.</Alert>}
        {onSave ? (
          <div className={styles.actions}>
            <Button
              type="submit"
              loading={form.isSubmitting}
              disabled={unchanged && !form.isSubmitting}
              leadingIcon={<Save aria-hidden="true" />}
              aria-describedby={unchanged ? 'contact-unchanged' : undefined}
            >
              {form.isSubmitting ? 'Saving…' : 'Save changes'}
            </Button>
            {unchanged && (
              <span id="contact-unchanged" className={styles.note}>
                {PROFILE_MESSAGES.nothingChanged}
              </span>
            )}
          </div>
        ) : (
          <p className={styles.note}>You can't change these details here. Ask your School Admin.</p>
        )}
      </form>
    </Card>
  );
}
