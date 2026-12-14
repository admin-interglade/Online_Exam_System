import { describe, expect, it } from 'vitest';

import {
  isViolation,
  metadataProblem,
  proctorSeverity,
} from '../../src/modules/exam-runner/exam-runner.rules.js';
import { proctorEventBodySchema } from '../../src/modules/exam-runner/exam-runner.schemas.js';

const policy = { enabled: true, flagAfter: 3 };

describe('browser activity rules', () => {
  it('counts right-clicks and shortcuts as violations, not resizes, reloads or displays', () => {
    expect(isViolation('RIGHT_CLICK')).toBe(true);
    expect(isViolation('KEYBOARD_SHORTCUT')).toBe(true);
    expect(isViolation('WINDOW_RESIZE')).toBe(false);
    expect(isViolation('PAGE_RELOAD')).toBe(false);
    expect(isViolation('MULTIPLE_DISPLAYS')).toBe(false);
  });

  it('grades the new types', () => {
    expect(proctorSeverity('WINDOW_RESIZE', 9, policy)).toBe('INFO');
    expect(proctorSeverity('PAGE_RELOAD', 9, policy)).toBe('WARNING');
    expect(proctorSeverity('MULTIPLE_DISPLAYS', 9, policy)).toBe('WARNING');
    expect(proctorSeverity('RIGHT_CLICK', 0, policy)).toBe('WARNING');
    expect(proctorSeverity('KEYBOARD_SHORTCUT', 2, policy)).toBe('CRITICAL');
  });

  it('checks the metadata of the typed events', () => {
    expect(metadataProblem('KEYBOARD_SHORTCUT', { shortcut: 'DEVTOOLS' })).toBeNull();
    expect(metadataProblem('KEYBOARD_SHORTCUT', { shortcut: 'ALT_TAB' })).toMatch(/shortcut/);
    expect(metadataProblem('RIGHT_CLICK', {})).toBeNull();
    expect(metadataProblem('RIGHT_CLICK', { x: 1 })).toMatch(/not allowed/);
    expect(metadataProblem('WINDOW_RESIZE', { width: 1024, height: 700 })).toBeNull();
    expect(metadataProblem('WINDOW_RESIZE', { width: -1 })).toMatch(/number/);
    expect(metadataProblem('MULTIPLE_DISPLAYS', { extended: true })).toBeNull();
    expect(metadataProblem('MULTIPLE_DISPLAYS', { extended: 1 })).toMatch(/true or false/);
    // COPY_PASTE checks only its action and keeps other keys (older clients).
    expect(metadataProblem('COPY_PASTE', { action: 'cut', durationSeconds: 2 })).toBeNull();
    expect(metadataProblem('COPY_PASTE', { action: 'drag' })).toMatch(/action/);
    // The older types keep free-form metadata.
    expect(metadataProblem('TAB_SWITCH', { anything: 'goes' })).toBeNull();
    expect(metadataProblem('KEYBOARD_SHORTCUT', undefined)).toBeNull();
  });

  it('validates the event id and metadata in the request body', () => {
    const at = new Date().toISOString();
    expect(
      proctorEventBodySchema.safeParse({
        eventType: 'TAB_SWITCH',
        occurredAt: at,
        eventId: 'abc_1234',
      }).success,
    ).toBe(true);
    expect(
      proctorEventBodySchema.safeParse({ eventType: 'TAB_SWITCH', occurredAt: at, eventId: 'a b' })
        .success,
    ).toBe(false);
    const wrong = proctorEventBodySchema.safeParse({
      eventType: 'KEYBOARD_SHORTCUT',
      occurredAt: at,
      metadata: { shortcut: 'NOPE' },
    });
    expect(wrong.success).toBe(false);
    expect(wrong.error?.issues[0]?.path).toEqual(['metadata']);
  });
});
