import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Pencil, UserCheck, UserX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Select } from '@/components/inputs/Select';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import { useAccess } from '@/hooks/use-access';
import {
  useAddIncidentNote,
  useIncident,
  useOperators,
  useUpdateIncident,
} from '@/hooks/use-operations';
import { useAppSelector } from '@/store/hooks';
import { selectCurrentUser } from '@/store/slices/auth-slice';
import { type IncidentDetail, type IncidentUpdate } from '@/types/operations';

import { OPERATIONS_MANAGE, OPERATIONS_PATHS } from '../access';
import { Feedback } from '../components/Feedback';
import { LinkList } from '../components/LinkList';
import { OperationsNav } from '../components/OperationsNav';
import { StatusDialog } from '../components/StatusDialog';
import { Timeline } from '../components/Timeline';
import {
  describeOpsFailure,
  formatDuration,
  formatInstant,
  nextStatuses,
  NOTE_MAX,
  type OpsFailure,
  parseFollowUps,
  safeLinks,
  SEVERITY_TEXT,
  STATUS_TEXT,
  TEXT_MAX,
  validateFollowUps,
  validateJiraKey,
  validateNote,
  validateRunbook,
} from '../operations-model';

import styles from '../Operations.module.css';

interface DetailValues {
  rootCause: string;
  resolutionNotes: string;
  jiraKey: string;
  runbook: string;
  followUps: string;
}

const valuesOf = (incident: IncidentDetail): DetailValues => ({
  rootCause: incident.rootCause ?? '',
  resolutionNotes: incident.resolutionNotes ?? '',
  jiraKey: incident.jiraKey ?? '',
  runbook: incident.runbook ?? '',
  followUps: incident.followUpActions.join('\n'),
});

/**
 * One incident: owner, status, root cause, resolution notes, follow-up actions, the Jira issue
 * and runbook, and its timeline. Every change is made on the server and audited there.
 */
export function IncidentDetailPage() {
  const { incidentId = '' } = useParams();
  const incident = useIncident(incidentId);
  return (
    <div className={styles.page}>
      <Link className={styles.back} to={OPERATIONS_PATHS.incidents}>
        <ArrowLeft aria-hidden="true" /> Back to incidents
      </Link>
      <PageHeader
        title={incident.data ? `${incident.data.number}: ${incident.data.title}` : 'Incident'}
      />
      <OperationsNav />
      {incident.isPending && <p className={styles.muted}>Loading the incident…</p>}
      {incident.isError && (
        <ErrorState
          title="Could not load the incident"
          message={describeOpsFailure(incident.error, 'load').message}
          onRetry={() => void incident.refetch()}
        />
      )}
      {incident.data && <IncidentBody key={incident.data.id} incident={incident.data} />}
    </div>
  );
}

