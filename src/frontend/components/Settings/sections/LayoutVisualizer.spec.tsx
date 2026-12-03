import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { LayoutNode } from '@irdashies/types';
import { arrangeLayoutItem, LayoutVisualizer } from './LayoutVisualizer';

const tree: LayoutNode = {
  id: 'root',
  type: 'split',
  direction: 'col',
  children: [
    { id: 'a', type: 'box', direction: 'row', widgets: ['throttle', 'brake'] },
    { id: 'b', type: 'box', direction: 'col', widgets: ['gear'] },
  ],
};
const widgets = [
  { id: 'throttle', label: 'Throttle' },
  { id: 'brake', label: 'Brake' },
  { id: 'gear', label: 'Gear' },
  { id: 'steer', label: 'Steering' },
];
const boxes = (node: LayoutNode): LayoutNode[] =>
  node.type === 'box' ? [node] : node.children.flatMap(boxes);
const contents = (node: LayoutNode) =>
  boxes(node).map((box) => (box.type === 'box' ? box.widgets : []));

describe('layout arrangement without dragging', () => {
  it('moves an individual item into a nested group and preserves the source tree', () => {
    const result = arrangeLayoutItem(
      tree,
      { boxId: 'a', widgetIndex: 1 },
      'b',
      'first'
    );
    expect(contents(result)).toEqual([['throttle'], ['brake', 'gear']]);
    expect(contents(tree)).toEqual([['throttle', 'brake'], ['gear']]);
  });
  it('moves a whole group and collapses its redundant parent', () => {
    const result = arrangeLayoutItem(tree, { boxId: 'a' }, 'b', 'last');
    expect(result.type).toBe('box');
    expect(contents(result)).toEqual([['gear', 'throttle', 'brake']]);
  });
  it.each(['top', 'bottom', 'left', 'right'] as const)(
    'splits a new item %s of a group',
    (placement) => {
      const result = arrangeLayoutItem(
        tree,
        { widgetId: 'steer' },
        'b',
        placement
      );
      expect(contents(result).flat().sort()).toEqual([
        'brake',
        'gear',
        'steer',
        'throttle',
      ]);
      const group =
        placement === 'left' || placement === 'right'
          ? result.type === 'split'
            ? result.children[1]
            : result
          : result;
      expect(group.type === 'split' && group.direction).toBe(
        placement === 'left' || placement === 'right' ? 'row' : 'col'
      );
    }
  );
  it('reorders within a group without duplicating the item', () => {
    expect(
      contents(
        arrangeLayoutItem(tree, { boxId: 'a', widgetIndex: 1 }, 'a', 'first')
      )
    ).toEqual([['brake', 'throttle'], ['gear']]);
  });
  it('does not remove an item when its destination is invalid', () => {
    expect(
      arrangeLayoutItem(tree, { boxId: 'a', widgetIndex: 0 }, 'missing', 'last')
    ).toBe(tree);
    expect(arrangeLayoutItem(tree, { boxId: 'a' }, 'a', 'last')).toBe(tree);
  });
  it('applies the native form with a keyboard and announces the result', async () => {
    const onChange = vi.fn();
    function Editor() {
      const [value, setValue] = useState(tree);
      return (
        <LayoutVisualizer
          tree={value}
          availableWidgets={widgets}
          onChange={(next) => {
            setValue(next);
            onChange(next);
          }}
        />
      );
    }
    render(<Editor />);
    await userEvent.click(screen.getByText('Arrange without dragging'));
    await userEvent.selectOptions(screen.getByLabelText('Item'), 'new-steer');
    await userEvent.selectOptions(
      screen.getByLabelText('Destination group'),
      'b'
    );
    const apply = screen.getByRole('button', { name: 'Apply arrangement' });
    apply.focus();
    await userEvent.keyboard('{Enter}');
    expect(contents(onChange.mock.calls[0][0])).toEqual([
      ['throttle', 'brake'],
      ['gear', 'steer'],
    ]);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Steering (available) moved last in Group 2'
    );
    expect(apply).toHaveFocus();
  });
});

describe('resizing groups', () => {
  const row: LayoutNode = {
    id: 'input-root',
    type: 'split',
    direction: 'row',
    children: [
      {
        id: 'bar',
        type: 'box',
        direction: 'col',
        widgets: ['brake'],
        weight: 1,
      },
      {
        id: 'trace',
        type: 'box',
        direction: 'col',
        widgets: ['throttle'],
        weight: 1,
      },
    ],
  };
  const weights = (node: LayoutNode) =>
    node.type === 'split' ? node.children.map((child) => child.weight) : [];

  it('widens a group added back at the default width by dragging its edge', () => {
    const onChange = vi.fn();
    render(
      <LayoutVisualizer
        tree={row}
        availableWidgets={widgets}
        onChange={onChange}
        resizable
      />
    );
    const divider = screen.getByRole('separator', {
      name: 'Resize Brake and Throttle',
    });
    vi.spyOn(
      divider.parentElement as HTMLElement,
      'getBoundingClientRect'
    ).mockReturnValue({ width: 500, height: 200 } as DOMRect);

    fireEvent.pointerDown(divider, { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 200, pointerId: 1 });
    expect(onChange).not.toHaveBeenCalled();
    expect(divider).toHaveAttribute('aria-valuenow', '30');

    fireEvent.pointerUp(divider, { clientX: 200, pointerId: 1 });
    expect(weights(onChange.mock.calls[0][0])).toEqual([0.6, 1.4]);
  });

  it('keeps each group at least a tenth of the pair', () => {
    const onChange = vi.fn();
    render(
      <LayoutVisualizer
        tree={row}
        availableWidgets={widgets}
        onChange={onChange}
        resizable
      />
    );
    const divider = screen.getByRole('separator');
    vi.spyOn(
      divider.parentElement as HTMLElement,
      'getBoundingClientRect'
    ).mockReturnValue({ width: 500, height: 200 } as DOMRect);

    fireEvent.pointerDown(divider, { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 2000, pointerId: 1 });
    fireEvent.pointerUp(divider, { clientX: 2000, pointerId: 1 });

    expect(weights(onChange.mock.calls[0][0])).toEqual([1.8, 0.2]);
  });

  it('resizes with the arrow keys', async () => {
    const onChange = vi.fn();
    render(
      <LayoutVisualizer
        tree={row}
        availableWidgets={widgets}
        onChange={onChange}
        resizable
      />
    );
    screen.getByRole('separator').focus();
    await userEvent.keyboard('{ArrowLeft}');

    expect(weights(onChange.mock.calls[0][0])).toEqual([0.9, 1.1]);
  });

  it('resizes nested groups along their own direction', async () => {
    const onChange = vi.fn();
    render(
      <LayoutVisualizer
        tree={tree}
        availableWidgets={widgets}
        onChange={onChange}
        resizable
      />
    );
    const divider = screen.getByRole('separator', {
      name: 'Resize Throttle, Brake and Gear',
    });
    expect(divider).toHaveAttribute('aria-orientation', 'horizontal');
    divider.focus();
    await userEvent.keyboard('{ArrowDown}');

    expect(weights(onChange.mock.calls[0][0])).toEqual([1.1, 0.9]);
  });

  it('shows no resize handles unless asked to', () => {
    render(
      <LayoutVisualizer
        tree={row}
        availableWidgets={widgets}
        onChange={vi.fn()}
      />
    );
    expect(screen.queryByRole('separator')).toBeNull();
  });
});
