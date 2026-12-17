'use client';

import { useCallback, useEffect, useRef } from 'react';
import ImageUploader from '@/components/image-uploader';

// The uploader also reports through onChange, with a list built from what it
// had when an upload STARTED. That list is wrong when photos finish out of
// order, so it is not used.
const unused = () => undefined;

/**
 * The shared photo uploader for a hotel or a room type.
 *
 * The form's list is what the uploader shows: its finished tiles, in the
 * order on screen. So the tile with the "Cover" badge is the photo that is
 * saved first, a removed photo cannot come back, and photos that finish
 * together are all kept.
 *
 * The uploader reads `value` only when it mounts. To replace the list from
 * outside (Discard, a hotel loaded again) the parent gives this component a
 * new `key`. `onBusy` tells the parent while a photo is still uploading: the
 * form must not be saved then, or that photo would be left out.
 */
export default function HotelPhotos({
  value,
  onChange,
  onBusy,
}: {
  value: string[];
  onChange: (urls: string[]) => void;
  onBusy?: (busy: boolean) => void;
}) {
  // What the form holds, as far as this component knows: the list it started
  // with, then the last one it reported.
  const shown = useRef(value);
  const busy = useRef(false);
  const calls = useRef({ onChange, onBusy });
  useEffect(() => {
    calls.current = { onChange, onBusy };
  });

  const onTiles = useCallback(({ urls, uploading }: { urls: string[]; uploading: number }) => {
    // The uploader reports after every change of a tile, also once when it
    // mounts. A report with the list the form already has is not a change.
    if (urls.join('\n') !== shown.current.join('\n')) {
      shown.current = urls;
      calls.current.onChange(urls);
    }
    if (busy.current !== uploading > 0) {
      busy.current = uploading > 0;
      calls.current.onBusy?.(busy.current);
    }
  }, []);

  // Taken away during an upload (Discard): nothing is uploading for the new list.
  useEffect(
    () => () => {
      if (busy.current) calls.current.onBusy?.(false);
    },
    [],
  );

  return <ImageUploader value={value} onChange={unused} onTiles={onTiles} />;
}