function IncidentBody({ incident }: { incident: IncidentDetail }) {
  const can = useAccess();
  const manage = can(OPERATIONS_MANAGE);
  const user = useAppSelector(selectCurrentUser);
  const update = useUpdateIncident(incident.id);
  const addNote = useAddIncidentNote(incident.id);
  const operators = useOperators(manage);
  const [values, setValues] = useState<DetailValues>(() => valuesOf(incident));
  const [errors, setErrors] = useState<Partial<Record<keyof DetailValues | 'note', string>>>({});
  const [note, setNote] = useState('');
  const [failure, setFailure] = useState<OpsFailure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [statusOpen, setStatusOpen] = useState(false);

  const set = (key: keyof DetailValues, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const run = (input: IncidentUpdate, message: string) => {
    setFailure(null);
    setNotice(null);
    update.mutate(input, {
      onSuccess: () => {
        setNotice(message);
      },
      onError: (error) => {
        setFailure(describeOpsFailure(error, 'save'));
      },
    });
  };

  const save = () => {
    const problems = {
      jiraKey: validateJiraKey(values.jiraKey),
      runbook: validateRunbook(values.runbook),
      followUps: validateFollowUps(values.followUps),
      rootCause: values.rootCause.length > TEXT_MAX ? 'This is too long.' : undefined,
      resolutionNotes: values.resolutionNotes.length > TEXT_MAX ? 'This is too long.' : undefined,
    };
    setErrors(problems);
    if (Object.values(problems).some(Boolean)) return;
    run(
      {
        rootCause: values.rootCause.trim() || null,
        resolutionNotes: values.resolutionNotes.trim() || null,
        jiraKey: values.jiraKey.trim() || null,
        runbook: values.runbook.trim() || null,
        followUpActions: parseFollowUps(values.followUps),
      },
      'The incident is saved.',
    );
  };

  const postNote = () => {
    const problem = validateNote(note, true);
    setErrors((current) => ({ ...current, note: problem }));
    if (problem) return;
    setFailure(null);
    setNotice(null);
    addNote.mutate(note.trim(), {
      onSuccess: () => {
        setNote('');
        setNotice('The note is added.');
      },
      onError: (error) => {
        setFailure(describeOpsFailure(error, 'save'));
      },
    });
  };

  const transitions = nextStatuses(incident.status);
  const pagerLink = safeLinks({ dashboardUrl: incident.pagerdutyUrl }).map((link) => ({
    ...link,
    label: 'On-call incident',
  }));

  return (
    <>
      <Feedback failure={failure} notice={notice} />
      <div className={styles.actions}>
        <Badge tone={SEVERITY_TEXT[incident.severity].tone} dot>
          {SEVERITY_TEXT[incident.severity].label}
        </Badge>
        <Badge tone={STATUS_TEXT[incident.status].tone}>{STATUS_TEXT[incident.status].label}</Badge>
        {manage && transitions.length > 0 && (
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
        {manage && (operators.data?.length ?? 0) > 0 && (
          <Select
            label="Owner"
            placeholder="Unassigned"
            clearable
            options={(operators.data ?? []).map((operator) => ({
              value: operator.id,
              label: operator.email,
            }))}
            value={incident.ownerUserId}
            onChange={(ownerUserId) => {
              run({ ownerUserId }, ownerUserId ? 'The owner is changed.' : 'The owner is cleared.');
            }}
          />
        )}
        {manage && user && incident.ownerUserId !== user.id && (
          <Button
            variant="secondary"
            leadingIcon={<UserCheck aria-hidden="true" />}
            loading={update.isPending}
            onClick={() => {
              run({ ownerUserId: user.id }, 'You now own this incident.');
            }}
          >
            Assign to me
          </Button>
        )}
        {manage && incident.ownerUserId && (
          <Button
            variant="secondary"
            leadingIcon={<UserX aria-hidden="true" />}
            loading={update.isPending}
            onClick={() => {
              run({ ownerUserId: null }, 'The owner is cleared.');
            }}
          >
            Clear owner
          </Button>
        )}
      </div>
      <div className={styles.twoColumns}>
        <section className={styles.panel} aria-label="Incident details">
          <h2>Details</h2>
          <dl className={styles.facts}>
            <dt>Owner</dt>
            <dd>{incident.ownerName ?? 'Unassigned'}</dd>
            <dt>Affected service</dt>
            <dd>{incident.affectedService ?? '—'}</dd>
            <dt>Affected functionality</dt>
            <dd>{incident.affectedFunctionality ?? '—'}</dd>
            <dt>Started</dt>
            <dd>{formatInstant(incident.startedAt)}</dd>
            <dt>Detected</dt>
            <dd>{formatInstant(incident.detectedAt)}</dd>
            <dt>Acknowledged</dt>
            <dd>{formatInstant(incident.acknowledgedAt)}</dd>
            <dt>Resolved</dt>
            <dd>{formatInstant(incident.resolvedAt)}</dd>
            <dt>Duration</dt>
            <dd>{formatDuration(incident.startedAt, incident.resolvedAt)}</dd>
            <dt>Environment</dt>
            <dd>{incident.environment ?? '—'}</dd>
            <dt>Related alerts</dt>
            <dd>
              {incident.relatedAlerts.length === 0
                ? 'None'
                : incident.relatedAlerts.map((related, index) => (
                    <span key={related.id}>
                      {index > 0 && ', '}
                      <Link to={OPERATIONS_PATHS.alert(related.id)}>{related.alertName}</Link>
                    </span>
                  ))}
            </dd>
            <dt>Runbook</dt>
            <dd>{incident.runbook ?? '—'}</dd>
          </dl>
          {pagerLink.length > 0 && <LinkList links={pagerLink} />}
          <h2>Timeline</h2>
          <Timeline events={incident.events} />
        </section>
        <section className={styles.panel} aria-label="Resolution record">
          <h2>Resolution record</h2>
          <Textarea
            label="Root cause"
            readOnly={!manage}
            showCounter
            maxLength={TEXT_MAX}
            value={values.rootCause}
            error={errors.rootCause}
            onChange={(event) => {
              set('rootCause', event.target.value);
            }}
          />
          <Textarea
            label="Resolution notes"
            readOnly={!manage}
            showCounter
            maxLength={TEXT_MAX}
            value={values.resolutionNotes}
            error={errors.resolutionNotes}
            onChange={(event) => {
              set('resolutionNotes', event.target.value);
            }}
          />
          <Textarea
            label="Follow-up actions"
            readOnly={!manage}
            helperText="One action per line."
            value={values.followUps}
            error={errors.followUps}
            onChange={(event) => {
              set('followUps', event.target.value);
            }}
          />
          <TextInput
            label="Jira issue"
            readOnly={!manage}
            placeholder="OES-123"
            maxLength={20}
            value={values.jiraKey}
            error={errors.jiraKey}
            onChange={(event) => {
              set('jiraKey', event.target.value.toUpperCase());
            }}
          />
          <TextInput
            label="Runbook"
            readOnly={!manage}
            helperText="A runbook file name such as exam-outage."
            maxLength={62}
            value={values.runbook}
            error={errors.runbook}
            onChange={(event) => {
              set('runbook', event.target.value);
            }}
          />
          {manage && (
            <div className={styles.actions}>
              <Button loading={update.isPending} onClick={save}>
                Save record
              </Button>
            </div>
          )}
          {manage && (
            <>
              <Textarea
                label="Add a note"
                showCounter
                maxLength={NOTE_MAX}
                value={note}
                error={errors.note}
                onChange={(event) => {
                  setNote(event.target.value);
                  setErrors((current) => ({ ...current, note: undefined }));
                }}
              />
              <div className={styles.actions}>
                <Button variant="secondary" loading={addNote.isPending} onClick={postNote}>
                  Add note
                </Button>
              </div>
            </>
          )}
        </section>
      </div>
      {statusOpen && (
        <StatusDialog
          title="Change the incident status"
          current={incident.status}
          choices={transitions}
          run={(status, statusNote) =>
            update.mutateAsync({ status, note: statusNote === '' ? undefined : statusNote })
          }
          onClose={() => {
            setStatusOpen(false);
          }}
        />
      )}
    </>
  );
}
