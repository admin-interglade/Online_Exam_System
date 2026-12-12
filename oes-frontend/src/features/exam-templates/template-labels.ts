import {
  type Difficulty,
  type ExamTemplate,
  type NavigationMode,
  type ProgressionType,
  type TemplateType,
  type TemplateVersionStatus,
} from '@/types/exam-templates';

export const TYPE_LABEL: Readonly<Record<TemplateType, string>> = {
  PRACTICE: 'Practice',
  ACTUAL: 'Actual exam',
};

export const NAVIGATION_LABEL: Readonly<Record<NavigationMode, string>> = {
  FREE: 'Free navigation',
  LOCKED_SEQUENTIAL: 'Locked sequential navigation',
};

/** What each navigation mode means for a student. The backend enforces it during the exam. */
export const NAVIGATION_SUMMARY: Readonly<Record<NavigationMode, string>> = {
  FREE: 'Students can open the sections in any order and return to an earlier section until the exam ends.',
  LOCKED_SEQUENTIAL:
    'Students take the sections in the order listed. Once they leave a section it is locked and they cannot return to it.',
};

export const PROGRESSION_LABEL: Readonly<Record<ProgressionType, string>> = {
  NONE: 'No rank or percentile requirement',
  RANK: 'Qualifying rank',
  PERCENTILE: 'Qualifying percentile',
};

export const DIFFICULTY_LABEL: Readonly<Record<Difficulty, string>> = {
  EASY: 'Easy',
  MEDIUM: 'Medium',
  HARD: 'Hard',
};

const STATUS_LABEL: Readonly<Record<string, string>> = { DRAFT: 'Draft', PUBLISHED: 'Published' };

/** A status the screen does not know yet is shown as the backend named it. */
export function statusLabel(status: TemplateVersionStatus): string {
  return (
    STATUS_LABEL[status] ??
    status.charAt(0).toUpperCase() + status.slice(1).toLowerCase().replace(/_/g, ' ')
  );
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export const formatMinutes = (minutes: number) =>
  `${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}`;

/** The passing criteria of a saved version, as stored. No score is calculated here. */
export function passingSummary(template: ExamTemplate): string {
  const parts: string[] = [];
  if (template.passing.overallPercentage !== null) {
    parts.push(`Overall ${String(template.passing.overallPercentage)}%`);
  }
  const cutoffs = template.sections.filter((section) => section.minimumScore !== null).length;
  if (cutoffs > 0) {
    parts.push(`minimum score in ${String(cutoffs)} ${cutoffs === 1 ? 'section' : 'sections'}`);
  }
  return parts.length > 0 ? parts.join(', ') : 'Not set';
}

/** The stored progression requirement. How it combines with passing is the backend's rule. */
export function progressionSummary(template: ExamTemplate): string {
  const { type, value } = template.progression;
  if (type === 'NONE' || value === null) return 'Not set';
  return type === 'RANK'
    ? `Rank ${String(value)} or better`
    : `Percentile ${String(value)} or above`;
}
