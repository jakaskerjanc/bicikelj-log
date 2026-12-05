import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { InfoButton, REPO_URL } from './InfoButton';

describe('InfoButton', () => {
  it('opens an explanation with a link to the repo, and closes it', async () => {
    const user = userEvent.setup();
    render(<InfoButton />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'About this map' }));
    const dialog = screen.getByRole('dialog', { name: 'About' });
    expect(screen.getByRole('link', { name: 'Source on GitHub' })).toHaveAttribute('href', REPO_URL);
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();

    await user.click(dialog);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'About this map' }));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
