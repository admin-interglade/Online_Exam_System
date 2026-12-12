import { normalizeApiError } from '@/services/api/api-error';
import { type ConfigurationSetting, type SettingValue } from '@/types/configuration';
import { formatDisplayDate, parseIsoDate } from '@/utils/date';

/**
 * Draft values while an admin edits a section. Numbers are kept as typed text so a half-typed
 * value is never silently turned into a number; `null` means "back to the default".
 */
export type DraftValue = string | boolean | null;

export function draftOf(setting: ConfigurationSetting): DraftValue {
  return setting.dataType === 'BOOLEAN' ? setting.value === true : String(setting.value);
}

/** The value a draft would save, or an error message. Usability check; the backend decides. */
export function parseDraft(
  setting: ConfigurationSetting,
  draft: DraftValue,
): { ok: true; value: SettingValue | null } | { ok: false; error: string } {
  if (draft === null) return { ok: true, value: null };
  switch (setting.dataType) {
    case 'BOOLEAN':
      return { ok: true, value: draft === true };
    case 'NUMBER': {
      const text = String(draft).trim();
      if (!/^-?\d+$/.test(text)) return { ok: false, error: 'Enter a whole number.' };
      const number = Number(text);
      if (
        (setting.min !== null && number < setting.min) ||
        (setting.max !== null && number > setting.max)
      ) {
        return {
          ok: false,
          error: `Enter a value from ${String(setting.min ?? '')} to ${String(setting.max ?? '')}${setting.unit ? ` ${setting.unit}` : ''}.`,
        };
      }
      return { ok: true, value: number };
    }
    case 'DATE': {
      const text = String(draft).trim();
      return text === '' || parseIsoDate(text)
        ? { ok: true, value: text }
        : { ok: false, error: 'Enter a valid date, or clear it.' };
    }
    case 'ENUM':
      return setting.options?.some((option) => option.value === draft)
        ? { ok: true, value: String(draft) }
        : { ok: false, error: 'Choose one of the options.' };
    default: {
      const text = String(draft).trim();
      if (setting.maxLength !== null && text.length > setting.maxLength) {
        return { ok: false, error: `Use at most ${String(setting.maxLength)} characters.` };
      }
      if (/[<>]/.test(text)) return { ok: false, error: 'Use plain text without < or >.' };
      return { ok: true, value: text };
    }
  }
}

/** True when the draft would change what is saved. */
export function isModified(setting: ConfigurationSetting, draft: DraftValue | undefined): boolean {
  if (draft === undefined) return false;
  if (draft === null) return !setting.isDefault;
  const parsed = parseDraft(setting, draft);
  return !parsed.ok || parsed.value !== setting.value;
}

export function formatValue(
  setting: Pick<ConfigurationSetting, 'dataType' | 'unit' | 'options'>,
  value: SettingValue | null,
): string {
  if (value === null) return 'Default';
  if (setting.dataType === 'BOOLEAN') return value === true ? 'On' : 'Off';
  if (setting.dataType === 'ENUM')
    return setting.options?.find((option) => option.value === value)?.label ?? String(value);
  if (setting.dataType === 'TEXT') return value === '' ? '(empty)' : String(value);
  if (setting.dataType === 'DATE') {
    return value === '' ? 'Not set' : formatDisplayDate(String(value)) || String(value);
  }
  return `${String(value)}${setting.unit ? ` ${setting.unit}` : ''}`;
}

/** Backend field errors (`settings.<key>`) by setting key. */
export function serverErrors(error: unknown): Record<string, string> {
  const apiError = normalizeApiError(error);
  const errors: Record<string, string> = {};
  for (const { field, issue } of apiError.fieldErrors) {
    if (field.startsWith('settings.')) errors[field.slice('settings.'.length)] = issue;
  }
  return errors;
}

export function saveFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  if (apiError.kind === 'validation')
    return 'Nothing was saved. Correct the highlighted settings and try again.';
  if (apiError.kind === 'forbidden') return 'You do not have permission to change settings.';
  return `Nothing was saved. ${apiError.userMessage}`;
}
