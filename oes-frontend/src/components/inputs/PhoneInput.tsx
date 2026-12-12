import { type ChangeEvent, useState } from 'react';
import { ChevronDown } from 'lucide-react';

import { cn } from '@/utils/class-names';

import {
  COUNTRY_CALLING_CODES,
  DEFAULT_PHONE_COUNTRY,
  findCountry,
  formatPhone,
  parsePhone,
} from './phone-number';
import { TextInput, type TextInputProps } from './TextInput';

import styles from './Input.module.css';

/** The change a PhoneInput reports: the whole number, country code included. */
export interface PhoneChangeEvent {
  target: { name: string; value: string };
}

export interface PhoneInputProps extends Omit<
  TextInputProps,
  'type' | 'inputMode' | 'prefix' | 'value' | 'onChange'
> {
  /** The whole number, e.g. "+91 98765 43210" or "+919876543210"; "" when empty. */
  value: string;
  // Method syntax on purpose: it accepts the `getInputProps` binding, whose handler takes a
  // full ChangeEvent but only reads `target.value`. Called as `props.onChange(...)`, never
  // detached, so `this` is never lost.
  onChange?(event: PhoneChangeEvent): void;
  /** ISO code picked when the value carries no country code. Defaults to India. */
  defaultCountry?: string;
}

// Built once: the same elements on every render let React skip ~240 options per keystroke.
const COUNTRY_OPTIONS = [...COUNTRY_CALLING_CODES]
  .sort((a, b) => a.name.localeCompare(b.name))
  .map((option) => (
    <option key={option.iso} value={option.iso}>
      {option.name} (+{option.dial})
    </option>
  ));

/**
 * Phone number field with a country-code dropdown in front of the number. It reads and writes
 * one string ("+91 98765 43210"), so it drops into any form field that took a TextInput.
 * Typing or pasting a number that starts with "+" picks the matching country.
 */
export function PhoneInput(props: PhoneInputProps) {
  const {
    value,
    defaultCountry = DEFAULT_PHONE_COUNTRY,
    disabled,
    readOnly,
    name = '',
    maxLength,
    ...rest
  } = props;
  const [countryIso, setCountryIso] = useState(() => parsePhone(value, defaultCountry).country.iso);
  const { country, local } = parsePhone(value, countryIso);

  const emit = (next: string) => {
    props.onChange?.({ target: { name, value: next } });
  };

  const handleNumberChange = (event: ChangeEvent<HTMLInputElement>) => {
    const next = formatPhone(country, event.target.value);
    setCountryIso(parsePhone(next, country.iso).country.iso);
    emit(next);
  };

  const handleCountryChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const picked = findCountry(event.target.value);
    setCountryIso(picked.iso);
    // Drop a half-typed "+code" the old country never matched; keep the number itself.
    const number = local.replace(/^\+\d*\s*/, '');
    if (number !== '') emit(formatPhone(picked, number));
  };

  const locked = disabled === true || readOnly === true;

  return (
    <TextInput
      {...rest}
      name={name}
      type="tel"
      inputMode="tel"
      value={local}
      onChange={handleNumberChange}
      disabled={disabled}
      readOnly={readOnly}
      // Room for the "+code " this field adds in front of what is typed.
      maxLength={
        maxLength === undefined ? undefined : Math.max(maxLength - country.dial.length - 2, 1)
      }
      prefix={
        <span className={cn(styles.countryCode, locked && styles.countryCodeLocked)}>
          <span className={styles.countryCodeText} aria-hidden="true">
            <span className={styles.countryCodeIso}>{country.iso}</span> +{country.dial}
            {!locked && <ChevronDown />}
          </span>
          <select
            className={styles.countryCodeSelect}
            aria-label="Country code"
            value={country.iso}
            onChange={handleCountryChange}
            disabled={locked}
          >
            {COUNTRY_OPTIONS}
          </select>
        </span>
      }
    />
  );
}
