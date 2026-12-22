import { act, render, waitFor } from '@testing-library/react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { getWidgetDefaultConfig } from '@irdashies/types';
import { InputContainer } from './InputContainer';

const defaults = getWidgetDefaultConfig('input');

const gearOnly = {
  ...defaults,
  layoutTree: {
    id: 'root',
    type: 'box' as const,
    direction: 'col' as const,
    widgets: ['gear'],
  },
};

describe('InputContainer', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('renders only the elements in the layout tree', () => {
    const { container, getByText } = render(
      <InputContainer gear={3} speed={20} settings={gearOnly} />
    );
    expect(getByText('3')).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
  });

  it('keeps elements mounted across telemetry updates', () => {
    const { getByText, rerender } = render(
      <InputContainer gear={3} speed={20} settings={gearOnly} />
    );
    const before = getByText('3').closest('.font-mono');

    rerender(<InputContainer gear={4} speed={21} settings={gearOnly} />);

    expect(getByText('4').closest('.font-mono')).toBe(before);
  });

  it('uses the flash colour as the background while flashing', () => {
    const { container, rerender } = render(
      <InputContainer gear={3} settings={gearOnly} flashColor="#9333ea" />
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.style.backgroundColor).toBe('rgb(147, 51, 234)');

    rerender(<InputContainer gear={3} settings={gearOnly} />);
    expect(root.style.backgroundColor).toBe('');
  });

  it('loads the custom wheel by filename and falls back for an invalid reference', async () => {
    const filename = `steering-wheel-${'a'.repeat(64)}.png`;
    const image = 'data:image/png;base64,iVBORw0KGgo=';
    const load = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(image);
    let reconnect: (() => void) | undefined;
    const unsubscribe = vi.fn();
    vi.stubGlobal('dashboardBridge', {
      getWheelImageAsDataUrl: load,
      onConnectionOpened: (callback: () => void) => {
        reconnect = callback;
        return unsubscribe;
      },
    });
    vi.stubGlobal(
      'Image',
      class {
        decode = async () => undefined;
      }
    );
    const settings = {
      ...defaults,
      layoutTree: { ...gearOnly.layoutTree, widgets: ['steer'] },
      steer: {
        ...defaults.steer,
        enabled: true,
        config: {
          ...defaults.steer.config,
          style: 'custom' as const,
          customImageFilename: filename,
        },
      },
    };
    const { container, rerender } = render(
      <InputContainer settings={settings} />
    );
    expect(container.querySelector('img')).toBeNull();
    expect(load).toHaveBeenCalledExactlyOnceWith(filename);

    await act(async () => reconnect?.());
    await waitFor(() =>
      expect(container.querySelector('img')).toHaveAttribute('src', image)
    );

    rerender(<InputContainer steer={1} settings={settings} />);
    expect(load.mock.calls).toEqual([[filename], [filename]]);

    rerender(
      <InputContainer
        settings={{
          ...settings,
          steer: {
            ...settings.steer,
            config: {
              ...settings.steer.config,
              customImageFilename: 'external.png',
            },
          },
        }}
      />
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});
