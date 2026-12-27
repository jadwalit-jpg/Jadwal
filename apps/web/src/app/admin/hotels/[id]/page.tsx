'use client';

import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import AdminLayout from '../../_components/admin-layout';

// The screen is the hotel editor that vendors use too. In admin mode it adds
// the star rating, the commission and the status buttons, and prints English.
// Loaded as its own chunk so this page and the vendor pages share one copy.
const HotelEditor = dynamic(() => import('@/components/hotels/hotel-screens').then((m) => m.HotelEditor), {
  ssr: false,
  loading: () => <div className="mx-auto h-72 w-full max-w-4xl jadwal-skeleton rounded-2xl" />,
});

export default function AdminHotelPage() {
  const { id } = useParams() as { id: string };
  return (
    <AdminLayout title="Hotel">
      <HotelEditor hotelId={id} mode="admin" backHref="/admin/hotels" />
    </AdminLayout>
  );
}
