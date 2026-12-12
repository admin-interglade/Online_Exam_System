import { normalizeApiError } from '@/services/api/api-error';
import {
  type Broadcast,
  type BroadcastChannel,
  type BroadcastContent,
  type BroadcastInput,
  type BroadcastUpdate,
  type PreviewRequest,
  type SendMode,
  type TargetType,
} from '@/types/broadcasts';

/** State and rules of the broadcast form. The backend repeats every check when it is submitted. */

export interface BroadcastValues extends Record<string, unknown> {
  title: string;
  message: string;
  targetType: TargetType | null;
  schoolIds: string[];
  categoryIds: string[];
  examLevelIds: string[];
  channels: BroadcastChannel[];
  sendMode: SendMode;
  scheduledDate: string | null;
  scheduledTime: string | null;
}

export const EMPTY_BROADCAST: BroadcastValues = {
  title: '',
  message: '',
  targetType: null,
  schoolIds: [],
  categoryIds: [],
  examLevelIds: [],
  channels: [],
  sendMode: 'IMMEDIATE',
  scheduledDate: null,
  scheduledTime: null,
};

export const FALLBACK_LIMITS = { title: 200, message: 2000 } as const;

export type TargetList = 'schoolIds' | 'categoryIds' | 'examLevelIds';

const LISTS_BY_TYPE: Readonly<Record<TargetType, readonly TargetList[]>> = {
  ALL: [],
  SCHOOL: ['schoolIds'],
  CATEGORY: ['categoryIds'],
  LEVEL: ['examLevelIds'],
  COMBINATION: ['schoolIds', 'categoryIds', 'examLevelIds'],
};

/** Which selectors a target audience shows. */
export function listsFor(targetType: TargetType | null): readonly TargetList[] {
  return targetType ? LISTS_BY_TYPE[targetType] : [];
}

export function valuesFromBroadcast(broadcast: Broadcast): BroadcastValues {
  return {
    title: broadcast.title,
    message: broadcast.message,
    targetType: broadcast.targetType,
    schoolIds: broadcast.targets.schools.map((item) => item.id),
    categoryIds: broadcast.targets.categories.map((item) => item.id),
    examLevelIds: broadcast.targets.examLevels.map((item) => item.id),
    channels: [...broadcast.channels],
    sendMode: broadcast.sendMode,
    scheduledDate: broadcast.scheduledDate,
    scheduledTime: broadcast.scheduledTime,
  };
}

/** The targeting exactly as it is sent: lists the target type does not use are empty. */
export function toTargeting(values: BroadcastValues): PreviewRequest | null {
  if (!values.targetType) return null;
  const used = listsFor(values.targetType);
  const pick = (list: TargetList) => (used.includes(list) ? [...values[list]].sort() : []);
  return {
    targetType: values.targetType,
    schoolIds: pick('schoolIds'),
    categoryIds: pick('categoryIds'),
    examLevelIds: pick('examLevelIds'),
    channels: [...values.channels].sort(),
  };
}

/**
 * Identifies an audience and its channels. A preview belongs to the key it was made for; when the
 * form's key differs, the audience must be previewed again before sending.
 */
export function targetingKey(values: BroadcastValues): string {
  return JSON.stringify(toTargeting(values));
}

/** Now as `YYYY-MM-DDTHH:mm` in a time zone, comparable with a form date and time as text. */
export function localNow(timeZone: string, now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('sv-SE', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .format(now)
      .replace(' ', 'T');
  } catch {
    return now.toISOString().slice(0, 16);
  }
}

export type BroadcastErrors = Partial<Record<keyof BroadcastValues, string>>;

/** Every problem of the form, checked on submit (fields depend on each other). */
export function validateBroadcast(
  values: BroadcastValues,
  limits: { title: number; message: number },
  timeZone: string,
  now: Date = new Date(),
): BroadcastErrors {
  const errors: BroadcastErrors = {};
  const title = values.title.trim();
  if (title === '') errors.title = 'Enter a title.';
  else if (title.length > limits.title) {
    errors.title = `Use at most ${String(limits.title)} characters.`;
  }
  if (values.message.trim() === '') errors.message = 'Enter the message.';
  else if (values.message.length > limits.message) {
    errors.message = `Use at most ${String(limits.message)} characters.`;
  }
  if (!values.targetType) errors.targetType = 'Choose who receives the announcement.';
  else if (values.targetType === 'COMBINATION') {
    const used = listsFor('COMBINATION').filter((list) => values[list].length > 0);
    if (used.length < 2) {
      errors.targetType = 'A combination needs at least two of: schools, categories, exam levels.';
    }
  } else {
    for (const list of listsFor(values.targetType)) {
      if (values[list].length === 0) errors[list] = 'Select at least one.';
    }
  }
  if (values.channels.length === 0) errors.channels = 'Select at least one channel.';
  if (values.sendMode === 'SCHEDULED') {
    if (!values.scheduledDate) errors.scheduledDate = 'Choose the date.';
    if (!values.scheduledTime) errors.scheduledTime = 'Choose the time.';
    if (
      values.scheduledDate &&
      values.scheduledTime &&
      `${values.scheduledDate}T${values.scheduledTime}` <= localNow(timeZone, now)
    ) {
      errors.scheduledTime = `Choose a date and time in the future (${timeZone}).`;
    }
  }
  return errors;
}

function toContent(values: BroadcastValues): BroadcastContent {
  const targeting = toTargeting(values);
  if (!targeting) throw new Error('A broadcast needs a target audience.');
  return {
    title: values.title.trim(),
    message: values.message,
    targetType: targeting.targetType,
    schoolIds: targeting.schoolIds,
    categoryIds: targeting.categoryIds,
    examLevelIds: targeting.examLevelIds,
    channels: targeting.channels,
  };
}

export function toInput(values: BroadcastValues, clientRequestId: string): BroadcastInput {
  const content = toContent(values);
  return values.sendMode === 'SCHEDULED'
    ? {
        ...content,
        sendMode: 'SCHEDULED',
        scheduledDate: values.scheduledDate ?? '',
        scheduledTime: values.scheduledTime ?? '',
        clientRequestId,
      }
    : { ...content, sendMode: 'IMMEDIATE', clientRequestId };
}

export function toUpdate(values: BroadcastValues): BroadcastUpdate {
  return {
    ...toContent(values),
    scheduledDate: values.scheduledDate ?? '',
    scheduledTime: values.scheduledTime ?? '',
  };
}

/** Field errors from a rejected request (`body.title` → `title`). */
export function broadcastServerErrors(error: unknown): BroadcastErrors {
  const apiError = normalizeApiError(error);
  if (apiError.kind !== 'validation') return {};
  const errors: BroadcastErrors = {};
  for (const { field, issue } of apiError.fieldErrors) {
    const key = field.replace(/^body\./, '');
    if (key in EMPTY_BROADCAST) errors[key as keyof BroadcastValues] = issue;
  }
  return errors;
}

export function saveFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  switch (apiError.kind) {
    case 'validation':
      return 'Check the highlighted fields and try again.';
    case 'conflict':
      return 'This broadcast has already started, so it can no longer be changed.';
    case 'forbidden':
      return 'You do not have permission to send broadcasts.';
    case 'network':
      return 'The server could not be reached. Check your connection and try again.';
    default:
      return 'The broadcast could not be saved. Try again.';
  }
}
