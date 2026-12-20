import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WheelImageUpload } from './WheelImageUpload';
import { prepareWheelImage } from '../../Input/InputSteer/wheelImageUpload';

vi.mock('../../Input/InputSteer/wheelImageUpload', () => ({
  prepareWheelImage: vi.fn(),
}));

const SAVED = 'data:image/png;base64,saved';
const NEW = 'data:image/png;base64,new';
const file = (name = 'wheel.png') =>
  new File(['x'], name, { type: 'image/png' });

describe('WheelImageUpload', () => {
  beforeEach(() => vi.mocked(prepareWheelImage).mockReset());

  it('checks a picked file and saves the result', async () => {
    vi.mocked(prepareWheelImage).mockResolvedValue({
      ok: true,
      dataUrl: NEW,
      width: 512,
      height: 512,
    });
    const onChange = vi.fn();
    render(<WheelImageUpload onChange={onChange} />);
    const picked = file();
    fireEvent.change(screen.getByLabelText('Wheel image'), {
      target: { files: [picked] },
    });

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(NEW));
    expect(prepareWheelImage).toHaveBeenCalledWith(picked);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('checks a dropped file too, and keeps the current wheel when it fails', async () => {
    vi.mocked(prepareWheelImage).mockResolvedValue({
      ok: false,
      error: 'Choose a PNG image.',
    });
    const onChange = vi.fn();
    render(<WheelImageUpload image={SAVED} onChange={onChange} />);
    const dropped = file('photo.jpg');
    const dropZone = screen.getByLabelText('Wheel image')
      .parentElement as HTMLElement;
    fireEvent.drop(dropZone, {
      dataTransfer: { files: [dropped] },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Choose a PNG image.'
    );
    expect(prepareWheelImage).toHaveBeenCalledWith(dropped);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('img', { name: 'Wheel preview' })).toHaveAttribute(
      'src',
      SAVED
    );
  });

  it('ignores a check that finishes after the image was removed', async () => {
    let finish: (
      value: Awaited<ReturnType<typeof prepareWheelImage>>
    ) => void = () => undefined;
    vi.mocked(prepareWheelImage).mockReturnValue(
      new Promise((resolve) => (finish = resolve))
    );
    const onChange = vi.fn();
    render(<WheelImageUpload image={SAVED} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Wheel image'), {
      target: { files: [file()] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove image' }));
    finish({ ok: true, dataUrl: NEW, width: 1, height: 1 });

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(undefined));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onChange).not.toHaveBeenCalledWith(NEW);
  });

  it('drops an upload still in progress when the page is left', async () => {
    let finish: (
      value: Awaited<ReturnType<typeof prepareWheelImage>>
    ) => void = () => undefined;
    vi.mocked(prepareWheelImage).mockReturnValue(
      new Promise((resolve) => (finish = resolve))
    );
    const onChange = vi.fn();
    const { unmount } = render(
      <WheelImageUpload image={SAVED} onChange={onChange} />
    );
    fireEvent.change(screen.getByLabelText('Wheel image'), {
      target: { files: [file()] },
    });
    // Leaving Options unmounts the uploader; a new one may remove the image.
    unmount();
    finish({ ok: true, dataUrl: NEW, width: 1, height: 1 });

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onChange).not.toHaveBeenCalled();
  });
});
