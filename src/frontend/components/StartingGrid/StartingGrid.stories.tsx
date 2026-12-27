import { applyGridCommand } from '@irdashies/shared/gridPlayback';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import type { GridPlayback, StartingGridConfig } from '@irdashies/types';
import { sample } from './demoData';
import { GridPreview } from './GridPreview';
import { GridPanel } from '../shared/Broadcast/GridControls';
import { GridView } from './StartingGrid';
import { gridConfig } from '@irdashies/domain/broadcast/gridModel';
import { usePresentation } from '@irdashies/domain/broadcast/useGrid';

export default {
  title: 'widgets/StartingGrid',
  component: GridPreview,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof GridPreview>;
type Story = StoryObj<typeof GridPreview>;
const preview = (config: Partial<StartingGridConfig>, still = true) => (
  <div className="w-[752px]">
    <GridPreview config={config} still={still} />
  </div>
);
export const Aligned: Story = { render: () => preview({ rows: 3 }) };
export const SingleClass: Story = {
  render: () => (
    <div className="w-[752px]">
      <GridPreview
        config={{ rows: 3 }}
        field={sample.filter((entry) => entry.key === 'pro')}
      />
    </div>
  ),
};
export const Staggered: Story = {
  render: () => preview({ stagger: true, mode: 'classes' }),
};
export const Scroll: Story = {
  render: () => preview({ initialHold: 0 }, false),
};
export const Slide: Story = {
  render: () =>
    preview(
      { effect: 'slide', rows: 3, pageSeconds: 2, initialHold: 0 },
      false
    ),
};
export const Fade: Story = {
  render: () =>
    preview({ effect: 'fade', rows: 3, pageSeconds: 2, initialHold: 0 }, false),
};
const settings = gridConfig({ rows: 3, mode: 'classes', stagger: true });
function Panel() {
  const [state, setState] = useState<GridPlayback>({
    mode: 'manual',
    started: 0,
    offset: 0,
    paused: true,
    gridding: false,
  });
  const view = usePresentation(sample, settings, state);
  return (
    <div className="w-[900px] bg-slate-950">
      <GridPanel
        view={view}
        send={(cmd) => {
          const now = Date.now();
          setState((prev) => applyGridCommand(prev, cmd, now));
        }}
      />
      <div className="mx-auto w-[752px] py-4">
        <GridView view={view} />
      </div>
    </div>
  );
}
export const Controls: Story = { render: () => <Panel /> };
