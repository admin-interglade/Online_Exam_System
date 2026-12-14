import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { Save } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { UnsavedChangesDialog } from '@/components/forms/UnsavedChangesDialog';
import { useAccess } from '@/hooks/use-access';
import {
  useCreateExamTemplate,
  useCreateExamTemplateVersion,
  usePublishExamTemplate,
  useReloadExamTemplate,
  useUpdateExamTemplate,
  useValidateExamTemplate,
} from '@/hooks/use-exam-template-queries';
import { useNotify } from '@/hooks/use-notify';
import { useUnsavedChangesWarning } from '@/hooks/use-unsaved-changes-warning';
import { type ExamTemplate, type ExamTemplateOptions } from '@/types/exam-templates';

import { EXAM_TEMPLATE_CONTRACT, EXAM_TEMPLATE_PATHS, NOT_AVAILABLE } from '../access';
import { describeFailure, type Failure } from '../failure-messages';
import {
  defaultSections,
  emptyTemplate,
  FALLBACK_LIMITS,
  type FieldErrors,
  levelDefault,
  sameValues,
  serverErrors,
  type TemplateValues,
  toConfiguration,
  validateTemplate,
  valuesFromTemplate,
} from '../template-model';
import {
  BasicInfoCard,
  DurationNavigationCard,
  MarkingCard,
  PassingCard,
  ProctoringPolicyCard,
  ResumePolicyCard,
  ScoringConfigCard,
} from './ConfigurationCards';
import { ErrorSummary } from './ErrorSummary';
import { PublicationCard } from './PublicationCard';
import { PublishDialog } from './PublishDialog';
import { SectionsEditor } from './SectionsEditor';
import { TemplateNotices } from './TemplateNotices';
import { ViolationRulesCard } from './ViolationRulesCard';

import styles from '../ExamTemplates.module.css';

export interface TemplateEditorProps {
  /** The version to show, as the backend returned it; null for a new template. */
  template: ExamTemplate | null;
  options: ExamTemplateOptions;
}

type Pending = 'save' | 'validate' | 'publish' | 'version' | null;

/**
 * Create, edit and publish one template version. The form is editable only when the backend
 * allows it (`allowedActions.edit`); status, version and validation always come from a response.
 */
