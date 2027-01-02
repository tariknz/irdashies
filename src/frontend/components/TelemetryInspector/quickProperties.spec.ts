import { describe, expect, it } from 'vitest';
import type { Translate } from '@irdashies/i18n';
import common from '../../../locales/en/common.json';
import texts from '../../../locales/en/widgets/telemetryinspector.json';
import {
  SESSION_PROPERTIES,
  TELEMETRY_PROPERTIES,
  watchedLabel,
} from './quickProperties';

const t = ((key: string) => `<${key}>`) as unknown as Translate;

describe('watchedLabel', () => {
  it('translates a label that a quick add button saved', () => {
    expect(
      watchedLabel({ source: 'telemetry', path: 'Lap', label: 'Lap' }, t)
    ).toBe('<settings.property.lap>');
  });

  it('keeps a label the user typed, and a missing one', () => {
    expect(
      watchedLabel({ source: 'telemetry', path: 'Lap', label: 'My lap' }, t)
    ).toBe('My lap');
    expect(
      watchedLabel({ source: 'telemetry', path: 'VelocityX', label: 'Lap' }, t)
    ).toBe('Lap');
    expect(watchedLabel({ source: 'session', path: 'Lap' }, t)).toBeUndefined();
  });

  it('knows the English text of every button as the label it saves', () => {
    const english: Record<string, string> = {
      ...texts,
      ...Object.fromEntries(
        Object.entries(common).map(([key, text]) => [`common:${key}`, text])
      ),
    };
    for (const { saved, labelKey } of [
      ...TELEMETRY_PROPERTIES,
      ...SESSION_PROPERTIES,
    ])
      expect(english[labelKey]).toBe(saved);
  });
});
