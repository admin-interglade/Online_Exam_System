import { useState } from 'react';

import { Button } from '@/components/buttons/Button';
import { Modal } from '@/components/modals/Modal';
import { useRefreshEvent, useScheduleExamEvent } from '@/hooks/use-exam-scheduling';
import { useNotify } from '@/hooks/use-notify';
import { normalizeApiError } from '@/services/api/api-error';
import { type ExamEventDetail } from '@/types/exam-scheduling';

import {
  describeSchedulingFailure,
  formatWindow,
  parseIssue,
  type SchedulingFailure,
} from '../scheduling-model';
import { FailureAlert } from './FailureAlert';

/**
 * Schedules a draft: registration then follows its dates. The backend decides whether the event
 * can be scheduled; when it cannot (422) its reasons are listed here.
 */
export function ScheduleDialog({
  event,
  timeZone,
  onClose,
  onScheduled,
}: {
  event: ExamEventDetail;
  timeZone: string;
  onClose: () => void;
  onScheduled?: () => void;
}) {
  const schedule = useScheduleExamEvent(event.id);
  const refresh = useRefreshEvent();
  const notify = useNotify();
  const [failure, setFailure] = useState<{ value: SchedulingFailure; issues: string[] } | null>(
    null,
  );

  const confirm = () => {
    if (schedule.isPending) return;
    setFailure(null);
    schedule.mutate(event.updatedAt, {
      onSuccess: () => {
        notify.success(`${event.name} is scheduled.`, { title: 'Event scheduled' });
        onClose();
        onScheduled?.();
      },
      onError: (error) => {
        const apiError = normalizeApiError(error);
        const described = describeSchedulingFailure(apiError, 'schedule');
        setFailure({
          value: described,
          issues: apiError.fieldErrors.map((item) => parseIssue(item.issue).text || item.issue),
        });
        if (described.reload) void refresh(event.id);
      },
    });
  };

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={schedule.isPending}
      title={`Schedule ${event.name}?`}
      description={`${formatWindow(event.startsAt, event.endsAt, timeZone)} (${timeZone}). Registration follows the dates you set.`}
      footer={
        <>
          <Button variant="secondary" disabled={schedule.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={schedule.isPending} onClick={confirm}>
            Schedule event
          </Button>
        </>
      }
    >
      {failure && <FailureAlert failure={failure.value} issues={failure.issues} />}
      <p>
        Once scheduled the event can only be renamed; dates change through Reschedule, and it can be
        cancelled.
      </p>
    </Modal>
  );
}