export function TemplateEditor({ template, options }: TemplateEditorProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const notify = useNotify();
  const can = useAccess();
  // The backend refuses anyone else's changes to the rules (docs/proctoring-rules-api.md).
  const rulesEditable = can({ anyRole: ['PORTAL_ADMIN'] });
  const limits = { ...FALLBACK_LIMITS, ...options.limits };
  const create = useCreateExamTemplate();
  const update = useUpdateExamTemplate(template?.id ?? '');
  const validateDraft = useValidateExamTemplate(template?.id ?? '');
  const publishDraft = usePublishExamTemplate(template?.id ?? '');
  const newVersion = useCreateExamTemplateVersion();
  const reload = useReloadExamTemplate();

  const [baseline, setBaseline] = useState(() =>
    template ? valuesFromTemplate(template) : emptyTemplate(),
  );
  const [values, setValues] = useState(baseline);
  const [attempted, setAttempted] = useState(false);
  const [fromServer, setFromServer] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<Failure | null>(null);
  const [publishFailure, setPublishFailure] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [confirmingPublish, setConfirmingPublish] = useState(false);
  const [sectionsTouched, setSectionsTouched] = useState(template !== null);
  const [appliedDefault, setAppliedDefault] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [left, setLeft] = useState(false);
  // A ref, not state, so a second click in the same tick is rejected before re-render.
  const busy = useRef(false);
  const summaryRef = useRef<HTMLDivElement>(null);

  const isLatest = template === null || template.version === template.latestVersion;
  const editable =
    template === null
      ? EXAM_TEMPLATE_CONTRACT.create
      : template.allowedActions.edit && EXAM_TEMPLATE_CONTRACT.saveDraft && isLatest;
  const readOnly = !editable;
  const dirty = !sameValues(values, baseline);
  const errors: FieldErrors = {
    ...fromServer,
    ...(attempted ? validateTemplate(values, limits) : {}),
  };
  const blocker = useUnsavedChangesWarning(editable && dirty && pending === null && !left);
  const defaults = levelDefault(options, values.examLevelId);

  // The Publication card is the target of the list's Validate and Publish actions.
  useEffect(() => {
    const target = location.hash === '' ? null : document.getElementById(location.hash.slice(1));
    // jsdom does not implement scrollIntoView, so guard the call.
    if (typeof target?.scrollIntoView === 'function') target.scrollIntoView({ block: 'start' });
  }, [location.hash]);

  const change = (patch: Partial<TemplateValues>) => {
    setValues((current) => ({ ...current, ...patch }));
    // A backend message stays until the administrator edits that field.
    setFromServer((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([path]) => {
          if ('sections' in patch) return !path.startsWith('sections');
          return !Object.keys(patch).includes(path);
        }),
      ),
    );
  };

  /** Choosing the level starts an untouched new template from the level's default sections. */
  const changeLevel = (examLevelId: string | null) => {
    const entry = levelDefault(options, examLevelId);
    if (template === null && !sectionsTouched && entry) {
      change({ examLevelId, sections: defaultSections(entry) });
      setAppliedDefault(true);
    } else {
      change({ examLevelId });
      setAppliedDefault(false);
    }
  };

  const adopt = (saved: ExamTemplate) => {
    const next = valuesFromTemplate(saved);
    setBaseline(next);
    setValues(next);
    setAttempted(false);
    setFromServer({});
    setSectionsTouched(true);
    setAppliedDefault(false);
  };

  /** Runs one request at a time and turns a failure into on-screen messages. */
  const run = async (kind: Exclude<Pending, null>, work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setPending(kind);
    setFailure(null);
    setPublishFailure(null);
    try {
      await work();
    } catch (error: unknown) {
      const described = describeFailure(error, kind);
      const mapped = serverErrors(error, values.sections.length, values);
      setFromServer(mapped.fields);
      setFailure({ ...described, details: mapped.general });
      if (kind === 'publish') setPublishFailure(described.message);
      if (described.reload && template) {
        // The server state changed: read it again instead of trusting the form. The toast
        // survives the reload, which may replace this form with a newer version.
        setConflict(described.conflict);
        setConfirmingPublish(false);
        notify.warning(described.message, { title: described.title });
        await reload(template.id);
      }
      if (Object.keys(mapped.fields).length > 0) summaryRef.current?.focus();
    } finally {
      busy.current = false;
      setPending(null);
    }
  };

  const save = () => {
    const invalid = validateTemplate(values, limits);
    setAttempted(true);
    if (Object.keys(invalid).length > 0) {
      setFailure(null);
      window.setTimeout(() => summaryRef.current?.focus(), 0);
      return;
    }
    void run('save', async () => {
      const input = toConfiguration(values, { rules: rulesEditable });
      if (template === null) {
        const created = await create.mutateAsync(input);
        setLeft(true);
        notify.success(`Version ${String(created.version)} was saved as a draft.`, {
          title: 'Template created',
        });
        await navigate(EXAM_TEMPLATE_PATHS.detail(created.id), { replace: true });
        return;
      }
      const saved = await update.mutateAsync({ input, expectedUpdatedAt: template.updatedAt });
      adopt(saved);
      notify.success('The draft was saved. Validate it before publishing.', {
        title: 'Draft saved',
      });
    });
  };

  const validate = () => {
    if (!template) return;
    void run('validate', async () => {
      const validated = await validateDraft.mutateAsync(template.updatedAt);
      const result = validated.validation;
      if (result?.publishable) {
        notify.success('The question bank has enough approved questions.', {
          title: 'Validation passed',
        });
      } else {
        notify.warning('See the validation results for what is missing.', {
          title: 'Validation failed',
        });
      }
    });
  };

  const publish = () => {
    if (!template) return;
    void run('publish', async () => {
      const published = await publishDraft.mutateAsync(template.updatedAt);
      setConfirmingPublish(false);
      adopt(published);
      notify.success(
        `Version ${String(published.version)} is now ${published.status.toLowerCase()}.`,
        { title: 'Template published' },
      );
    });
  };

  const createVersion = () => {
    if (!template) return;
    void run('version', async () => {
      const draft = await newVersion.mutateAsync(template.id);
      notify.success(`Version ${String(draft.version)} was created as a draft.`, {
        title: 'New version created',
      });
      // The latest version is now the draft the backend returned; show it.
      await navigate(EXAM_TEMPLATE_PATHS.detail(draft.id), { replace: true });
    });
  };

  const loadLatest = () => {
    if (template) adopt(template);
    setConflict(false);
    setFailure(null);
  };

  const actions = template?.allowedActions;
  const blockedBy = (available: boolean, ...reasons: (string | false | null)[]) =>
    !available ? NOT_AVAILABLE : (reasons.find((reason) => typeof reason === 'string') ?? null);
  const validation = template?.validation ?? null;
  const title = template ? template.name : 'New exam template';

  return (
    <div className={styles.page}>
      <PageHeader
        title={title}
        description={
          readOnly
            ? undefined
            : 'Fields marked * are required. Saving keeps the template a draft; publishing is a separate step.'
        }
        breadcrumbs={<Link to={EXAM_TEMPLATE_PATHS.list}>Back to exam templates</Link>}
      />
      <TemplateNotices
        template={template}
        editable={editable}
        conflict={conflict}
        failure={failure}
        onLoadLatest={loadLatest}
      />
      <ErrorSummary errors={errors} summaryRef={summaryRef} />
      <form
        noValidate
        aria-label={template ? 'Exam template' : 'New exam template'}
        aria-busy={pending !== null}
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <BasicInfoCard
          values={values}
          errors={errors}
          readOnly={readOnly}
          onChange={change}
          options={options}
          limits={limits}
          saved={template ? { category: template.category, level: template.level } : null}
          onLevelChange={changeLevel}
        />
        {!readOnly && defaults && (
          <Alert
            status="info"
            title={`Level default: ${String(defaults.sectionCount)} sections of ${String(defaults.questionsPerSection)} questions (${String(defaults.sectionCount * defaults.questionsPerSection)} questions)`}
            action={
              appliedDefault ? undefined : (
                <Button
                  variant="link"
                  onClick={() => {
                    change({ sections: defaultSections(defaults) });
                    setSectionsTouched(true);
                    setAppliedDefault(true);
                  }}
                >
                  Replace the sections with this default
                </Button>
              )
            }
          >
            {appliedDefault
              ? 'The sections below start from this default. It is a starting point: change, add or remove sections as needed.'
              : 'Your sections were left as you entered them. Use the default only if you want to start over.'}
          </Alert>
        )}
        <SectionsEditor
          sections={values.sections}
          errors={errors}
          readOnly={readOnly}
          limits={limits}
          knownTopics={options.topics}
          onChange={(sections) => {
            change({ sections });
            setSectionsTouched(true);
          }}
        />
        <DurationNavigationCard
          values={values}
          errors={errors}
          readOnly={readOnly}
          onChange={change}
          options={options}
        />
        <ResumePolicyCard values={values} errors={errors} readOnly={readOnly} onChange={change} />
        <ViolationRulesCard
          values={values}
          errors={errors}
          readOnly={readOnly}
          onChange={change}
          rulesEditable={rulesEditable}
        />
        {values.proctorMode === 'SIMPLE' && (
          <ProctoringPolicyCard
            values={values}
            errors={errors}
            readOnly={readOnly}
            onChange={change}
          />
        )}
        <MarkingCard values={values} errors={errors} readOnly={readOnly} onChange={change} />
        <ScoringConfigCard values={values} errors={errors} readOnly={readOnly} onChange={change} />
        <PassingCard
          values={values}
          errors={errors}
          readOnly={readOnly}
          onChange={change}
          options={options}
        />
        {editable && (
          <div className={styles.actions}>
            <Button
              variant="tertiary"
              disabled={pending !== null}
              onClick={() => void navigate(EXAM_TEMPLATE_PATHS.list)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="lg"
              loading={pending === 'save'}
              disabled={
                conflict || (pending !== null && pending !== 'save') || (!!template && !dirty)
              }
              leadingIcon={<Save aria-hidden="true" />}
            >
              {pending === 'save' ? 'Saving…' : template ? 'Save draft' : 'Create draft'}
            </Button>
          </div>
        )}
      </form>
      <PublicationCard
        template={template}
        dirty={dirty}
        sectionCount={values.sections.length}
        validate={{
          visible: template === null || (isLatest && actions?.validate === true),
          blocked: blockedBy(
            EXAM_TEMPLATE_CONTRACT.validate,
            template === null && 'Save the draft first.',
            conflict && 'Load the latest version first.',
            dirty && 'Save your changes first: validation checks the saved draft.',
            pending !== null && pending !== 'validate' && 'Another action is in progress.',
          ),
          pending: pending === 'validate',
          run: validate,
        }}
        publish={{
          visible: template === null || (isLatest && actions?.publish === true),
          blocked: blockedBy(
            EXAM_TEMPLATE_CONTRACT.publish,
            template === null && 'Save the draft first.',
            conflict && 'Load the latest version first.',
            dirty && 'Save your changes and validate again before publishing.',
            validation === null && 'Validate the template before publishing.',
            validation?.publishable !== true &&
              'The last validation failed. Fix the problems and validate again.',
            pending !== null && pending !== 'publish' && 'Another action is in progress.',
          ),
          pending: pending === 'publish',
          run: () => {
            setPublishFailure(null);
            setConfirmingPublish(true);
          },
        }}
        createVersion={{
          visible: template !== null && isLatest && actions?.createVersion === true,
          blocked: blockedBy(
            EXAM_TEMPLATE_CONTRACT.createVersion,
            pending !== null && pending !== 'version' && 'Another action is in progress.',
          ),
          pending: pending === 'version',
          run: createVersion,
        }}
      />
      {template && (
        <PublishDialog
          open={confirmingPublish}
          template={template}
          publishing={pending === 'publish'}
          failure={publishFailure}
          onConfirm={publish}
          onClose={() => {
            setConfirmingPublish(false);
          }}
        />
      )}
      <UnsavedChangesDialog blocker={blocker} />
    </div>
  );
}
