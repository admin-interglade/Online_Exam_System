import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { formatPercent } from '@/features/practice-test/practice-model';
import {
  type AnalyticsSection,
  type AnalyticsThresholds,
  type TopicPerformance,
} from '@/types/student-results';

import { thresholdNote, TOPIC_LEVEL_TEXT } from '../results-model';

import styles from '../StudentResults.module.css';

/**
 * Accuracy per topic, from the questions of all matching practice tests. A topic is rated only
 * when the backend says there is enough data. Weak topics are listed first; every rating has a
 * text label, and the accuracy is a number as well as a bar.
 */
export function TopicPerformanceSection({
  available,
  topics,
  thresholds,
}: {
  available: boolean;
  topics: readonly TopicPerformance[];
  thresholds: AnalyticsThresholds;
}) {
  if (!available) {
    return (
      <Card as="section" title="Topic-wise performance">
        <p className={styles.note}>
          Topic-level analytics are not available yet. More completed practice tests with topic data
          are required.
        </p>
      </Card>
    );
  }
  const weak = topics.filter((topic) => topic.level === 'WEAK');
  const rated = topics.some((topic) => topic.level !== 'INSUFFICIENT_DATA');
  return (
    <Card as="section" title="Topic-wise performance">
      <div className={styles.stack}>
        <section aria-labelledby="weak-topics-heading" className={styles.stack}>
          <h3 id="weak-topics-heading" className={styles.subheading}>
            Topics that may need improvement
          </h3>
          {weak.length > 0 ? (
            <ul className={styles.weakList}>
              {weak.map((topic) => (
                <li key={topic.topic}>
                  <strong>{topic.topic}</strong>: {formatPercent(topic.accuracyPercentage)} accuracy
                  ({topic.correctCount} of {topic.totalQuestions} correct)
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.note}>
              {rated
                ? 'No topic is rated as needing improvement right now.'
                : 'There is not enough data yet to rate any topic.'}
            </p>
          )}
        </section>

        <p className={styles.note}>{thresholdNote(thresholds)}</p>

        <div className={styles.tableWrap}>
          <table className={styles.dataTable}>
            <caption className="srOnly">Performance in each topic</caption>
            <thead>
              <tr>
                <th scope="col">Topic</th>
                <th scope="col">Questions</th>
                <th scope="col">Correct</th>
                <th scope="col">Incorrect</th>
                <th scope="col">Unanswered</th>
                <th scope="col">Accuracy</th>
                <th scope="col">Rating</th>
              </tr>
            </thead>
            <tbody>
              {topics.map((topic) => {
                const level = TOPIC_LEVEL_TEXT[topic.level];
                return (
                  <tr key={topic.topic}>
                    <th scope="row">{topic.topic}</th>
                    <td>{topic.totalQuestions}</td>
                    <td>{topic.correctCount}</td>
                    <td>{topic.incorrectCount}</td>
                    <td>{topic.unansweredCount}</td>
                    <td>
                      <span className={styles.accuracy}>
                        <progress
                          className={styles.accuracyBar}
                          max={100}
                          value={topic.accuracyPercentage}
                          aria-label={`${topic.topic} accuracy`}
                        />
                        <span>{formatPercent(topic.accuracyPercentage)}</span>
                      </span>
                    </td>
                    <td>
                      <Badge tone={level.tone} dot>
                        {level.label}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </Card>
  );
}

/** Practice tests have no sections; the screen says so instead of inventing data. */
export function SectionPerformanceSection({
  available,
  sections,
}: {
  available: boolean;
  sections: readonly AnalyticsSection[];
}) {
  return (
    <Card as="section" title="Section-wise performance">
      {!available ? (
        <p className={styles.note}>Section-wise performance is not available for practice tests.</p>
      ) : sections.length === 0 ? (
        <p className={styles.note}>There are no section results yet.</p>
      ) : (
        <ul className={styles.weakList}>
          {sections.map((section) => (
            <li key={section.sectionName}>
              <strong>{section.sectionName}</strong>
              {section.accuracyPercentage !== null &&
                `: ${formatPercent(section.accuracyPercentage)} accuracy`}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
