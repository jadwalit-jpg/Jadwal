'use client';

import { useEffect, useRef } from 'react';
import ImageUploader from '@/components/image-uploader';
import { mergePhotos } from './hotel-form';

/**
 * The shared photo uploader, wrapped so photos uploaded together are all kept
 * (see mergePhotos). The uploader reads `value` only when it mounts, so the
 * parent gives it a new `key` whenever the list is replaced from outside.
 */
export default function HotelPhotos({ value, onChange }: { value: string[]; onChange: (urls: string[]) => void }) {
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);

  return (
    <ImageUploader
      value={value}
      onChange={(reported) => {
        // Two uploads can finish before React renders again, so the ref is moved on here as well.
        latest.current = mergePhotos(latest.current, reported);
        onChange(latest.current);
      }}
    />
  );
}
