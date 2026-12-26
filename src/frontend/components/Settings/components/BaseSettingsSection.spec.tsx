import { mockDashboardUpdater } from '../mockDashboardUpdater';
import { act, render, screen, within } from '@testing-library/react';
import { LanguageProvider } from '@irdashies/i18n';
import { windowLanguage } from '../../../i18n/windowLanguage';
import { SessionVisibility } from './SessionVisibility';
import userEvent from '@testing-library/user-event';
import { assert, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ActiveSimulator,
  DashboardLayout,
  SimWidgetSupportConfig,
} from '@irdashies/types';
import { BaseSettingsSection } from './BaseSettingsSection';

const mocks = vi.hoisted(() => ({
  dashboard: undefined as DashboardLayout | undefined,
  update: vi.fn(),
  simulator: null as ActiveSimulator | null,
  support: undefined as SimWidgetSupportConfig | undefined,
}));
vi.mock('@irdashies/context', async () => {
  const { DEFAULT_SIM_WIDGET_SUPPORT } = await import('@irdashies/types');
  return {
    useDashboard: () => ({
      currentDashboard: mocks.dashboard,
      onDashboardUpdated: mockDashboardUpdater(
        () => mocks.dashboard,
        mocks.update
      ),
    }),
    useActiveSimulator: () => mocks.simulator,
    useSimWidgetSupport: () => mocks.support ?? DEFAULT_SIM_WIDGET_SUPPORT,
  };
});
vi.mock('react-router-dom', () => ({
  useInRouterContext: () => true,
  useNavigate: () => vi.fn(),
}));

beforeEach(() => {
  mocks.update.mockClear();
  mocks.simulator = null;
  mocks.support = undefined;
  mocks.dashboard = {
    widgets: [
      {
        id: 'relative',
        enabled: true,
        layout: { x: 40, y: 90, width: 400, height: 300 },
        config: {
          browserPosition: { x: 20, y: 30 },
          background: { opacity: 80 },
        },
      },
      {
        id: 'wind',
        enabled: false,
        layout: { x: 100, y: 120, width: 200, height: 100 },
        config: {},
      },
    ],
  };
});
function renderSection() {
  return render(
    <main tabIndex={-1}>
      <BaseSettingsSection
        title="Relative"
        description="Relative settings"
        widgetId="relative"
        settings={{ enabled: true, config: {} }}
      />
    </main>
  );
}
describe('overlay position reset confirmation', () => {
  it('can be cancelled by keyboard without modifying either position', async () => {
    const user = userEvent.setup();
    renderSection();
    const trigger = screen.getByRole('button', { name: 'Reset Position' });
    await user.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Reset Position' });
    expect(
      within(dialog).getByRole('button', { name: 'Cancel' })
    ).toHaveFocus();
    await user.tab({ shift: true });
    expect(
      within(dialog).getByRole('button', { name: 'Reset Position' })
    ).toHaveFocus();
    await user.tab();
    expect(
      within(dialog).getByRole('button', { name: 'Cancel' })
    ).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it('resets only the selected overlay and browser-source positions after confirmation', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(screen.getByRole('button', { name: 'Reset Position' }));
    expect(mocks.update).not.toHaveBeenCalled();
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Reset Position',
      })
    );
    assert(mocks.dashboard);
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith({
      ...mocks.dashboard,
      widgets: [
        {
          ...mocks.dashboard.widgets[0],
          layout: { x: 0, y: 0, width: 400, height: 300 },
          config: { browserPosition: undefined, background: { opacity: 80 } },
        },
        mocks.dashboard.widgets[1],
      ],
    });
  });
});

