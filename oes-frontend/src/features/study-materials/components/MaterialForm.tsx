import { useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { UnsavedChangesDialog } from '@/components/forms/UnsavedChangesDialog';
import { Select } from '@/components/inputs/Select';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import { CREATABLE_TYPES, DEFAULT_VIDEO_PROVIDERS, TYPE_LABEL } from '@/constants/study-materials';
import { useAccess } from '@/hooks/use-access';
import { useForm } from '@/hooks/use-form';
import { useNotify } from '@/hooks/use-notify';
import { useUnsavedChangesWarning } from '@/hooks/use-unsaved-changes-warning';
import {
  type MaterialOptions,
  type MaterialType,
  type StudyMaterial,
} from '@/types/study-materials';

import {
  DESCRIPTION_MAX,
  EMPTY_VALUES,
  isStaleUpdate,
  type MaterialFormValues,
  saveFailure,
  serverProblems,
  TITLE_MAX,
  validateMaterialForm,
  valuesFromMaterial,
} from '../form-model';
import { STUDY_MATERIAL_PATHS } from '../paths';
import { FollowUpError, useSaveMaterial } from '../use-save-material';
import { AddTaxonomyDialog, type TaxonomyTarget } from './AddTaxonomyDialog';
import { ClassificationFields } from './ClassificationFields';
import { SourceFields } from './SourceFields';
import { VisibilityFields } from './VisibilityFields';

import styles from '../StudyMaterials.module.css';

/** The create and edit form: saves in the order the API needs and keeps server details on fields. */
export function MaterialForm({
  material,
  options,
  backTo,
  reloading,
  onReload,
}: {
  material: StudyMaterial | null;
  options: MaterialOptions;
  backTo: string;
  reloading: boolean;
  onReload: () => Promise<void>;
}) {
  const navigate = useNavigate();
  const notify = useNotify();
  const can = useAccess();
  const save = useSaveMaterial();
  const [saved, setSaved] = useState(false);
  const [stale, setStale] = useState(false);
  const [other, setOther] = useState<string[]>([]);
  const providers =
    options.videoProviders.length > 0 ? options.videoProviders : DEFAULT_VIDEO_PROVIDERS;
  const canManage = can({ allPermissions: ['study-materials:manage'] });
  const [taxonomy, setTaxonomy] = useState<TaxonomyTarget | null>(null);

  const form = useForm<MaterialFormValues>({
    initialValues: material ? valuesFromMaterial(material) : EMPTY_VALUES,
    validateForm: (values) =>
      validateMaterialForm(values, { limits: options.limits, providers, material }),
    onSubmit: async (values) => {
      setStale(false);
      setOther([]);
      try {
        const result = await save(values, material);
        setSaved(true);
        notify.success(
          `“${result.title}” is saved as ${result.status === 'DRAFT' ? 'a draft' : 'changes'}.`,
        );
        await navigate(STUDY_MATERIAL_PATHS.detail(result.id), { replace: true });
      } catch (error: unknown) {
        const reason = error instanceof FollowUpError ? error.reason : error;
        const problems = serverProblems(reason);
        for (const [field, message] of Object.entries(problems.fields)) {
          form.setFieldError(field, message);
        }
        setOther(problems.other);
        if (isStaleUpdate(reason)) setStale(true);
        if (error instanceof FollowUpError && !material) {
          // The draft exists; carry on from its edit page instead of creating it twice.
          setSaved(true);
          notify.warning(
            `“${error.material.title}” was saved as a draft, but its ${error.step} was not saved. Try again here.`,
          );
          await navigate(STUDY_MATERIAL_PATHS.edit(error.material.id), { replace: true });
        }
        throw reason;
      }
    },
  });
  const blocker = useUnsavedChangesWarning(form.isDirty && !form.isSubmitting && !saved);
  const type = form.getFieldProps('type');
  const lockedType = material?.hasSource === true;
  const submitFailure = form.submitError;
  const canReplaceFile = material === null || material.allowedActions.includes('REPLACE_FILE');
  const canSetVisibility = material === null || material.allowedActions.includes('SET_VISIBILITY');
  const downloadable = form.values.type !== 'ARTICLE' && form.values.type !== 'VIDEO_LINK';

  return (
    <div className={styles.page}>
      <PageHeader
        title={material ? `Edit ${material.title}` : 'New study material'}
        description="Fields marked * are required. A new material is saved as a draft; publish it when it is ready."
        breadcrumbs={
          <Link to={backTo}>{material ? 'Back to the material' : 'Back to the library'}</Link>
        }
      />
      <form
        noValidate
        aria-label={material ? 'Edit study material' : 'New study material'}
        aria-busy={form.isSubmitting}
        className={styles.form}
        onSubmit={(event) => void form.handleSubmit(event)}
      >
        <Card as="section" aria-label="Basic information" title="Basic information">
          <div className={styles.column}>
            <TextInput
              label="Title"
              required
              maxLength={TITLE_MAX}
              autoComplete="off"
              {...form.getInputProps('title')}
            />
            <Textarea
              label="Description"
              rows={3}
              maxLength={DESCRIPTION_MAX}
              {...form.getInputProps('description')}
            />
            <Select
              label="Type"
              required
              options={CREATABLE_TYPES.map((value) => ({ value, label: TYPE_LABEL[value] }))}
              placeholder="Choose the material type"
              disabled={lockedType}
              helperText={
                lockedType ? 'The type cannot change once the material has content.' : undefined
              }
              {...type}
              onChange={(value) => {
                type.onChange(value as MaterialType | null);
              }}
            />
          </div>
        </Card>
        <Card as="section" aria-label="Classification" title="Classification">
          <ClassificationFields
            form={form}
            options={options}
            canAddTaxonomy={canManage}
            onAddSection={() => {
              setTaxonomy({ kind: 'section' });
            }}
            onAddTopic={(sectionId, sectionName) => {
              setTaxonomy({ kind: 'topic', sectionId, sectionName });
            }}
          />
        </Card>
        <Card as="section" aria-label="Content" title="Content">
          <SourceFields
            form={form}
            material={material}
            limits={options.limits}
            providers={providers}
            canReplaceFile={canReplaceFile}
            disabled={form.isSubmitting}
          />
        </Card>
        <Card as="section" aria-label="Visibility and download" title="Visibility and download">
          <VisibilityFields
            form={form}
            options={options}
            canDownload={downloadable}
            disabled={form.isSubmitting || !canSetVisibility}
          />
        </Card>
        {stale && (
          <Alert
            status="warning"
            title="Someone else changed this material"
            action={
              <Button variant="link" loading={reloading} onClick={() => void onReload()}>
                Reload the latest version
              </Button>
            }
          >
            Your changes were not saved. Reloading discards what you typed here.
          </Alert>
        )}
        {submitFailure !== null && !stale && (
          <Alert status="error" title="Not saved">
            {saveFailure(
              submitFailure instanceof FollowUpError ? submitFailure.reason : submitFailure,
            )}{' '}
            Your input is still in the form.
            {other.length > 0 && (
              <ul className={styles.problems}>
                {other.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            )}
          </Alert>
        )}
        <div className={styles.actions}>
          <Button
            variant="tertiary"
            disabled={form.isSubmitting}
            onClick={() => void navigate(backTo)}
          >
            Cancel
          </Button>
          <Button type="submit" size="lg" loading={form.isSubmitting}>
            {material ? 'Save changes' : 'Save draft'}
          </Button>
        </div>
      </form>
      <AddTaxonomyDialog
        target={taxonomy}
        onClose={() => {
          setTaxonomy(null);
        }}
        onCreated={(created, kind) => {
          if (kind === 'section') {
            form.setFieldValue('sectionId', created.id);
            form.setFieldValue('topicId', null);
          } else form.setFieldValue('topicId', created.id);
        }}
      />
      <UnsavedChangesDialog blocker={blocker} />
    </div>
  );
}
