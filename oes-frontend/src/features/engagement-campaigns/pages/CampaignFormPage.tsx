import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Save } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { UnsavedChangesDialog } from '@/components/forms/UnsavedChangesDialog';
import { Skeleton } from '@/components/loaders/Skeleton';
import {
  useCampaign,
  useCampaignOptions,
  useCreateCampaign,
  useUpdateCampaign,
} from '@/hooks/use-engagement';
import { useForm } from '@/hooks/use-form';
import { useNotify } from '@/hooks/use-notify';
import { useUnsavedChangesWarning } from '@/hooks/use-unsaved-changes-warning';
import { normalizeApiError } from '@/services/api/api-error';
import { type Campaign, type CampaignOptions } from '@/types/engagement';

import {
  campaignServerErrors,
  type CampaignValues,
  classifyFailure,
  emptyCampaign,
  FAILURE_TEXT,
  toInput,
  validateCampaign,
  valuesFromCampaign,
} from '../campaign-form-model';
import { CampaignBasicsSection } from '../components/CampaignBasicsSection';
import { CampaignLimitsSection } from '../components/CampaignLimitsSection';
import { CampaignMessageSection } from '../components/CampaignMessageSection';
import { CampaignTriggerSection } from '../components/CampaignTriggerSection';
import { CAMPAIGN_PATHS, listPathFrom } from '../paths';

import styles from '../EngagementCampaigns.module.css';

/** Create a campaign (`/new`) or change one (`/:campaignId/edit`). */
export function CampaignFormPage() {
  const { campaignId } = useParams();
  const location = useLocation();
  const options = useCampaignOptions();
  const detail = useCampaign(campaignId ?? '');
  const backTo = campaignId ? CAMPAIGN_PATHS.detail(campaignId) : listPathFrom(location.state);
  const heading = campaignId ? 'Edit campaign' : 'New campaign';

  if (options.isPending || (campaignId !== undefined && detail.isPending)) {
    return (
      <div className={styles.page} aria-busy="true" aria-label="Loading the campaign form">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  const failed = options.isError
    ? options
    : campaignId !== undefined && detail.isError
      ? detail
      : null;
  if (failed) {
    const kind = normalizeApiError(failed.error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title={heading} />
        <ErrorState
          title={
            kind === 'notFound' ? 'Campaign not found' : 'The campaign form could not be loaded'
          }
          message={
            kind === 'forbidden' ? 'You do not have permission to change campaigns.' : undefined
          }
          onRetry={
            kind === 'notFound' || kind === 'forbidden' ? undefined : () => void failed.refetch()
          }
          retrying={failed.isFetching}
        />
        <Link to={backTo}>Back</Link>
      </div>
    );
  }
  if (!options.data) return null;
  const editing = campaignId !== undefined ? (detail.data?.campaign ?? null) : null;
  return (
    <CampaignForm
      // A newer version (after "Reload") starts the form again from the server's values.
      key={editing ? `${editing.id}:${String(editing.version)}` : 'new'}
      campaign={editing}
      options={options.data}
      onReload={() => void detail.refetch()}
      reloading={detail.isFetching}
    />
  );
}

interface CampaignFormProps {
  campaign: Campaign | null;
  options: CampaignOptions;
  onReload: () => void;
  reloading: boolean;
}

function CampaignForm({ campaign, options, onReload, reloading }: CampaignFormProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const returnState: unknown = location.state;
  const notify = useNotify();
  const create = useCreateCampaign();
  const update = useUpdateCampaign(campaign?.id ?? '');
  const [saved, setSaved] = useState(false);
  const [otherIssues, setOtherIssues] = useState<string[]>([]);
  const { limits } = options;

  const form = useForm<CampaignValues>({
    initialValues: campaign ? valuesFromCampaign(campaign) : emptyCampaign(options),
    validateForm: (values) => validateCampaign(values, limits, options),
    onSubmit: async (values) => {
      setOtherIssues([]);
      try {
        const input = toInput(values);
        const result = campaign
          ? await update.mutateAsync({ ...input, version: campaign.version })
          : await create.mutateAsync(input);
        setSaved(true);
        notify.success(`“${result.name}” was saved.`, { title: 'Campaign saved' });
        await navigate(CAMPAIGN_PATHS.detail(result.id), { state: returnState, replace: true });
      } catch (error: unknown) {
        // The server is the authority: what it rejects is shown on the matching field.
        const { fields, other } = campaignServerErrors(error);
        for (const [field, message] of Object.entries(fields)) {
          form.setFieldError(field, message);
        }
        setOtherIssues(other);
        throw error;
      }
    },
  });
  const blocker = useUnsavedChangesWarning(form.isDirty && !form.isSubmitting && !saved);
  const backTo = campaign ? CAMPAIGN_PATHS.detail(campaign.id) : listPathFrom(returnState);
  const failure = form.submitError === null ? null : classifyFailure(form.submitError);
  const section = { form, options };

  return (
    <div className={styles.page}>
      <PageHeader
        title={campaign ? `Edit ${campaign.name}` : 'New campaign'}
        description="Fields marked * are required. The server checks everything again when you save."
        breadcrumbs={
          <Link to={backTo} state={returnState}>
            {campaign ? 'Back to the campaign' : 'Back to campaigns'}
          </Link>
        }
      />
      <form
        noValidate
        aria-label={campaign ? 'Edit campaign' : 'New campaign'}
        aria-busy={form.isSubmitting}
        className={styles.form}
        onSubmit={(event) => void form.handleSubmit(event)}
      >
        <CampaignBasicsSection {...section} />
        <CampaignTriggerSection {...section} />
        <CampaignMessageSection {...section} />
        <CampaignLimitsSection {...section} />
        {campaign?.status === 'ACTIVE' && (
          <Alert status="info" title="This campaign is active">
            Changes apply to the next run and are recorded. Messages already queued are not
            affected.
          </Alert>
        )}
        {failure !== null && (
          <Alert
            status="error"
            title="Not saved"
            action={
              failure === 'conflict' ? (
                <Button variant="secondary" size="sm" loading={reloading} onClick={onReload}>
                  Reload the latest version
                </Button>
              ) : undefined
            }
          >
            {FAILURE_TEXT[failure]}
            {otherIssues.length > 0 && (
              <ul className={styles.issues}>
                {otherIssues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            )}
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
            leadingIcon={<Save aria-hidden="true" />}
          >
            {campaign ? 'Save changes' : 'Create campaign'}
          </Button>
        </div>
      </form>
      <UnsavedChangesDialog blocker={blocker} />
    </div>
  );
}
