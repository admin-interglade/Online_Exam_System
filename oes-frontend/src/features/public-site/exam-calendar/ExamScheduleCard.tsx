import { ArrowRight } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { CtaLink } from '@/components/buttons/CtaLink';
import { Badge } from '@/components/common/Badge';
import { type PublicExamSchedule } from '@/types/public-site';
import { cn } from '@/utils/class-names';
import {
  formatZonedDateRange,
  formatZonedDateTime,
  getTimeZoneNames,
  getZonedDateParts,
} from '@/utils/date-time';

import { EXAM_STATUS_META } from '../content/exam-status';

import styles from './ExamScheduleCard.module.css';

export interface ExamScheduleCardProps {
  schedule: PublicExamSchedule;
  /** Level of the exam name heading, one below the surrounding month heading. */
  headingLevel?: 3 | 4;
}

const STATUS_CLASS: Record<PublicExamSchedule['status'], string | undefined> = {
  upcoming: styles.upcoming,
  'registration-open': styles.registrationOpen,
  'registration-closed': styles.registrationClosed,
  completed: styles.completed,
};

function registrationHref(examId: string): string {
  return `${ROUTES.REGISTER}?${new URLSearchParams({ exam: examId }).toString()}`;
}

/** One published exam: date tile, status, key dates in the exam's own time zone, and CTA. */
export function ExamScheduleCard({ schedule, headingLevel = 3 }: ExamScheduleCardProps) {
  const Heading = `h${headingLevel}` as const;
  const { timeZone } = schedule;
  const status = EXAM_STATUS_META[schedule.status];
  const StatusIcon = status.icon;
  const tile = getZonedDateParts(schedule.examStartsAt, timeZone);
  const zone = getTimeZoneNames(schedule.examStartsAt, timeZone);
  const titleId = `exam-${schedule.id}-title`;

  return (
    <article
      aria-labelledby={titleId}
      className={cn(
        styles.card,
        STATUS_CLASS[schedule.status],
        schedule.status === 'completed' && styles.past,
      )}
    >
      <div className={styles.tile} aria-hidden="true">
        <span className={styles.tileMonth}>{tile.month}</span>
        <span className={styles.tileDay}>{tile.day}</span>
        <span className={styles.tileYear}>{tile.year}</span>
      </div>

      <div className={styles.body}>
        <div className={styles.meta}>
          <span className={styles.level}>{schedule.level.name}</span>
          <Badge tone={status.tone} icon={<StatusIcon />}>
            {status.label}
          </Badge>
        </div>

        <Heading id={titleId} className={styles.title}>
          {schedule.name}
        </Heading>

        <p className={styles.categories}>
          {schedule.categories.length > 0 ? (
            <>
              <span className="srOnly">Open to: </span>
              {schedule.categories.map((category) => (
                <span key={category.id} className={styles.chip}>
                  {category.name}
                </span>
              ))}
            </>
          ) : (
            <span className={styles.chip}>Open to all categories</span>
          )}
        </p>

        <dl className={styles.facts}>
          <div className={styles.fact}>
            <dt>Exam window</dt>
            <dd>{formatZonedDateRange(schedule.examStartsAt, schedule.examEndsAt, timeZone)}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Registration opens</dt>
            <dd>
              {schedule.registrationOpensAt
                ? formatZonedDateTime(schedule.registrationOpensAt, timeZone)
                : 'To be announced'}
            </dd>
          </div>
          <div
            className={cn(styles.fact, schedule.status === 'registration-open' && styles.urgent)}
          >
            <dt>Registration deadline</dt>
            <dd>{formatZonedDateTime(schedule.registrationClosesAt, timeZone)}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Time zone</dt>
            <dd>
              <abbr title={zone.long}>{zone.short}</abbr>
              <span className={styles.zoneId}> · {timeZone}</span>
            </dd>
          </div>
        </dl>

        <div className={styles.footer}>
          <p className={styles.hint}>{status.hint}</p>
          {schedule.canRegister && (
            <CtaLink to={registrationHref(schedule.id)} trailingIcon={<ArrowRight />}>
              Register <span className="srOnly">for {schedule.name}</span>
            </CtaLink>
          )}
        </div>
      </div>
    </article>
  );
}
