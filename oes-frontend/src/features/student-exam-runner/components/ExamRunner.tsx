import { useCallback, useEffect, useRef, useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { type AttemptData, type RuleAction } from '@/types/exam-runner';

import { useFullscreen } from '../browser-fullscreen';
import { consequenceMessage, warningMessage } from '../proctor-monitor';
import { useExamController } from '../use-exam-controller';
import { useProctoring } from '../use-proctoring';
import { useWebcamMonitoring } from '../webcam/use-webcam-monitoring';
import { WebcamPanel } from '../webcam/WebcamPanel';
import { FullscreenGate } from './FullscreenGate';
import { PausedOverlay } from './PausedOverlay';
import { QuestionPalette } from './QuestionPalette';
import { QuestionPanel } from './QuestionPanel';
import { ResumeBlockedView } from './ResumeBlockedView';
import { RunnerHeader } from './RunnerHeader';
import { type SaveSummary } from './SaveIndicator';
import { SectionTabs } from './SectionTabs';
import { SessionReplacedOverlay } from './SessionReplacedOverlay';
import { SubmitFlow } from './SubmitFlow';
import { SubmittedView } from './SubmittedView';

import styles from '../ExamRunner.module.css';

const RULE_NOTICE_TITLE: Readonly<Record<RuleAction, string>> = {
  WARN: 'Proctoring warning',
  FINAL_WARNING: 'Final warning',
  FLAG_FOR_REVIEW: 'Flagged for review',
  PAUSE: 'Exam paused',
  AUTO_SUBMIT: 'Exam submitted',
};

interface ExamRunnerProps {
  initial: AttemptData;
  reload: () => Promise<AttemptData>;
}

/** The exam screen. Everything it shows comes from the server's responses. */
export function ExamRunner({ initial, reload }: ExamRunnerProps) {
  const exam = useExamController({ initial, reload });
  const fullscreen = useFullscreen();
  const { data, finished, active } = exam;
  const [submitOpen, setSubmitOpen] = useState(false);
  const [wasFullscreen, setWasFullscreen] = useState(false);

  const gated = data.fullscreenRequired && !finished;
  if (fullscreen.active && !wasFullscreen) setWasFullscreen(true);

  // Where the student is and how to take a snapshot, read when an event happens (the webcam hook
  // needs the proctoring hook's report, so the capture goes through a ref).
  const activeRef = useRef(active);
  const captureRef = useRef<((eventType: string) => string | null) | null>(null);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);
  const context = useCallback(() => {
    const current = activeRef.current;
    return current ? { questionId: current.questionId, sectionId: current.sectionId } : {};
  }, []);
  const capture = useCallback((eventType: string) => captureRef.current?.(eventType) ?? null, []);

  const proctor = useProctoring({
    attemptId: data.attemptId,
    enabled: data.proctoringEnabled || data.fullscreenRequired,
    running: finished === null,
    sending: !exam.replaced,
    send: exam.recordProctorEvents,
    context,
    capture,
    fullscreenActive: fullscreen.active,
    fullscreenRequired: data.fullscreenRequired,
    policy: data.proctoringPolicy,
  });
  const webcam = useWebcamMonitoring({
    attemptId: data.attemptId,
    running: finished === null,
    upload: exam.recordSnapshot,
    report: proctor.report,
  });
  // A violation the page saw also takes a snapshot right away (the monitor spaces them out).
  const { captureNow } = webcam;
  useEffect(() => {
    captureRef.current = captureNow;
  }, [captureNow]);

  if (finished) {
    return (
      <SubmittedView attemptId={data.attemptId} examName={data.examName} finished={finished} />
    );
  }
  if (exam.blocked) return <ResumeBlockedView error={exam.blocked} />;

  const covered = (gated && !fullscreen.active) || exam.paused !== null;
  const locked = exam.timeUp || covered || exam.replaced;
  const pendingList = [...exam.pending.entries()];
  const unsaved = new Set(pendingList.map(([id]) => id));
  const save: SaveSummary = pendingList.some(([, p]) => p.state === 'FAILED')
    ? 'FAILED'
    : pendingList.some(([, p]) => p.state === 'WAITING')
      ? 'WAITING'
      : pendingList.length > 0
        ? 'SAVING'
        : 'SAVED';
  const section = data.sections.find((s) => s.sectionId === active?.sectionId) ?? null;
  const total = data.totals.questions;

  const sectionTarget = (sectionId: string): string | undefined => {
    const inSection = data.questions.filter((q) => q.sectionId === sectionId);
    return (
      inSection.find((q) => q.status === 'NOT_VISITED' || q.status === 'NOT_ANSWERED') ??
      inSection[0]
    )?.questionId;
  };

  const fullscreenLabel = !data.fullscreenRequired
    ? 'Fullscreen not required'
    : fullscreen.active
      ? 'Fullscreen on'
      : 'Fullscreen off';

  return (
    <div className={styles.runner}>
      <div className={styles.shell} inert={covered || undefined} aria-hidden={covered || undefined}>
        <RunnerHeader
          examName={data.examName}
          studentName={data.studentName}
          sectionName={section?.name ?? null}
          remaining={exam.remaining}
          timeUp={exam.timeUp}
          fullscreenLabel={fullscreenLabel}
          online={exam.online}
          save={save}
          pendingCount={exam.pendingCount}
          onRetry={() => {
            exam.saveAll().catch(() => undefined);
          }}
          onSubmit={() => {
            setSubmitOpen(true);
          }}
          submitDisabled={locked}
        />

        {exam.timeWarning ? (
          <Alert status="warning" onDismiss={exam.dismissTimeWarning}>
            <span role="status">{exam.timeWarning}</span>
          </Alert>
        ) : null}
        {exam.offlineSavingAvailable ? null : (
          <Alert status="info">
            Offline saving is not available in this browser. Answers are still sent to the server,
            but keep your connection on.
          </Alert>
        )}
        {exam.timeUp ? (
          <Alert status="warning" title="Time is up">
            Your exam is being submitted. Please wait.
          </Alert>
        ) : null}
        {proctor.warning ? (
          <Alert
            key={proctor.warning.id}
            status="warning"
            title={warningMessage(proctor.warning.eventType, proctor.warning.detail)}
            onDismiss={proctor.dismiss}
          >
            {consequenceMessage(
              proctor.warning.violation,
              proctor.warning.policy,
              proctor.warning.count,
            )}
          </Alert>
        ) : null}
        {exam.ruleNotice ? (
          <Alert
            status={exam.ruleNotice.action === 'WARN' ? 'warning' : 'error'}
            title={RULE_NOTICE_TITLE[exam.ruleNotice.action]}
            onDismiss={exam.dismissRuleNotice}
          >
            <span role="alert">{exam.ruleNotice.message}</span>
          </Alert>
        ) : null}
        {exam.notice ? (
          <Alert status="error" onDismiss={exam.dismissNotice}>
            {exam.notice}
          </Alert>
        ) : null}

        <WebcamPanel monitoring={webcam} />

        <SectionTabs
          sections={data.sections}
          activeSectionId={active?.sectionId ?? null}
          disabled={locked}
          onSelect={(sectionId) => {
            const target = sectionTarget(sectionId);
            if (target) void exam.goTo(target);
          }}
        />

        <div className={styles.body}>
          {active ? (
            <QuestionPanel
              key={active.questionId}
              question={active}
              total={total}
              sectionName={section?.name ?? null}
              answer={exam.answerOf(active)}
              pending={exam.pending.get(active.questionId)}
              disabled={locked}
              reviewBusy={exam.reviewBusy}
              hasPrevious={exam.activeIndex > 0}
              hasNext={exam.activeIndex < data.questions.length - 1}
              onChoose={exam.choose}
              onType={exam.typeNumeric}
              onClear={exam.clearAnswer}
              onToggleReview={() => void exam.toggleReview()}
              onRetry={() => {
                exam.retrySave(active.questionId);
              }}
              onPrevious={exam.previous}
              onNext={exam.next}
            />
          ) : null}
          <QuestionPalette
            sections={data.sections}
            questions={data.questions}
            activeId={active?.questionId ?? ''}
            unsaved={unsaved}
            disabled={locked}
            onSelect={(id) => void exam.goTo(id)}
          />
        </div>
      </div>

      {exam.replaced ? <SessionReplacedOverlay onTakeOver={exam.takeOver} /> : null}

      {exam.paused && !exam.replaced ? <PausedOverlay paused={exam.paused} /> : null}

      {covered && !exam.paused && !exam.replaced ? (
        <FullscreenGate
          supported={fullscreen.supported}
          refused={fullscreen.refused}
          left={wasFullscreen}
          remaining={exam.remaining}
          onEnter={() => void fullscreen.enter()}
        />
      ) : null}

      {submitOpen && !covered ? (
        <SubmitFlow
          prepare={exam.prepareSubmit}
          submit={exam.submit}
          remaining={exam.remaining}
          retrying={exam.submitRetrying}
          onClose={() => {
            setSubmitOpen(false);
          }}
        />
      ) : null}

      <ConfirmDialog
        open={exam.pendingMove !== null && !covered}
        title="Move to the next section?"
        description="Sections open one after another. After you move on, you cannot return to this section."
        confirmLabel="Move on"
        cancelLabel="Stay here"
        onConfirm={exam.confirmMove}
        onError={() => undefined}
        onCancel={exam.cancelMove}
      />
    </div>
  );
}
