/**
 * Admin → Countries & Cities → Areas of a city.
 *
 * The window lists the areas with their order and how many hotels use each;
 * it adds, renames, reorders and deletes; an area that hotels use cannot be
 * deleted and says why; the server's refusals are shown in plain words.
 */
// '@/lib/api' refuses to load without a base URL.
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import api from '@/lib/api';
import { ToastProvider } from '@/components/toast';
import type { HotelArea } from '@/lib/hotel-types';
import AreasManager from './areas-manager';

const CITY = { id: 'city-doha', nameEn: 'Doha' };

const westBay: HotelArea = { id: 'area-1', cityId: CITY.id, nameEn: 'West Bay', nameAr: 'الخليج الغربي', sortOrder: 1, hotelCount: 2 };
const pearl: HotelArea = { id: 'area-2', cityId: CITY.id, nameEn: 'The Pearl', nameAr: 'اللؤلؤة', sortOrder: 2, hotelCount: 0 };

/** The API refusing a request with a hotel rule. */
const refused = (errorCode: string, params?: Record<string, number>) => ({
  isAxiosError: true,
  response: { status: 409, data: { statusCode: 409, message: 'Server words', errorCode, params } },
});

const onClose = jest.fn();

function open(areas: HotelArea[] = [westBay, pearl]) {
  const get = jest.spyOn(api, 'get').mockResolvedValue({ data: areas });
  const post = jest.spyOn(api, 'post').mockResolvedValue({ data: {} });
  const patch = jest.spyOn(api, 'patch').mockResolvedValue({ data: {} });
  const del = jest.spyOn(api, 'delete').mockResolvedValue({ data: { success: true } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <AreasManager city={CITY} onClose={onClose} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { get, post, patch, del };
}

const type = (label: string, value: string, within_: HTMLElement = document.body) =>
  fireEvent.change(within(within_).getByLabelText(label), { target: { value } });

/** The row of one area in the list. */
const row = (name: string) => screen.getByText(name).closest('li') as HTMLElement;

describe('AreasManager', () => {
  it('lists the areas of the city with their order and hotels', async () => {
    const { get } = open();
    expect(await screen.findByText('West Bay')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Areas in Doha' })).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/admin/areas', { params: { cityId: CITY.id } });

    expect(within(row('West Bay')).getByText('الخليج الغربي')).toBeInTheDocument();
    expect(within(row('West Bay')).getByText('Order 1 · Used by 2 hotels')).toBeInTheDocument();
    expect(within(row('The Pearl')).getByText('Order 2 · No hotels')).toBeInTheDocument();
  });

  it('does not let an area that hotels use be deleted, and says why', async () => {
    open();
    const used = await screen.findByRole('button', { name: 'Delete West Bay' });
    expect(used).toBeDisabled();
    expect(used).toHaveAccessibleDescription('To delete it, first move the hotels to another area.');
    expect(screen.getByRole('button', { name: 'Delete The Pearl' })).toBeEnabled();
  });

  it('says so when the city has no areas yet', async () => {
    open([]);
    expect(await screen.findByText('This city has no areas yet. Add the first one below.')).toBeInTheDocument();
  });

  it('adds an area and empties the boxes', async () => {
    const { post } = open();
    await screen.findByText('West Bay');
    type('Name (English)', ' Lusail ');
    type('Name (Arabic)', 'لوسيل');
    type('Order', '3');
    fireEvent.click(screen.getByRole('button', { name: 'Add area' }));

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/admin/areas', { cityId: CITY.id, nameEn: 'Lusail', nameAr: 'لوسيل', sortOrder: 3 }),
    );
    expect(await screen.findByText('Area added')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Name (English)')).toHaveValue(''));
  });

  it('checks the boxes before it asks the server', async () => {
    const { post } = open();
    await screen.findByText('West Bay');
    fireEvent.click(screen.getByRole('button', { name: 'Add area' }));
    expect(screen.getAllByText('Write a name.')).toHaveLength(2);

    // The same English name in another case is still the same name.
    type('Name (English)', 'west bay');
    type('Name (Arabic)', 'الخليج');
    type('Order', '1.5');
    expect(screen.getByText('This city already has an area with this name.')).toBeInTheDocument();
    expect(screen.getByText('Write a whole number from 0 to 10000.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add area' }));
    expect(post).not.toHaveBeenCalled();
  });

  it('renames an area and sends only what changed', async () => {
    const { patch } = open();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit The Pearl' }));
    const form = row('Cancel');
    expect(within(form).getByLabelText('Name (English)')).toHaveValue('The Pearl');
    type('Name (English)', 'The Pearl Island', form);
    type('Order', '0', form);
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(patch).toHaveBeenCalledWith('/admin/areas/area-2', { nameEn: 'The Pearl Island', sortOrder: 0 }));
    expect(await screen.findByText('Area saved')).toBeInTheDocument();
  });

  it('closes the boxes without a request when nothing changed', async () => {
    const { patch } = open();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit The Pearl' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument());
    expect(patch).not.toHaveBeenCalled();
  });

  it('deletes an area after the admin agrees', async () => {
    const { del } = open();
    const ask = jest.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete The Pearl' }));
    expect(ask).toHaveBeenCalledWith('Delete the area "The Pearl"?');
    expect(del).not.toHaveBeenCalled();

    ask.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Delete The Pearl' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('/admin/areas/area-2'));
    expect(await screen.findByText('Area deleted')).toBeInTheDocument();
  });

  it('shows the server refusals in plain words', async () => {
    const { post, del } = open();
    await screen.findByText('West Bay');

    post.mockRejectedValue(refused('HOTEL.AREA_EXISTS'));
    type('Name (English)', 'Lusail');
    type('Name (Arabic)', 'لوسيل');
    fireEvent.click(screen.getByRole('button', { name: 'Add area' }));
    expect(await screen.findByText('This city already has an area with this name.')).toBeInTheDocument();

    // A hotel took the area after the list was loaded.
    del.mockRejectedValue(refused('HOTEL.AREA_IN_USE', { hotels: 1 }));
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Delete The Pearl' }));
    expect(await screen.findByText('A hotel uses this area. Move it to another area first.')).toBeInTheDocument();
  });

  it('closes with the X', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('closes on Escape, wherever the focus is', async () => {
    open();
    await screen.findByText('West Bay');
    // Another key does nothing.
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('on Escape leaves the rename boxes first and the window after that', async () => {
    const { patch } = open();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit The Pearl' }));
    type('Name (English)', 'The Pearl Island', row('Cancel'));

    fireEvent.keyDown(screen.getByRole('button', { name: 'Save' }), { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(screen.getByText('The Pearl')).toBeInTheDocument();
    expect(patch).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
