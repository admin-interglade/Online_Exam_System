import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { DatePicker } from '@/components/inputs/DatePicker';
import { Select } from '@/components/inputs/Select';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import { Toggle } from '@/components/inputs/Toggle';
import { type ConfigurationSetting } from '@/types/configuration';
import { cn } from '@/utils/class-names';

import { draftOf, type DraftValue, formatValue, isModified } from '../setting-model';

import styles from '../SystemSettings.module.css';

export interface SettingControlProps {
  setting: ConfigurationSetting;
  draft: DraftValue | undefined;
  error: string | undefined;
  disabled: boolean;
  onChange: (draft: DraftValue | undefined) => void;
}

function formatWhen(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

/** One setting: its description, metadata, and the control its data type calls for. */
export function SettingControl({ setting, draft, error, disabled, onChange }: SettingControlProps) {
  const modified = isModified(setting, draft);
  const shown: DraftValue =
    draft === undefined
      ? draftOf(setting)
      : draft === null
        ? draftOf({ ...setting, value: setting.defaultValue })
        : draft;
  const locked = !setting.editable || disabled;
  const range =
    setting.min !== null || setting.max !== null
      ? `Allowed ${String(setting.min ?? '…')}–${String(setting.max ?? '…')}${setting.unit ? ` ${setting.unit}` : ''}.`
      : '';
  const helper = [
    range,
    `Default: ${formatValue(setting, setting.defaultValue)}.`,
    setting.lockedReason ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  let control;
  switch (setting.dataType) {
    case 'BOOLEAN':
      control = (
        <Toggle
          label={setting.label}
          description={helper}
          checked={shown === true}
          disabled={locked}
          onChange={(event) => {
            onChange(event.target.checked);
          }}
        />
      );
      break;
    case 'ENUM':
      control = (
        <Select
          label={setting.label}
          hideLabel
          options={setting.options ?? []}
          value={typeof shown === 'string' ? shown : null}
          disabled={locked}
          helperText={helper}
          error={error}
          onChange={(next) => {
            onChange(next ?? draftOf(setting));
          }}
        />
      );
      break;
    case 'DATE':
      control = (
        <DatePicker
          label={setting.label}
          hideLabel
          value={typeof shown === 'string' && shown !== '' ? shown : null}
          disabled={locked}
          helperText={helper}
          error={error}
          onChange={(next) => {
            onChange(next ?? '');
          }}
        />
      );
      break;
    case 'TEXT':
      control = (
        <Textarea
          label={setting.label}
          hideLabel
          rows={3}
          maxLength={setting.maxLength ?? undefined}
          value={typeof shown === 'string' ? shown : ''}
          disabled={locked}
          helperText={helper}
          error={error}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      );
      break;
    default:
      control = (
        <TextInput
          label={setting.label}
          hideLabel
          type="number"
          inputMode="numeric"
          min={setting.min ?? undefined}
          max={setting.max ?? undefined}
          step={1}
          suffix={setting.unit ?? undefined}
          value={typeof shown === 'string' ? shown : ''}
          disabled={locked}
          helperText={helper}
          error={error}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      );
  }

  return (
    <li className={cn(styles.setting, modified && styles.modified, error && styles.invalid)}>
      <div className={styles.meta}>
        <span className={styles.inline}>
          <span className={styles.name}>{setting.label}</span>
          {modified && <Badge tone="primary">Unsaved change</Badge>}
          {setting.sensitive && <Badge tone="warning">Needs confirmation</Badge>}
          {!setting.editable && <Badge tone="neutral">Fixed</Badge>}
          {!setting.inEffect && <Badge tone="info">Not in use yet</Badge>}
        </span>
        <span className={styles.muted}>{setting.description}</span>
        <span className={styles.muted}>
          Saved: {formatValue(setting, setting.value)}
          {setting.isDefault ? ' (default)' : ''}
          {setting.updatedAt
            ? ` · changed ${formatWhen(setting.updatedAt)}${setting.updatedBy?.name ? ` by ${setting.updatedBy.name}` : ''}`
            : ''}
        </span>
        {setting.effectNote && <span className={styles.muted}>{setting.effectNote}</span>}
        {setting.dataType === 'BOOLEAN' && error && (
          <span className={styles.muted} role="alert">
            {error}
          </span>
        )}
      </div>
      <div className={styles.meta}>
        {control}
        {setting.editable && !setting.isDefault && draft !== null && (
          <Button
            variant="link"
            size="sm"
            disabled={disabled}
            onClick={() => {
              onChange(null);
            }}
          >
            Use the default ({formatValue(setting, setting.defaultValue)})
          </Button>
        )}
      </div>
    </li>
  );
}
