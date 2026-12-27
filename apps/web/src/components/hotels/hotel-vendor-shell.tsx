'use client';

/**
 * The frame of the two vendor hotel pages: the sidebar, with the list or the
 * editor beside it. Both pages render this one component, so they share one
 * page chunk. A client page each would mean a copy of the sidebar in each.
 */
import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import { VendorSidebar } from '@/app/vendor/_components/vendor-sidebar';
import { cn } from '@/lib/utils';

const loading = () => <div className="mx-auto h-72 w-full max-w-4xl jadwal-skeleton rounded-2xl" />;
const HotelList = dynamic(() => import('./hotel-screens').then((m) => m.HotelList), { ssr: false, loading });
const HotelEditor = dynamic(() => import('./hotel-screens').then((m) => m.HotelEditor), { ssr: false, loading });

export default function HotelVendorShell() {
  const { slug, hotelId } = useParams() as { slug: string; hotelId?: string };
  return (
    <div className={cn('min-h-screen font-outfit dark:bg-slate-950', hotelId ? 'bg-stone-50' : 'bg-gray-50 text-gray-900 dark:text-white')}>
      <VendorSidebar />
      <main className={cn('md:ms-64 max-md:pt-16 min-h-screen overflow-x-hidden', hotelId ? 'px-4 py-4 sm:px-10 sm:py-6' : 'p-4 md:p-10')}>
        {hotelId ? <HotelEditor hotelId={hotelId} mode="vendor" backHref={`/vendor/${slug}/hotels`} /> : <HotelList />}
      </main>
    </div>
  );
}
