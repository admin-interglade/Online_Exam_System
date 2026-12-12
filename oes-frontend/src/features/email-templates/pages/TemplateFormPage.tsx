import { useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Eye, Save } from 'lucide-react';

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
import {
  useCreateEmailTemplate,
  useEmailTemplate,
  useEmailTemplateOptions,
  useUpdateEmailTemplate,
} from '@/hooks/use-email-queries';
import { useForm } from '@/hooks/use-form';
import { useNotify } from '@/hooks/use-notify';
import { useUnsavedChangesWarning } from '@/hooks/use-unsaved-changes-warning';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type EmailTemplate,
  type EmailTemplateOptions,
  type PreviewRequest,
  type TemplateSaveStatus,
} from '@/types/email';

import { HtmlEditor } from '../components/HtmlEditor';
import { PlaceholderPanel } from '../components/PlaceholderPanel';
import { PreviewDialog } from '../components/PreviewDialog';
import { EMAIL_TEMPLATE_PATHS, listPathFrom } from '../paths';
import {
  type ContentField,
  EMPTY_TEMPLATE,
  FALLBACK_LIMITS,
  saveFailure,
  templateServerErrors,
  templateValidation,
  type TemplateValues,
  toContent,
  toInput,
  toUpdate,
  valuesFromTemplate,
  wrapSelection,
} from '../template-form-model';
import { QUEUED_EMAILS_TEXT, STATUS_LABEL } from '../template-labels';

import styles from '../EmailTemplates.module.css';

const STATUS_OPTIONS = [
  { value: 'DRAFT', label: 'Draft — still being written' },
  { value: 'INACTIVE', label: 'Inactive — finished, but not in use' },
];
const TARGET_LABEL: Readonly<Record<ContentField, string>> = {
  subject: 'subject',
  htmlBody: 'HTML body',
  textBody: 'plain-text body',
};

