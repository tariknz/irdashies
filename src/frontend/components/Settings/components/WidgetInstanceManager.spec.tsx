import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getWidgetDefaultConfig,
  getWidgetManifest,
  type DashboardLayout,
} from '@irdashies/types';
import { readGantryDock } from '../sections/gantryDockEdits';
import { WidgetInstanceManager } from './WidgetInstanceManager';

const mocks = vi.hoisted(() => ({
  dashboard: undefined as DashboardLayout | undefined,
  onDashboardUpdated: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock('@irdashies/context', () => ({
  useDashboard: () => ({
    currentDashboard: mocks.dashboard,
    onDashboardUpdated: mocks.onDashboardUpdated,
  }),
}));

vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));

const layout = { x: 0, y: 0, width: 100, height: 100 };

const saved = () =>
  mocks.onDashboardUpdated.mock.calls[0][0] as DashboardLayout;

const renderManager = (
  widgetId: string,
  widgetType: 'input' | 'fuel' = 'input'
) => {
  const element = () => (
    <WidgetInstanceManager widgetType={widgetType} widgetId={widgetId} />
  );
  const view = render(element());
  return {
    rerender: () => view.rerender(element()),
    commitSave: () => {
      mocks.dashboard = saved();
      view.rerender(element());
    },
  };
};

const deleteInstance = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Delete Instance' }));
  fireEvent.click(
    within(screen.getByRole('dialog', { name: 'Delete Instance' })).getByRole(
      'button',
      { name: 'Delete' }
    )
  );
};

beforeEach(() => {
  mocks.onDashboardUpdated.mockClear();
  mocks.navigate.mockClear();
  mocks.dashboard = {
    widgets: [
      { id: 'input', enabled: true, layout },
      { id: 'radar', enabled: true, layout },
      { id: 'input-a', type: 'input', enabled: true, layout },
    ],
  };
});