it('composes two edits to the same nested config without a rerender', async () => {
  const user = userEvent.setup();
  const settings = {
    enabled: true,
    config: { background: { opacity: 80, color: 'black' } },
  };
  mocks.update.mockImplementationOnce((dashboard: DashboardLayout) => {
    mocks.dashboard = dashboard;
  });
  render(
    <BaseSettingsSection
      title="Relative"
      description="Relative settings"
      widgetId="relative"
      settings={settings}
    >
      {(changeConfig) => (
        <button
          onClick={() => {
            changeConfig({
              background: { ...settings.config.background, opacity: 30 },
            });
            changeConfig({
              background: { ...settings.config.background, color: 'white' },
            });
          }}
        >
          Apply edits
        </button>
      )}
    </BaseSettingsSection>
  );
  await user.click(screen.getByRole('button', { name: 'Apply edits' }));
  expect(mocks.update.mock.lastCall?.[0].widgets[0].config.background).toEqual({
    opacity: 30,
    color: 'white',
  });
});

describe('widget instances', () => {
  const layout = { x: 0, y: 0, width: 100, height: 100 };
  const renderWidget = (widgetId: string, title: string) =>
    render(
      <BaseSettingsSection
        title={title}
        description="Settings"
        widgetId={widgetId}
        settings={{ enabled: true, config: {} }}
      />
    );

  beforeEach(() => {
    mocks.dashboard = {
      widgets: [
        { id: 'input', enabled: true, layout },
        { id: 'input-a', type: 'input', enabled: true, layout },
        { id: 'relative', enabled: true, layout },
      ],
    };
  });

  it('names the edited instance in the title', () => {
    renderWidget('input-a', 'Input Traces');

    expect(
      screen.getByRole('heading', { name: 'Input Traces - input-a' })
    ).toBeInTheDocument();
  });

  it('keeps the plain title for the default instance', () => {
    renderWidget('input', 'Input Traces');

    expect(
      screen.getByRole('heading', { name: 'Input Traces' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Instance Default' })
    ).toBeInTheDocument();
  });

  it('shows the instance picker for any widget that allows instances', () => {
    renderWidget('relative', 'Relative');

    expect(
      screen.getByRole('button', { name: 'Instance Default' })
    ).toBeInTheDocument();
  });

  it('greys the switch of an instance the running sim cannot show', () => {
    mocks.simulator = 'lmu';
    mocks.support = {
      message: 'Not available',
      disabledWidgets: { iracing: [], lmu: ['relative'] },
    };
    mocks.dashboard?.widgets.push({
      id: 'relative-b',
      type: 'relative',
      enabled: true,
      layout,
    });
    renderWidget('relative-b', 'Relative');

    expect(
      screen.getByRole('switch', { name: 'Enable Relative - relative-b' })
    ).toBeDisabled();
  });

  it('has no instance picker for a single-instance widget', () => {
    renderWidget('gantry', 'Gantry');

    expect(
      screen.queryByRole('button', { name: /^Instance\b/ })
    ).not.toBeInTheDocument();
  });
});

describe('page language', () => {
  const page = (widgetId: string) =>
    render(
      <LanguageProvider>
        <BaseSettingsSection
          title={widgetId}
          description=""
          widgetId={widgetId}
          settings={{ enabled: true, config: {} }}
        >
          <SessionVisibility
            sessionVisibility={{
              race: true,
              loneQualify: true,
              openQualify: true,
              practice: true,
              offlineTesting: true,
            }}
            handleConfigChange={vi.fn()}
            sessions={['practice']}
          />
        </BaseSettingsSection>
      </LanguageProvider>
    );

  it('keeps the rows of a widget that is not translated in English', async () => {
    try {
      await act(() => windowLanguage.setLanguage('en-XA'));
      // Not a real widget, so never in TRANSLATED_WIDGETS: real ones join it
      // group by group until none is left untranslated.
      const untranslated = page('not-yet-translated');
      // The page's own row stays English; the Settings chrome around it does not.
      expect(
        within(untranslated.container).getByText('Practice')
      ).toBeInTheDocument();
      expect(
        within(untranslated.container).queryByRole('button', {
          name: 'Reset Position',
        })
      ).not.toBeInTheDocument();
      untranslated.unmount();

      const relative = page('relative');
      expect(
        within(relative.container).queryByText('Practice')
      ).not.toBeInTheDocument();
    } finally {
      await act(() => windowLanguage.setLanguage('en'));
    }
  });
});
