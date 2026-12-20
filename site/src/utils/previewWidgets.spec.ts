import { expect, it } from 'vitest';
import { defaultDashboard } from '@irdashies/types';
import { createPreviewDashboardBridge } from '@irdashies/domain/widgetPreview/dashboardBridge';
import { activateCompactWidget } from './previewWidgets';

it('activates the selected recorder and restores desktop edits on normal exit only', () => {
  const edited = {
    ...defaultDashboard,
    widgets: defaultDashboard.widgets.map((widget) => ({
      ...widget,
      enabled: widget.id === 'relative',
    })),
  };
  const { bridge } = createPreviewDashboardBridge(edited, {
    onSave: () => undefined,
  });
  const leaveLapTrace = activateCompactWidget(bridge, 'laptrace');
  expect(
    bridge
      .getCurrentDashboard()
      ?.widgets.filter((widget) => widget.enabled)
      .map((widget) => widget.id)
  ).toEqual(['laptrace']);
  leaveLapTrace?.();
  expect(bridge.getCurrentDashboard()).toBe(edited);

  const leaveInput = activateCompactWidget(bridge, 'input');
  bridge.saveDashboard(defaultDashboard);
  leaveInput?.();
  expect(bridge.getCurrentDashboard()).toBe(defaultDashboard);
});
