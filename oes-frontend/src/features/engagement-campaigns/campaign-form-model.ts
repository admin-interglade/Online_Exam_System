import { normalizeApiError } from '@/services/api/api-error';
import {
  CAMPAIGN_INVALID_CODE,
  CAMPAIGN_NAME_TAKEN_CODE,
  CAMPAIGN_VERSION_CONFLICT_CODE,
} from '@/services/engagement/engagement-service';
import {
  type CadenceFrequency,
  type Campaign,
  type CampaignInput,
  type CampaignLimits,
  type CampaignOptions,
  type CampaignStatus,
  type CodedOption,
  type EngagementChannel,
  type ReminderAnchor,
  type TargetStudentStatus,
  type TriggerConfig,
  type TriggerType,
} from '@/types/engagement';

/**
 * State and rules of the campaign form. The checks mirror the contract's limits so a mistake is
 * caught before sending; the server repeats every one of them and is the authority: what it
 * rejects (`details[]`) is shown on the matching field.
 */

export interface CampaignValues extends Record<string, unknown> {
  name: string;
  description: string;
  studentStatus: TargetStudentStatus | null;
  categoryIds: string[];
  schoolIds: string[];
  triggerType: TriggerType | null;
  /** Days as typed, e.g. "7, 14": inactive days or days before, by trigger type. */
  daysList: string;
  anchor: ReminderAnchor | null;
  lookbackHours: string;
  channels: EngagementChannel[];
  templateEvent: string | null;
  inAppTitle: string;
  inAppMessage: string;
  frequency: CadenceFrequency | null;
  maxMessagesPerPeriod: string;
  cooldownHours: string;
  maxMessagesPerStudentPerPeriod: string;
  attributionDays: string;
  startDate: string | null;
  endDate: string | null;
  status: CampaignStatus;
}

/** The values of an empty form: the contract's defaults, until the server's own are known. */
export const EMPTY_CAMPAIGN: CampaignValues = {
  name: '',
  description: '',
  studentStatus: null,
  categoryIds: [],
  schoolIds: [],
  triggerType: null,
  daysList: '',
  anchor: null,
  lookbackHours: '',
  channels: [],
  templateEvent: null,
  inAppTitle: '',
  inAppMessage: '',
  frequency: 'WEEKLY',
  maxMessagesPerPeriod: '3',
  cooldownHours: '72',
  maxMessagesPerStudentPerPeriod: '4',
  attributionDays: '14',
  startDate: null,
  endDate: null,
  status: 'DRAFT',
};

/** A new campaign starts from the server's `defaults` when it sends them. */
export function emptyCampaign(options: CampaignOptions): CampaignValues {
  const { defaults } = options;
  if (!defaults) return EMPTY_CAMPAIGN;
  return {
    ...EMPTY_CAMPAIGN,
    frequency: defaults.cadence.frequency,
    maxMessagesPerPeriod: String(defaults.cadence.maxMessagesPerPeriod),
    cooldownHours: String(defaults.cooldownHours),
    maxMessagesPerStudentPerPeriod: String(defaults.maxMessagesPerStudentPerPeriod),
    attributionDays: String(defaults.attributionDays),
  };
}

/** The template event of each trigger type (docs/engagement-campaigns-api.md). */
export const DEFAULT_TEMPLATE_EVENT: Readonly<Record<TriggerType, string>> = {
  NEW_MATERIAL: 'ENGAGEMENT_NEW_MATERIAL',
  PRACTICE_REMINDER: 'ENGAGEMENT_PRACTICE_REMINDER',
  UPCOMING_REATTEMPT: 'ENGAGEMENT_REATTEMPT_UPCOMING',
  NO_ACTIVITY: 'ENGAGEMENT_NO_ACTIVITY',
  REATTEMPT_REGISTRATION_OPEN: 'ENGAGEMENT_REATTEMPT_REGISTRATION_OPEN',
};

/** Which part of the config editor a trigger type uses. */
export type ConfigKind = 'inactiveDays' | 'daysBefore' | 'lookbackHours' | 'none';

