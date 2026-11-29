import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { IconPicker } from './IconPicker';

function ControlledIconPicker() {
  const [value, setValue] = useState<string>();
  return <IconPicker value={value} onChange={setValue} />;
}

describe('IconPicker', () => {
  it('matches icon names without using tags', async () => {
    render(<ControlledIconPicker />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Driver group icon' })
    );
    const search = screen.getByRole('textbox', {
      name: 'Search driver group icons by name',
    });

    fireEvent.change(search, { target: { value: 'racing' } });
    expect(screen.getByText('0 results')).toBeVisible();

    fireEvent.change(search, { target: { value: '  fLaGcHeCk  ' } });
    expect(screen.getByRole('button', { name: 'FlagCheckered' })).toBeVisible();
  });

  it('keeps the preview and selection when reopening the picker', async () => {
    render(<ControlledIconPicker />);
    const trigger = screen.getByRole('button', { name: 'Driver group icon' });
    await userEvent.click(trigger);
    const getSearch = () =>
      screen.getByRole('textbox', {
        name: 'Search driver group icons by name',
      });
    const getYoutubeLogo = () =>
      screen.getByRole('button', { name: 'YoutubeLogo' });

    fireEvent.change(getSearch(), { target: { value: 'youtubelogo' } });
    expect(getYoutubeLogo().querySelector('svg')).toBeInTheDocument();
    await userEvent.click(getYoutubeLogo());

    expect(within(trigger).getByText('YoutubeLogo')).toBeVisible();
    expect(trigger.querySelectorAll('svg')).toHaveLength(2);
    await userEvent.click(trigger);
    expect(getSearch()).toHaveValue('');

    fireEvent.change(getSearch(), { target: { value: 'youtubelogo' } });
    expect(getYoutubeLogo()).toHaveAttribute('aria-pressed', 'true');
  });
});
