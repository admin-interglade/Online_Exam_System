import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { parseCampaign, parseCampaignOptions } from '@/services/engagement/engagement-parsers';
import { RAW_CAMPAIGN, RAW_OPTIONS } from '@/services/engagement/fixtures';

import {
  campaignServerErrors,
  type CampaignValues,
  classifyFailure,
  EMPTY_CAMPAIGN,
  formKeyOf,
  parseDayList,
  plainTextProblem,
  templateEventsFor,
  toInput,
  triggerDefaults,
  validateCampaign,
  valuesFromCampaign,
} from './campaign-form-model';

const options = parseCampaignOptions({ data: RAW_OPTIONS });
const { limits } = options;
const campaign = parseCampaign({ data: RAW_CAMPAIGN });
const valid = (): CampaignValues => valuesFromCampaign(campaign);

describe('parseDayList', () => {
  it('reads numbers separated by commas or spaces', () => {
    expect(parseDayList('7, 14')).toEqual([7, 14]);
    expect(parseDayList('30 14;7')).toEqual([30, 14, 7]);
    expect(parseDayList('')).toEqual([]);
  });

  it('refuses anything that is not a whole number', () => {
    expect(parseDayList('7, x')).toBeNull();
    expect(parseDayList('1.5')).toBeNull();
    expect(parseDayList('-3')).toBeNull();
  });
});

describe('validateCampaign', () => {
  it('accepts a campaign loaded from the server', () => {
    expect(validateCampaign(valid(), limits, options)).toEqual({});
  });

  it('asks for everything an empty form needs', () => {
    const errors = validateCampaign(EMPTY_CAMPAIGN, limits, options);
    expect(Object.keys(errors).sort()).toEqual(
      ['channels', 'endDate', 'name', 'startDate', 'studentStatus', 'triggerType'].sort(),
    );
  });

  it('mirrors the contract limits', () => {
    const errors = validateCampaign(
      {
        ...valid(),
        name: 'x'.repeat(121),
        description: 'y'.repeat(501),
        daysList: '30, 400',
        cooldownHours: '0',
        maxMessagesPerPeriod: '21',
        attributionDays: '61',
        maxMessagesPerStudentPerPeriod: 'abc',
      },
      limits,
      options,
    );
    expect(errors.name).toMatch(/120/);
    expect(errors.description).toMatch(/500/);
    expect(errors.daysList).toMatch(/from 0 to 365/);
    expect(errors.cooldownHours).toMatch(/at least 1/);
    expect(errors.maxMessagesPerPeriod).toMatch(/at most 20/);
    expect(errors.attributionDays).toMatch(/at most 60/);
    expect(errors.maxMessagesPerStudentPerPeriod).toMatch(/whole number/);
  });

  it('requires in-app text only when the in-app channel is chosen, as plain text', () => {
    const emailOnly = {
      ...valid(),
      channels: ['EMAIL' as const],
      inAppTitle: '',
      inAppMessage: '',
    };
    expect(validateCampaign(emailOnly, limits, options)).toEqual({});
    const inApp = { ...emailOnly, channels: ['IN_APP' as const] };
    const missing = validateCampaign(inApp, limits, options);
    expect(missing.inAppTitle).toMatch(/Enter the in-app title/);
    expect(missing.inAppMessage).toMatch(/Enter the in-app message/);
    const html = { ...inApp, inAppTitle: '<b>Hi</b>', inAppMessage: 'See https://x.example' };
    const errors = validateCampaign(html, limits, options);
    expect(errors.inAppTitle).toMatch(/plain text/);
    expect(errors.inAppMessage).toMatch(/plain text/);
  });

  it('checks the settings of the chosen trigger only', () => {
    const noActivity = {
      ...valid(),
      triggerType: 'NO_ACTIVITY' as const,
      templateEvent: 'ENGAGEMENT_NO_ACTIVITY',
      daysList: '',
    };
    expect(validateCampaign(noActivity, limits, options).daysList).toMatch(/at least one/);
    const material = {
      ...valid(),
      ...triggerDefaults('NEW_MATERIAL', options),
      triggerType: 'NEW_MATERIAL' as const,
      lookbackHours: '0',
    };
    expect(validateCampaign(material, limits, options).lookbackHours).toMatch(/at least 1/);
    const open = {
      ...valid(),
      ...triggerDefaults('REATTEMPT_REGISTRATION_OPEN', options),
      triggerType: 'REATTEMPT_REGISTRATION_OPEN' as const,
    };
    expect(validateCampaign(open, limits, options)).toEqual({});
  });

  it('rejects a template that belongs to another trigger', () => {
    const errors = validateCampaign(
      { ...valid(), templateEvent: 'ENGAGEMENT_NEW_MATERIAL' },
      limits,
      options,
    );
    expect(errors.templateEvent).toMatch(/does not belong/);
  });

  it('rejects an end date before the start date', () => {
    const errors = validateCampaign({ ...valid(), endDate: '2026-11-30' }, limits, options);
    expect(errors.endDate).toMatch(/before the start/);
  });
});

