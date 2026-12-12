import { type ReactNode } from 'react';

import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { type StudentResult } from '@/types/exam-evaluation';

import {
  formatNumber,
  formatPercent,
  formatPublishedDate,
  QUALIFICATION_META,
  rankCards,
  rankOfText,
  rankText,
} from '../result-model';

import styles from '../StudentResult.module.css';

/**
 * The headline of the published result: exam and student, marks against the maximum, percentage,
 * percentile, status and the three ranks. Every value is the backend's.
 */
export function ResultSummary({
  result: view,
  actions,
}: {
  result: StudentResult;
  actions?: ReactNode;
}) {
  const { exam, student, result } = view;
  const status = QUALIFICATION_META[result.status];
  return (
    <>
      <Card>
        <div className={styles.summary}>
          <div className={styles.summaryHeader}>
            <div className={styles.title}>
              <h1>My exam result</h1>
              <p className={styles.muted}>
                {exam.name} · {exam.levelName}
                {exam.examCycle ? ` · ${exam.examCycle}` : ''}
              </p>
            </div>
            <Badge tone={status.tone} size="md">
              {status.label}
            </Badge>
          </div>

          <dl className={styles.facts} aria-label="Exam information">
            <div className={styles.fact}>
              <dt>Student</dt>
              <dd>{student.name}</dd>
            </div>
            {student.rollNumber ? (
              <div className={styles.fact}>
                <dt>Roll number</dt>
                <dd>{student.rollNumber}</dd>
              </div>
            ) : null}
            <div className={styles.fact}>
              <dt>Exam</dt>
              <dd>{exam.name}</dd>
            </div>
            <div className={styles.fact}>
              <dt>Level</dt>
              <dd>{exam.levelName}</dd>
            </div>
            {exam.examCycle ? (
              <div className={styles.fact}>
                <dt>Cycle</dt>
                <dd>{exam.examCycle}</dd>
              </div>
            ) : null}
          </dl>

          <dl className={styles.facts} aria-label="Performance summary">
            <div className={styles.fact}>
              <dt>Marks obtained</dt>
              <dd className={styles.score}>
                <span className={styles.scoreValue}>{formatNumber(result.marksObtained)}</span>
                <span className={styles.scoreMax}>/ {formatNumber(result.totalMarks)}</span>
              </dd>
            </div>
            <div className={styles.fact}>
              <dt>Percentage</dt>
              <dd>{formatPercent(result.percentage)}</dd>
            </div>
            <div className={styles.fact}>
              <dt>Percentile</dt>
              <dd>
                {result.percentile === null ? 'Not available' : formatNumber(result.percentile)}
              </dd>
            </div>
            <div className={styles.fact}>
              <dt>Published on</dt>
              <dd>{formatPublishedDate(result.publishedAt)}</dd>
            </div>
          </dl>
          {actions ? <div className={styles.actions}>{actions}</div> : null}
        </div>
      </Card>

      <Card as="section" aria-label="Ranks" title="Your rank">
        <ul className={styles.cards}>
          {rankCards(result).map((card) => (
            <li key={card.key} className={styles.fact}>
              <span className={styles.factLabel}>{card.label}</span>
              <strong className={styles.factValue}>
                {rankText(card)}
                {rankOfText(card) ? (
                  <span className={styles.factHint}> {rankOfText(card)}</span>
                ) : null}
              </strong>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
