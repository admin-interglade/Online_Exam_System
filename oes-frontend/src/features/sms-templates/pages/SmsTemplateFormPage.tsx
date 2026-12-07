import { useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Save } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { UnsavedChangesDialog } from '@/components/forms/UnsavedChangesDialog';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { Select } from '@/components/inputs/Select';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useForm } from '@/hooks/use-form';
import {
  useCreateSmsTemplate,
  useSmsTemplate,
  useSmsTemplateOptions,
  useUpdateSmsTemplate,
} from '@/hooks/use-messaging-queries';
import { useNotify } from '@/hooks/use-notify';
import { useUnsavedChangesWarning } from '@/hooks/use-unsaved-changes-warning';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type SmsPreviewRequest,
  type SmsSaveStatus,
  type SmsTemplate,
  type SmsTemplateOptions,
} from '@/types/messaging';

import { LivePreview } from '../components/LivePreview';
import { PlaceholderPanel } from '../components/PlaceholderPanel';
import { listPathFrom, SMS_TEMPLATE_PATHS } from '../paths';
import {
  EMPTY_TEMPLATE,
  FALLBACK_LIMITS,
  insertAt,
  isCheckable,
  saveFailure,
  type SmsTemplateValues,
  templateServerErrors,
  templateValidation,
  toContent,
  toInput,
  toUpdate,
  valuesFromTemplate,
} from '../template-form-model';
import { QUEUED_MESSAGES_TEXT, STATUS_LABEL } from '../template-labels';

import styles from '../SmsTemplates.module.css';

const STATUS_OPTIONS = [
  { value: 'DRAFT', label: 'Draft — still being written' },
  { value: 'INACTIVE', label: 'Inactive — finished, but not in use' },
];

/** Create a template (`/new`) or edit one (`/:templateId/edit`). */
export function SmsTemplateFormPage() {
  const { templateId } = useParams();
  const location = useLocation();
  const options = useSmsTemplateOptions();
  const template = useSmsTemplate(templateId ?? '');
  const backTo = listPathFrom(location.state);

  if (options.isPending || (templateId !== undefined && template.isPending)) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  const failed = options.isError
    ? options
    : templateId !== undefined && template.isError
      ? template
      : null;
  if (failed) {
    const kind = normalizeApiError(failed.error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title={templateId ? 'Edit SMS template' : 'New SMS template'} />
        <ErrorState
          title={
            kind === 'notFound' ? 'SMS template not found' : 'The template form could not be loaded'
          }
          message={
            kind === 'forbidden' ? 'You do not have permission to change SMS templates.' : undefined
          }
          onRetry={
            kind === 'notFound' || kind === 'forbidden' ? undefined : () => void failed.refetch()
          }
          retrying={failed.isFetching}
        />
        <Link to={backTo}>Back to SMS templates</Link>
      </div>
    );
  }
  if (!options.data) return null;
  const editing = templateId !== undefined ? (template.data ?? null) : null;
  return <TemplateForm key={editing?.id ?? 'new'} template={editing} options={options.data} />;
}

