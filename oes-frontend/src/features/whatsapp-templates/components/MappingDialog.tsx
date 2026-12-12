import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Select } from '@/components/inputs/Select';
import { Toggle } from '@/components/inputs/Toggle';
import { Modal } from '@/components/modals/Modal';
import { useUpdateWhatsappTemplate } from '@/hooks/use-messaging-queries';
import { useNotify } from '@/hooks/use-notify';
import { type WhatsappEventType, type WhatsappTemplate } from '@/types/messaging';

import {
  APPROVAL_TEXT,
  hasProblems,
  mappingFailure,
  mappingFrom,
  mappingProblems,
  type MappingValues,
  toMapping,
  variableToken,
} from '../template-model';
import { ApprovalBadge } from './ApprovalBadge';

import styles from '../WhatsappTemplates.module.css';

/**
 * Links a provider template to an event, maps `{{1}}`, `{{2}}` … to the event's values and
 * switches it on or off. The approval status is shown, never sent: only the provider sets it.
 */
export function MappingDialog({
  template,
  eventTypes,
  onClose,
}: {
  template: WhatsappTemplate;
  eventTypes: readonly WhatsappEventType[];
  onClose: () => void;
}) {
  const notify = useNotify();
  const update = useUpdateWhatsappTemplate();
  const [values, setValues] = useState<MappingValues>(() => mappingFrom(template));
  const [submitted, setSubmitted] = useState(false);
  const [failure, setFailure] = useState<{ message: string; issues: string[] } | null>(null);
  const event = eventTypes.find((item) => item.code === values.eventType);
  const problems = mappingProblems(values, event);
  const approved = template.approvalStatus === 'APPROVED' && template.listedByProvider;
  const placeholderOptions = (event?.placeholders ?? []).map((placeholder) => ({
    value: placeholder.name,
    label: `${placeholder.name} — ${placeholder.description}`,
  }));

  const save = async () => {
    setSubmitted(true);
    setFailure(null);
    if (hasProblems(problems) || update.isPending) return;
    try {
      const saved = await update.mutateAsync({
        id: template.templateId,
        mapping: toMapping(values),
      });
      notify.success(
        saved.isActive
          ? `${saved.templateName} is active for ${saved.eventLabel ?? 'its event'}.`
          : `${saved.templateName} was saved and is not in use.`,
        { title: 'WhatsApp template saved' },
      );
      onClose();
    } catch (error: unknown) {
      setFailure(mappingFailure(error));
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      preventClose={update.isPending}
      title={`Use ${template.templateName}`}
      description={`${template.languageLabel} · ${String(template.variableCount)} ${template.variableCount === 1 ? 'variable' : 'variables'}`}
      footer={
        <>
          <Button variant="tertiary" disabled={update.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={update.isPending} onClick={() => void save()}>
            {update.isPending ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      <div className={styles.column}>
        <div className={styles.inline}>
          <span className={styles.muted}>Provider approval:</span>
          <ApprovalBadge status={template.approvalStatus} />
        </div>
        {!approved && (
          <Alert status="warning">
            {template.listedByProvider
              ? APPROVAL_TEXT[template.approvalStatus]
              : 'The provider no longer lists this template.'}{' '}
            You can prepare the mapping, but the template cannot be activated.
          </Alert>
        )}
        <pre className={styles.body}>{template.body}</pre>
        <Select
          label="Event type"
          options={eventTypes.map((item) => ({ value: item.code, label: item.label }))}
          value={values.eventType}
          placeholder="Not linked to an event"
          clearable
          error={submitted ? problems.eventType : undefined}
          onChange={(eventType) => {
            setValues((current) => ({
              ...current,
              eventType,
              variables: current.variables.map(() => null),
              isActive: eventType === null ? false : current.isActive,
            }));
          }}
        />
        {values.variables.map((name, index) => (
          <Select
            key={variableToken(index)}
            label={`Value for ${variableToken(index)}`}
            options={placeholderOptions}
            value={name}
            placeholder={event ? 'Choose a value' : 'Choose an event type first'}
            disabled={!event}
            clearable
            error={submitted ? problems.variables[index] : undefined}
            onChange={(next) => {
              setValues((current) => ({
                ...current,
                variables: current.variables.map((value, position) =>
                  position === index ? next : value,
                ),
              }));
            }}
          />
        ))}
        <Toggle
          label="Active"
          description={
            approved
              ? 'New WhatsApp messages of this event and language use this template. Another active template for the same event and language is switched off.'
              : 'Available once the provider approves the template.'
          }
          checked={values.isActive}
          disabled={!approved && !values.isActive}
          onChange={(changeEvent) => {
            setValues((current) => ({ ...current, isActive: changeEvent.target.checked }));
          }}
        />
        {failure && (
          <Alert status="error" title="Not saved">
            {failure.message}
            {failure.issues.length > 0 && (
              <ul className={styles.list}>
                {failure.issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            )}
          </Alert>
        )}
      </div>
    </Modal>
  );
}
