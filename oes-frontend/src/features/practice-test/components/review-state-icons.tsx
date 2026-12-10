import { type ReactNode } from 'react';
import { Check, CircleMinus, X } from 'lucide-react';

import { type ReviewOutcome } from '@/types/practice-test';

/** One icon per review state. Always shown together with the state's text, never alone. */
export const REVIEW_STATE_ICON: Record<ReviewOutcome, ReactNode> = {
  CORRECT: <Check aria-hidden="true" />,
  INCORRECT: <X aria-hidden="true" />,
  SKIPPED: <CircleMinus aria-hidden="true" />,
};
