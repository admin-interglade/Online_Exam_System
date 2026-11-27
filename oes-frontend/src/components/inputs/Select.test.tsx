import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Select } from './Select';

const OPTIONS = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta', disabled: true },
  { value: 'c', label: 'Gamma' },
];

describe('Select', () => {
  it('selects with the keyboard and skips disabled options', async () => {
    const onChange = vi.fn();
    render(<Select label="Letter" options={OPTIONS} value={null} onChange={onChange} />);
    const combobox = screen.getByRole('combobox', { name: 'Letter' });

    combobox.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(combobox).toHaveAttribute('aria-expanded', 'true');
    await userEvent.keyboard('{ArrowDown}{Enter}');

    expect(onChange).toHaveBeenCalledWith('c');
  });

  it('links the error message through aria-describedby', () => {
    render(
      <Select label="Letter" options={OPTIONS} value={null} onChange={vi.fn()} error="Required" />,
    );
    expect(screen.getByRole('combobox')).toHaveAccessibleDescription('Required');
  });
});