function TemplateForm({
  template,
  options,
}: {
  template: SmsTemplate | null;
  options: SmsTemplateOptions;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const returnState: unknown = location.state;
  const notify = useNotify();
  const create = useCreateSmsTemplate();
  const update = useUpdateSmsTemplate(template?.id ?? '');
  const [saved, setSaved] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const limits = { ...FALLBACK_LIMITS, ...options.limits };

  const form = useForm<SmsTemplateValues>({
    initialValues: template ? valuesFromTemplate(template) : EMPTY_TEMPLATE,
    validate: templateValidation(limits),
    onSubmit: async (values) => {
      try {
        const result = template
          ? await update.mutateAsync(toUpdate(values, template))
          : await create.mutateAsync(toInput(values));
        setSaved(true);
        notify.success(
          `Version ${String(result.version)} was saved as ${STATUS_LABEL[result.latestVersionStatus].toLowerCase()}. Activate it from the template page when it is ready.`,
          { title: template ? 'Template saved' : 'Template created' },
        );
        await navigate(SMS_TEMPLATE_PATHS.detail(result.id), {
          state: returnState,
          replace: !template,
        });
      } catch (error: unknown) {
        for (const [field, message] of Object.entries(templateServerErrors(error))) {
          form.setFieldError(field as keyof SmsTemplateValues, message);
        }
        throw error;
      }
    },
  });
  const blocker = useUnsavedChangesWarning(form.isDirty && !form.isSubmitting && !saved);
  const eventType = form.getFieldProps('eventType');
  const language = form.getFieldProps('language');
  const status = form.getFieldProps('status');
  const event = options.eventTypes.find((item) => item.code === form.values.eventType);
  const placeholders = template?.placeholders ?? event?.placeholders ?? [];
  const eventLabel = template?.eventLabel ?? event?.label ?? null;
  const backTo = template ? SMS_TEMPLATE_PATHS.detail(template.id) : listPathFrom(returnState);
  const newVersion = template !== null && template.latestVersionStatus !== 'DRAFT';

  // The backend checks the content a moment after typing stops, never per keystroke.
  const checked = useDebouncedValue(form.values, 500);
  const templateKey = template?.id ?? null;
  const request = useMemo<SmsPreviewRequest | null>(
    () =>
      isCheckable(checked) && checked.eventType
        ? {
            kind: 'content',
            templateId: templateKey,
            eventType: checked.eventType,
            content: toContent(checked),
          }
        : null,
    [checked, templateKey],
  );

  const insert = (token: string) => {
    const element = textRef.current;
    const value = form.values.templateText;
    const next = insertAt(
      value,
      element?.selectionStart ?? value.length,
      element?.selectionEnd ?? value.length,
      token,
    );
    form.setFieldValue('templateText', next.value);
    window.setTimeout(() => {
      element?.focus();
      element?.setSelectionRange(next.caret, next.caret);
    }, 0);
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title={template ? `Edit ${template.templateName}` : 'New SMS template'}
        description="Fields marked * are required. A saved template is not used for messages until you activate it."
        breadcrumbs={
          <Link to={backTo} state={returnState}>
            {template ? 'Back to the template' : 'Back to SMS templates'}
          </Link>
        }
      />
      {newVersion && (
        <Alert status="info" title={`Saving creates version ${String(template.version + 1)}`}>
          Version {String(template.version)} is{' '}
          {STATUS_LABEL[template.latestVersionStatus].toLowerCase()} and stays exactly as it is
          {template.activeVersion !== null
            ? `; version ${String(template.activeVersion)} keeps being used for new messages until you activate another one`
            : ''}
          . {QUEUED_MESSAGES_TEXT}
        </Alert>
      )}
      <form
        noValidate
        aria-label={template ? 'Edit SMS template' : 'New SMS template'}
        aria-busy={form.isSubmitting}
        className={styles.form}
        onSubmit={(submitEvent) => void form.handleSubmit(submitEvent)}
      >
        <Card>
          <div className={styles.fields}>
            <Select
              label="Event type"
              required
              disabled={template !== null}
              options={options.eventTypes.map((item) => ({ value: item.code, label: item.label }))}
              placeholder="Choose an event type"
              helperText={
                template
                  ? 'Fixed once the template exists.'
                  : (event?.description ?? 'The event that sends this message.')
              }
              name={eventType.name}
              value={eventType.value}
              error={eventType.error}
              onBlur={eventType.onBlur}
              onChange={eventType.onChange}
            />
            <Select
              label="Language"
              required
              disabled={template !== null}
              options={options.languages.map((item) => ({ value: item.code, label: item.label }))}
              placeholder="Choose a language"
              helperText={
                template
                  ? 'Fixed once the template exists.'
                  : 'One template per event type and language.'
              }
              name={language.name}
              value={language.value}
              error={language.error}
              onBlur={language.onBlur}
              onChange={language.onChange}
            />
            <TextInput
              label="Template name"
              maxLength={limits.templateName}
              autoComplete="off"
              helperText="Optional. The event type's name is used when this is empty."
              className={styles.full}
              {...form.getInputProps('templateName')}
            />
          </div>
        </Card>
        <div className={styles.editor}>
          <Card as="section" aria-label="Content" title="Content">
            <div className={styles.column}>
              <Textarea
                label="Template text"
                required
                rows={6}
                maxLength={limits.templateText}
                helperText="Write placeholders as {{name}}. The length that counts is that of the rendered message, shown in the check."
                ref={textRef}
                {...form.getInputProps('templateText')}
              />
              <TextInput
                label="DLT template ID"
                maxLength={limits.dltTemplateId}
                autoComplete="off"
                helperText={
                  options.dltRequired
                    ? 'The ID the operator registered for this text. Needed before activation; a draft can be saved without it.'
                    : 'The ID the operator registered for this text, if any.'
                }
                {...form.getInputProps('dltTemplateId')}
              />
              <Textarea
                label="DLT-approved text"
                rows={4}
                maxLength={limits.dltApprovedText}
                helperText="Optional. Paste the text exactly as the operator approved it, with {#var#} where variables go. The server compares it with the template text."
                {...form.getInputProps('dltApprovedText')}
              />
              <RadioGroup
                legend="Save as"
                required
                options={STATUS_OPTIONS}
                helperText="Saving never activates a template. Activation is a separate step that runs the server's placeholder and DLT check."
                name={status.name}
                value={status.value}
                error={status.error}
                onBlur={status.onBlur}
                onChange={(value) => {
                  status.onChange(value as SmsSaveStatus);
                }}
              />
            </div>
          </Card>
          <div className={styles.sticky}>
            <LivePreview request={request} subject="The text in the editor" />
            <PlaceholderPanel
              eventLabel={eventLabel}
              placeholders={placeholders}
              onInsert={insert}
            />
          </div>
        </div>
        {form.submitError !== null && (
          <Alert status="error" title={template ? 'Changes not saved' : 'Template not created'}>
            {saveFailure(form.submitError)} Your input is still in the form.
          </Alert>
        )}
        <div className={styles.actions}>
          <Button
            variant="tertiary"
            disabled={form.isSubmitting}
            onClick={() => void navigate(backTo, { state: returnState })}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            size="lg"
            loading={form.isSubmitting}
            disabled={template !== null && !form.isDirty}
            leadingIcon={<Save aria-hidden="true" />}
          >
            {form.isSubmitting ? 'Saving…' : template ? 'Save changes' : 'Create template'}
          </Button>
        </div>
      </form>
      <UnsavedChangesDialog blocker={blocker} />
    </div>
  );
}
