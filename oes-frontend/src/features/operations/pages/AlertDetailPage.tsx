import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft, CheckCheck, LifeBuoy, Pencil } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { useAccess } from '@/hooks/use-access';
import { useAcknowledgeAlert, useAlert, useSetAlertStatus } from '@/hooks/use-operations';

import { OPERATIONS_MANAGE, OPERATIONS_PATHS } from '../access';
import { Feedback } from '../components/Feedback';
import { IncidentCreateDialog } from '../components/IncidentCreateDialog';
import { LinkList } from '../components/LinkList';
import { OperationsNav } from '../components/OperationsNav';
import { StatusDialog } from '../components/StatusDialog';
import { Timeline } from '../components/Timeline';
import {
  describeOpsFailure,
  formatDuration,
  formatInstant,
  nextStatuses,
  type OpsFailure,
  safeLinks,
  SEVERITY_TEXT,
  STATUS_TEXT,
} from '../operations-model';

import styles from '../Operations.module.css';

/**
 * One alert: what fired, the value against its threshold, the links to dashboards, logs,
 * traces, the error issue and the runbook, and its history. Acknowledging and changing status
 * need the manage permission.
 */
export function AlertDetailPage() {
  const { alertId = '' } = useParams();
  const navigate = useNavigate();
  const can = useAccess();
  const manage = can(OPERATIONS_MANAGE);
  const alert = useAlert(alertId);
  const acknowledge = useAcknowledgeAlert();
  const setStatus = useSetAlertStatus();
  const [failure, setFailure] = useState<OpsFailure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [statusOpen, setStatusOpen] = useState(false);
  const [incidentOpen, setIncidentOpen] = useState(false);

  const data = alert.data;

  const runAcknowledge = () => {
    setFailure(null);
    setNotice(null);
    acknowledge.mutate(alertId, {
      onSuccess: () => {
        setNotice('The alert is acknowledged.');
      },
      onError: (error) => {
        setFailure(describeOpsFailure(error, 'acknowledge'));
      },
    });
  };

  return (
    <div className={styles.page}>
      <Link className={styles.back} to={OPERATIONS_PATHS.alerts}>
        <ArrowLeft aria-hidden="true" /> Back to alerts
      </Link>
      <PageHeader
        title={data ? data.summary : 'Alert'}
        description={data ? data.alertName : undefined}
      />
      <OperationsNav />
      {alert.isPending && <p className={styles.muted}>Loading the alert…</p>}
      {alert.isError && (
        <ErrorState
          title="Could not load the alert"
          message={describeOpsFailure(alert.error, 'load').message}
          onRetry={() => void alert.refetch()}
        />
      )}
      {data && (
        <>
          <Feedback failure={failure} notice={notice} />
          <div className={styles.actions}>
            <Badge tone={SEVERITY_TEXT[data.severity].tone} dot>
              {SEVERITY_TEXT[data.severity].label}
            </Badge>
            <Badge tone={STATUS_TEXT[data.status].tone}>{STATUS_TEXT[data.status].label}</Badge>
            {manage && data.status === 'TRIGGERED' && (
              <Button
                leadingIcon={<CheckCheck aria-hidden="true" />}
                loading={acknowledge.isPending}
                onClick={runAcknowledge}
              >
                Acknowledge
              </Button>
            )}
            {manage && nextStatuses(data.status).length > 0 && (
              <Button
                variant="secondary"
                leadingIcon={<Pencil aria-hidden="true" />}
                onClick={() => {
                  setStatusOpen(true);
                }}
              >
                Change status
              </Button>
            )}
            {manage && !data.incidentId && (
              <Button
                variant="secondary"
                leadingIcon={<LifeBuoy aria-hidden="true" />}
                onClick={() => {
                  setIncidentOpen(true);
                }}
              >
                Open an incident
              </Button>
            )}
          </div>
          <div className={styles.twoColumns}>
            <section className={styles.panel} aria-label="Alert details">
              <h2>Details</h2>
              {data.description && <p>{data.description}</p>}
              <dl className={styles.facts}>
                <dt>Service</dt>
                <dd>{data.service ?? '—'}</dd>
                <dt>Environment</dt>
                <dd>{data.environment ?? '—'}</dd>
                {data.route && (
                  <>
                    <dt>Affected route</dt>
                    <dd>{data.route}</dd>
                  </>
                )}
                <dt>Current value</dt>
                <dd>{data.currentValue ?? '—'}</dd>
                <dt>Threshold</dt>
                <dd>{data.threshold ?? '—'}</dd>
                <dt>Detected</dt>
                <dd>{formatInstant(data.detectedAt)}</dd>
                <dt>Open for</dt>
                <dd>{formatDuration(data.detectedAt, data.resolvedAt)}</dd>
                <dt>Times seen</dt>
                <dd>{data.occurrenceCount}</dd>
                <dt>Escalation level</dt>
                <dd>{data.escalationLevel}</dd>
                <dt>Acknowledged</dt>
                <dd>{data.acknowledgedAt ? formatInstant(data.acknowledgedAt) : 'Not yet'}</dd>
                {data.resolvedAt && (
                  <>
                    <dt>Resolved</dt>
                    <dd>{formatInstant(data.resolvedAt)}</dd>
                  </>
                )}
                <dt>Incident</dt>
                <dd>
                  {data.incidentId ? (
                    <Link to={OPERATIONS_PATHS.incident(data.incidentId)}>
                      {data.incidentNumber ?? 'Open the incident'}
                    </Link>
                  ) : (
                    'None'
                  )}
                </dd>
              </dl>
            </section>
            <section className={styles.panel} aria-label="Where to look">
              <h2>Investigate</h2>
              <LinkList links={safeLinks(data.links)} />
              <h2>History</h2>
              <Timeline events={data.events} />
            </section>
          </div>
          {statusOpen && (
            <StatusDialog
              title="Change the alert status"
              current={data.status}
              choices={nextStatuses(data.status)}
              run={(status, note) => setStatus.mutateAsync({ id: alertId, status, note })}
              onClose={() => {
                setStatusOpen(false);
              }}
            />
          )}
          {incidentOpen && (
            <IncidentCreateDialog
              alert={data}
              onCreated={(incident) => {
                void navigate(OPERATIONS_PATHS.incident(incident.id));
              }}
              onClose={() => {
                setIncidentOpen(false);
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
