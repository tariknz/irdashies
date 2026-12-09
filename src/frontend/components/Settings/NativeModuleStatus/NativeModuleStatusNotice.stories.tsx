import { useEffect } from 'react';
import type { Decorator, Meta, StoryObj } from '@storybook/react-vite';
import type { NativeModuleStatus } from '@irdashies/types';
import { NativeModuleStatusNotice } from './NativeModuleStatusNotice';

const withStatus =
  (status: NativeModuleStatus): Decorator =>
  (Story) => {
    const previous = window.nativeModuleStatusBridge;
    window.nativeModuleStatusBridge = {
      onStatus: (callback) => {
        callback(status);
        return () => undefined;
      },
    };
    useEffect(
      () => () => {
        window.nativeModuleStatusBridge = previous;
      },
      [previous]
    );
    return (
      <div className="flex flex-col gap-2 bg-slate-700 p-4">
        <Story />
      </div>
    );
  };

const meta: Meta<typeof NativeModuleStatusNotice> = {
  title: 'components/Settings/NativeModuleStatusNotice',
  component: NativeModuleStatusNotice,
};
export default meta;

export const BlockedByWindows: StoryObj<typeof meta> = {
  decorators: [
    withStatus({ problems: { iracing: 'blocked', lmu: 'blocked' } }),
  ],
};

export const CouldNotLoad: StoryObj<typeof meta> = {
  decorators: [withStatus({ problems: { iracing: 'failed' } })],
};