export const CONFIG_KIND: Readonly<Record<TriggerType, ConfigKind>> = {
  NEW_MATERIAL: 'lookbackHours',
  PRACTICE_REMINDER: 'inactiveDays',
  NO_ACTIVITY: 'inactiveDays',
  UPCOMING_REATTEMPT: 'daysBefore',
  REATTEMPT_REGISTRATION_OPEN: 'none',
};

export const FALLBACK_DAYS: Readonly<Record<'inactiveDays' | 'daysBefore', string>> = {
  inactiveDays: '7, 14',
  daysBefore: '30, 14, 7, 1',
};

export const DEFAULT_LOOKBACK_HOURS = '24';

/** What changes when the trigger type changes: its settings start from the server's defaults. */
export function triggerDefaults(
  triggerType: TriggerType,
  options?: CampaignOptions,
): Pick<CampaignValues, 'daysList' | 'anchor' | 'lookbackHours' | 'templateEvent'> {
  const kind = CONFIG_KIND[triggerType];
  const served = options?.triggerTypes.find((item) => item.code === triggerType)?.defaultConfig;
  const days = kind === 'inactiveDays' ? served?.inactiveDays : served?.daysBefore;
  return {
    daysList:
      kind === 'inactiveDays' || kind === 'daysBefore'
        ? days && days.length > 0
          ? days.join(', ')
          : FALLBACK_DAYS[kind]
        : '',
    anchor: kind === 'daysBefore' ? (served?.anchor ?? 'REGISTRATION_DEADLINE') : null,
    lookbackHours:
      kind === 'lookbackHours' ? String(served?.lookbackHours ?? DEFAULT_LOOKBACK_HOURS) : '',
    templateEvent:
      templateEventsFor(triggerType, options)[0]?.code ?? DEFAULT_TEMPLATE_EVENT[triggerType],
  };
}

/** The template events a trigger type may use: the server's list when it sends one. */
export function templateEventsFor(
  triggerType: TriggerType | null,
  options?: CampaignOptions,
): CodedOption[] {
  if (!triggerType) return [];
  const labelOf = (code: string) =>
    options?.templateEvents.find((item) => item.code === code)?.label ?? code;
  const tagged = options?.templateEvents.filter((item) => item.triggerType === triggerType) ?? [];
  if (tagged.length > 0) return tagged.map(({ code, label }) => ({ code, label }));
  const allowed = options?.triggerTypes.find((item) => item.code === triggerType)?.templateEvents;
  const codes = allowed && allowed.length > 0 ? allowed : [DEFAULT_TEMPLATE_EVENT[triggerType]];
  return codes.map((code) => ({ code, label: labelOf(code) }));
}

/** Parses "7, 14" into whole numbers; null when something other than numbers is typed. */
export function parseDayList(value: string): number[] | null {
  const parts = value
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  if (parts.length === 0) return [];
  const numbers = parts.map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));
  return numbers.some((item) => Number.isNaN(item)) ? null : numbers;
}

const wholeNumber = (value: string): number | null =>
  /^\d+$/.test(value.trim()) ? Number(value.trim()) : null;

export function valuesFromCampaign(campaign: Campaign): CampaignValues {
  const config = campaign.triggerConfig;
  const kind = CONFIG_KIND[campaign.triggerType];
  const days = kind === 'inactiveDays' ? config.inactiveDays : config.daysBefore;
  return {
    name: campaign.name,
    description: campaign.description,
    studentStatus: campaign.target.studentStatus,
    categoryIds: [...campaign.target.categoryIds],
    schoolIds: [...campaign.target.schoolIds],
    triggerType: campaign.triggerType,
    daysList: kind === 'inactiveDays' || kind === 'daysBefore' ? (days ?? []).join(', ') : '',
    anchor: config.anchor ?? null,
    lookbackHours: config.lookbackHours === undefined ? '' : String(config.lookbackHours),
    channels: [...campaign.channels],
    templateEvent: campaign.templateEvent,
    inAppTitle: campaign.inApp?.title ?? '',
    inAppMessage: campaign.inApp?.message ?? '',
    frequency: campaign.cadence.frequency,
    maxMessagesPerPeriod: String(campaign.cadence.maxMessagesPerPeriod),
    cooldownHours: String(campaign.cooldownHours),
    maxMessagesPerStudentPerPeriod: String(campaign.maxMessagesPerStudentPerPeriod),
    attributionDays: campaign.attributionDays === null ? '' : String(campaign.attributionDays),
    startDate: campaign.startDate,
    endDate: campaign.endDate,
    status: campaign.status,
  };
}

