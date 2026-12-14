import { type PaletteStatus, type RunnerQuestion, type RunnerSection } from '@/types/exam-runner';
import { cn } from '@/utils/class-names';

import { PALETTE_LABELS, PALETTE_ORDER } from '../runner-model';

import styles from '../ExamRunner.module.css';

interface QuestionPaletteProps {
  sections: readonly RunnerSection[];
  questions: readonly RunnerQuestion[];
  activeId: string;
  unsaved: ReadonlySet<string>;
  disabled: boolean;
  onSelect: (questionId: string) => void;
}

const STATUS_CLASS: Readonly<Record<PaletteStatus, string>> = {
  NOT_VISITED: styles.sNotVisited ?? '',
  NOT_ANSWERED: styles.sNotAnswered ?? '',
  ANSWERED: styles.sAnswered ?? '',
  MARKED_FOR_REVIEW: styles.sMarked ?? '',
  ANSWERED_MARKED_FOR_REVIEW: styles.sAnsweredMarked ?? '',
};

/** Questions grouped by section. The statuses are the server's; nothing is derived here. */
export function QuestionPalette({
  sections,
  questions,
  activeId,
  unsaved,
  disabled,
  onSelect,
}: QuestionPaletteProps) {
  return (
    <aside className={styles.palette} aria-label="Question palette">
      <h2 className={styles.paletteTitle}>Question palette</h2>
      {sections.map((section) => (
        <div key={section.sectionId} className={styles.paletteGroup}>
          <h3 className={styles.paletteSection}>{section.name}</h3>
          <ul className={styles.paletteGrid}>
            {questions
              .filter((question) => question.sectionId === section.sectionId)
              .map((question) => (
                <li key={question.questionId}>
                  <button
                    type="button"
                    className={cn(
                      styles.paletteItem,
                      STATUS_CLASS[question.status],
                      question.questionId === activeId && styles.paletteActive,
                      !question.accessible && styles.paletteClosed,
                    )}
                    aria-label={`Question ${String(question.questionNumber)}, ${PALETTE_LABELS[question.status]}${unsaved.has(question.questionId) ? ', not saved yet' : ''}`}
                    aria-current={question.questionId === activeId ? 'true' : undefined}
                    aria-disabled={!question.accessible || undefined}
                    disabled={disabled}
                    onClick={() => {
                      onSelect(question.questionId);
                    }}
                  >
                    {question.questionNumber}
                  </button>
                </li>
              ))}
          </ul>
        </div>
      ))}
      <ul className={styles.legend} aria-label="Palette legend">
        {PALETTE_ORDER.map((status) => (
          <li key={status}>
            <span className={cn(styles.legendSwatch, STATUS_CLASS[status])} aria-hidden="true" />
            {PALETTE_LABELS[status]}
          </li>
        ))}
      </ul>
    </aside>
  );
}
