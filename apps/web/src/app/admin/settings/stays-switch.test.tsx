/**
 * Admin → Settings → Stays switch.
 *
 * The switch is off until an admin turns it on. Turning it on asks first;
 * turning it off saves at once. Both go through the settings update call.
 */
// '@/lib/api' refuses to load without a base URL.
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import api from '@/lib/api';
import { ToastProvider } from '@/components/toast';
import { StaysSwitch } from './page';

const LABEL = 'Stays (hotels) visible to customers';
const HINT =
  'While this is off, customers see no Stays tab, no hotel pages and cannot book rooms. Vendors and admins can still set hotels up.';

/** Settings as the API returns them. Older rows have no staysEnabled at all. */
const settings = (staysEnabled?: boolean) => ({
  id: 'default',
  defaultCommissionPct: '10.00',
  platformName: 'AL Jadwal',
  updatedAt: '2026-12-17T10:00:00.000Z',
  ...(staysEnabled === undefined ? {} : { staysEnabled }),
});

function open(staysEnabled?: boolean) {
  const get = jest.spyOn(api, 'get').mockResolvedValue({ data: settings(staysEnabled) });
  const patch = jest
    .spyOn(api, 'patch')
    .mockImplementation(async (_url: string, body?: unknown) => ({ data: settings((body as { staysEnabled: boolean }).staysEnabled) }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <StaysSwitch />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { get, patch };
}

/** The switch, once the settings are loaded. */
const loaded = async () => {
  const button = screen.getByRole('switch', { name: LABEL });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
};

describe('StaysSwitch', () => {
  it('is off by default, with the label and the hint', async () => {
    const { get } = open();
    const button = await loaded();
    expect(get).toHaveBeenCalledWith('/admin/settings/platform');
    expect(button).toHaveAttribute('aria-checked', 'false');
    expect(button).toHaveTextContent('OFF');
    expect(button).toHaveAccessibleDescription(HINT);
  });

  it('cannot be tapped before the settings are loaded', () => {
    open();
    expect(screen.getByRole('switch', { name: LABEL })).toBeDisabled();
  });

  it('asks before it turns Stays on, and does nothing on Cancel', async () => {
    const { patch } = open(false);
    fireEvent.click(await loaded());
    const dialog = screen.getByRole('dialog', { name: 'Show Stays to customers?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(patch).not.toHaveBeenCalled();
    expect(screen.getByRole('switch', { name: LABEL })).toHaveAttribute('aria-checked', 'false');
  });

  it('closes the question on Escape, wherever the focus is, and saves nothing', async () => {
    const { patch } = open(false);
    fireEvent.click(await loaded());
    expect(screen.getByRole('dialog', { name: 'Show Stays to customers?' })).toBeInTheDocument();

    // Another key does nothing.
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(patch).not.toHaveBeenCalled();
    expect(screen.getByRole('switch', { name: LABEL })).toHaveAttribute('aria-checked', 'false');
  });

  it('gives the two answers a 44 px target on phones', async () => {
    open(false);
    fireEvent.click(await loaded());
    // jsdom applies no CSS, so the class is what can be checked here.
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('max-sm:min-h-11');
    expect(screen.getByRole('button', { name: 'Turn on' })).toHaveClass('max-sm:min-h-11');
  });

  it('turns Stays on after the admin agrees', async () => {
    const { patch } = open(false);
    fireEvent.click(await loaded());
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));

    await waitFor(() => expect(patch).toHaveBeenCalledWith('/admin/settings/platform', { staysEnabled: true }));
    await waitFor(() => expect(screen.getByRole('switch', { name: LABEL })).toHaveAttribute('aria-checked', 'true'));
    expect(screen.getByRole('switch', { name: LABEL })).toHaveTextContent('ON');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Stays is now ON for customers')).toBeInTheDocument();
  });

  it('turns Stays off at once, without a question', async () => {
    const { patch } = open(true);
    const button = await loaded();
    expect(button).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(button);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/admin/settings/platform', { staysEnabled: false }));
    await waitFor(() => expect(screen.getByRole('switch', { name: LABEL })).toHaveAttribute('aria-checked', 'false'));
    expect(screen.getByText('Stays is now OFF for customers')).toBeInTheDocument();
  });

  it('keeps the switch as it was when saving fails', async () => {
    const { patch } = open(false);
    patch.mockRejectedValue(new Error('down'));
    fireEvent.click(await loaded());
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));

    expect(await screen.findByText('Failed to save the Stays setting')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: LABEL })).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
