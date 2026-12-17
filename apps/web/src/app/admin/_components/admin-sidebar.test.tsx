/**
 * Admin sidebar → Hotels entry and Sign Out.
 *
 * "Hotels" links to the hotel list and carries a badge with the number of
 * hotels that wait for an admin (pendingHotels from the counts endpoint),
 * the same way Vendors, Activities and Coupons carry theirs.
 *
 * Sign Out first tells the page that the admin is leaving. The hotel editor
 * stops it while it has unsaved changes; every other screen signs out at once.
 */
// '@/lib/api' refuses to load without a base URL.
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';

import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import api from '@/lib/api';
import { AdminSidebar } from './admin-sidebar';

const onLogout = jest.fn();

function open(counts: Record<string, number>) {
  const get = jest.spyOn(api, 'get').mockResolvedValue({ data: counts });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AdminSidebar onLogout={onLogout} isOpen onClose={() => {}} collapsed={false} />
    </QueryClientProvider>,
  );
  return get;
}

describe('AdminSidebar hotels entry', () => {
  it('links to the hotel list', () => {
    open({ pendingVendors: 0, pendingActivities: 0, pendingHotels: 0, pendingCoupons: 0 });
    expect(screen.getByRole('link', { name: 'Hotels' })).toHaveAttribute('href', '/admin/hotels');
  });

  it('shows how many hotels wait for an admin', async () => {
    const get = open({ pendingVendors: 0, pendingActivities: 5, pendingHotels: 3, pendingCoupons: 0 });
    const hotels = screen.getByRole('link', { name: 'Hotels' });
    expect(await within(hotels).findByText('3')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/admin/notifications/counts');
    // Each entry keeps its own number.
    expect(within(screen.getByRole('link', { name: 'Activities' })).getByText('5')).toBeInTheDocument();
  });

  it('shows no badge when nothing waits, or when an older API sends no number', async () => {
    open({ pendingVendors: 2, pendingActivities: 0, pendingCoupons: 0 });
    // Wait for the counts to arrive, then look at Hotels.
    expect(await within(screen.getByRole('link', { name: 'Vendors' })).findByText('2')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Hotels' })).toHaveTextContent(/^Hotels/);
    expect(within(screen.getByRole('link', { name: 'Hotels' })).queryByText(/\d/)).not.toBeInTheDocument();
  });
});

describe('AdminSidebar sign out', () => {
  const NO_COUNTS = { pendingVendors: 0, pendingActivities: 0, pendingHotels: 0, pendingCoupons: 0 };
  /** Listeners added by a test, removed again after it. */
  let listeners: EventListener[] = [];
  const listen = (listener: EventListener) => {
    listeners.push(listener);
    window.addEventListener('jadwal:before-leave', listener);
  };

  afterEach(() => {
    listeners.forEach((listener) => window.removeEventListener('jadwal:before-leave', listener));
    listeners = [];
  });

  it('signs out at once when no screen objects', () => {
    open(NO_COUNTS);
    fireEvent.click(screen.getByRole('button', { name: 'Sign Out' }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it('tells the page first, with an event that can be stopped', () => {
    const seen: Event[] = [];
    listen((event) => seen.push(event));
    open(NO_COUNTS);
    fireEvent.click(screen.getByRole('button', { name: 'Sign Out' }));

    expect(seen).toHaveLength(1);
    expect(seen[0].cancelable).toBe(true);
    // Nobody stopped it: the admin is signed out.
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it('stays signed in when the hotel editor stops it for unsaved changes', () => {
    // What the editor does when the admin answers "No" to leaving.
    listen((event) => event.preventDefault());
    open(NO_COUNTS);
    fireEvent.click(screen.getByRole('button', { name: 'Sign Out' }));
    expect(onLogout).not.toHaveBeenCalled();
  });
});
