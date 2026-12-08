import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  useStreamChatEmotes,
  useStreamChatMessagesSnapshot,
} from '@irdashies/context';
import { getWidgetDefaultConfig } from '@irdashies/types';
import { WithWidgetDemo } from '@irdashies/frontend/widgetDemo/demoable';
import { StreamChat } from './StreamChat';
import streamChatDemo from './widgetDemo';

vi.mock('@irdashies/context', () => ({
  useStreamChatMessagesSnapshot: vi.fn(() => null),
  useStreamChatEmotes: vi.fn(() => ({
    global: new Map(),
    channels: new Map(),
  })),
}));
vi.mock('./hooks/useStreamChatSettings', () => ({
  useStreamChatSettings: () => ({
    enabled: true,
    config: getWidgetDefaultConfig('streamchat'),
  }),
}));

afterEach(() => vi.useRealTimers());

describe('Stream Chat demo data', () => {
  it('seeds messages without connected accounts or live subscriptions', () => {
    vi.useFakeTimers();
    vi.mocked(useStreamChatMessagesSnapshot).mockClear();
    vi.mocked(useStreamChatEmotes).mockClear();
    const { unmount } = render(
      <WithWidgetDemo demo={streamChatDemo}>
        <StreamChat />
      </WithWidgetDemo>
    );
    expect(screen.getByText('SpeedDemon99')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(2000));
    expect(useStreamChatMessagesSnapshot).not.toHaveBeenCalled();
    expect(useStreamChatEmotes).not.toHaveBeenCalled();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reads the live chat outside the demo', () => {
    render(<StreamChat />);
    expect(screen.queryByText('SpeedDemon99')).toBeNull();
    expect(useStreamChatMessagesSnapshot).toHaveBeenCalled();
  });
});
