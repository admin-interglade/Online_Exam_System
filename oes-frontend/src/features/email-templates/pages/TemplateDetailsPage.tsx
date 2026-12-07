import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Eye, Pencil, Send } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useAccess } from '@/hooks/use-access';
import { useEmailTemplate } from '@/hooks/use-email-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type PreviewRequest } from '@/types/email';

import { PlaceholderPanel } from '../components/PlaceholderPanel';
import { PreviewDialog } from '../components/PreviewDialog';
import { type PendingStatusChange, StatusChangeDialog } from '../components/StatusChangeDialog';
import { TemplateStatusBadge } from '../components/TemplateStatusBadge';
import { TestEmailDialog } from '../components/TestEmailDialog';
import { ValidationReport } from '../components/ValidationReport';
import { VersionHistory } from '../components/VersionHistory';
import { EMAIL_TEMPLATE_PATHS, listPathFrom, VERSIONS_ANCHOR } from '../paths';
import { formatDateTime, person, STATUS_LABEL, STATUS_TEXT } from '../template-labels';

import styles from '../EmailTemplates.module.css';

const MANAGE = { allPermissions: ['email-templates:manage'] };

/** One template: its latest version, the backend's placeholder check, actions and versions. */
export function TemplateDetailsPage() {
  const { templateId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const returnState: unknown = location.state;
  const canManage = useAccess()(MANAGE);
  const template = useEmailTemplate(templateId);
  const [preview, setPreview] = useState<PreviewRequest | null>(null);
  const [testing, setTesting] = useState(false);
  const [statusChange, setStatusChange] = useState<PendingStatusChange | null>(null);
  const versionsRef = useRef<HTMLDivElement>(null);
  const backTo = listPathFrom(returnState);
  const loaded = template.data !== undefined;
  const atVersions = location.hash === `#${VERSIONS_ANCHOR}`;

  // "Version history" on the list opens this page at that section.
  useEffect(() => {
    if (loaded && atVersions) versionsRef.current?.focus();
  }, [loaded, atVersions]);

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
        <PageHeader title="Email template" />
        <ErrorState
          title={
            kind === 'notFound' ? 'Email template not found' : 'The template could not be loaded'
          }
          message={
            kind === 'forbidden' ? 'You do not have permission to view this template.' : undefined
          }
          onRetry={
            kind === 'notFound' || kind === 'forbidden' ? undefined : () => void template.refetch()
          }
          retrying={template.isFetching}
        />
        <Link to={backTo}>Back to email templates</Link>
      </div>
    );
  }

  const data = template.data;
  const latestIsActive = data.latestVersionStatus === 'ACTIVE';
  return (
    <div className={styles.page}>
      <PageHeader
        title={
          <span className={styles.inline}>
            {data.templateName} <TemplateStatusBadge status={data.status} />
          </span>
        }
        description={`${data.eventLabel} · ${data.languageLabel}`}
        breadcrumbs={<Link to={backTo}>Back to email templates</Link>}
        actions={
          <>
            <Button
              variant="secondary"
              leadingIcon={<Eye aria-hidden="true" />}
              onClick={() => {
                setPreview({ kind: 'saved', templateId: data.id });
              }}
            >
              Preview
            </Button>
            {canManage && (
              <>
                <Button
                  variant="secondary"
                  leadingIcon={<Send aria-hidden="true" />}
                  onClick={() => {
                    setTesting(true);
                  }}
                >
                  Send test email
                </Button>
                <Button
                  variant="secondary"
                  leadingIcon={<Pencil aria-hidden="true" />}
                  onClick={() =>
                    void navigate(EMAIL_TEMPLATE_PATHS.edit(data.id), { state: returnState })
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
                    disabled={!data.validation.valid}
                    aria-describedby={data.validation.valid ? undefined : 'activation-blocked'}
                    onClick={() => {
                      setStatusChange({ template: data, status: 'ACTIVE' });
                    }}
                  >
                    Activate version {String(data.version)}
                  </Button>
                )}
              </>
            )}
          </>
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
            {STATUS_LABEL[data.latestVersionStatus].toLowerCase()}) and is not used for emails until
            you activate it.
          </Alert>
        )
      )}
      <div id="activation-blocked">
        <ValidationReport
          validation={data.validation}
          subject={`Version ${String(data.version)}`}
        />
      </div>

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
        <Card
          as="section"
          aria-label="Template content"
          title={`Content of version ${String(data.version)}`}
        >
          <dl className={styles.column}>
            <div className={styles.fact}>
              <dt>Subject</dt>
              <dd>{data.subject}</dd>
            </div>
            <div className={styles.fact}>
              <dt>HTML body</dt>
              <dd>
                <pre className={styles.source}>{data.htmlBody}</pre>
              </dd>
            </div>
            <div className={styles.fact}>
              <dt>Plain-text body</dt>
              <dd>
                <pre className={styles.source}>{data.textBody}</pre>
              </dd>
            </div>
          </dl>
        </Card>
        <PlaceholderPanel eventLabel={data.eventLabel} placeholders={data.placeholders} />
      </div>

      <VersionHistory
        templateId={data.id}
        sectionRef={versionsRef}
        onPreview={(version) => {
          setPreview({ kind: 'saved', templateId: data.id, version: version.version });
        }}
        onActivate={
          canManage
            ? (version) => {
                setStatusChange({ template: data, status: 'ACTIVE', version: version.version });
              }
            : undefined
        }
      />

      <PreviewDialog
        request={preview}
        name={data.templateName}
        onClose={() => {
          setPreview(null);
        }}
      />
      <TestEmailDialog
        target={testing ? data : null}
        onClose={() => {
          setTesting(false);
        }}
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
