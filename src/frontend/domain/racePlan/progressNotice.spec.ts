import { describe, expect, it } from 'vitest';
import { mismatchText, progressNotice } from './progressNotice';
import { windowLanguage } from '../../i18n/windowLanguage';

const t = windowLanguage.getSnapshot().translator('common');

describe('progressNotice', () => {
  it('waits for the first snapshot', () => {
    expect(progressNotice(t, undefined)?.kind).toBe('loading');
  });

  it('shows the setup hint without a plan', () => {
    expect(progressNotice(t, { status: 'no-plan' })).toEqual({
      kind: 'no-plan',
      title: 'No race plan loaded',
      hint: 'Set up a race plan in Tools → Race Plan',
    });
  });

  it('says replays are not tracked', () => {
    expect(progressNotice(t, { status: 'replay' })?.kind).toBe('replay');
  });

  it('shows the plan otherwise', () => {
    for (const status of ['waiting', 'racing', 'finished'] as const) {
      expect(progressNotice(t, { status })).toBeNull();
    }
  });
});

describe('mismatchText', () => {
  it('names what does not match', () => {
    expect(mismatchText(t, [])).toBeNull();
    expect(mismatchText(t, ['team'])).toBe('This plan is for a different team');
    expect(mismatchText(t, ['track'])).toBe(
      'This plan is for a different track'
    );
    expect(mismatchText(t, ['track', 'team'])).toBe(
      'This plan is for a different team and track'
    );
  });
});
