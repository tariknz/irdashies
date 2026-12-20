import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { InputSteer } from './InputSteer';

const IMAGE = 'data:image/png;base64,iVBORw0KGgo=';

describe('InputSteer custom wheel', () => {
  it('draws the uploaded image and turns it with the steering', () => {
    const { container } = render(
      <InputSteer
        wheelStyle="custom"
        customImage={IMAGE}
        angleRad={-Math.PI / 2}
      />
    );
    const image = container.querySelector('img');
    expect(image).toHaveAttribute('src', IMAGE);
    // The image sits in the element that the steering angle rotates.
    expect(image?.parentElement?.style.transform).toContain('--wheel-rotation');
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
