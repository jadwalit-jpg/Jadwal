/**
 * Admin sidebar → Hotels entry.
 *
 * "Hotels" links to the hotel list and carries a badge with the number of
 * hotels that wait for an admin (pendingHotels from the counts endpoint),
 * the same way Vendors, Activities and Coupons carry theirs.
 */
// '@/lib/api' refuses to load without a base URL.
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';

import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import api from '@/lib/api';
import { AdminSidebar } from './admin-sidebar';

function open(counts: Record<string, number>) {
  const get = jest.spyOn(api, 'get').mockResolvedValue({ data: counts });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AdminSidebar onLogout={() => {}} isOpen onClose={() => {}} collapsed={false} />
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
