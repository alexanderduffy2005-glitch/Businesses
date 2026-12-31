// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConfirmDelete } from './ConfirmDelete';

const show = (action = vi.fn(async () => null)) => {
  render(<ConfirmDelete action={action} expected="Emma O'Neill" label="Type their name to confirm" button="Delete this client">It can&apos;t be undone.</ConfirmDelete>);
  return { action, button: screen.getByRole('button', { name: 'Delete this client' }), box: screen.getByLabelText('Type their name to confirm') };
};

describe('ConfirmDelete', () => {
  it('stays off until the name matches', () => {
    const { button, box } = show();
    expect(button).toBeDisabled();
    fireEvent.change(box, { target: { value: 'Emma' } });
    expect(button).toBeDisabled();
    fireEvent.change(box, { target: { value: ' emma o’neill ' } });
    expect(button).toBeEnabled();
  });

  it('passes on what was typed, and says why if it could not', async () => {
    const { action, button, box } = show(vi.fn(async () => ({ ok: false, message: 'Cancel their booking first' })) as never);
    fireEvent.change(box, { target: { value: "Emma O'Neill" } });
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Cancel their booking first'));
    expect(action).toHaveBeenCalledWith("Emma O'Neill");
  });
});
