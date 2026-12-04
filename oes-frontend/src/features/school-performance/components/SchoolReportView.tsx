import { Card } from '@/components/common/Card';
import { METRICS, type SchoolDetail } from '@/types/school-performance';

import {
  formatCount,
  formatInstant,
  formatMetric,
  formatPercent,
  METRIC_SHORT_LABELS,
  NO_DATA,
  RANK_STATUS_LABELS,
} from '../performance-model';

import styles from '../SchoolPerformance.module.css';

interface SchoolReportViewProps {
  report: SchoolDetail;
  timeZone?: string;
}

/**
 * One school's performance report: the four metrics with the school's rank and the organization
 * figure, qualifiers per level, each exam, and (with one exam selected) its sections. Aggregates
 * only — used by the Organization Admin's school detail and by the report shared with the
 * school's admins.
 */
export function SchoolReportView({ report, timeZone }: SchoolReportViewProps) {
  const organization = {
    AVERAGE_SCORE: formatPercent(report.organization.averageScore),
    PASS_RATE: formatPercent(report.organization.passRate),
    PARTICIPATION: formatPercent(report.organization.participationRate),
    QUALIFIERS: null,
  } as const;

  return (
    <div className={styles.stackLarge}>
      <p className={styles.muted}>
        Exams that started {report.filters.period.from} to {report.filters.period.to}. Generated{' '}
        {formatInstant(report.generatedAt, timeZone)}.
      </p>
      <div className={styles.statGrid}>
        {METRICS.map((metric) => {
          const rank = report.ranks[metric];
          return (
            <Card key={metric}>
              <p className={styles.statLabel}>{METRIC_SHORT_LABELS[metric]}</p>
              <p className={styles.statValue}>{formatMetric(metric, rank.value)}</p>
              <p className={styles.muted}>
                {rank.rank === null
                  ? RANK_STATUS_LABELS[rank.status]
                  : `Rank ${String(rank.rank)} of ${String(rank.rankedSchools)}`}
                {organization[metric] ? ` · All schools ${organization[metric]}` : ''}
              </p>
            </Card>
          );
        })}
      </div>
      <p className={styles.muted}>
        {formatCount(report.figures.appeared)} of {formatCount(report.figures.registered)}{' '}
        registered students appeared ({formatCount(report.figures.absent)} absent);{' '}
        {formatCount(report.figures.passed)} of {formatCount(report.figures.results)} published
        results passed.
      </p>

      <section className={styles.stack}>
        <h2 className={styles.sectionTitle}>Qualifiers by level</h2>
        {report.qualifiersByLevel.length === 0 ? (
          <p className={styles.muted}>No published results yet.</p>
        ) : (
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <caption className="srOnly">Qualifiers by level</caption>
              <thead>
                <tr>
                  <th scope="col">Level</th>
                  <th scope="col">Qualifies for</th>
                  <th scope="col" className={styles.numeric}>
                    Students with results
                  </th>
                  <th scope="col" className={styles.numeric}>
                    Qualifiers
                  </th>
                  <th scope="col" className={styles.numeric}>
                    Rate
                  </th>
                </tr>
              </thead>
              <tbody>
                {report.qualifiersByLevel.map((line) => (
                  <tr key={line.level.id}>
                    <th scope="row">{line.level.name}</th>
                    <td>{line.nextLevel?.name ?? 'Top level'}</td>
                    <td className={styles.numeric}>{formatCount(line.studentsWithResults)}</td>
                    <td className={styles.numeric}>
                      {line.nextLevel ? formatCount(line.qualifiers) : NO_DATA}
                    </td>
                    <td className={styles.numeric}>{formatPercent(line.qualificationRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={styles.stack}>
        <h2 className={styles.sectionTitle}>Exams</h2>
        {report.exams.length === 0 ? (
          <p className={styles.muted}>No exams in this period.</p>
        ) : (
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <caption className="srOnly">Performance per exam</caption>
              <thead>
                <tr>
                  <th scope="col">Exam</th>
                  <th scope="col" className={styles.numeric}>
                    Participation
                  </th>
                  <th scope="col" className={styles.numeric}>
                    Pass %
                  </th>
                  <th scope="col" className={styles.numeric}>
                    Average score
                  </th>
                </tr>
              </thead>
              <tbody>
                {report.exams.map((line) => (
                  <tr key={line.exam.id}>
                    <th scope="row">
                      {line.exam.title} ({line.exam.code}) · {line.exam.level}
                    </th>
                    <td className={styles.numeric}>
                      {formatPercent(line.participationRate)} ({formatCount(line.appeared)}/
                      {formatCount(line.registered)})
                    </td>
                    <td className={styles.numeric}>{formatPercent(line.passRate)}</td>
                    <td className={styles.numeric}>{formatPercent(line.averageScore)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={styles.stack}>
        <h2 className={styles.sectionTitle}>Sections</h2>
        {report.sections === null ? (
          <p className={styles.muted}>Choose one exam to see section averages.</p>
        ) : (
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <caption className="srOnly">
                Section averages for {report.sections.exam.title}
              </caption>
              <thead>
                <tr>
                  <th scope="col">Section</th>
                  <th scope="col" className={styles.numeric}>
                    This school
                  </th>
                  <th scope="col" className={styles.numeric}>
                    All schools
                  </th>
                </tr>
              </thead>
              <tbody>
                {report.sections.names.map((name, index) => (
                  <tr key={name}>
                    <th scope="row">{name}</th>
                    <td className={styles.numeric}>
                      {formatPercent(report.sections?.school.cells[index]?.average ?? null)}
                    </td>
                    <td className={styles.numeric}>
                      {formatPercent(report.sections?.organization.cells[index]?.average ?? null)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
