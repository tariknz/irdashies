import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { NameFormat } from '@irdashies/types';
import { DriverNameOptions } from './DisplayOrderOptions';
import { DriverNamePreview } from './DriverNamePreview';

export default {
  component: DriverNamePreview,
  title: 'components/Settings/DriverNamePreview',
} satisfies Meta<typeof DriverNamePreview>;

export const Selection: StoryObj<typeof DriverNamePreview> = {
  render: () => {
    const [selected, setSelected] = useState<NameFormat>(
      'name-middlename-surname'
    );
    return (
      <div className="settings-shell max-w-2xl bg-slate-900 p-6">
        <DriverNameOptions value={selected} onChange={setSelected} />
      </div>
    );
  },
};
