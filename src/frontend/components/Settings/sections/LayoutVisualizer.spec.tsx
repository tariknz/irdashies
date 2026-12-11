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
  it('gives a group split across its row an even split of its own', () => {
    const row: LayoutNode = {
      id: 'row',
      type: 'split',
      direction: 'row',
      resized: true,
      children: [
        {
          id: 'p',
          type: 'box',
          direction: 'col',
          widgets: ['gear'],
          weight: 0.5,
        },
        {
          id: 'q',
          type: 'box',
          direction: 'col',
          widgets: ['brake'],
          weight: 1.5,
        },
      ],
    };
    const result = arrangeLayoutItem(row, { widgetId: 'steer' }, 'p', 'bottom');
    const column = result.type === 'split' ? result.children[0] : result;
    expect(column).toMatchObject({
      type: 'split',
      direction: 'col',
      weight: 0.5,
    });
    expect(column.type === 'split' && column.resized).toBeFalsy();
    expect(
      column.type === 'split' && column.children.map((child) => child.weight)
    ).toEqual([1, 1]);
  });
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
    node.type === 'split'
      ? node.children.map(
          (child) => Math.round((child.weight ?? 1) * 1e6) / 1e6
        )
      : [];
  const wide = (divider: HTMLElement) => {
    const items = Array.from(divider.parentElement?.children ?? []).filter(
      (element) => element.getAttribute('role') !== 'separator'
    );
    items.forEach((element) =>
      vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
        width: 500 / items.length,
        height: 200 / items.length,
      } as DOMRect)
    );
  };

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
    wide(divider);

    fireEvent.pointerDown(divider, { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 200, pointerId: 1 });
    expect(onChange).not.toHaveBeenCalled();
    expect(divider).toHaveAttribute('aria-valuenow', '30');

    fireEvent.pointerUp(divider, { clientX: 200, pointerId: 1 });
    expect(weights(onChange.mock.calls[0][0])).toEqual([0.6, 1.4]);
  });

  it('converts a drag over the groups own span, not the padding and handles', () => {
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
    ).mockReturnValue({ width: 600, height: 200 } as DOMRect);
    wide(divider);

    fireEvent.pointerDown(divider, { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 200, pointerId: 1 });
    fireEvent.pointerUp(divider, { clientX: 200, pointerId: 1 });

    expect(weights(onChange.mock.calls[0][0])).toEqual([0.6, 1.4]);
  });

  it('lets only the pointer that started a drag move or end it', () => {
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
    wide(divider);

    fireEvent.pointerDown(divider, { clientX: 300, pointerId: 1 });
    fireEvent.pointerDown(divider, { clientX: 300, pointerId: 2 });
    fireEvent.pointerMove(divider, { clientX: 100, pointerId: 2 });
    expect(divider).toHaveAttribute('aria-valuenow', '50');

    fireEvent.pointerMove(divider, { clientX: 200, pointerId: 1 });
    fireEvent.pointerUp(divider, { clientX: 100, pointerId: 2 });
    fireEvent.lostPointerCapture(divider, { pointerId: 2 });
    expect(onChange).not.toHaveBeenCalled();
    expect(divider).toHaveAttribute('aria-valuenow', '30');

    fireEvent.pointerUp(divider, { clientX: 200, pointerId: 1 });
    expect(weights(onChange.mock.calls[0][0])).toEqual([0.6, 1.4]);
  });

  it('cancels a drag when the pointer capture is lost', () => {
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
    wide(divider);

    fireEvent.pointerDown(divider, { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 200, pointerId: 1 });
    fireEvent.lostPointerCapture(divider, { pointerId: 1 });
    expect(divider).toHaveAttribute('aria-valuenow', '50');

    fireEvent.pointerDown(divider, { clientX: 300, pointerId: 3 });
    fireEvent.pointerMove(divider, { clientX: 200, pointerId: 3 });
    fireEvent.pointerUp(divider, { clientX: 200, pointerId: 3 });
    expect(weights(onChange.mock.calls[0][0])).toEqual([0.6, 1.4]);
  });

  it('ignores drags with any button but the main one', () => {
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
    wide(divider);

    fireEvent.pointerDown(divider, { clientX: 300, pointerId: 1, button: 2 });
    fireEvent.pointerMove(divider, { clientX: 200, pointerId: 1 });
    fireEvent.pointerUp(divider, { clientX: 200, pointerId: 1, button: 2 });

    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps the announced range around a handle a neighbour pushed past 90%', () => {
    render(
      <LayoutVisualizer
        tree={
          {
            ...row,
            children:
              row.type === 'split'
                ? [
                    { ...row.children[0], weight: 1.8 },
                    { ...row.children[1], weight: 0.12 },
                  ]
                : [],
          } as LayoutNode
        }
        availableWidgets={widgets}
        onChange={vi.fn()}
        resizable
      />
    );
    const divider = screen.getByRole('separator');
    expect(divider).toHaveAttribute('aria-valuenow', '94');
    expect(divider).toHaveAttribute('aria-valuemax', '94');
    expect(divider).toHaveAttribute('aria-valuemin', '10');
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
    wide(divider);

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

  it('keeps the layout as it was when a drag is cancelled', () => {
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
    wide(divider);

    fireEvent.pointerDown(divider, { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 200, pointerId: 1 });
    fireEvent.pointerCancel(divider, { pointerId: 1 });

    expect(onChange).not.toHaveBeenCalled();
    expect(divider).toHaveAttribute('aria-valuenow', '50');
  });

  it('saves nothing when a handle is clicked without dragging', () => {
    const onChange = vi.fn();
    const squeezed: LayoutNode = {
      ...row,
      children: [
        { ...row.children[0], weight: 4.5 },
        { ...row.children[1], weight: 0.15 },
      ],
    } as LayoutNode;
    render(
      <LayoutVisualizer
        tree={squeezed}
        availableWidgets={widgets}
        onChange={onChange}
        resizable
      />
    );
    const divider = screen.getByRole('separator');
    wide(divider);

    fireEvent.pointerDown(divider, { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 300, pointerId: 1 });
    fireEvent.pointerUp(divider, { clientX: 300, pointerId: 1 });

    expect(onChange).not.toHaveBeenCalled();
  });

  it('restores the weights when a drag returns to where it started', () => {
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
    wide(divider);

    fireEvent.pointerDown(divider, { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 350, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 300, pointerId: 1 });
    fireEvent.pointerUp(divider, { clientX: 300, pointerId: 1 });

    expect(weights(onChange.mock.calls[0][0])).toEqual([1, 1]);
    expect(onChange.mock.calls[0][0]).toMatchObject({ resized: true });
  });

  it('never moves a handle the wrong way after a neighbour squeezed its pair', async () => {
    const onChange = vi.fn();
    const squeezed: LayoutNode = {
      ...row,
      children: [
        { ...row.children[0], weight: 1.8 },
        { ...row.children[1], weight: 0.12 },
      ],
    } as LayoutNode;
    render(
      <LayoutVisualizer
        tree={squeezed}
        availableWidgets={widgets}
        onChange={onChange}
        resizable
      />
    );
    const divider = screen.getByRole('separator');
    divider.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(weights(onChange.mock.calls[0][0])).toEqual([1.8, 0.12]);

    wide(divider);
    fireEvent.pointerDown(divider, { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 310, pointerId: 1 });
    fireEvent.pointerUp(divider, { clientX: 310, pointerId: 1 });
    expect(weights(onChange.mock.calls[1][0])).toEqual([1.8, 0.12]);
  });

  it('shows an arrangement made during a drag instead of the old preview', () => {
    const three: LayoutNode = {
      ...row,
      children: [
        ...(row.type === 'split' ? row.children : []),
        {
          id: 'gear',
          type: 'box',
          direction: 'col',
          widgets: ['gear'],
          weight: 1,
        },
      ],
    } as LayoutNode;
    const view = render(
      <LayoutVisualizer
        tree={three}
        availableWidgets={widgets}
        onChange={vi.fn()}
        resizable
      />
    );
    const divider = screen.getByRole('separator', {
      name: 'Resize Brake and Throttle',
    });
    wide(divider);
    fireEvent.pointerDown(divider, { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(divider, { clientX: 250, pointerId: 1 });

    view.rerender(
      <LayoutVisualizer
        tree={
          {
            ...three,
            children:
              three.type === 'split'
                ? [
                    three.children[0],
                    three.children[1],
                    { ...three.children[2], widgets: ['gear', 'steer'] },
                  ]
                : [],
          } as LayoutNode
        }
        availableWidgets={widgets}
        onChange={vi.fn()}
        resizable
      />
    );

    expect(
      screen.getByRole('button', { name: 'Remove Steering from group' })
    ).toBeInTheDocument();
  });

  it('does not let a pointer release undo a keyboard resize made during the drag', async () => {
    const onChange = vi.fn();
    const three: LayoutNode = {
      ...row,
      children: [
        ...(row.type === 'split' ? row.children : []),
        {
          id: 'gear',
          type: 'box',
          direction: 'col',
          widgets: ['gear'],
          weight: 1,
        },
      ],
    } as LayoutNode;
    function Editor() {
      const [value, setValue] = useState(three);
      return (
        <LayoutVisualizer
          tree={value}
          availableWidgets={widgets}
          onChange={(next) => {
            setValue(next);
            onChange(next);
          }}
          resizable
        />
      );
    }
    render(<Editor />);
    const dragged = screen.getByRole('separator', {
      name: 'Resize Brake and Throttle',
    });
    wide(dragged);
    fireEvent.pointerDown(dragged, { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(dragged, { clientX: 250, pointerId: 1 });

    screen.getByRole('separator', { name: 'Resize Throttle and Gear' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    const afterKeyboard = weights(onChange.mock.calls[0][0]);
    fireEvent.pointerUp(dragged, { clientX: 250, pointerId: 1 });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(afterKeyboard).toEqual([1, 1.1, 0.9]);
  });

  it('keeps a small group at a tenth of the pair without rounding it away', async () => {
    const onChange = vi.fn();
    const small: LayoutNode = {
      ...row,
      children: [
        { ...row.children[0], weight: 0.0433 },
        { ...row.children[1], weight: 0.3897 },
      ],
    } as LayoutNode;
    render(
      <LayoutVisualizer
        tree={small}
        availableWidgets={widgets}
        onChange={onChange}
        resizable
      />
    );
    screen.getByRole('separator').focus();
    await userEvent.keyboard('{ArrowLeft}');

    const [first, second] = weights(onChange.mock.calls[0][0]);
    expect(first).toBeGreaterThan(0);
    expect(first / (first + second)).toBeCloseTo(0.1, 6);
    expect(first + second).toBeCloseTo(0.433, 6);
  });

  it('does not move a resize onto other groups when the layout changes mid-drag', () => {
    const onChange = vi.fn();
    const three: LayoutNode = {
      ...row,
      children: [
        ...(row.type === 'split' ? row.children : []),
        {
          id: 'gear',
          type: 'box',
          direction: 'col',
          widgets: ['gear'],
          weight: 1,
        },
      ],
    } as LayoutNode;
    const view = render(
      <LayoutVisualizer
        tree={three}
        availableWidgets={widgets}
        onChange={onChange}
        resizable
      />
    );
    const divider = screen.getByRole('separator', {
      name: 'Resize Throttle and Gear',
    });
    wide(divider);
    fireEvent.pointerDown(divider, { clientX: 300, pointerId: 1 });

    view.rerender(
      <LayoutVisualizer
        tree={
          {
            ...three,
            children:
              three.type === 'split'
                ? [three.children[0], three.children[2]]
                : [],
          } as LayoutNode
        }
        availableWidgets={widgets}
        onChange={onChange}
        resizable
      />
    );
    fireEvent.pointerMove(divider, { clientX: 200, pointerId: 1 });
    fireEvent.pointerUp(divider, { clientX: 200, pointerId: 1 });

    expect(onChange).not.toHaveBeenCalled();
  });

  it('offers only the handles between columns when asked for columns', () => {
    render(
      <LayoutVisualizer
        tree={
          {
            id: 'root',
            type: 'split',
            direction: 'row',
            children: [tree, row.type === 'split' ? row.children[1] : row],
          } as LayoutNode
        }
        availableWidgets={widgets}
        onChange={vi.fn()}
        resizable="columns"
      />
    );
    const dividers = screen.getAllByRole('separator');
    expect(dividers).toHaveLength(1);
    expect(dividers[0]).toHaveAttribute('aria-orientation', 'vertical');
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
