import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WheelImageUpload } from './WheelImageUpload';
import { prepareWheelImage } from '../../Input/InputSteer/wheelImageUpload';

vi.mock('../../Input/InputSteer/wheelImageUpload', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  prepareWheelImage: vi.fn(),
}));

const SAVED = 'data:image/png;base64,saved';
const SAVED_FILENAME = `steering-wheel-${'a'.repeat(64)}.png`;
const NEW_FILENAME = `steering-wheel-${'b'.repeat(64)}.png`;
const BYTES = new Uint8Array([1, 2]);
const file = (name = 'wheel.png') =>
  new File(['x'], name, { type: 'image/png' });

describe('WheelImageUpload', () => {
  beforeEach(() => vi.mocked(prepareWheelImage).mockReset());

  it('does nothing when the file picker is cancelled', () => {
    const onChange = vi.fn();
    const saveImage = vi.fn();
    render(<WheelImageUpload onChange={onChange} saveImage={saveImage} />);

    fireEvent.change(screen.getByLabelText('Wheel image'), {
      target: { files: [] },
    });

    expect(prepareWheelImage).not.toHaveBeenCalled();
    expect(saveImage).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('checks a picked file and saves the result', async () => {
    vi.mocked(prepareWheelImage).mockResolvedValue({
      ok: true,
      bytes: BYTES,
      width: 512,
      height: 512,
    });
    const onChange = vi.fn();
    const saveImage = vi.fn().mockResolvedValue(NEW_FILENAME);
    render(<WheelImageUpload onChange={onChange} saveImage={saveImage} />);
    const picked = file();
    fireEvent.change(screen.getByLabelText('Wheel image'), {
      target: { files: [picked] },
    });

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(NEW_FILENAME));
    expect(saveImage).toHaveBeenCalledWith(BYTES);
    expect(prepareWheelImage).toHaveBeenCalledWith(picked);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('checks a dropped file too, and keeps the current wheel when it fails', async () => {
    vi.mocked(prepareWheelImage).mockResolvedValue({
      ok: false,
      error: 'wheelImage.error.notPng',
    });
    const onChange = vi.fn();
    render(
      <WheelImageUpload
        filename={SAVED_FILENAME}
        image={SAVED}
        onChange={onChange}
      />
    );
    const dropped = file('photo.jpg');
    const dropZone = screen.getByLabelText('Wheel image')
      .parentElement as HTMLElement;
    fireEvent.drop(dropZone, {
      dataTransfer: { files: [dropped] },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Choose a PNG or WebP image.'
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
    const saveImage = vi.fn().mockResolvedValue(NEW_FILENAME);
    render(
      <WheelImageUpload
        filename={SAVED_FILENAME}
        image={SAVED}
        onChange={onChange}
        saveImage={saveImage}
      />
    );
    fireEvent.change(screen.getByLabelText('Wheel image'), {
      target: { files: [file()] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove image' }));
    finish({ ok: true, bytes: BYTES, width: 1, height: 1 });

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(undefined));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(saveImage).not.toHaveBeenCalled();
  });

  it('drops an upload still in progress when the page is left', async () => {
    vi.mocked(prepareWheelImage).mockResolvedValue({
      ok: true,
      bytes: BYTES,
      width: 1,
      height: 1,
    });
    const { promise, resolve: finish } = Promise.withResolvers<string>();
    const saveImage = vi.fn(() => promise);
    const onChange = vi.fn();
    const { unmount } = render(
      <WheelImageUpload
        filename={SAVED_FILENAME}
        image={SAVED}
        onChange={onChange}
        saveImage={saveImage}
      />
    );
    fireEvent.change(screen.getByLabelText('Wheel image'), {
      target: { files: [file()] },
    });
    await waitFor(() => expect(saveImage).toHaveBeenCalledWith(BYTES));
    // Leaving Options unmounts the uploader; a new one may remove the image.
    unmount();
    finish(NEW_FILENAME);

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps the old wheel when writing the new file fails', async () => {
    vi.mocked(prepareWheelImage).mockResolvedValue({
      ok: true,
      bytes: BYTES,
      width: 1,
      height: 1,
    });
    const onChange = vi.fn();
    const saveImage = vi.fn().mockRejectedValue(new Error('Disk full'));
    render(
      <WheelImageUpload
        filename={SAVED_FILENAME}
        image={SAVED}
        onChange={onChange}
        saveImage={saveImage}
      />
    );
    fireEvent.change(screen.getByLabelText('Wheel image'), {
      target: { files: [file()] },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'could not be saved'
    );
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('img', { name: 'Wheel preview' })).toHaveAttribute(
      'src',
      SAVED
    );
  });
});
