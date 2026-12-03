import { type ReactNode, useState } from 'react';
import { RotateCcw, Save } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { useUpdateSettings } from '@/hooks/use-configuration-queries';
import { type ConfigurationSetting, type SettingChange } from '@/types/configuration';

import {
  type DraftValue,
  formatValue,
  isModified,
  parseDraft,
  saveFailure,
  serverErrors,
} from '../setting-model';
import { SettingControl } from './SettingControl';

import styles from '../SystemSettings.module.css';

export interface SettingsSectionProps {
  title: string;
  description?: string;
  settings: ConfigurationSetting[];
  /** Label of the save button, e.g. "Save message". */
  saveLabel?: string;
  /** Extra content under the settings (e.g. a banner preview), given the current drafts. */
  extra?: (drafts: Readonly<Record<string, DraftValue>>) => ReactNode;
}

/**
 * One group of settings saved together. Changes stay local (highlighted) until saved; invalid
 * values block the save; sensitive changes are confirmed; the group is saved in one request (all
 * or nothing) and the screen then shows the values the backend returned.
 */
export function SettingsSection({
  title,
  description,
  settings,
  saveLabel = 'Save changes',
  extra,
}: SettingsSectionProps) {
  const update = useUpdateSettings();
  const [drafts, setDrafts] = useState<Record<string, DraftValue>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<SettingChange[] | null>(null);

  const modified = settings.filter((setting) => isModified(setting, drafts[setting.key]));
  const busy = update.isPending;

  const submit = async (changes: SettingChange[], acknowledgeSensitive: boolean) => {
    setFailure(null);
    try {
      const result = await update.mutateAsync({ settings: changes, acknowledgeSensitive });
      setDrafts({});
      setErrors({});
      setSaved(
        result.updatedCount === 0
          ? 'Nothing changed: these values were already saved.'
          : `Saved ${String(result.updatedCount)} ${result.updatedCount === 1 ? 'setting' : 'settings'}. The values below are the saved ones.`,
      );
    } catch (error: unknown) {
      // Keep the drafts so the admin can correct and retry.
      setErrors(serverErrors(error));
      setFailure(saveFailure(error));
    }
  };

  const save = () => {
    setSaved(null);
    const nextErrors: Record<string, string> = {};
    const changes: SettingChange[] = [];
    for (const setting of modified) {
      const parsed = parseDraft(setting, drafts[setting.key] ?? null);
      if (parsed.ok) changes.push({ key: setting.key, value: parsed.value });
      else nextErrors[setting.key] = parsed.error;
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0 || changes.length === 0) return;
    const sensitive = changes.some(
      (change) => settings.find((setting) => setting.key === change.key)?.sensitive,
    );
    if (sensitive) setConfirming(changes);
    else void submit(changes, false);
  };

  const describe = (change: SettingChange) => {
    const setting = settings.find((item) => item.key === change.key);
    if (!setting) return change.key;
    return `${setting.label}: ${formatValue(setting, setting.value)} → ${formatValue(setting, change.value ?? setting.defaultValue)}${change.value === null ? ' (default)' : ''}`;
  };

  return (
    <Card as="section" aria-label={title} title={title} description={description}>
      <div className={styles.page}>
        <ul className={styles.settings}>
          {settings.map((setting) => (
            <SettingControl
              key={setting.key}
              setting={setting}
              draft={drafts[setting.key]}
              error={errors[setting.key]}
              disabled={busy}
              onChange={(draft) => {
                setSaved(null);
                setErrors(({ [setting.key]: _removed, ...rest }) => rest);
                setDrafts((previous) => {
                  const { [setting.key]: _previous, ...rest } = previous;
                  return draft === undefined ? rest : { ...rest, [setting.key]: draft };
                });
              }}
            />
          ))}
        </ul>
        {extra?.(drafts)}
        {failure && (
          <Alert status="error" title="Not saved">
            {failure}
          </Alert>
        )}
        {saved && <Alert status="success">{saved}</Alert>}
        {settings.some((setting) => setting.editable) && (
          <div className={styles.actions}>
            <span className={styles.muted} role="status">
              {modified.length > 0
                ? `${String(modified.length)} unsaved ${modified.length === 1 ? 'change' : 'changes'}`
                : ''}
            </span>
            <Button
              variant="tertiary"
              leadingIcon={<RotateCcw aria-hidden="true" />}
              disabled={busy || modified.length === 0}
              onClick={() => {
                setDrafts({});
                setErrors({});
                setFailure(null);
              }}
            >
              Reset changes
            </Button>
            <Button
              leadingIcon={<Save aria-hidden="true" />}
              loading={busy}
              disabled={modified.length === 0}
              onClick={save}
            >
              {saveLabel}
            </Button>
          </div>
        )}
      </div>
      <ConfirmDialog
        open={confirming !== null}
        title={`Apply changes to ${title}?`}
        description={
          <>
            <p>These settings affect students and staff as soon as they are saved:</p>
            <ul className={styles.changes}>
              {(confirming ?? []).map((change) => (
                <li key={change.key}>{describe(change)}</li>
              ))}
            </ul>
          </>
        }
        confirmLabel="Apply changes"
        onCancel={() => {
          setConfirming(null);
        }}
        onConfirm={async () => {
          const changes = confirming;
          setConfirming(null);
          if (changes) await submit(changes, true);
        }}
      />
    </Card>
  );
}
