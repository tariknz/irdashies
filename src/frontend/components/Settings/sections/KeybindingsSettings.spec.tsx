import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_KEYBINDINGS } from '@irdashies/types';
import type { KeybindingProblem, KeybindingsBridge } from '@irdashies/types';
import { BindingRow } from './KeybindingsSettings';

const bridge: KeybindingsBridge = {
  getKeybindings: vi.fn(),
  getRegistrationErrors: vi.fn(),
  updateKeybinding: vi.fn(),
  resetKeybinding: vi.fn(),
  resetAllKeybindings: vi.fn(),
  startRecording: vi.fn(async () => undefined),
  stopRecording: vi.fn(async () => undefined),
  onGamepadCaptured: () => () => undefined,
};
const TEXTS = {
  invalid: 'Invalid keyboard shortcut. Choose another combination.',
  unavailable:
    'Shortcut unavailable—may be used by another application. Choose another combination.',
};
const onUpdated = vi.fn();
const renderRow = () =>
  render(
    <BindingRow
      actionId="toggle-hide-ui"
      entry={DEFAULT_KEYBINDINGS['toggle-hide-ui']}
      onUpdated={onUpdated}
    />
  );
beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, 'keybindingsBridge', {
    configurable: true,
    value: bridge,
  });
  vi.mocked(bridge.getRegistrationErrors).mockResolvedValue({});
});
afterEach(() =>
  Object.defineProperty(window, 'keybindingsBridge', {
    configurable: true,
    value: undefined,
  })
);

it.each(['invalid', 'unavailable'] as const)(
  'shows persisted %s feedback before recording',
  async (status) => {
    vi.mocked(bridge.getRegistrationErrors).mockResolvedValue({
      'toggle-hide-ui': { reason: status },
    });
    renderRow();
    expect(await screen.findByRole('status')).toHaveTextContent(TEXTS[status]);
    expect(bridge.startRecording).not.toHaveBeenCalled();
  }
);

it.each<[KeybindingProblem, string]>([
  [{ reason: 'invalid' }, TEXTS.invalid],
  [{ reason: 'unavailable' }, TEXTS.unavailable],
  [
    {
      reason: 'duplicate',
      usedBy: { id: 'radar-flip-pole-side', label: 'saved name' },
    },
    'Shortcut already bound to "Radar: Flip Pole Side" in irDashies. Choose another combination.',
  ],
  [
    {
      reason: 'duplicate',
      usedBy: { id: 'toggle-widget:map', label: 'saved name' },
    },
    'Shortcut already bound to "Track Map" in irDashies. Choose another combination.',
  ],
  [
    {
      reason: 'duplicate',
      usedBy: { id: 'toggle-widget:map-2', label: 'saved name' },
    },
    'Shortcut already bound to "saved name" in irDashies. Choose another combination.',
  ],
])(
  'preserves the saved shortcut after rejection: %j',
  async (error, message) => {
    vi.mocked(bridge.updateKeybinding).mockResolvedValue({ error });
    renderRow();
    await userEvent.click(
      screen.getByRole('button', { name: 'Change shortcut for Hide / Show UI' })
    );
    await screen.findByText('Press keys...');
    fireEvent.keyDown(window, { key: 'F8' });
    expect(await screen.findByRole('status')).toHaveTextContent(
      `F8: ${message}`
    );
    expect(screen.getByText('Alt + H')).toBeInTheDocument();
    expect(onUpdated).not.toHaveBeenCalled();
    await waitFor(() => expect(bridge.stopRecording).toHaveBeenCalledOnce());
  }
);

it('refreshes startup feedback after recording and a successful edit', async () => {
  vi.mocked(bridge.getRegistrationErrors)
    .mockResolvedValueOnce({
      'toggle-hide-ui': { reason: 'unavailable' },
    })
    .mockResolvedValue({});
  vi.mocked(bridge.updateKeybinding).mockResolvedValue({
    ...DEFAULT_KEYBINDINGS,
  });
  renderRow();
  await screen.findByRole('status');
  await userEvent.click(
    screen.getByRole('button', { name: 'Change shortcut for Hide / Show UI' })
  );
  await screen.findByText('Press keys...');
  fireEvent.keyDown(window, { key: 'F8' });
  await waitFor(() => expect(bridge.stopRecording).toHaveBeenCalledOnce());
  await waitFor(() =>
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  );
  expect(onUpdated).toHaveBeenCalledWith(DEFAULT_KEYBINDINGS);
});
