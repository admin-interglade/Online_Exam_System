import { type ReactNode, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { STUDENT_EXAM_EVENT_PATHS } from '@/features/student-exam-events/access';
import { formatStudentDateTime } from '@/features/student-exam-events/student-event-model';
import { useAccess } from '@/hooks/use-access';
import {
  useExamInstructions,
  useIdentityVerification,
  useLogSystemCheck,
  useRecordExamConsent,
  useStartExam,
} from '@/hooks/use-exam-start';
import { normalizeApiError } from '@/services/api/api-error';
import { type ExamInstructions } from '@/types/exam-eligibility';
import { isPhoneDevice } from '@/utils/device-class';

import { STUDENT_EXAM_START_ACTION } from '../access';
import { CheckList } from '../components/CheckList';
import { DeclarationPanel } from '../components/DeclarationPanel';
import { InstructionsPanel } from '../components/InstructionsPanel';
import { SystemCheckPanel } from '../components/SystemCheckPanel';
import {
  attemptSummary,
  checkLabel,
  consentFailure,
  failedChecks,
  type FailureView,
  loadFailure,
  MOBILE_EXAM_MESSAGE,
  modeLabel,
  startFailure,
} from '../exam-start-model';
import { asksForEvidence } from '../identity/identity-model';
import { IdentityVerificationPanel } from '../identity/IdentityVerificationPanel';
import { STUDENT_EXAM_START_PATHS } from '../paths';
import { CHECK_TITLES } from '../system-check/types';
import { useSystemCheck } from '../system-check/use-system-check';

import styles from '../ExamStart.module.css';

/**
 * Instructions and system check for one exam, then the declaration and Start Exam. Everything
 * about eligibility comes from the server; the system check is advisory and only decides whether
 * the button is offered. The server re-checks every rule when the exam is started, and no timer
 * runs in the browser before it answers.
 */
export function ExamStartPage() {
  const examId = useParams().examId ?? '';
  const instructions = useExamInstructions(examId);
  const back = (
    <Link to={STUDENT_EXAM_EVENT_PATHS.list} className={styles.back}>
      <ArrowLeft aria-hidden="true" /> Back to the exam schedule
    </Link>
  );

  if (instructions.data === undefined) {
    if (instructions.isError) {
      const text = loadFailure(normalizeApiError(instructions.error));
      return (
        <div className={styles.page}>
          {back}
          <PageHeader title="Exam" />
          <ErrorState
            title={text.title}
            message={text.message}
            onRetry={text.retry ? () => void instructions.refetch() : undefined}
            retrying={instructions.isFetching}
          />
        </div>
      );
    }
    return (
      <div className={styles.page} aria-busy="true" aria-label="Loading the exam instructions">
        {back}
        <PageHeader
          title="Exam"
          description="Loading the instructions and checking your eligibility…"
        />
        <Skeleton height="var(--size-dashboard-card-min)" />
      </div>
    );
  }

  const data = instructions.data;
  return (
    <div className={styles.page}>
      {back}
      <PageHeader
        title={data.examName}
        description={
          <span className={styles.badges}>
            <Badge tone="info" dot>
              {data.levelName}
            </Badge>
            <Badge tone={data.mode === 'IN_PERSON' ? 'warning' : 'neutral'} dot>
              {modeLabel(data.mode)}
            </Badge>
            <span className={styles.muted}>{attemptSummary(data.eligibility)}</span>
          </span>
        }
      />
      {instructions.isRefetchError && (
        <Alert status="warning" title="We could not refresh your eligibility">
          What you see may be out of date. The server checks everything again when you start.{' '}
          <Button
            variant="secondary"
            loading={instructions.isFetching}
            onClick={() => void instructions.refetch()}
          >
            Try again
          </Button>
        </Alert>
      )}
      {data.mode === 'IN_PERSON' ? (
        <InPersonView data={data} />
      ) : (
        <OnlineExamView
          examId={examId}
          data={data}
          refreshing={instructions.isFetching}
          onRefresh={() => void instructions.refetch()}
        />
      )}
    </div>
  );
}

function InPersonView({ data }: { data: ExamInstructions }) {
  return (
    <>
      <Alert status="info" title="This is an in-person exam">
        This exam is held in person and cannot be started online.
      </Alert>
      <InstructionsPanel data={data} />
      <Card as="section" title="Eligibility checks">
        <CheckList checks={data.eligibility.checks} />
      </Card>
    </>
  );
}

interface OnlineProps {
  examId: string;
  data: ExamInstructions;
  refreshing: boolean;
  onRefresh: () => void;
}

function OnlineExamView({ examId, data, refreshing, onRefresh }: OnlineProps): ReactNode {
  const navigate = useNavigate();
  const can = useAccess();
  const start = useStartExam(examId);
  const consent = useRecordExamConsent(examId);
  const log = useLogSystemCheck(examId);
  const system = useSystemCheck(data.technicalRequirements, log.mutateAsync);
  const identity = useIdentityVerification(examId);
  const [failure, setFailure] = useState<FailureView | null>(null);
  const [consentError, setConsentError] = useState<string | null>(null);
  const [declarationUpdated, setDeclarationUpdated] = useState<string | null>(null);

  const eligibility = data.eligibility;
  const canAct = can(STUDENT_EXAM_START_ACTION);
  const failed = failedChecks(eligibility);
  const consentCheck = eligibility.checks.find((check) => check.key === 'consent');
  const declared = consentCheck === undefined || consentCheck.passed;
  const running = eligibility.attempt.existing !== null;
  const systemReady = system.summary.canProceed;
  // The server's own identity gate (the same decision `start` makes); unknown counts as not ready.
  const identityReady = identity.data?.gate.canStart === true;
  // The exam blocks phones and this is one. The server refuses the start as well.
  const phoneBlocked = !data.mobileExamAllowed && isPhoneDevice();
  // Display only: the server decides again when the exam is started.
  const canStart = eligibility.eligible && systemReady && identityReady && canAct && !phoneBlocked;

  const blockers: string[] = [];
  if (phoneBlocked) blockers.push(MOBILE_EXAM_MESSAGE);
  if (!system.summary.finished) blockers.push('The system check is still running.');
  else if (system.summary.blocking.length > 0) {
    blockers.push(
      `Fix these system checks: ${system.summary.blocking.map((row) => CHECK_TITLES[row.check]).join(', ')}.`,
    );
  }
  if (identity.data === undefined) {
    blockers.push(
      identity.isError
        ? 'Your identity verification status could not be loaded.'
        : 'Your identity verification status is still loading.',
    );
  } else {
    blockers.push(...identity.data.gate.blockers.map((blocker) => blocker.message));
  }
  if (!declared) blockers.push('Accept and record the declaration.');

  const onStart = () => {
    if (start.isPending || !canStart) return;
    setFailure(null);
    start.mutate(undefined, {
      onSuccess: (attempt) => {
        // The server confirmed the attempt: only now does the exam screen open. It reads the
        // attempt and the server clock from the server itself.
        void navigate(STUDENT_EXAM_START_PATHS.attempt(examId, attempt.attemptId));
      },
      onError: (error) => {
        setFailure(startFailure(normalizeApiError(error)));
      },
    });
  };

  const onDeclare = (version: string) => {
    if (consent.isPending) return;
    setConsentError(null);
    setDeclarationUpdated(null);
    setFailure(null);
    consent.mutate(version, {
      onError: (error) => {
        const view = consentFailure(normalizeApiError(error));
        // A changed text is reloaded by the hook; the student reads the new one.
        if (view.versionChanged) setDeclarationUpdated(view.message);
        else setConsentError(view.message);
      },
    });
  };

  return (
    <>
      {phoneBlocked && (
        <Alert status="warning" title="This exam cannot be taken on a phone">
          {MOBILE_EXAM_MESSAGE}
        </Alert>
      )}
      {eligibility.eligible ? (
        <Alert status="success" title="You are eligible to start this exam.">
          {running
            ? 'You have an attempt in progress. You can resume it.'
            : 'The server confirms every eligibility check. It checks them again when you start.'}
        </Alert>
      ) : (
        <Alert status="warning" title="You cannot start this exam yet">
          {failed.length > 0 ? (
            <ul className={styles.reasons} aria-label="Reasons you cannot start">
              {failed.map((check) => (
                <li key={check.key}>
                  <strong>{checkLabel(check.key)}:</strong> {check.message}
                </li>
              ))}
            </ul>
          ) : (
            'The server did not confirm your eligibility.'
          )}
        </Alert>
      )}

      <InstructionsPanel data={data} />
      <SystemCheckPanel state={system} requirements={data.technicalRequirements} />
      {(identity.data === undefined || asksForEvidence(identity.data)) && (
        <IdentityVerificationPanel
          examId={examId}
          verification={identity.data}
          loadError={identity.isError}
          refreshing={identity.isFetching}
          onRefresh={() => void identity.refetch()}
          canAct={canAct}
        />
      )}
      <DeclarationPanel
        declaration={data.declaration}
        recorded={declared}
        pending={consent.isPending}
        error={consentError}
        updated={declarationUpdated}
        disabled={!canAct}
        onRecord={onDeclare}
      />

      <Card as="section" title="Eligibility checks">
        <CheckList checks={eligibility.checks} />
      </Card>

      <Card as="section" title="Exam details">
        <dl className={styles.facts}>
          <div className={styles.fact}>
            <dt>Level</dt>
            <dd>{data.levelName}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Attempt</dt>
            <dd>{attemptSummary(eligibility)}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Completed attempts</dt>
            <dd>{String(eligibility.attempt.used)}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Checked by the server at</dt>
            <dd>{formatStudentDateTime(eligibility.serverTime)}</dd>
          </div>
        </dl>
      </Card>

      {failure && (
        <Alert status="error" title={failure.title}>
          {failure.message}
          {failure.reasons.length > 0 && (
            <ul className={styles.reasons} aria-label="Reasons the exam could not be started">
              {failure.reasons.map((reason) => (
                <li key={`${reason.label}-${reason.message}`}>
                  <strong>{reason.label}:</strong> {reason.message}
                </li>
              ))}
            </ul>
          )}
        </Alert>
      )}

      <div className={styles.actions}>
        <Button size="lg" loading={start.isPending} disabled={!canStart} onClick={onStart}>
          {running ? 'Resume exam' : 'Start Exam'}
        </Button>
        <Button variant="secondary" loading={refreshing && !start.isPending} onClick={onRefresh}>
          Check eligibility again
        </Button>
        {!canAct && <span className={styles.note}>You do not have permission to start exams.</span>}
      </div>
      {!canStart && blockers.length > 0 && (
        <ul className={styles.reasons} aria-label="What is needed before you can start">
          {blockers.map((blocker) => (
            <li key={blocker}>{blocker}</li>
          ))}
        </ul>
      )}
      <p className={styles.note}>
        The exam timer starts on the server when it confirms your attempt, not in your browser. The
        system check is a guide: the server decides whether you may start.
      </p>
    </>
  );
}
