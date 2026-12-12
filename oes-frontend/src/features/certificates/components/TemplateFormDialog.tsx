import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Checkbox } from '@/components/inputs/Checkbox';
import { Modal } from '@/components/modals/Modal';
import { useSaveTemplate } from '@/hooks/use-certificates';
import { useNotify } from '@/hooks/use-notify';
import { type CertificateTemplate, type TemplateInput } from '@/types/certificates';

import {
  type ActionFailure,
  DEFAULT_CONFIGURATION,
  describeFailure,
  type TemplateFormErrors,
  templatePayload,
  validateTemplate,
} from '../certificate-model';
import { TemplateFields } from './TemplateFields';

const NEW_TEMPLATE: TemplateInput = {
  name: '',
  certificateType: 'PARTICIPATION',
  level: 'LEVEL_1',
  configuration: DEFAULT_CONFIGURATION,
};

/**
 * Creates a template, or edits the latest version of one. A version that already issued
 * certificates is never overwritten: the server saves the change as the next version, and the
 * dialog says so before and after saving.
 */
export function TemplateFormDialog({
  template,
  onStale,
  onClose,
}: {
  /** null: a new template. */
  template: CertificateTemplate | null;
  onStale: () => void;
  onClose: () => void;
}) {
  const save = useSaveTemplate();
  const notify = useNotify();
  const [values, setValues] = useState<TemplateInput>(
    template
      ? {
          name: template.name,
          certificateType: template.certificateType,
          level: template.level,
          configuration: template.configuration,
        }
      : NEW_TEMPLATE,
  );
  const [activate, setActivate] = useState(true);
  const [errors, setErrors] = useState<TemplateFormErrors>({});
  const [failure, setFailure] = useState<ActionFailure | null>(null);
  const used = (template?.issuedCount ?? 0) > 0;

  const submit = () => {
    if (save.isPending) return;
    const problems = validateTemplate(values);
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    setFailure(null);
    save.mutate(
      {
        templateId: template?.templateId ?? null,
        templateVersion: template?.templateVersion ?? 1,
        status: activate ? 'ACTIVE' : 'INACTIVE',
        values: templatePayload(values),
      },
      {
        onSuccess: (result) => {
          notify.success(result.message || 'Template saved.', {
            title: result.versioned
              ? `Version ${String(result.template.templateVersion)} created`
              : 'Template saved',
          });
          onClose();
        },
        onError: (error) => {
          const described = describeFailure(error, 'save the template');
          setFailure(described);
          if (described.reload) onStale();
        },
      },
    );
  };

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      preventClose={save.isPending}
      title={
        template
          ? `Edit ${template.name} (version ${String(template.templateVersion)})`
          : 'New certificate template'
      }
      description={
        template
          ? undefined
          : 'Certificates of this type and level are generated with the active template.'
      }
      footer={
        <>
          <Button variant="secondary" disabled={save.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={submit}>
            {used ? 'Save as new version' : 'Save template'}
          </Button>
        </>
      }
    >
      {used && (
        <Alert status="info" title="This version is in use">
          {`${String(template?.issuedCount ?? 0)} certificate(s) were issued with version ${String(template?.templateVersion ?? 1)}. Your changes will be saved as a new version; those certificates keep the version they were issued with.`}
        </Alert>
      )}
      {failure && (
        <Alert status="error" title={failure.title}>
          {failure.message}
        </Alert>
      )}
      <TemplateFields
        values={values}
        errors={errors}
        lockTypeAndLevel={used}
        onChange={(next) => {
          setValues(next);
        }}
      />
      {!template && (
        <Checkbox
          label="Make this the active template for its type and level"
          description="The template that is active now for the same type and level is deactivated."
          checked={activate}
          onChange={(event) => {
            setActivate(event.target.checked);
          }}
        />
      )}
    </Modal>
  );
}
