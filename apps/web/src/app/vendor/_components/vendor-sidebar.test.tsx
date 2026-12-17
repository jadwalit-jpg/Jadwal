/**
 * Vendor sidebar → the Hotels entry, the language switch and Sign Out.
 *
 * Hotels are added by Jadwal's team, so the entry is only shown to a vendor
 * who has one. The first hotel can be added at any time: the sidebar asks
 * again when a vendor page opens or the tab is looked at again, once its list
 * is a minute old, and the entry shows without a full reload.
 *
 * The language switch and Sign Out first tell the page that the vendor is
 * leaving. The hotel editor stops them while it has unsaved changes.
 */
// '@/lib/api' refuses to load without a base URL.
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';

import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import api from '@/lib/api';
import i18n from '@/lib/i18n';
import { QueryProvider } from '@/lib/query-provider';
import enVendor from '@/locales/en.vendor.json';
import { VendorSidebar } from './vendor-sidebar';

const logout = jest.fn();
const switchLanguage = jest.fn();

jest.mock('@/context/auth-context', () => ({ // A signed-in vendor, without the real session code.
  useAuth: () => ({ user: { id: 'user-1' }, logout }),
}));
jest.mock('@/context/i18n-provider', () => ({ // The real switch reloads the page.
  useLangSwitch: () => ({ switchLanguage, isSwitching: false }),
}));
jest.mock('@/components/notification-bell', () => ({ // The bell has its own requests and is not part of this test.
  __esModule: true,
  default: () => null,
}));

i18n.addResourceBundle('en', 'translation', { vendor: enVendor }, true, true);
const HOTELS = i18n.t('vendor.hotels.nav');
const SIGN_OUT = i18n.t('vendor.sidebar.signOut');
const MINUTE = 60 * 1000;

/** What the server has. A test changes it to add the vendor's first hotel. */
let hotelsOnServer: unknown[] = [];
let get: jest.SpyInstance;
const hotelRequests = () => get.mock.calls.filter(([url]) => url === '/vendor/hotels').length; // how often the list was asked for

/** The sidebar inside the app's own query settings. The button stands for going to another vendor page. */
function Page() {
  const [page, setPage] = useState(1);
  return (
    <QueryProvider>
      <VendorSidebar key={page} />
      <button type="button" onClick={() => setPage((n) => n + 1)}>
        open another page
      </button>
    </QueryProvider>
  );
}

async function open() {
  render(<Page />);
  await waitFor(() => expect(hotelRequests()).toBe(1));
}
/** Moves the clock on. Only the time the query cache reads is changed; timers run as usual. */
function later(ms: number) {
  const now = Date.now();
  jest.spyOn(Date, 'now').mockReturnValue(now + ms);
}
/** The vendor comes back to this browser tab. */
const lookAtTabAgain = () => act(async () => void window.dispatchEvent(new Event('visibilitychange')));
const hotelsLink = () => screen.queryByRole('link', { name: HOTELS });

beforeEach(() => {
  hotelsOnServer = [];
  get = jest.spyOn(api, 'get').mockImplementation(async (url: string) => ({ data: url === '/vendor/hotels' ? hotelsOnServer : [] }));
});

describe('VendorSidebar hotels entry', () => {
  it('is not shown to a vendor without a hotel', async () => {
    await open();
    expect(screen.getByRole('link', { name: i18n.t('vendor.nav.activities') })).toBeInTheDocument();
    expect(hotelsLink()).not.toBeInTheDocument();
  });

  it('is shown to a vendor with a hotel, after Activities', async () => {
    hotelsOnServer = [{ id: 'hotel-1' }];
    await open();
    await waitFor(() => expect(hotelsLink()).toBeInTheDocument());
    const names = screen.getAllByRole('link').map((link) => link.textContent);
    expect(names.indexOf(HOTELS)).toBe(names.indexOf(i18n.t('vendor.nav.activities')) + 1);
    expect(hotelsLink()).toHaveAttribute('href', expect.stringMatching(/\/hotels$/));
  });

  it('appears when the vendor looks at the tab again after the first hotel was added', async () => {
    await open();
    expect(hotelsLink()).not.toBeInTheDocument();

    hotelsOnServer = [{ id: 'hotel-1' }];
    later(MINUTE + 1000);
    await lookAtTabAgain();
    await waitFor(() => expect(hotelsLink()).toBeInTheDocument());
    expect(hotelRequests()).toBe(2);
  });

  it('appears when the vendor opens another page after the first hotel was added', async () => {
    await open();
    hotelsOnServer = [{ id: 'hotel-1' }];
    later(MINUTE + 1000);
    fireEvent.click(screen.getByRole('button', { name: 'open another page' }));
    await waitFor(() => expect(hotelsLink()).toBeInTheDocument());
    expect(hotelRequests()).toBe(2);
  });

  it('does not ask again while its list is less than a minute old', async () => {
    await open();
    later(MINUTE / 2);
    await lookAtTabAgain();
    fireEvent.click(screen.getByRole('button', { name: 'open another page' }));
    // Give a request that should not be made the time to show up.
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
    expect(hotelRequests()).toBe(1);
  });
});

describe('VendorSidebar leaving the page', () => {
  /** Listeners added by a test, removed again after it. */
  let listeners: EventListener[] = [];
  const listen = (listener: EventListener) => {
    listeners.push(listener);
    window.addEventListener('jadwal:before-leave', listener);
  };
  const languageButton = () => screen.getByRole('button', { name: 'التبديل إلى العربية' });

  afterEach(() => {
    listeners.forEach((listener) => window.removeEventListener('jadwal:before-leave', listener));
    listeners = [];
  });

  it('switches the language and signs out at once when no screen objects', async () => {
    await open();
    fireEvent.click(languageButton());
    expect(switchLanguage).toHaveBeenCalledWith('ar');
    fireEvent.click(screen.getByRole('button', { name: SIGN_OUT }));
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('tells the page first, with an event that can be stopped', async () => {
    const seen: Event[] = [];
    listen((event) => seen.push(event));
    await open();
    fireEvent.click(languageButton());
    fireEvent.click(screen.getByRole('button', { name: SIGN_OUT }));
    expect(seen).toHaveLength(2);
    expect(seen.every((event) => event.cancelable)).toBe(true);
  });

  it('does neither when the page stops the event (unsaved changes, and the vendor stays)', async () => {
    listen((event) => event.preventDefault());
    await open();
    fireEvent.click(languageButton());
    fireEvent.click(screen.getByRole('button', { name: SIGN_OUT }));
    expect(switchLanguage).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();
  });
});
