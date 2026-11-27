import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { Tabs } from './Tabs';

const items = [
  { value: 'one', label: 'One', content: 'Panel one' },
  { value: 'two', label: 'Two', content: 'Panel two', disabled: true },
  { value: 'three', label: 'Three', content: 'Panel three' },
];

describe('Tabs', () => {
  it('moves selection with arrow keys, skipping disabled tabs, and wraps', async () => {
    const user = userEvent.setup();
    render(<Tabs items={items} aria-label="Sections" />);

    const first = screen.getByRole('tab', { name: 'One' });
    expect(first).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Panel one');

    await user.click(first);
    await user.keyboard('{ArrowRight}');
    const third = screen.getByRole('tab', { name: 'Three' });
    expect(third).toHaveFocus();
    expect(third).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Panel three');

    await user.keyboard('{ArrowRight}');
    expect(first).toHaveFocus();

    await user.keyboard('{End}');
    expect(third).toHaveFocus();
    await user.keyboard('{Home}');
    expect(first).toHaveAttribute('aria-selected', 'true');
  });
});
