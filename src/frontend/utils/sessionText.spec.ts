import { describe, expect, it } from 'vitest';
import { windowLanguage } from '../i18n/windowLanguage';
import { sessionText } from './sessionText';

const t = windowLanguage.getSnapshot().translator('common');

describe('sessionText', () => {
  it.each([
    'Offline Testing',
    'Practice',
    'Open Qualify',
    'Lone Qualify',
    'Private Qualify',
    'Warmup',
    'Race',
    'PRACTICE',
    'QUALIFY',
    'WARMUP',
    'RACE',
    'FEATURE',
    'HEAT 2',
  ])('keeps the English words of %s', (session) => {
    expect(sessionText(session, t)).toBe(session);
  });

  it.each([
    'TIME TRIAL',
    'Sunday Special',
    'Unlisted: 50% {{lap}}',
    '',
    'HEAT',
    'Heat',
  ])('shows the unknown "%s" as received', (session) => {
    expect(sessionText(session, t)).toBe(session);
  });

  it('translates types, names and heats', () => {
    const keys = ((key: string, options?: { number?: string }) =>
      `${key} ${options?.number ?? ''}`.trim()) as unknown as typeof t;
    expect(sessionText('Lone Qualify', keys)).toBe(
      'common:sessionType.loneQualify'
    );
    expect(sessionText('RACE', keys)).toBe('common:sessionName.race');
    expect(sessionText('HEAT 3', keys)).toBe('common:sessionName.heat 3');
  });
});