describe('days', () => {
  it('rejects repeated days and too many steps, as the server does', () => {
    expect(validateCampaign({ ...valid(), daysList: '7, 7' }, limits, options).daysList).toMatch(
      /different/,
    );
    expect(
      validateCampaign({ ...valid(), daysList: '1,2,3,4,5,6,7,8,9,10,11' }, limits, options)
        .daysList,
    ).toMatch(/at most 10 offsets/);
    const noActivity = {
      ...valid(),
      ...triggerDefaults('NO_ACTIVITY', options),
      triggerType: 'NO_ACTIVITY' as const,
    };
    expect(validateCampaign({ ...noActivity, daysList: '0, 7' }, limits, options).daysList).toMatch(
      /from 1 to 365/,
    );
  });

  it('starts a trigger from the server defaults', () => {
    expect(triggerDefaults('UPCOMING_REATTEMPT', options)).toEqual({
      daysList: '30, 14, 7, 1',
      anchor: 'REGISTRATION_DEADLINE',
      lookbackHours: '',
      templateEvent: 'ENGAGEMENT_REATTEMPT_UPCOMING',
    });
    expect(triggerDefaults('NEW_MATERIAL', options).lookbackHours).toBe('24');
  });
});

describe('request', () => {
  it('sends sorted, unique days and only the settings of the trigger', () => {
    const input = toInput({ ...valid(), daysList: '7, 30, 14, 7, 1' });
    expect(input.triggerConfig).toEqual({
      daysBefore: [30, 14, 7, 1],
      anchor: 'REGISTRATION_DEADLINE',
    });
    expect(input.cadence).toEqual({ frequency: 'WEEKLY', maxMessagesPerPeriod: 3 });
    expect(input.inApp).toEqual({
      title: 'Your next attempt is coming up',
      message: 'Register before the deadline.',
    });
  });

  it('puts the later inactive step last and omits in-app text without the channel', () => {
    const input = toInput({
      ...valid(),
      ...triggerDefaults('NO_ACTIVITY', options),
      triggerType: 'NO_ACTIVITY',
      daysList: '14, 7',
      channels: ['SMS'],
    });
    expect(input.triggerConfig).toEqual({ inactiveDays: [7, 14] });
    expect('inApp' in input).toBe(false);
  });

  it('sends the end date and leaves out an empty attribution window', () => {
    const input = toInput({ ...valid(), attributionDays: '' });
    expect(input.endDate).toBe('2027-03-31');
    expect('attributionDays' in input).toBe(false);
  });
});

describe('template events', () => {
  it('offers the template that matches the trigger, labelled by the server', () => {
    expect(templateEventsFor('UPCOMING_REATTEMPT', options)).toEqual([
      { code: 'ENGAGEMENT_REATTEMPT_UPCOMING', label: 'Re-attempt upcoming' },
    ]);
    expect(templateEventsFor(null, options)).toEqual([]);
  });
});

describe('server errors', () => {
  it('maps details to form fields', () => {
    expect(formKeyOf('body.triggerConfig.daysBefore[1]')).toBe('daysList');
    expect(formKeyOf('triggerConfig.inactiveDays.0')).toBe('daysList');
    expect(formKeyOf('body.inApp.title')).toBe('inAppTitle');
    expect(formKeyOf('cadence.maxMessagesPerPeriod')).toBe('maxMessagesPerPeriod');
    expect(formKeyOf('name')).toBe('name');
    expect(formKeyOf('unknownField')).toBeNull();
  });

  it('shows each detail on its field and collects the rest', () => {
    const error = new ApiError('validation', {
      status: 400,
      fieldErrors: [
        { field: 'name', issue: 'is too long' },
        { field: 'triggerConfig.daysBefore', issue: 'must be at most 365' },
        { field: 'somethingNew', issue: 'is odd' },
      ],
    });
    expect(campaignServerErrors(error)).toEqual({
      fields: { name: 'is too long', daysList: 'must be at most 365' },
      other: ['somethingNew: is odd'],
    });
  });

  it('puts a taken name on the name field and classifies failures', () => {
    const taken = new ApiError('conflict', { status: 409, code: 'CAMPAIGN_NAME_TAKEN' });
    expect(campaignServerErrors(taken).fields.name).toMatch(/already uses/);
    expect(classifyFailure(taken)).toBe('name');
    expect(
      classifyFailure(new ApiError('conflict', { status: 409, code: 'CAMPAIGN_VERSION_CONFLICT' })),
    ).toBe('conflict');
    expect(
      classifyFailure(new ApiError('validation', { status: 422, code: 'CAMPAIGN_INVALID' })),
    ).toBe('invalid');
    expect(classifyFailure(new ApiError('server', { status: 500 }))).toBe('other');
  });
});

describe('plainTextProblem', () => {
  it('allows ordinary text and refuses markup and web addresses', () => {
    expect(plainTextProblem('Register before 5 January, it is easy.')).toBeNull();
    expect(plainTextProblem('Click www.example.com')).not.toBeNull();
    expect(plainTextProblem('a < b')).not.toBeNull();
  });
});
