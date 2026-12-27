/**
 * The notification bell → a click on a notification opens its page.
 *
 * A hotel editor with unsaved changes must be asked first: the bell sends the
 * same `jadwal:before-leave` event as the language switch and Sign Out, and
 * stops when a page cancels it. With no such page open, nothing changes.
 */
// '@/lib/api' refuses to load without a base URL.
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import api from '@/lib/api';
import NotificationBell from './notification-bell';

const push = jest.fn();
jest.mock('next/navigation', () => ({ // The real router needs the whole app around it.
  useRouter: () => ({ push }),
}));

const HOTEL_PAGE = '/vendor/e2e-vendor/hotels/hotel-2';
const note = { id: 'note-1', type: 'SYSTEM', title: 'Room type approved', message: 'Deluxe King is approved.', link: HOTEL_PAGE, read: false, createdAt: '2026-12-01T00:00:00.000Z' };

let patch: jest.SpyInstance;
/** Counts how often the page was told that the user is leaving. `stay` answers like an editor whose user stays. */
function listenForLeave(stay: boolean) {
  const heard = jest.fn((e: Event) => {
    if (stay) e.preventDefault();
  });
  window.addEventListener('jadwal:before-leave', heard);
  return { heard, stop: () => window.removeEventListener('jadwal:before-leave', heard) };
}

async function openBell(link: string | null = HOTEL_PAGE) {
  jest.spyOn(api, 'get').mockImplementation(async (url: string) =>
    url === '/notifications/unread-count'
      ? { data: { unreadCount: 1 } }
      : { data: { data: [{ ...note, link }], total: 1, unreadCount: 1, page: 1, totalPages: 1 } },
  );
  patch = jest.spyOn(api, 'patch').mockResolvedValue({ data: {} });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <NotificationBell />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getAllByRole('button')[0]);
  return screen.findByText(note.title);
}

beforeEach(() => {
  push.mockClear();
  window.history.replaceState(null, '', '/vendor/e2e-vendor/hotels/hotel-1');
});
afterEach(() => jest.restoreAllMocks());

describe('NotificationBell: a click on a notification', () => {
  it('opens the page and marks the notification as read when no page objects', async () => {
    const page = listenForLeave(false);
    fireEvent.click(await openBell());
    expect(page.heard).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith(HOTEL_PAGE);
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/notifications/note-1/read'));
    page.stop();
  });

  it('does nothing when the page has unsaved changes and the user stays', async () => {
    const page = listenForLeave(true);
    fireEvent.click(await openBell());
    expect(page.heard).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    // "Mark as read" is sent a moment after a click, so wait before saying it was not.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(patch).not.toHaveBeenCalled();
    // The list stays open, so the notification can be opened after saving.
    expect(screen.getByText(note.title)).toBeInTheDocument();
    page.stop();
  });

  it('asks nothing for a notification of the page that is already open', async () => {
    window.history.replaceState(null, '', HOTEL_PAGE);
    const page = listenForLeave(true);
    fireEvent.click(await openBell(`${HOTEL_PAGE}?tab=rooms`));
    expect(page.heard).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith(`${HOTEL_PAGE}?tab=rooms`);
    page.stop();
  });

  it('asks nothing for a notification without a page, and only marks it as read', async () => {
    const page = listenForLeave(true);
    fireEvent.click(await openBell(null));
    expect(page.heard).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/notifications/note-1/read'));
    page.stop();
  });
});
