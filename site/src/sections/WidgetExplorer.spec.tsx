import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useActiveSimulator } from '@irdashies/context';
import { EXCLUDED_RACE_WIDGETS } from '../utils/previewWidgets';
import WidgetExplorer from './WidgetExplorer';

vi.mock('../utils/previewChannelRuntime', () => ({
  createSitePreviewBridge: () => ({ disconnect: vi.fn() }),
}));

vi.mock('@irdashies/frontend/components/Settings/SettingsLoader', () => ({
  SettingsLoader: () => <output>{useActiveSimulator()}</output>,
}));

it('keeps the iRacing race menu separate from the LMU explorer', () => {
  expect(EXCLUDED_RACE_WIDGETS.has('standings')).toBe(false);
  expect(EXCLUDED_RACE_WIDGETS.has('wind')).toBe(false);
  expect(EXCLUDED_RACE_WIDGETS.has('tyrepanel')).toBe(true);
  expect(EXCLUDED_RACE_WIDGETS.has('brakepressure')).toBe(true);
});

it('answers a preview frame at once, so it does not wait for a language', () => {
  const { unmount } = render(<WidgetExplorer />);
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const child = frame.contentWindow as Window;
  const post = vi
    .spyOn(child, 'postMessage')
    .mockImplementation(() => undefined);
  const ask = () =>
    window.dispatchEvent(
      new MessageEvent('message', {
        source: child,
        data: { type: 'preview:language' },
      })
    );
  ask();
  expect(post.mock.calls).toEqual([
    [{ type: 'preview:language', language: 'en' }, '*'],
  ]);
  unmount();
  ask();
  expect(post).toHaveBeenCalledOnce();
  frame.remove();
});

it('filters both pickers and keeps only compatible selections across simulators', async () => {
  render(<WidgetExplorer />);
  const switchTo = (name: string) =>
    fireEvent.click(screen.getByRole('button', { name }));
  const picker = () => screen.getByRole('combobox');
  const option = (name: string) =>
    within(picker()).queryByRole('option', { name });
  const link = (name: string) => screen.queryByRole('link', { name });

  expect(await screen.findByText('iracing')).toBeInTheDocument();
  expect(link('Wind')).toBeInTheDocument();
  expect(option('Tyre Panel')).toBeNull();
  fireEvent.change(picker(), { target: { value: 'radar' } });
  switchTo('LMU');
  expect(await screen.findByText('lmu')).toBeInTheDocument();
  expect(picker()).toHaveValue('radar');
  expect(option('Wind')).toBeNull();
  expect(link('Wind')).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: 'Tyre Panel' }));
  expect(picker()).toHaveValue('tyrepanel');
  switchTo('iRacing');
  expect(await screen.findByText('iracing')).toBeInTheDocument();
  expect(picker()).toHaveValue('relative');
  expect(link('Tyre Panel')).toBeNull();
});
