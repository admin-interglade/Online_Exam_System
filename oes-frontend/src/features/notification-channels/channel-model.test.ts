import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { type ChannelSettings } from '@/types/messaging';

import {
  isDirty,
  saveFailure,
  serverErrors,
  switchChanges,
  toInput,
  validate,
  valuesFrom,
} from './channel-model';

const settings: ChannelSettings = {
  sms: {
    enabled: false,
    provider: 'mock',
    senderId: null,
    dltEntityId: null,
    dltRequired: true,
    dltStatus: 'INCOMPLETE',
    activeTemplateCount: 0,
  },
  whatsapp: {
    available: false,
    enabled: false,
    provider: null,
    approvedTemplateCount: 0,
    activeTemplateCount: 0,
  },
  webhook: { status: 'NOT_CONFIGURED', lastReceivedAt: null, lastProvider: null },
  updatedAt: null,
  updatedBy: null,
  canManage: true,
};

describe('channel configuration model', () => {
  it('checks the sender ID and the DLT entity ID', () => {
    const values = valuesFrom(settings);
    expect(validate(values, settings)).toEqual({});
    expect(validate({ ...values, senderId: 'AB' }, settings).senderId).toMatch(/3 to 11/);
    expect(validate({ ...values, senderId: 'OES EXAM' }, settings).senderId).toMatch(/3 to 11/);
    expect(validate({ ...values, senderId: 'OESEXAM12345' }, settings).senderId).toBeDefined();
    expect(validate({ ...values, senderId: 'OESEXM' }, settings)).toEqual({});
    expect(validate({ ...values, dltEntityId: '12345' }, settings).dltEntityId).toBe(
      'Use 6 to 25 digits.',
    );
    expect(validate({ ...values, dltEntityId: '12345A' }, settings).dltEntityId).toBeDefined();
    expect(validate({ ...values, dltEntityId: '1101234567890' }, settings)).toEqual({});
  });

  it('needs both IDs to enable SMS where DLT is required, and refuses unavailable WhatsApp', () => {
    const values = { ...valuesFrom(settings), smsEnabled: true };
    expect(validate(values, settings)).toEqual({
      senderId: 'Enter the sender ID to enable SMS.',
      dltEntityId: 'Enter the DLT entity ID to enable SMS.',
    });
    const optional = { ...settings, sms: { ...settings.sms, dltRequired: false } };
    expect(validate(values, optional)).toEqual({});
    expect(
      validate({ ...valuesFrom(settings), whatsappEnabled: true }, settings).whatsappEnabled,
    ).toMatch(/not available/);
  });

  it('sends only the manageable fields and describes switch changes', () => {
    const values = {
      smsEnabled: true,
      senderId: ' OESEXM ',
      dltEntityId: '',
      whatsappEnabled: false,
    };
    expect(toInput(values)).toEqual({
      sms: { enabled: true, senderId: 'OESEXM', dltEntityId: null },
      whatsapp: { enabled: false },
    });
    expect(isDirty(valuesFrom(settings), settings)).toBe(false);
    expect(isDirty(values, settings)).toBe(true);
    expect(switchChanges(valuesFrom(settings), settings)).toEqual([]);
    expect(switchChanges({ ...valuesFrom(settings), senderId: 'OESEXM' }, settings)).toEqual([]);
    const changes = switchChanges(values, settings);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatch(/^SMS is switched on/);
  });

  it('maps server errors to the fields they concern', () => {
    const invalid = new ApiError('validation', {
      status: 400,
      code: 'VALIDATION_FAILED',
      fieldErrors: [{ field: 'body.sms.senderId', issue: 'Sender ID is not registered.' }],
    });
    expect(serverErrors(invalid)).toEqual({ senderId: 'Sender ID is not registered.' });
    expect(saveFailure(invalid)).toBe('Check the highlighted fields and try again.');
    const unavailable = new ApiError('conflict', { status: 409, code: 'CHANNEL_UNAVAILABLE' });
    expect(serverErrors(unavailable).whatsappEnabled).toMatch(/not available/);
    expect(saveFailure(unavailable)).toMatch(/cannot be enabled/);
  });
});
