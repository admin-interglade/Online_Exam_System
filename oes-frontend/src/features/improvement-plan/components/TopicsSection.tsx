import { PartyPopper } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { type PlanTopic } from '@/types/improvement-plan';
import { cn } from '@/utils/class-names';

import { PLAN_CONTENT } from '../content/improvement-plan-content';
import { formatScore } from '../progress-model';
import { ProgressMeter } from './ProgressMeter';

import styles from '../ImprovementPlan.module.css';

function TopicCard({ topic }: { topic: PlanTopic }) {
  const copy = PLAN_CONTENT.topics;
  const achieved = topic.status === 'ACHIEVED';
  return (
    <li className={cn(styles.item, achieved && styles.achieved)}>
      <div className={styles.headerRow}>
        <h3 className={styles.itemTitle}>{topic.topicName}</h3>
        {achieved ? (
          <Badge tone="success" icon={<PartyPopper aria-hidden="true" />}>
            {copy.achievedBadge}
          </Badge>
        ) : (
          <Badge tone={topic.priority === 'HIGH' ? 'warning' : 'info'}>
            {copy.priority[topic.priority]}
          </Badge>
        )}
      </div>
      {topic.sectionName !== '' && topic.sectionName !== topic.topicName && (
        <p className={styles.muted}>{topic.sectionName}</p>
      )}
      <p className={styles.facts}>
        <span>
          {copy.previous}: {formatScore(topic.previousScore)}
        </span>
        <span>
          {copy.target}: {formatScore(topic.targetScore)}
        </span>
        <span>
          {copy.current}:{' '}
          {topic.currentScore === null ? copy.noCurrent : formatScore(topic.currentScore)}
        </span>
      </p>
      <ProgressMeter label={copy.progress} value={topic.progressPercentage} />
      {achieved && <p className={styles.message}>{copy.achieved}</p>}
      <p className={styles.facts}>
        <span>{copy.materials(topic.materialsCount)}</span>
        <span>{copy.tests(topic.practiceTestsCount)}</span>
      </p>
    </li>
  );
}

/** Each topic the plan works on: where it started, the target, progress and what is available. */
export function TopicsSection({
  topics,
  hasUnmapped,
}: {
  topics: readonly PlanTopic[];
  hasUnmapped: boolean;
}) {
  const copy = PLAN_CONTENT.topics;
  return (
    <Card as="section" aria-label={copy.title} title={copy.title}>
      {topics.length === 0 ? (
        <p className={styles.message}>{copy.empty}</p>
      ) : (
        <ul className={styles.grid}>
          {topics.map((topic) => (
            <TopicCard
              key={`${topic.sectionId ?? ''}:${topic.topicId ?? ''}:${topic.topicName}`}
              topic={topic}
            />
          ))}
        </ul>
      )}
      {hasUnmapped && <p className={styles.muted}>{copy.unmapped}</p>}
    </Card>
  );
}
