import { CalendarClock, CircleCheckBig, Lock, type LucideIcon, UserPlus } from 'lucide-react';

import { type ExamPublicStatus } from '@/types/public-site';
import { type Tone } from '@/types/ui';

/**
 * How each backend-provided public status is presented. This maps labels and colours only;
 * which status an exam is in is always decided by the backend.
 */
export const EXAM_STATUS_META: Record<
  ExamPublicStatus,
  { label: string; tone: Tone; icon: LucideIcon; hint: string }
> = {
  upcoming: {
    label: 'Upcoming',
    tone: 'info',
    icon: CalendarClock,
    hint: 'Registration has not opened yet.',
  },
  'registration-open': {
    label: 'Registration open',
    tone: 'success',
    icon: UserPlus,
    hint: 'Registration is open now.',
  },
  'registration-closed': {
    label: 'Registration closed',
    tone: 'warning',
    icon: Lock,
    hint: 'The registration deadline has passed.',
  },
  completed: {
    label: 'Completed',
    tone: 'neutral',
    icon: CircleCheckBig,
    hint: 'This examination has finished.',
  },
};
