/**
 * The photo box of the hotel editor, with the real shared uploader. Each
 * upload is answered by hand, so photos can finish in any order.
 *
 * - The form's list is the finished tiles in the order shown. So the tile
 *   with the "Cover" badge is the photo saved first, also when a later photo
 *   finishes before an earlier one.
 * - A photo removed while another one uploads does not come back.
 * - The form is told while a photo is uploading.
 */
// '@/lib/api' refuses to load without a base URL.
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';

import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import api from '@/lib/api';
import HotelPhotos from './hotel-photos';

const saved = (n: number) => `https://cdn.example.com/hotel/${n}.jpg`;
const uploaded = (name: string) => `https://cdn.example.com/new/${name}.webp`;
// GIF files skip the compression step, which needs a real canvas.
const gif = (name: string) => new File(['GIF89a'], `${name}.gif`, { type: 'image/gif' });

/** Uploads that were sent and not answered yet, by file name. */
let waiting: Record<string, { finish: () => void; failNow: () => void }> = {};
/** Every list the form was given, and every busy flag. */
let changes: string[][] = [];
let busy: boolean[] = [];

beforeEach(() => {
  waiting = {};
  changes = [];
  busy = [];
  // jsdom has no object URLs. The uploader only needs a text for the preview.
  URL.createObjectURL = (file: Blob | MediaSource) => `blob:${(file as File).name}`;
  URL.revokeObjectURL = () => undefined;
  jest.spyOn(api, 'post').mockImplementation((_url: string, body?: unknown) => {
    const name = ((body as FormData).get('file') as File).name.replace('.gif', '');
    return new Promise((resolve, reject) => {
      waiting[name] = {
        finish: () => resolve({ data: { url: uploaded(name) } }),
        failNow: () => reject(new Error('upload failed')),
      };
    });
  });
});

/** Stands in for the form: it keeps the list and hands it back to the photo box. */
function Form({ start }: { start: string[] }) {
  const [photos, setPhotos] = useState(start);
  return (
    <>
      <HotelPhotos
        value={photos}
        onChange={(urls) => {
          changes.push(urls);
          setPhotos(urls);
        }}
        onBusy={(value) => busy.push(value)}
      />
      <p data-testid="form">{photos.join(' ')}</p>
    </>
  );
}

const open = (start: string[]) => render(<Form start={start} />);
const formList = () => (screen.getByTestId('form').textContent ?? '').split(' ').filter(Boolean);

async function pick(...names: string[]) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: names.map(gif) } });
  await waitFor(() => expect(Object.keys(waiting)).toEqual(expect.arrayContaining(names)));
}
const answer = (name: string, how: 'finish' | 'failNow' = 'finish') => act(async () => waiting[name][how]());
/** The remove button of the tile at this place (1 = first). */
const removeButton = (place: number) => screen.getByAltText(`Image ${place}`).parentElement!.querySelector('button') as HTMLButtonElement;

describe('HotelPhotos', () => {
  it('does not report the list it was given', () => {
    open([saved(1), saved(2)]);
    expect(screen.getAllByRole('img')).toHaveLength(2);
    expect(changes).toEqual([]);
    expect(busy).toEqual([]);
  });

  it('keeps the order of the tiles when the second of two photos finishes first', async () => {
    open([]);
    await pick('a', 'b');
    expect(formList()).toEqual([]);

    await answer('b');
    await waitFor(() => expect(formList()).toEqual([uploaded('b')]));
    await answer('a');
    // Photo a was picked first, so its tile is first and it is the cover.
    await waitFor(() => expect(formList()).toEqual([uploaded('a'), uploaded('b')]));
    const cover = screen.getByText('Cover').parentElement as HTMLElement;
    expect(cover.querySelector('img')).toHaveAttribute('alt', 'Image 1');
    expect(cover.querySelector('img')).toHaveAttribute('src', 'blob:a.gif');
  });

  it('keeps every photo when several finish one after the other', async () => {
    open([saved(1)]);
    await pick('a', 'b', 'c');
    await answer('c');
    await answer('a');
    await answer('b');
    await waitFor(() => expect(formList()).toEqual([saved(1), uploaded('a'), uploaded('b'), uploaded('c')]));
  });

  it('does not bring back a photo that was removed while another one was uploading', async () => {
    open([saved(1), saved(2)]);
    await pick('a');
    fireEvent.click(removeButton(1));
    await waitFor(() => expect(formList()).toEqual([saved(2)]));

    await answer('a');
    await waitFor(() => expect(formList()).toEqual([saved(2), uploaded('a')]));
    // No list the form was given had the removed photo next to the new one.
    expect(changes.filter((list) => list.includes(uploaded('a')) && list.includes(saved(1)))).toEqual([]);
  });

  it('tells the form while a photo is uploading, and again when the last one is done', async () => {
    open([]);
    await pick('a', 'b');
    expect(busy).toEqual([true]);
    await answer('a');
    expect(busy).toEqual([true]);
    await answer('b');
    await waitFor(() => expect(busy).toEqual([true, false]));
  });

  it('is not busy any more after an upload that failed, and the form keeps its list', async () => {
    open([saved(1)]);
    await pick('a');
    expect(busy).toEqual([true]);
    await answer('a', 'failNow');
    await waitFor(() => expect(busy).toEqual([true, false]));
    expect(formList()).toEqual([saved(1)]);
    expect(changes).toEqual([]);
  });

  it('taken off the page during an upload: nothing is uploading, and a late answer changes nothing', async () => {
    const { unmount } = open([saved(1)]);
    await pick('a');
    unmount();
    expect(busy).toEqual([true, false]);
    await answer('a');
    expect(changes).toEqual([]);
  });
});
