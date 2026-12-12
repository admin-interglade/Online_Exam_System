import { type MaterialStatus } from '@/types/study-materials';
import { type Tone } from '@/types/ui';

export const STATUS_TONE: Readonly<Record<MaterialStatus, Tone>> = {
  DRAFT: 'neutral',
  PUBLISHED: 'success',
  ARCHIVED: 'warning',
};

const DATE_TIME = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

export function formatDateTime(iso: string | null): string {
  return iso === null ? '—' : DATE_TIME.format(new Date(iso));
}

export function formatDate(iso: string | null): string {
  return iso === null ? '—' : DATE.format(new Date(iso));
}