/* ------------------------------ Validation ------------------------------ */

export type CampaignErrors = Partial<Record<keyof CampaignValues, string>>;

const HTML_OR_URL = /<[^>]*>|<|>|https?:\/\/|www\./i;

/** Plain text only: no HTML and no web addresses (app paths are added by the server). */
export function plainTextProblem(value: string): string | null {
  return HTML_OR_URL.test(value) ? 'Use plain text: no HTML tags and no web addresses.' : null;
}

function checkNumber(
  errors: CampaignErrors,
  field: keyof CampaignValues,
  raw: string,
  label: string,
  min: number,
  max: number | null,
  required = true,
): void {
  if (raw.trim() === '') {
    if (required) errors[field] = `Enter ${label}.`;
    return;
  }
  const value = wholeNumber(raw);
  if (value === null) errors[field] = `${capital(label)} must be a whole number.`;
  else if (value < min) errors[field] = `${capital(label)} must be at least ${String(min)}.`;
  else if (max !== null && value > max) {
    errors[field] = `${capital(label)} must be at most ${String(max)}.`;
  }
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function checkDays(
  errors: CampaignErrors,
  values: CampaignValues,
  kind: 'inactiveDays' | 'daysBefore',
  limits: CampaignLimits,
): void {
  const { min, max, maxItems } = limits[kind];
  const days = parseDayList(values.daysList);
  if (days === null) errors.daysList = 'Enter whole numbers of days, separated by commas.';
  else if (days.length === 0) errors.daysList = 'Enter at least one number of days.';
  else if (days.length > maxItems) {
    errors.daysList = `Use at most ${String(maxItems)} ${kind === 'daysBefore' ? 'offsets' : 'steps'}.`;
  } else if (days.some((day) => day < min || (max !== null && day > max))) {
    errors.daysList = `Each number must be a whole number from ${String(min)} to ${String(max ?? min)}.`;
  } else if (new Set(days).size !== days.length) {
    errors.daysList = 'Each number must be different.';
  }
}

/** Every problem of the form, checked on submit (fields depend on each other). */
export function validateCampaign(
  values: CampaignValues,
  limits: CampaignLimits,
  options: CampaignOptions,
): CampaignErrors {
  const errors: CampaignErrors = {};
  const name = values.name.trim();
  if (name === '') errors.name = 'Enter a name.';
  else if (name.length > limits.nameMax) {
    errors.name = `Use at most ${String(limits.nameMax)} characters.`;
  }
  if (values.description.length > limits.descriptionMax) {
    errors.description = `Use at most ${String(limits.descriptionMax)} characters.`;
  }
  if (!values.studentStatus) errors.studentStatus = 'Choose which students this is for.';
  if (!values.triggerType) errors.triggerType = 'Choose what starts the message.';
  else {
    const kind = CONFIG_KIND[values.triggerType];
    if (kind === 'inactiveDays' || kind === 'daysBefore') checkDays(errors, values, kind, limits);
    if (kind === 'daysBefore' && !values.anchor)
      errors.anchor = 'Choose which date the days count to.';
    if (kind === 'lookbackHours') {
      checkNumber(
        errors,
        'lookbackHours',
        values.lookbackHours,
        'the look-back in hours',
        limits.lookbackHours.min,
        limits.lookbackHours.max,
      );
    }
    const events = templateEventsFor(values.triggerType, options);
    if (!values.templateEvent) errors.templateEvent = 'Choose the message template.';
    else if (!events.some((event) => event.code === values.templateEvent)) {
      errors.templateEvent = 'This template does not belong to the chosen trigger.';
    }
  }
  if (values.channels.length === 0) errors.channels = 'Select at least one channel.';
  if (values.channels.includes('IN_APP')) {
    const title = values.inAppTitle.trim();
    const message = values.inAppMessage.trim();
    if (title === '') errors.inAppTitle = 'Enter the in-app title.';
    else if (title.length > limits.inAppTitleMax) {
      errors.inAppTitle = `Use at most ${String(limits.inAppTitleMax)} characters.`;
    } else {
      const problem = plainTextProblem(title);
      if (problem) errors.inAppTitle = problem;
    }
    if (message === '') errors.inAppMessage = 'Enter the in-app message.';
    else if (message.length > limits.inAppMessageMax) {
      errors.inAppMessage = `Use at most ${String(limits.inAppMessageMax)} characters.`;
    } else {
      const problem = plainTextProblem(message);
      if (problem) errors.inAppMessage = problem;
    }
  }
  if (!values.frequency) errors.frequency = 'Choose how often messages may be sent.';
  checkNumber(
    errors,
    'maxMessagesPerPeriod',
    values.maxMessagesPerPeriod,
    'the most messages per period',
    limits.maxMessagesPerPeriod.min,
    limits.maxMessagesPerPeriod.max,
  );
  checkNumber(
    errors,
    'cooldownHours',
    values.cooldownHours,
    'the cooldown in hours',
    limits.cooldownHoursMin,
    null,
  );
  checkNumber(
    errors,
    'maxMessagesPerStudentPerPeriod',
    values.maxMessagesPerStudentPerPeriod,
    'the cap per student',
    limits.maxMessagesPerStudentMin,
    null,
  );
  checkNumber(
    errors,
    'attributionDays',
    values.attributionDays,
    'the attribution window in days',
    limits.attributionDays.min,
    limits.attributionDays.max,
    false,
  );
  if (!values.startDate) errors.startDate = 'Choose the start date.';
  if (!values.endDate) errors.endDate = 'Choose the end date.';
  if (values.startDate && values.endDate && values.endDate < values.startDate) {
    errors.endDate = 'The end date cannot be before the start date.';
  }
  return errors;
}

/* ------------------------------ Request ------------------------------ */

/** The unique days, in the order each kind of trigger reads them. */
function normalizeDays(values: CampaignValues, kind: 'inactiveDays' | 'daysBefore'): number[] {
  const unique = [...new Set(parseDayList(values.daysList) ?? [])];
  return kind === 'inactiveDays' ? unique.sort((a, b) => a - b) : unique.sort((a, b) => b - a);
}

export function toTriggerConfig(values: CampaignValues): TriggerConfig {
  if (!values.triggerType) return {};
  const kind = CONFIG_KIND[values.triggerType];
  if (kind === 'inactiveDays') return { inactiveDays: normalizeDays(values, kind) };
  if (kind === 'daysBefore') {
    return {
      daysBefore: normalizeDays(values, kind),
      ...(values.anchor ? { anchor: values.anchor } : {}),
    };
  }
  if (kind === 'lookbackHours') return { lookbackHours: Number(values.lookbackHours.trim()) };
  return {};
}

/** The body of create and replace. Only the in-app text of a campaign that uses it is sent. */
export function toInput(values: CampaignValues): CampaignInput {
  if (!values.studentStatus || !values.triggerType || !values.templateEvent || !values.frequency) {
    throw new Error('The campaign form is incomplete.');
  }
  const attribution = values.attributionDays.trim();
  return {
    name: values.name.trim(),
    description: values.description.trim(),
    target: {
      studentStatus: values.studentStatus,
      categoryIds: values.categoryIds,
      schoolIds: values.schoolIds,
    },
    triggerType: values.triggerType,
    triggerConfig: toTriggerConfig(values),
    channels: values.channels,
    templateEvent: values.templateEvent,
    ...(values.channels.includes('IN_APP')
      ? { inApp: { title: values.inAppTitle.trim(), message: values.inAppMessage.trim() } }
      : {}),
    cadence: {
      frequency: values.frequency,
      maxMessagesPerPeriod: Number(values.maxMessagesPerPeriod.trim()),
    },
    cooldownHours: Number(values.cooldownHours.trim()),
    maxMessagesPerStudentPerPeriod: Number(values.maxMessagesPerStudentPerPeriod.trim()),
    ...(attribution === '' ? {} : { attributionDays: Number(attribution) }),
    startDate: values.startDate ?? '',
    endDate: values.endDate ?? '',
    status: values.status,
  };
}

/* ------------------------------ Server errors ------------------------------ */

const FIELD_ALIASES: Readonly<Record<string, keyof CampaignValues>> = {
  'target.studentStatus': 'studentStatus',
  'target.categoryIds': 'categoryIds',
  'target.schoolIds': 'schoolIds',
  'triggerConfig.inactiveDays': 'daysList',
  'triggerConfig.daysBefore': 'daysList',
  'triggerConfig.anchor': 'anchor',
  'triggerConfig.lookbackHours': 'lookbackHours',
  'inApp.title': 'inAppTitle',
  'inApp.message': 'inAppMessage',
  inApp: 'inAppMessage',
  'cadence.frequency': 'frequency',
  'cadence.maxMessagesPerPeriod': 'maxMessagesPerPeriod',
  cadence: 'frequency',
  triggerConfig: 'daysList',
  target: 'studentStatus',
};

/** `body.triggerConfig.daysBefore[1]` or `...daysBefore.1` becomes `triggerConfig.daysBefore`. */
export function formKeyOf(serverField: string): keyof CampaignValues | null {
  const path = serverField
    .replace(/^body\./, '')
    .replace(/\[\d+\]/g, '')
    .replace(/\.\d+(?=\.|$)/g, '');
  if (path in FIELD_ALIASES) return FIELD_ALIASES[path] ?? null;
  return path in EMPTY_CAMPAIGN ? path : null;
}

export interface ServerErrors {
  fields: CampaignErrors;
  /** Details that match no field of the form; shown together above the buttons. */
  other: string[];
}

/** The server's `details[]` per field; several issues for one field are joined. */
export function campaignServerErrors(error: unknown): ServerErrors {
  const apiError = normalizeApiError(error);
  const result: ServerErrors = { fields: {}, other: [] };
  if (apiError.code === CAMPAIGN_NAME_TAKEN_CODE) {
    result.fields.name = 'Another campaign already uses this name.';
  }
  for (const { field, issue } of apiError.fieldErrors) {
    const key = formKeyOf(field);
    if (key === null) result.other.push(`${field}: ${issue}`);
    else {
      const previous = result.fields[key];
      result.fields[key] = previous ? `${previous} ${issue}` : issue;
    }
  }
  return result;
}

export type SaveFailure = 'conflict' | 'name' | 'invalid' | 'validation' | 'forbidden' | 'other';

export function classifyFailure(error: unknown): SaveFailure {
  const apiError = normalizeApiError(error);
  if (apiError.code === CAMPAIGN_VERSION_CONFLICT_CODE) return 'conflict';
  if (apiError.code === CAMPAIGN_NAME_TAKEN_CODE) return 'name';
  if (apiError.code === CAMPAIGN_INVALID_CODE) return 'invalid';
  if (apiError.kind === 'validation') return 'validation';
  if (apiError.kind === 'forbidden') return 'forbidden';
  return 'other';
}

export const FAILURE_TEXT: Readonly<Record<SaveFailure, string>> = {
  conflict:
    'Someone else changed this campaign while you were editing. Reload it to see their changes; what you typed is kept until you do.',
  name: 'Another campaign already uses this name. Choose a different name.',
  invalid:
    'The server says this campaign cannot be saved as it is. Check the details below, or save it as a draft.',
  validation: 'The server did not accept some fields. Check the highlighted fields.',
  forbidden: 'You do not have permission to change campaigns.',
  other: 'The campaign could not be saved. Your input is still in the form. Try again.',
};