/** Create a template (`/new`) or edit one (`/:templateId/edit`). */
export function TemplateFormPage() {
  const { templateId } = useParams();
  const location = useLocation();
  const options = useEmailTemplateOptions();
  const template = useEmailTemplate(templateId ?? '');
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
        <PageHeader title={templateId ? 'Edit email template' : 'New email template'} />
        <ErrorState
          title={
            kind === 'notFound'
              ? 'Email template not found'
              : 'The template form could not be loaded'
          }
          message={
            kind === 'forbidden'
              ? 'You do not have permission to change email templates.'
              : undefined
          }
          onRetry={
            kind === 'notFound' || kind === 'forbidden' ? undefined : () => void failed.refetch()
          }
          retrying={failed.isFetching}
        />
        <Link to={backTo}>Back to email templates</Link>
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
  template: EmailTemplate | null;
  options: EmailTemplateOptions;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const returnState: unknown = location.state;
  const notify = useNotify();
  const create = useCreateEmailTemplate();
  const update = useUpdateEmailTemplate(template?.id ?? '');
  const [saved, setSaved] = useState(false);
  const [target, setTarget] = useState<ContentField>('htmlBody');
  const [preview, setPreview] = useState<PreviewRequest | null>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const htmlRef = useRef<HTMLTextAreaElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const limits = { ...FALLBACK_LIMITS, ...options.limits };

  const form = useForm<TemplateValues>({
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
        await navigate(EMAIL_TEMPLATE_PATHS.detail(result.id), {
          state: returnState,
          replace: !template,
        });
      } catch (error: unknown) {
        for (const [field, message] of Object.entries(templateServerErrors(error))) {
          form.setFieldError(field as keyof TemplateValues, message);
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
  const backTo = template ? EMAIL_TEMPLATE_PATHS.detail(template.id) : listPathFrom(returnState);
  const newVersion = template !== null && template.latestVersionStatus !== 'DRAFT';

  /** Puts the caret back after React has written the new value. */
  const placeCaret = (field: ContentField, caret: number) => {
    window.setTimeout(() => {
      const element = { subject: subjectRef, htmlBody: htmlRef, textBody: textRef }[field].current;
      element?.focus();
      element?.setSelectionRange(caret, caret);
    }, 0);
  };
  const insert = (token: string) => {
    const element = { subject: subjectRef, htmlBody: htmlRef, textBody: textRef }[target].current;
    const value = form.values[target];
    const next = wrapSelection(
      value,
      element?.selectionStart ?? value.length,
      element?.selectionEnd ?? value.length,
      token,
    );
    form.setFieldValue(target, next.value);
    placeCaret(target, next.caret);
  };
  const openPreview = () => {
    if (!form.values.eventType) {
      form.setFieldError('eventType', 'Choose the event type before previewing.');
      return;
    }
    setPreview({
      kind: 'content',
      templateId: template?.id ?? null,
      eventType: form.values.eventType,
      content: toContent(form.values),
    });
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title={template ? `Edit ${template.templateName}` : 'New email template'}
        description="Fields marked * are required. A saved template is not used for emails until you activate it."
        breadcrumbs={
          <Link to={backTo} state={returnState}>
            {template ? 'Back to the template' : 'Back to email templates'}
          </Link>
        }
      />
      {newVersion && (
        <Alert status="info" title={`Saving creates version ${String(template.version + 1)}`}>
          Version {String(template.version)} is{' '}
          {STATUS_LABEL[template.latestVersionStatus].toLowerCase()} and stays exactly as it is
          {template.activeVersion !== null
            ? `; version ${String(template.activeVersion)} keeps being used for new emails until you activate another one`
            : ''}
          . {QUEUED_EMAILS_TEXT}
        </Alert>
      )}
      <form
        noValidate
        aria-label={template ? 'Edit email template' : 'New email template'}
        aria-busy={form.isSubmitting}
        className={styles.form}
        onSubmit={(submitEvent) => void form.handleSubmit(submitEvent)}
      >
        <Card>
          <div className={styles.fields}>
            <TextInput
              label="Template name"
              required
              maxLength={limits.templateName}
              autoComplete="off"
              className={styles.full}
              {...form.getInputProps('templateName')}
            />
            <Select
              label="Event type"
              required
              disabled={template !== null}
              options={options.eventTypes.map((item) => ({ value: item.code, label: item.label }))}
              placeholder="Choose an event type"
              helperText={
                template
                  ? 'Fixed once the template exists.'
                  : (event?.description ?? 'The event that sends this email.')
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
          </div>
        </Card>
        <div className={styles.editor}>
          <Card as="section" aria-label="Content" title="Content">
            <div className={styles.column}>
              <TextInput
                label="Subject"
                required
                maxLength={limits.subject}
                autoComplete="off"
                ref={subjectRef}
                onFocus={() => {
                  setTarget('subject');
                }}
                {...form.getInputProps('subject')}
              />
              <HtmlEditor
                required
                maxLength={limits.htmlBody}
                showCounter={false}
                helperText="HTML source. Scripts, forms and embedded content are rejected by the server. Use Preview to see it rendered."
                textareaRef={htmlRef}
                onFocus={() => {
                  setTarget('htmlBody');
                }}
                onFormat={(value, caret) => {
                  form.setFieldValue('htmlBody', value);
                  placeCaret('htmlBody', caret);
                }}
                {...form.getInputProps('htmlBody')}
              />
              <Textarea
                label="Plain-text body"
                required
                rows={10}
                maxLength={limits.textBody}
                showCounter={false}
                helperText="Shown by mail clients that do not display HTML."
                ref={textRef}
                onFocus={() => {
                  setTarget('textBody');
                }}
                {...form.getInputProps('textBody')}
              />
              <RadioGroup
                legend="Save as"
                required
                options={STATUS_OPTIONS}
                helperText="Saving never activates a template. Activation is a separate step that runs the server's placeholder check."
                name={status.name}
                value={status.value}
                error={status.error}
                onBlur={status.onBlur}
                onChange={(value) => {
                  status.onChange(value as TemplateSaveStatus);
                }}
              />
            </div>
          </Card>
          <PlaceholderPanel
            eventLabel={eventLabel}
            placeholders={placeholders}
            targetLabel={TARGET_LABEL[target]}
            onInsert={insert}
          />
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
            variant="secondary"
            disabled={form.isSubmitting}
            leadingIcon={<Eye aria-hidden="true" />}
            onClick={openPreview}
          >
            Preview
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
      <PreviewDialog
        request={preview}
        name={form.values.templateName.trim() || 'new template'}
        onClose={() => {
          setPreview(null);
        }}
      />
      <UnsavedChangesDialog blocker={blocker} />
    </div>
  );
}
