import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { DashboardProvider } from '@irdashies/context';
import { defaultDashboard } from '@irdashies/types';
import { createPreviewDashboardBridge } from '@irdashies/domain/widgetPreview/dashboardBridge';
import { useWidgetScale } from '@irdashies/domain/widgetPresentation/WidgetScale';
import { WidgetScaleSettings } from '@irdashies/frontend/components/Settings/components/WidgetScaleSettings';
import { PreviewWidgetContent, WidgetFrame } from './PreviewWidgetItem';

function ScaleReading() {
  return <span>{useWidgetScale()}</span>;
}

it('applies widget scale and reset independently of the race preview fit', async () => {
  const { bridge } = createPreviewDashboardBridge(defaultDashboard, {
    demoMode: false,
    onSave: () => undefined,
  });
  render(
    <DashboardProvider bridge={bridge}>
      <WidgetScaleSettings widgetId="standings" />
      <WidgetFrame fit={0.8}>
        <PreviewWidgetContent widgetId="standings" component={ScaleReading} />
      </WidgetFrame>
    </DashboardProvider>
  );
  const slider = await screen.findByRole('slider', { name: 'Widget Scale' });
  fireEvent.change(slider, { target: { value: '75' } });
  expect(await screen.findByText('0.75')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Reset scale to 100%' }));
  expect(screen.getByText('1')).toBeTruthy();
});
