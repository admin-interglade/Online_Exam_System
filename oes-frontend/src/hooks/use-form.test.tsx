import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Button } from '@/components/buttons/Button';
import { TextInput } from '@/components/inputs/TextInput';
import { email, required } from '@/utils/validators';

import { useForm } from './use-form';

function TestForm({ onSubmit }: { onSubmit: (values: { email: string }) => Promise<void> }) {
  const form = useForm({
    initialValues: { email: '' },
    validate: { email: [required(), email()] },
    onSubmit,
  });
  return (
    <form onSubmit={(event) => void form.handleSubmit(event)} noValidate>
      <TextInput label="Email" {...form.getInputProps('email')} />
      <Button type="submit" loading={form.isSubmitting}>
        Save
      </Button>
      {form.isDirty && <p>Unsaved changes</p>}
    </form>
  );
}

describe('useForm', () => {
  it('validates on blur and links the error to the input', async () => {
    const user = userEvent.setup();
    render(<TestForm onSubmit={vi.fn()} />);
    const input = screen.getByLabelText('Email');
    await user.click(input);
    await user.tab();
    expect(screen.getByText('This field is required.')).toBeInTheDocument();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input.getAttribute('aria-describedby')).toContain(
      screen.getByText('This field is required.').id,
    );
  });

  it('blocks submit when invalid and focuses the first invalid field', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<TestForm onSubmit={onSubmit} />);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Email')).toHaveFocus();
  });

  it('submits once even when clicked repeatedly, and tracks dirty state', async () => {
    const user = userEvent.setup();
    let resolveSubmit: () => void = () => undefined;
    const onSubmit = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSubmit = resolve;
        }),
    );
    render(<TestForm onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText('Email'), 'a@b.co');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

    const button = screen.getByRole('button', { name: 'Save' });
    await user.click(button);
    await user.click(button);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ email: 'a@b.co' });

    resolveSubmit();
    expect(await screen.findByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-busy');
  });
});
