import { useRef, useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { Skeleton } from '@/components/loaders/Skeleton';
import { formatStudentDateTime } from '@/features/student-exam-events/student-event-model';
import { useSubmitIdCard, useSubmitSelfie } from '@/hooks/use-exam-start';
import { normalizeApiError } from '@/services/api/api-error';
import { type CapturedImage, type IdentityVerification } from '@/types/exam-identity';

import { newSubmissionId } from './camera';
import { CameraCapture } from './CameraCapture';
import {
  DOCUMENT_VIEW,
  ID_CARD_LABEL,
  scoreText,
  statusView,
  submissionFailure,
} from './identity-model';

import styles from './Identity.module.css';

interface PanelProps {
  readonly examId: string;
  readonly verification: IdentityVerification | undefined;
  readonly loadError: boolean;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  /** The student may act (permission and a session that can start exams). */
  readonly canAct: boolean;
}

/**
 * Pre-exam identity verification: why it is needed, the server's current status, the selfie
 * capture and, when the exam asks for it, the ID card capture. Every status, score and decision
 * shown here comes from the server; nothing is decided in the browser.
 */
export function IdentityVerificationPanel(props: PanelProps) {
  const { verification } = props;
  if (verification === undefined) {
    return (
      <Card as="section" title="Identity verification">
        {props.loadError ? (
          <Alert status="error" title="We could not load your identity verification">
            You cannot start the exam until it loads.{' '}
            <Button variant="secondary" loading={props.refreshing} onClick={props.onRefresh}>
              Try again
            </Button>
          </Alert>
        ) : (
          <div aria-busy="true" aria-label="Loading your identity verification">
            <Skeleton height="var(--size-dashboard-card-min)" />
          </div>
        )}
      </Card>
    );
  }
  return <LoadedPanel {...props} verification={verification} />;
}

function LoadedPanel({
  examId,
  verification,
  refreshing,
  onRefresh,
  canAct,
}: PanelProps & { verification: IdentityVerification }) {
  const selfie = useSubmitSelfie(examId);
  const idCard = useSubmitIdCard(examId);
  const [selfieError, setSelfieError] = useState<string | null>(null);
  const [idCardError, setIdCardError] = useState<string | null>(null);
  // One submission id per captured picture: resending the same picture is never doubled.
  const ids = useRef(new WeakMap<CapturedImage, string>());
  const idFor = (image: CapturedImage, prefix: 'SELFIE' | 'IDCARD') => {
    const known = ids.current.get(image);
    if (known) return known;
    const created = newSubmissionId(prefix);
    ids.current.set(image, created);
    return created;
  };

  const submitSelfie = (image: CapturedImage) => {
    if (selfie.isPending) return;
    setSelfieError(null);
    selfie.mutate(
      { submissionId: idFor(image, 'SELFIE'), image },
      { onError: (error) => setSelfieError(submissionFailure(normalizeApiError(error), 'selfie')) },
    );
  };
  const submitIdCard = (image: CapturedImage) => {
    if (idCard.isPending) return;
    setIdCardError(null);
    idCard.mutate(
      { submissionId: idFor(image, 'IDCARD'), image },
      {
        onError: (error) =>
          setIdCardError(submissionFailure(normalizeApiError(error), 'ID card image')),
      },
    );
  };

  const view = statusView(verification);
  const card = verification.idCard;
  return (
    <Card as="section" title="Identity verification">
      <div className={styles.panel}>
        <p className={styles.intro}>
          To protect the exam, we confirm that the person taking it is the registered student. Your
          selfie is compared with your registered profile photo by our verification service and
          stored securely with this exam attempt.
        </p>

        {verification.required && (
          <>
            <div className={styles.statusRow}>
              <span>Status:</span>
              <Badge tone={view.tone} dot>
                {view.label}
              </Badge>
              {verification.faceMatchScore !== null && (
                <span className={styles.note}>
                  Match score reported by the verification service:{' '}
                  {scoreText(verification.faceMatchScore)}
                </span>
              )}
            </div>
            <p className={styles.message} role="status" aria-live="polite">
              {verification.message}
            </p>
            {!verification.profilePhotoAvailable && verification.status === 'PENDING' && (
              <Alert status="info" title="No registered profile photo">
                Your selfie cannot be compared automatically, so it will be sent for manual review.
                You can add a photo on your profile page before you take the selfie.
              </Alert>
            )}
            {verification.status === 'IN_PROGRESS' && (
              <Button variant="secondary" loading={refreshing} onClick={onRefresh}>
                Check the status again
              </Button>
            )}
          </>
        )}

        {verification.required && verification.selfie.canSubmit && (
          <div className={styles.section}>
            <h3 className={styles.sectionTitle}>Take your selfie</h3>
            <ul className={styles.tips}>
              <li>Face the camera in good, even light. Remove sunglasses, masks and hats.</li>
              <li>Make sure only your face is in the picture.</li>
              <li>
                Attempt {String(verification.selfie.submissions + 1)} of{' '}
                {String(verification.selfie.maxSubmissions)}.
              </li>
            </ul>
            {selfieError && (
              <Alert status="error" title="Your selfie was not verified">
                {selfieError}
              </Alert>
            )}
            <CameraCapture
              key={`selfie-${String(verification.selfie.submissions)}`}
              subject="selfie"
              facing="user"
              mirrored
              disabled={!canAct}
              submitting={selfie.isPending}
              onSubmit={submitSelfie}
            />
          </div>
        )}

        {card.requirement !== 'NOT_REQUIRED' && (
          <div className={styles.section}>
            <h3 className={styles.sectionTitle}>
              ID card ({ID_CARD_LABEL[card.requirement].toLowerCase()})
            </h3>
            <dl className={styles.facts}>
              <div>
                <dt>Status</dt>
                <dd>
                  <Badge tone={DOCUMENT_VIEW[card.documentStatus].tone} dot>
                    {DOCUMENT_VIEW[card.documentStatus].label}
                  </Badge>
                </dd>
              </div>
              {card.submittedAt && (
                <div>
                  <dt>Received at</dt>
                  <dd>{formatStudentDateTime(card.submittedAt)}</dd>
                </div>
              )}
            </dl>
            {card.submitted && (
              <p className={styles.note}>
                Your ID card image is stored with this exam for review. Receiving it does not mean
                your document has been checked.
              </p>
            )}
            {card.canSubmit && (
              <>
                <ul className={styles.tips}>
                  <li>Place the card on a flat, dark surface and fill most of the picture.</li>
                  <li>Make sure your name and photo are sharp and there is no glare.</li>
                </ul>
                {idCardError && (
                  <Alert status="error" title="Your ID card image was not sent">
                    {idCardError}
                  </Alert>
                )}
                <CameraCapture
                  key={`card-${card.submittedAt ?? 'none'}`}
                  subject="ID card"
                  facing="environment"
                  disabled={!canAct}
                  submitting={idCard.isPending}
                  onSubmit={submitIdCard}
                />
              </>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
