import { useId } from 'react';
import { Building2, GraduationCap, type LucideIcon } from 'lucide-react';

import { Fieldset } from '@/components/forms/Fieldset';
import { type EnquiryType } from '@/types/public-site';
import { cn } from '@/utils/class-names';

import { ENQUIRY_TYPE_OPTIONS } from './enquiry-form-model';

import styles from './EnquiryTypePicker.module.css';

const TYPE_META: Record<EnquiryType, { icon: LucideIcon; hint: string }> = {
  STUDENT: { icon: GraduationCap, hint: 'For students and parents' },
  SCHOOL: { icon: Building2, hint: 'For schools and teachers' },
};

export interface EnquiryTypePickerProps {
  name: string;
  value: EnquiryType | null;
  error?: string | undefined;
  onChange: (value: EnquiryType) => void;
  onBlur: () => void;
}

/**
 * Enquiry type as two selectable cards. Each card wraps a native radio, so arrow keys, focus
 * and form semantics work exactly like a plain radio group.
 */
export function EnquiryTypePicker({
  name,
  value,
  error,
  onChange,
  onBlur,
}: EnquiryTypePickerProps) {
  const baseId = useId();

  return (
    <Fieldset legend="Enquiry type" variant="group" required error={error} role="radiogroup">
      <div className={styles.options}>
        {ENQUIRY_TYPE_OPTIONS.map((option) => {
          const { icon: Icon, hint } = TYPE_META[option.value];
          const labelId = `${baseId}-${option.value}-label`;
          const hintId = `${baseId}-${option.value}-hint`;
          return (
            <label key={option.value} className={cn(styles.option, error && styles.invalid)}>
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={value === option.value}
                required
                aria-labelledby={labelId}
                aria-describedby={hintId}
                className={styles.input}
                onChange={() => {
                  onChange(option.value);
                }}
                onBlur={onBlur}
              />
              <span className={styles.icon} aria-hidden="true">
                <Icon />
              </span>
              <span className={styles.text}>
                <span id={labelId} className={styles.label}>
                  {option.label}
                </span>
                <span id={hintId} className={styles.hint}>
                  {hint}
                </span>
              </span>
              <span className={styles.mark} aria-hidden="true" />
            </label>
          );
        })}
      </div>
    </Fieldset>
  );
}
