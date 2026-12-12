import { Lock } from 'lucide-react';

import { type RunnerSection } from '@/types/exam-runner';
import { cn } from '@/utils/class-names';

import styles from '../ExamRunner.module.css';

interface SectionTabsProps {
  sections: readonly RunnerSection[];
  activeSectionId: string | null;
  disabled: boolean;
  onSelect: (sectionId: string) => void;
}

/**
 * One tab per section with its completion. A section the server keeps closed is marked, not
 * hidden: choosing it explains why (the server decides, whatever is shown here).
 */
export function SectionTabs({ sections, activeSectionId, disabled, onSelect }: SectionTabsProps) {
  return (
    <nav aria-label="Exam sections" className={styles.tabs}>
      {sections.map((section) => {
        const current = section.sectionId === activeSectionId;
        return (
          <button
            key={section.sectionId}
            type="button"
            className={cn(
              styles.tab,
              current && styles.tabActive,
              !section.accessible && styles.tabClosed,
            )}
            aria-current={current ? 'true' : undefined}
            aria-disabled={!section.accessible || undefined}
            disabled={disabled}
            onClick={() => {
              onSelect(section.sectionId);
            }}
          >
            {!section.accessible ? <Lock aria-hidden="true" /> : null}
            <span>{section.name}</span>
            <span className={styles.tabCount}>
              {section.answeredCount}/{section.questionCount} answered
            </span>
          </button>
        );
      })}
    </nav>
  );
}
