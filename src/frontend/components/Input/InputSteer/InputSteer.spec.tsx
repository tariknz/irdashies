import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { InputSteer } from './InputSteer';

const IMAGE = 'data:image/png;base64,iVBORw0KGgo=';

describe('InputSteer custom wheel', () => {
  it('draws the uploaded image and turns it with the steering', () => {
    const { container } = render(
      <InputSteer wheelStyle="custom" customImage={IMAGE} angleRad={-1.5} />
    );
    const image = container.querySelector('img');
    expect(image).toHaveAttribute('src', IMAGE);
    // The image sits in the element that the steering angle rotates.
    expect(image?.parentElement?.style.transform).toBe('rotate(1.5rad)');
  });

  it('scales the custom wheel rotation', () => {
    const { container } = render(
      <InputSteer
        wheelStyle="custom"
        customImage={IMAGE}
        angleRad={-1.5}
        rotationScale={50}
      />
    );
    expect(container.querySelector('img')?.parentElement?.style.transform).toBe(
      'rotate(0.75rad)'
    );
  });

  it('applies the current angle when switching away from Ring', () => {
    const { container, rerender } = render(
      <InputSteer wheelStyle="ring" angleRad={1} />
    );
    rerender(
      <InputSteer wheelStyle="custom" customImage={IMAGE} angleRad={1} />
    );
    expect(container.querySelector('img')?.parentElement?.style.transform).toBe(
      'rotate(-1rad)'
    );
  });

  it('falls back to the default wheel until an image is uploaded', () => {
    const { container } = render(<InputSteer wheelStyle="custom" />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('ignores the image for the built-in styles', () => {
    const { container } = render(
      <InputSteer wheelStyle="formula" customImage={IMAGE} />
    );
    expect(container.querySelector('img')).toBeNull();
  });
});