describe('WidgetInstanceManager', () => {
  it('lists every instance of the widget type', () => {
    renderManager('input');

    fireEvent.click(screen.getByRole('button', { name: 'Instance Default' }));

    const options = screen
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(options).toEqual(['Default', 'input-a']);
  });

  it('names the edited instance on the picker', () => {
    renderManager('input-a');

    expect(
      screen.getByRole('button', { name: 'Instance input-a' })
    ).toBeInTheDocument();
  });

  it('cannot duplicate an instance that is not saved yet', () => {
    mocks.dashboard = { widgets: [] };
    renderManager('input');

    const button = screen.getByRole('button', { name: 'Duplicate instance' });
    fireEvent.click(button);

    expect(button).toBeDisabled();
    expect(mocks.onDashboardUpdated).not.toHaveBeenCalled();
  });

  it('opens the default instance after a delete even when it is listed later', () => {
    mocks.dashboard = {
      widgets: [
        { id: 'input-a', type: 'input', enabled: true, layout },
        { id: 'input-b', type: 'input', enabled: true, layout },
        { id: 'input', enabled: true, layout },
      ],
    };
    renderManager('input-b');

    deleteInstance();

    expect(mocks.navigate).toHaveBeenCalledWith('/settings/input');
  });

  it('marks the activated instances with a dot', () => {
    mocks.dashboard?.widgets.push({
      id: 'input-off',
      type: 'input',
      enabled: false,
      layout,
    });
    renderManager('input');

    const trigger = screen.getByRole('button', { name: /^Instance\b/ });
    expect(within(trigger).getByLabelText('Activated')).toBeInTheDocument();

    fireEvent.click(trigger);

    const activated = screen
      .getAllByRole('option')
      .map((option) => !!within(option).queryByLabelText('Activated'));
    expect(activated).toEqual([true, true, false]);
  });

  it('opens the instance picked in the list', () => {
    renderManager('input');

    fireEvent.click(screen.getByRole('button', { name: /^Instance\b/ }));
    fireEvent.click(screen.getByRole('option', { name: /input-a/ }));

    expect(mocks.navigate).toHaveBeenCalledWith('/settings/input-a');
  });

  it('adds an instance with the default config and size, then opens it', () => {
    const { commitSave } = renderManager('input');

    fireEvent.click(screen.getByRole('button', { name: 'New instance' }));
    expect(mocks.navigate).not.toHaveBeenCalled();
    commitSave();

    const added = saved().widgets[3];
    const size = getWidgetManifest('input')?.layout;
    expect(added).toMatchObject({
      type: 'input',
      enabled: true,
      layout: { x: 50, y: 50, width: size?.width, height: size?.height },
      config: getWidgetDefaultConfig('input'),
    });
    expect(added.id).toMatch(/^input-/);
    expect(mocks.navigate).toHaveBeenCalledWith(`/settings/${added.id}`);
  });

  it('keeps a new instance visible without the sim when its type is', () => {
    mocks.dashboard = {
      widgets: [
        { id: 'streamchat', enabled: true, alwaysEnabled: true, layout },
      ],
    };
    render(
      <WidgetInstanceManager widgetType="streamchat" widgetId="streamchat" />
    );

    fireEvent.click(screen.getByRole('button', { name: 'New instance' }));
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate instance' }));

    const [added, copy] = mocks.onDashboardUpdated.mock.calls.map(
      ([dashboard]) => (dashboard as DashboardLayout).widgets[1]
    );
    expect(added.alwaysEnabled).toBe(true);
    expect(copy.alwaysEnabled).toBe(true);
  });

  it('does not mark a new instance visible without the sim otherwise', () => {
    const { commitSave } = renderManager('input');

    fireEvent.click(screen.getByRole('button', { name: 'New instance' }));
    commitSave();

    expect(saved().widgets[3]).not.toHaveProperty('alwaysEnabled');
  });

  it('duplicates the instance being edited, settings included', () => {
    const corners = { tl: 0, tr: 8, br: 16, bl: 24 };
    mocks.dashboard?.widgets.push({
      id: 'input-b',
      type: 'input',
      enabled: false,
      layout: { x: 10, y: 30, width: 400, height: 120 },
      scale: 150,
      corners,
      placement: 'gantry',
      config: { trace: { enabled: false, includeAbs: true } },
    });
    const { commitSave } = renderManager('input-b');

    fireEvent.click(screen.getByRole('button', { name: 'Duplicate instance' }));
    commitSave();

    const copy = saved().widgets[4];
    expect(copy).toEqual({
      id: copy.id,
      type: 'input',
      enabled: true,
      layout: { x: 30, y: 50, width: 400, height: 120 },
      scale: 150,
      corners,
      config: { trace: { enabled: false, includeAbs: true } },
    });
    expect(copy.id).toMatch(/^input-/);
    expect(copy.id).not.toBe('input-b');
    expect(copy.corners).not.toBe(corners);
    expect(copy.config).not.toBe(mocks.dashboard?.widgets[3].config);
    expect(mocks.navigate).toHaveBeenCalledWith(`/settings/${copy.id}`);
  });

  it('does not open a new instance whose save was rejected', () => {
    const { rerender } = renderManager('input-a');

    fireEvent.click(screen.getByRole('button', { name: 'Duplicate instance' }));
    rerender();

    expect(mocks.onDashboardUpdated).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('offsets the browser source position of a duplicate', () => {
    mocks.dashboard?.widgets.push({
      id: 'input-b',
      type: 'input',
      enabled: true,
      layout,
      config: {
        browserPosition: { x: 100, y: 200, width: 400, height: 120 },
      },
    });
    renderManager('input-b');

    fireEvent.click(screen.getByRole('button', { name: 'Duplicate instance' }));

    expect(saved().widgets[4]).not.toHaveProperty('corners');
    expect(saved().widgets[4].config?.browserPosition).toEqual({
      x: 120,
      y: 220,
      width: 400,
      height: 120,
    });
  });

  it('cannot delete the default instance', () => {
    renderManager('input');

    const button = screen.getByRole('button', { name: 'Delete Instance' });
    fireEvent.click(button);

    expect(button).toBeDisabled();
    expect(mocks.onDashboardUpdated).not.toHaveBeenCalled();
  });

  it('asks before deleting and keeps the instance on cancel', () => {
    renderManager('input-a');

    fireEvent.click(screen.getByRole('button', { name: 'Delete Instance' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete Instance' });
    expect(dialog).toHaveTextContent(
      'Delete input-a and all its settings? This cannot be undone.'
    );
    expect(mocks.onDashboardUpdated).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mocks.onDashboardUpdated).not.toHaveBeenCalled();
  });

  it('deletes an instance and opens the default one', () => {
    renderManager('input-a');

    deleteInstance();

    expect(saved().widgets.map((w) => w.id)).toEqual(['input', 'radar']);
    expect(mocks.navigate).toHaveBeenCalledWith('/settings/input');
  });

  it('marks a Gantry-only instance and removes its dock panel on delete', () => {
    mocks.dashboard = {
      widgets: [
        {
          id: 'gantry',
          enabled: true,
          layout,
          config: {
            dock: {
              enabled: true,
              arrangement: 'row',
              panels: [{ id: 'p1', type: 'fuel', widgetId: 'fuel-g1' }],
            },
          },
        },
        { id: 'fuel', enabled: true, layout },
        {
          id: 'fuel-g1',
          type: 'fuel',
          enabled: true,
          layout,
          placement: 'gantry',
        },
      ],
    };
    renderManager('fuel-g1', 'fuel');

    expect(screen.getByText('Gantry')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Instance\b/ }));
    const gantryOption = screen.getByRole('option', {
      name: /fuel-g1 \(Gantry\)/,
    });
    expect(
      within(gantryOption).queryByLabelText('Activated')
    ).not.toBeInTheDocument();

    deleteInstance();

    expect(saved().widgets.some((w) => w.id === 'fuel-g1')).toBe(false);
    expect(readGantryDock(saved()).panels).toEqual([]);
  });
});
