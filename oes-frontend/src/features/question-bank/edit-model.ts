import { normalizeApiError } from '@/services/api/api-error';
import { type Difficulty, type QuestionDetail, type QuestionUpdate } from '@/types/question-bank';

/** The editable values of a question as form strings. */
export interface EditValues {
  stem: string;
  explanation: string;
  difficulty: Difficulty;
  topic: string;
  examLevelId: string | null;
  marks: string;
}

export const LIMITS = { stem: 5000, explanation: 5000, topic: 100, maxMarks: 1000 } as const;

export function toValues(question: QuestionDetail): EditValues {
  return {
    stem: question.stem,
    explanation: question.explanation ?? '',
    difficulty: question.difficulty,
    topic: question.topic ?? '',
    examLevelId: question.examLevel?.id ?? null,
    marks: String(question.marks),
  };
}

export type EditErrors = Partial<Record<keyof EditValues, string>>;

export function checkValues(values: EditValues): EditErrors {
  const errors: EditErrors = {};
  if (values.stem.trim() === '') errors.stem = 'Enter the question text.';
  else if (values.stem.length > LIMITS.stem) errors.stem = 'The question text is too long.';
  if (values.explanation.length > LIMITS.explanation) {
    errors.explanation = 'The explanation is too long.';
  }
  if (values.topic.trim().length > LIMITS.topic) errors.topic = 'The topic is too long.';
  const marks = Number(values.marks);
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(values.marks.trim()) || marks <= 0 || marks > LIMITS.maxMarks) {
    errors.marks = `Marks must be above 0 and at most ${String(LIMITS.maxMarks)}, with at most two decimals.`;
  }
  return errors;
}

/** Only the fields that changed are sent, with the `updatedAt` the form was based on. */
export function toUpdate(question: QuestionDetail, values: EditValues): QuestionUpdate | null {
  const before = toValues(question);
  const update: { -readonly [K in keyof QuestionUpdate]: QuestionUpdate[K] } = {
    expectedUpdatedAt: question.updatedAt,
  };
  if (values.stem.trim() !== before.stem) update.stem = values.stem.trim();
  if (values.explanation.trim() !== before.explanation) {
    update.explanation = values.explanation.trim() === '' ? null : values.explanation.trim();
  }
  if (values.difficulty !== before.difficulty) update.difficulty = values.difficulty;
  if (values.topic.trim() !== before.topic) {
    update.topic = values.topic.trim() === '' ? null : values.topic.trim();
  }
  if (values.examLevelId !== before.examLevelId) update.examLevelId = values.examLevelId;
  if (Number(values.marks) !== question.marks) update.marks = Number(values.marks);
  return Object.keys(update).length > 1 ? update : null;
}

/** User-facing text for a failed save; backend messages are never shown verbatim. */
export function describeSaveFailure(error: unknown): {
  title: string;
  message: string;
  reload: boolean;
} {
  const failure = normalizeApiError(error);
  if (failure.code === 'QUESTION_REVIEW_LOCKED') {
    return {
      title: 'The question is approved',
      message: 'Approved questions can only be activated or deactivated. Reload to see it.',
      reload: true,
    };
  }
  if (failure.kind === 'conflict') {
    return {
      title: 'Changed by someone else',
      message:
        'This question was changed after you opened it. Reload it and make your change again.',
      reload: true,
    };
  }
  if (failure.kind === 'forbidden') {
    return {
      title: 'No permission',
      message: 'You do not have permission to change questions.',
      reload: false,
    };
  }
  if (failure.kind === 'validation') {
    return {
      title: 'Check the values',
      message: 'Some values were not accepted. Check them and save again.',
      reload: false,
    };
  }
  return {
    title: 'Not saved',
    message: 'The question could not be saved. Try again.',
    reload: false,
  };
}
