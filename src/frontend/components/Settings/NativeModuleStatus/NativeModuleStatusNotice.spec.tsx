import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { NativeModuleStatus } from '@irdashies/types';
import { NativeModuleStatusNotice } from './NativeModuleStatusNotice';

afterEach(() => {
  cleanup();
  delete window.nativeModuleStatusBridge;
});

it('names the blocked and failed simulators and clears when they recover', () => {
  let notify!: (status: NativeModuleStatus) => void;
  const unsubscribe = vi.fn();
  window.nativeModuleStatusBridge = {
    onStatus: (callback) => {
      notify = callback;
      return unsubscribe;
    },
  };
  const { unmount } = render(<NativeModuleStatusNotice />);
  expect(screen.queryByRole('alert')).toBeNull();

  act(() => notify({ problems: { iracing: 'blocked', lmu: 'blocked' } }));
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  expect(
    screen.getByText('Windows blocked iRacing and Le Mans Ultimate telemetry')
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Le Mans Ultimate telemetry modules, so/)
  ).toBeInTheDocument();

  act(() => notify({ problems: { iracing: 'blocked', lmu: 'failed' } }));
  expect(screen.getAllByRole('alert')).toHaveLength(2);
  expect(
    screen.getByText('Windows blocked iRacing telemetry')
  ).toBeInTheDocument();
  expect(
    screen.getByText('Le Mans Ultimate telemetry could not be loaded')
  ).toBeInTheDocument();

  act(() => notify({ problems: {} }));
  expect(screen.queryByRole('alert')).toBeNull();
  unmount();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it('renders nothing without the bridge', () => {
  render(<NativeModuleStatusNotice />);
  expect(screen.queryByRole('alert')).toBeNull();
});
