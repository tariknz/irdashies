import { act, render, screen } from '@testing-library/react';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { getWidgetDefaultConfig, GlobalFlags } from '@irdashies/types';
import { LanguageProvider } from '@irdashies/i18n';
import { PSEUDO_LANGUAGE, pseudoText } from '@irdashies/shared/i18n/pseudo';
import { windowLanguage } from '../../i18n/windowLanguage';
import { Flag } from './Flag';

const state = vi.hoisted(() => ({ flags: 0, showNoFlagState: true }));

vi.mock('@irdashies/context', () => ({
  useTrackStateSelector: () => [state.flags, true],
  useSessionVisibility: () => true,
}));
vi.mock('./hooks/useFlagSettings', () => ({
  useFlagSettings: () => ({
    ...getWidgetDefaultConfig('flag'),
    animate: false,
    doubleFlag: false,
    showLabel: true,
    matrixMode: 'uniform',
    showNoFlagState: state.showNoFlagState,
  }),
}));

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = vi.fn();
    disconnect = vi.fn();
  }
);

const renderFlag = () =>
  render(
    <LanguageProvider store={windowLanguage}>
      <Flag />
    </LanguageProvider>
  );

describe('Flag in another language', () => {
  beforeAll(() => act(() => windowLanguage.setLanguage(PSEUDO_LANGUAGE.code)));
  afterAll(() => act(() => windowLanguage.setLanguage('en')));
  beforeEach(() => {
    state.flags = 0;
    state.showNoFlagState = true;
  });

  it('keeps the words of the no-flag state invisible', () => {
    renderFlag();
    expect(screen.queryByText('NO')).not.toBeInTheDocument();
    expect(screen.getByText(pseudoText('NO', false))).toHaveClass('opacity-0');
  });

  it('leaves the widget out without a flag when that state is off', () => {
    state.showNoFlagState = false;
    const { container } = renderFlag();
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the translated name of a flag, in its own colour', () => {
    state.flags = GlobalFlags.Green;
    renderFlag();
    const label = screen.getByText(pseudoText('GREEN', false));
    expect(label).toHaveClass('text-green-500');
    expect(label).not.toHaveClass('opacity-0');
  });
});
