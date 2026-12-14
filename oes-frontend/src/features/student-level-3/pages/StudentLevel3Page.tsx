import { useState } from 'react';
import { Download, MapPin } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Spinner } from '@/components/loaders/Spinner';
import {
  ATTENDANCE_TEXT,
  describeLevel3Failure,
  formatClock,
  formatDay,
  formatInstant,
  type Level3Failure,
  NOT_ELIGIBLE_TEXT,
  saveBlob,
} from '@/features/level-3/level-3-model';
import { useConfirmAttendance, useStudentLevel3 } from '@/hooks/use-level-3';
import { level3StudentService } from '@/services/level-3/level-3-service';

import styles from '../Level3Student.module.css';

/**
 * The student's Level 3 in-person exam: the venue and slot, attendance confirmation and the
 * admit card. Whether the card can be downloaded is decided by the server; the button is a
 * convenience and a refusal is explained.
 */
export function StudentLevel3Page() {
  const level3 = useStudentLevel3();
  const confirm = useConfirmAttendance();
  const [failure, setFailure] = useState<Level3Failure | null>(null);
  const [downloading, setDownloading] = useState(false);

  if (level3.isPending) return <Spinner label="Loading your Level 3 details" />;
  if (level3.isError) {
    return (
      <ErrorState
        title="We couldn't load Level 3"
        message={describeLevel3Failure(level3.error, 'load').message}
        onRetry={() => void level3.refetch()}
      />
    );
  }
  const data = level3.data;
  const { allocation } = data;

  const confirmAttendance = () => {
    if (!allocation) return;
    setFailure(null);
    confirm.mutate(allocation.allocationId, {
      onError: (error) => {
        setFailure(describeLevel3Failure(error, 'confirm'));
      },
    });
  };

  const downloadCard = async () => {
    setFailure(null);
    setDownloading(true);
    try {
      saveBlob(await level3StudentService.downloadAdmitCard(), 'level-3-admit-card.pdf');
    } catch (error) {
      setFailure(describeLevel3Failure(error, 'download'));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title="Level 3 in-person exam"
        description="Your venue, attendance confirmation and admit card."
      />
      {failure && (
        <Alert status="error" title={failure.title}>
          {failure.message}
        </Alert>
      )}
      {!data.eligible || !allocation ? (
        <Alert
          status={data.eligible ? 'info' : 'warning'}
          title={data.eligible ? 'Your venue is not assigned yet' : 'Level 3 is not available'}
        >
          {data.eligible
            ? 'You are shortlisted for Level 3. Your venue and slot appear here as soon as they are allocated.'
            : NOT_ELIGIBLE_TEXT[data.reason ?? 'OTHER']}
        </Alert>
      ) : (
        <>
          <Alert status="success" title="You are shortlisted for Level 3">
            Congratulations! Your roll number is {allocation.rollNumber}.
          </Alert>
          <Card
            as="section"
            aria-label="Your exam venue"
            title={
              <span>
                <MapPin aria-hidden="true" /> {allocation.venueName}
              </span>
            }
          >
            <dl className={styles.detail}>
              <dt>Address</dt>
              <dd>
                {[allocation.address, allocation.city, allocation.state, allocation.pincode]
                  .filter(Boolean)
                  .join(', ')}
              </dd>
              <dt>Exam date</dt>
              <dd>{formatDay(allocation.examDate)}</dd>
              <dt>Reporting time</dt>
              <dd>{formatClock(allocation.reportingTime)}</dd>
              <dt>Exam time</dt>
              <dd>
                {formatClock(allocation.startTime)} – {formatClock(allocation.endTime)}
              </dd>
              <dt>Roll number</dt>
              <dd>{allocation.rollNumber}</dd>
            </dl>
          </Card>
          <Card as="section" aria-label="Attendance confirmation" title="Attendance confirmation">
            <div className={styles.actions}>
              {data.attendanceStatus === 'CONFIRMED' ? (
                <Badge tone={ATTENDANCE_TEXT.CONFIRMED.tone} dot>
                  {ATTENDANCE_TEXT.CONFIRMED.label}
                </Badge>
              ) : (
                <>
                  <Badge tone={ATTENDANCE_TEXT.PENDING.tone} dot>
                    {ATTENDANCE_TEXT.PENDING.label}
                  </Badge>
                  <Button
                    loading={confirm.isPending}
                    disabled={data.confirmation ? !data.confirmation.open : false}
                    onClick={confirmAttendance}
                  >
                    Confirm attendance
                  </Button>
                </>
              )}
            </div>
            {data.attendanceStatus !== 'CONFIRMED' && data.confirmation && (
              <p className={styles.muted}>
                {data.confirmation.open
                  ? data.confirmation.closesAt
                    ? `Confirm before ${formatInstant(data.confirmation.closesAt)}.`
                    : 'Please confirm that you will attend.'
                  : data.confirmation.opensAt && new Date(data.confirmation.opensAt) > new Date()
                    ? `Confirmation opens ${formatInstant(data.confirmation.opensAt)}.`
                    : 'The confirmation window is closed.'}
              </p>
            )}
          </Card>
          <Card as="section" aria-label="Admit card" title="Admit card">
            <div className={styles.actions}>
              <Button
                leadingIcon={<Download aria-hidden="true" />}
                loading={downloading}
                disabled={!data.admitCardAvailable}
                onClick={() => void downloadCard()}
              >
                Download admit card
              </Button>
            </div>
            {!data.admitCardAvailable && (
              <p className={styles.muted}>
                {data.attendanceStatus === 'CONFIRMED'
                  ? 'Your admit card is not published yet. You will be notified.'
                  : 'Confirm your attendance. Your admit card becomes available once it is published.'}
              </p>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
