/**
 * The small map on the listing page.
 *
 * On a phone a swipe that started on the map moved the map and the customer
 * could not scroll past it, and the zoom buttons were named in English on the
 * Arabic page (Leaflet only has English).
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import i18n from '@/lib/i18n';

// A stand-in for Leaflet, which needs a real browser to draw. It records how
// the map was set up; `browser.mobile` is what Leaflet reports on a phone.
const browser = { mobile: false };
const createMap = jest.fn();
const createZoom = jest.fn();
jest.mock('leaflet', () => { // jsdom cannot draw a map
  const layer = () => ({ addTo: jest.fn() });
  const L = {
    Icon: { Default: { prototype: {}, mergeOptions: jest.fn() } },
    Browser: browser,
    map: (...args: unknown[]) => {
      createMap(...args);
      return { remove: jest.fn() };
    },
    control: {
      zoom: (...args: unknown[]) => {
        createZoom(...args);
        return layer();
      },
    },
    tileLayer: layer,
    marker: layer,
  };
  return { __esModule: true, default: L };
});

import ActivityLocationMap from '../../src/components/activity-location-map';

afterEach(async () => {
  browser.mobile = false;
  await act(async () => {
    await i18n.changeLanguage('en');
  });
});

it('with a mouse the map still drags, and its zoom buttons keep their English names', async () => {
  render(<ActivityLocationMap lat={25.2854} lng={51.531} />);

  await waitFor(() => expect(createMap).toHaveBeenCalledTimes(1));
  expect(createMap).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ dragging: true, scrollWheelZoom: false, zoomControl: false }),
  );
  expect(createZoom).toHaveBeenCalledWith({ zoomInTitle: 'Zoom in', zoomOutTitle: 'Zoom out' });
  expect(screen.getByRole('img', { name: 'Map showing location at 25.2854, 51.5310' })).toBeInTheDocument();
});

it('on a phone one finger scrolls the page, not the map', async () => {
  browser.mobile = true;
  render(<ActivityLocationMap lat={25.2854} lng={51.531} />);

  await waitFor(() => expect(createMap).toHaveBeenCalledTimes(1));
  expect(createMap).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ dragging: false }));
});

it('uses the label the page gives it', async () => {
  render(<ActivityLocationMap lat={25.2854} lng={51.531} ariaLabel="خريطة توضح موقع فيلا الشمال" />);

  expect(screen.getByRole('img', { name: 'خريطة توضح موقع فيلا الشمال' })).toBeInTheDocument();
  await waitFor(() => expect(createMap).toHaveBeenCalledTimes(1));
});
