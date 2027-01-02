import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsPreviewPanelContext } from '@irdashies/domain/widgetPreview/settingsPreviewContext';
import { SettingsPreviewLayout } from './SettingsPreviewLayout';

const { useElementSize } = vi.hoisted(() => ({ useElementSize: vi.fn() }));
vi.mock('@irdashies/context', () => ({ useElementSize }));
vi.mock('./WidgetPreview', () => ({ WidgetPreview: () => null }));

function Page() {
  const preference = useState<number>();
  const [widget, setWidget] = useState('input');
  return (
    <SettingsPreviewPanelContext value={preference}>
      <button onClick={() => setWidget('radar')}>Switch widget</button>
      <SettingsPreviewLayout key={widget} widgetId={widget}>
        <p>{widget}</p>
      </SettingsPreviewLayout>
    </SettingsPreviewPanelContext>
  );
}

describe('settings preview divider', () => {
  beforeEach(() => {
    useElementSize.mockReturnValue({ width: 1280, height: 700 });
  });

  it('gives the preview extra room on wide pages and resets to that width', () => {
    const { rerender } = render(<Page />);
    const divider = screen.getByRole('separator');
    expect(divider).toHaveAttribute('aria-valuenow', '420');

    useElementSize.mockReturnValue({ width: 2200, height: 1000 });
    rerender(<Page />);
    expect(divider).toHaveAttribute('aria-valuenow', '1180');
    fireEvent.keyDown(divider, { key: 'ArrowRight' });
    expect(divider).toHaveAttribute('aria-valuenow', '1170');
    fireEvent.doubleClick(divider);
    expect(divider).toHaveAttribute('aria-valuenow', '1180');
  });

  it('resizes by keyboard within both column minimums', () => {
    render(<Page />);
    const divider = screen.getByRole('separator', {
      name: 'Resize preview panel',
    });
    fireEvent.keyDown(divider, { key: 'ArrowLeft', shiftKey: true });
    expect(divider).toHaveAttribute('aria-valuenow', '470');
    fireEvent.keyDown(divider, { key: 'End' });
    expect(divider).toHaveAttribute('aria-valuenow', '660');
    fireEvent.keyDown(divider, { key: 'ArrowLeft' });
    expect(divider).toHaveAttribute('aria-valuenow', '660');
    fireEvent.keyDown(divider, { key: 'Home' });
    fireEvent.keyDown(divider, { key: 'ArrowRight' });
    expect(divider).toHaveAttribute('aria-valuenow', '320');
  });
  it('keeps the preferred width when the widget settings page changes', () => {
    render(<Page />);
    fireEvent.keyDown(screen.getByRole('separator'), {
      key: 'ArrowLeft',
      shiftKey: true,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Switch widget' }));
    expect(screen.getByRole('separator')).toHaveAttribute(
      'aria-valuenow',
      '470'
    );
    fireEvent.doubleClick(screen.getByRole('separator'));
    expect(screen.getByRole('separator')).toHaveAttribute(
      'aria-valuenow',
      '420'
    );
  });
});
