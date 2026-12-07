import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Pencil } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useAccess } from '@/hooks/use-access';
import { useSmsTemplate } from '@/hooks/use-messaging-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type SmsPreviewRequest } from '@/types/messaging';

import { LivePreview } from '../components/LivePreview';
import { PlaceholderPanel } from '../components/PlaceholderPanel';
import { type PendingStatusChange, StatusChangeDialog } from '../components/StatusChangeDialog';
import { TemplateStatusBadge } from '../components/TemplateStatusBadge';
import { VersionHistory } from '../components/VersionHistory';
import { listPathFrom, SMS_TEMPLATE_PATHS } from '../paths';
import {
  formatDateTime,
  orDash,
  person,
  STATUS_LABEL,
  STATUS_TEXT,
  validationProblems,
} from '../template-labels';

import styles from '../SmsTemplates.module.css';

const MANAGE = { allPermissions: ['message-templates:manage'] };

/** One template: its latest version, the backend's check and preview, actions and versions. */
export function SmsTemplateDetailsPage() {
  const { templateId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const returnState: unknown = location.state;
  const canManage = useAccess()(MANAGE);
  const template = useSmsTemplate(templateId);
  const [statusChange, setStatusChange] = useState<PendingStatusChange | null>(null);
  const backTo = listPathFrom(returnState);
  const version = template.data?.version;
  const request = useMemo<SmsPreviewRequest | null>(
    () => (version === undefined ? null : { kind: 'saved', templateId, version }),
    [templateId, version],
  );

  if (template.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (template.isError) {
    const kind = normalizeApiError(template.error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title="SMS template" />
        <ErrorState
          title={
            kind === 'notFound' ? 'SMS template not found' : 'The template could not be loaded'
          }
          message={
            kind === 'forbidden' ? 'You do not have permission to view this template.' : undefined
          }
          onRetry={
            kind === 'notFound' || kind === 'forbidden' ? undefined : () => void template.refetch()
          }
          retrying={template.isFetching}
        />
        <Link to={backTo}>Back to SMS templates</Link>
      </div>
    );
  }

  const data = template.data;
  const latestIsActive = data.latestVersionStatus === 'ACTIVE';
  const problems = validationProblems(data.validation);
  const blocked = !data.validation.valid;
  return (
    <div className={styles.page}>
      <PageHeader
        title={
          <span className={styles.inline}>
            {data.templateName} <TemplateStatusBadge status={data.status} />
          </span>
        }
        description={`${data.eventLabel} · ${data.languageLabel}`}
        breadcrumbs={<Link to={backTo}>Back to SMS templates</Link>}
        actions={
          canManage && (
            <>
              <Button
                variant="secondary"
                leadingIcon={<Pencil aria-hidden="true" />}
                onClick={() =>
                  void navigate(SMS_TEMPLATE_PATHS.edit(data.id), { state: returnState })
                }
              >
                Edit
              </Button>
              {data.activeVersion !== null && (
                <Button
                  variant="danger"
                  onClick={() => {
                    setStatusChange({ template: data, status: 'INACTIVE' });
                  }}
                >
                  Deactivate
                </Button>
              )}
              {!latestIsActive && (
                <Button
                  disabled={blocked}
                  aria-describedby={blocked ? 'activation-blocked' : undefined}
                  onClick={() => {
                    setStatusChange({ template: data, status: 'ACTIVE' });
                  }}
                >
                  Activate version {String(data.version)}
                </Button>
              )}
            </>
          )
        }
      />

      {data.activeVersion === null ? (
        <Alert status={data.latestVersionStatus === 'DRAFT' ? 'info' : 'warning'}>
          {STATUS_TEXT[data.latestVersionStatus]}
        </Alert>
      ) : (
        !latestIsActive && (
          <Alert status="info" title={`Version ${String(data.activeVersion)} is active`}>
            Version {String(data.version)} below is newer (
            {STATUS_LABEL[data.latestVersionStatus].toLowerCase()}) and is not used for messages
            until you activate it.
          </Alert>
        )
      )}
      {blocked && (
        <div id="activation-blocked">
          <Alert status="warning" title={`Version ${String(data.version)} cannot be activated yet`}>
            <ul className={styles.list}>
              {(problems.length > 0
                ? problems
                : ['The server check did not pass. Edit the template and check again.']
              ).map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </Alert>
        </div>
      )}

      <Card as="section" aria-label="Template details" title="Details">
        <dl className={styles.facts}>
          <div className={styles.fact}>
            <dt>Event type</dt>
            <dd>{data.eventLabel}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Language</dt>
            <dd>{data.languageLabel}</dd>
          </div>
          <div className={styles.fact}>
            <dt>DLT template ID</dt>
            <dd>{orDash(data.dltTemplateId)}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Status</dt>
            <dd>{STATUS_LABEL[data.status]}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Latest version</dt>
            <dd>
              Version {String(data.version)} ({STATUS_LABEL[data.latestVersionStatus]})
            </dd>
          </div>
          <div className={styles.fact}>
            <dt>Active version</dt>
            <dd>
              {data.activeVersion === null ? 'None' : `Version ${String(data.activeVersion)}`}
            </dd>
          </div>
          <div className={styles.fact}>
            <dt>Created</dt>
            <dd>
              {formatDateTime(data.createdAt)} · {person(data.createdBy)}
            </dd>
          </div>
          <div className={styles.fact}>
            <dt>Last updated</dt>
            <dd>
              {formatDateTime(data.updatedAt)} · {person(data.updatedBy)}
            </dd>
          </div>
        </dl>
      </Card>

      <div className={styles.editor}>
        <div className={styles.sticky}>
          <Card
            as="section"
            aria-label="Template content"
            title={`Content of version ${String(data.version)}`}
          >
            <dl className={styles.column}>
              <div className={styles.fact}>
                <dt>Template text</dt>
                <dd>
                  <pre className={styles.source}>{data.templateText}</pre>
                </dd>
              </div>
              {data.dltApprovedText && (
                <div className={styles.fact}>
                  <dt>DLT-approved text</dt>
                  <dd>
                    <pre className={styles.source}>{data.dltApprovedText}</pre>
                  </dd>
                </div>
              )}
            </dl>
          </Card>
          <LivePreview request={request} subject={`Version ${String(data.version)}`} />
        </div>
        <PlaceholderPanel eventLabel={data.eventLabel} placeholders={data.placeholders} />
      </div>

      <VersionHistory
        templateId={data.id}
        onActivate={
          canManage
            ? (row) => {
                setStatusChange({ template: data, status: 'ACTIVE', version: row.version });
              }
            : undefined
        }
      />
      <StatusChangeDialog
        pending={statusChange}
        onClose={() => {
          setStatusChange(null);
        }}
      />
    </div>
  );
}
