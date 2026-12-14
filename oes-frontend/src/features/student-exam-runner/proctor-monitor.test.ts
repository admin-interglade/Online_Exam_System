import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  consequenceMessage,
  detectReload,
  displaysExtended,
  newEventId,
  resetReloadChecks,
  shortcutOf,
  warningMessage,
} from './proctor-monitor';
import { standing } from './test-support';

const key = (
  init: Partial<
    Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>
  >,
) => ({
  key: '',
  code: '',
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...init,
});

afterEach(() => {
  resetReloadChecks();
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('keyboard shortcuts', () => {
  it('blocks the browser commands it can and only reports screenshots', () => {
    expect(shortcutOf(key({ key: 'c', code: 'KeyC', ctrlKey: true }))).toEqual({
      shortcut: 'COPY',
      block: true,
    });
    expect(shortcutOf(key({ key: 'v', code: 'KeyV', metaKey: true }))?.shortcut).toBe('PASTE');
    expect(shortcutOf(key({ key: 'p', code: 'KeyP', ctrlKey: true }))?.shortcut).toBe('PRINT');
    expect(shortcutOf(key({ key: 's', code: 'KeyS', ctrlKey: true }))?.shortcut).toBe('SAVE');
    expect(shortcutOf(key({ key: 'u', code: 'KeyU', ctrlKey: true }))?.shortcut).toBe(
      'VIEW_SOURCE',
    );
    expect(shortcutOf(key({ key: 'F12', code: 'F12' }))).toEqual({
      shortcut: 'DEVTOOLS',
      block: true,
    });
    expect(
      shortcutOf(key({ key: 'I', code: 'KeyI', ctrlKey: true, shiftKey: true }))?.shortcut,
    ).toBe('DEVTOOLS');
    // Cmd+Option+I on a Mac types another character: the physical key decides.
    expect(shortcutOf(key({ key: 'ˆ', code: 'KeyI', metaKey: true, altKey: true }))?.shortcut).toBe(
      'DEVTOOLS',
    );
    expect(shortcutOf(key({ key: 'PrintScreen', code: 'PrintScreen' }))).toEqual({
      shortcut: 'PRINT_SCREEN',
      block: false,
    });
    expect(shortcutOf(key({ key: '4', code: 'Digit4', metaKey: true, shiftKey: true }))).toEqual({
      shortcut: 'PRINT_SCREEN',
      block: false,
    });
  });

  it('leaves ordinary typing alone', () => {
    expect(shortcutOf(key({ key: 'c', code: 'KeyC' }))).toBeNull();
    expect(shortcutOf(key({ key: '5', code: 'Digit5' }))).toBeNull();
    expect(shortcutOf(key({ key: 'z', code: 'KeyZ', ctrlKey: true }))).toBeNull();
    expect(shortcutOf(key({ key: 'ArrowLeft', code: 'ArrowLeft' }))).toBeNull();
  });
});

describe('reloads, displays and ids', () => {
  it('reports a reload only when the attempt was already opened in this tab, once per load', () => {
    expect(detectReload('attempt-1')).toBeNull();
    resetReloadChecks(); // a new page load
    const reload = detectReload('attempt-1');
    expect(reload).toMatchObject({ navigationType: expect.any(String) as unknown });
    // A remount in the same load gives the same event (the server stores it once).
    expect(detectReload('attempt-1')).toBe(reload);
    expect(detectReload('attempt-2')).toBeNull();
  });

  it('reads a second display only where the browser says', () => {
    expect(displaysExtended()).toBeNull();
    Object.defineProperty(window.screen, 'isExtended', { value: true, configurable: true });
    expect(displaysExtended()).toBe(true);
    Reflect.deleteProperty(window.screen, 'isExtended');
  });

  it('makes ids the server accepts', () => {
    const ids = new Set(Array.from({ length: 20 }, newEventId));
    expect(ids.size).toBe(20);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });
});

describe('what the student is told', () => {
  it('says what happened in words', () => {
    expect(warningMessage('RIGHT_CLICK')).toBe('Right-click is turned off during the exam.');
    expect(warningMessage('KEYBOARD_SHORTCUT', 'PRINT_SCREEN')).toMatch(/Screenshots are not/);
    expect(warningMessage('COPY_PASTE', 'paste')).toBe('Pasting is not allowed during the exam.');
    expect(warningMessage('MULTIPLE_DISPLAYS')).toMatch(/second display/);
  });

  it('uses the server’s count and the policy, never its own count', () => {
    const force = standing({ action: 'FORCE_SUBMIT', maxViolations: 5 });
    expect(consequenceMessage(true, force, 2)).toBe(
      'Violation 2 of 5. At 5 violations your exam is submitted automatically.',
    );
    expect(consequenceMessage(true, force, null)).toBe(
      'At 5 violations your exam is submitted automatically.',
    );
    expect(consequenceMessage(true, force, 5)).toBe(
      'Violation 5 of 5. The violation limit was reached.',
    );
    const flag = standing({ action: 'FLAG_FOR_REVIEW', flagAfter: 3 });
    expect(consequenceMessage(true, flag, 3)).toBe(
      'Violation 3 of 5. Your attempt has been flagged for review.',
    );
    expect(consequenceMessage(true, flag, 1)).toBe(
      'Violation 1 of 5. Violations are recorded for review.',
    );
    expect(consequenceMessage(true, standing({ policyEnabled: false }), 4)).toBe(
      'This has been recorded for review.',
    );
    expect(consequenceMessage(false, force, null)).toBe('This has been recorded for review.');
    expect(consequenceMessage(true, null, null)).toBe('This has been recorded for review.');
  });
});
