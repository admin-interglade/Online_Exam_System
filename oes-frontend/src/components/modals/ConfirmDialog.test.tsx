import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from './ConfirmDialog';

describe('ConfirmDialog', () => {
  it('enables confirm only after the exact confirmation text is typed', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Delete user?"
        confirmLabel="Delete user"
        tone="danger"
        confirmationText="DELETE"
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    const confirm = screen.getByRole('button', { name: 'Delete user' });
    expect(confirm).toBeDisabled();

    await user.type(screen.getByRole('textbox'), 'DELETE');
    expect(confirm).toBeEnabled();

    await user.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('calls onCancel when Escape is pressed', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Leave page?"
        confirmLabel="Leave page"
        onConfirm={vi.fn()}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('surfaces confirm errors through onError and stays open', async () => {
    const user = userEvent.setup();
    const failure = new Error('failed');
    const onError = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Publish exam?"
        confirmLabel="Publish exam"
        onConfirm={() => Promise.reject(failure)}
        onError={onError}
        onCancel={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Publish exam' }));
    expect(onError).toHaveBeenCalledWith(failure);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
