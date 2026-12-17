'use client';

import { useCallback, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Search, Star } from 'lucide-react';
import api from '@/lib/api';
import { getApiError } from '@/lib/api-error';
import { sanitize } from '@/lib/validation';
import { useToast } from '@/components/toast';
import CustomSelect from '@/components/custom-select';
import type { HotelArea, HotelDetail } from '@/lib/hotel-types';
import AdminLayout from '../../_components/admin-layout';
import { hotelErrorWords, nameProblem, parseCommission } from '../_components/hotel-admin';

interface VendorOption {
  id: string;
  businessNameEn: string;
  countryId: string;
  user: { email: string };
  country: { nameEn: string };
}

interface CityOption {
  id: string;
  nameEn: string;
  countryId: string;
}

// 16 px text on phones: iOS zooms the page when a smaller input gets focus.
const inputCls =
  'w-full px-4 py-2.5 bg-white dark:bg-slate-900/50 border border-gray-200 dark:border-slate-800 rounded-xl text-base sm:text-sm text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all';
const labelCls = 'block text-sm font-medium text-gray-700 dark:text-slate-300 mb-1.5';
const hintCls = 'mt-1 text-xs text-gray-500 dark:text-slate-400';
const errorCls = 'mt-1 text-xs text-red-600 dark:text-red-400';
const linkCls = 'font-medium text-blue-600 dark:text-blue-400 hover:underline';

/** The form without the admin frame around it. */
export function NewHotelForm() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [vendor, setVendor] = useState<VendorOption | null>(null);
  const [vendorSearch, setVendorSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [titleEn, setTitleEn] = useState('');
  const [titleAr, setTitleAr] = useState('');
  const [cityId, setCityId] = useState('');
  const [areaId, setAreaId] = useState('');
  const [stars, setStars] = useState<number | null>(null);
  const [pct, setPct] = useState('');
  // Problems are shown after the first try to save, not while the admin still types.
  const [tried, setTried] = useState(false);

  const handleVendorSearch = useCallback((val: string) => {
    setVendorSearch(val);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setDebouncedSearch(val.trim()), 300);
  }, []);

  // Only approved vendors can get a hotel, so only those are offered.
  const { data: vendors, isLoading: vendorsLoading } = useQuery<{ data: VendorOption[]; total: number }>({
    queryKey: ['admin', 'vendors', 'approved-for-hotel', debouncedSearch],
    queryFn: async () => {
      const params = new URLSearchParams({ status: 'ACTIVE', limit: '8' });
      if (debouncedSearch) params.set('search', debouncedSearch);
      const { data } = await api.get(`/admin/vendors?${params}`);
      return data;
    },
    enabled: !vendor,
  });

  const { data: cities } = useQuery<CityOption[]>({
    queryKey: ['admin', 'cities'],
    queryFn: () => api.get('/admin/settings/cities').then((r) => r.data),
  });
  // A hotel must be in a city of its vendor's country.
  const cityOptions = (cities ?? []).filter((c) => c.countryId === vendor?.countryId);

  // The hotel editor reads the same list under the same key.
  const { data: areas } = useQuery<HotelArea[]>({
    queryKey: ['hotel-areas', 'admin', cityId],
    queryFn: () => api.get('/admin/areas', { params: { cityId } }).then((r) => r.data),
    enabled: !!cityId,
  });

  const en = sanitize(titleEn);
  const ar = sanitize(titleAr);
  const commission = parseCommission(pct);
  const problems = {
    vendor: vendor ? null : 'Choose a vendor.',
    titleEn: nameProblem(en, 'hotel'),
    titleAr: nameProblem(ar, 'hotel'),
    city: cityId ? null : 'Choose a city.',
    pct: commission === undefined ? 'Write a percent from 0 to 100, with at most 2 decimals.' : null,
  };
  const shown = (key: keyof typeof problems) => (tried ? problems[key] : null);

  const create = useMutation({
    mutationFn: async (body: Record<string, unknown>) => {
      const { data } = await api.post('/admin/hotels', body);
      return data as HotelDetail;
    },
    onSuccess: (hotel) => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'hotels'] });
      // A new hotel waits for approval, so the sidebar badge goes up.
      queryClient.invalidateQueries({ queryKey: ['admin', 'notifications'] });
      toast('Hotel added. Fill in the rest here, or let the vendor do it.');
      router.push(`/admin/hotels/${hotel.id}`);
    },
    onError: (err) => toast(hotelErrorWords(err) ?? getApiError(err, 'Could not add the hotel.'), 'error'),
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!vendor || Object.values(problems).some(Boolean)) return;
    create.mutate({
      vendorId: vendor.id,
      titleEn: en,
      titleAr: ar,
      cityId,
      ...(areaId ? { areaId } : {}),
      ...(stars ? { starRating: stars } : {}),
      // Left out = the hotel uses the vendor's usual commission.
      ...(commission != null ? { commissionPct: commission } : {}),
    });
  }

  function pickVendor(next: VendorOption | null) {
    setVendor(next);
    // The cities on offer depend on the vendor's country.
    pickCity('');
  }

  function pickCity(next: string) {
    setCityId(next);
    setAreaId('');
    // The server's last answer was about the old choice.
    if (create.isError) create.reset();
  }

  const vendorList = vendors?.data ?? [];

  return (
    <div className="max-w-2xl">
      <Link href="/admin/hotels" className="inline-flex items-center gap-1 mb-4 text-sm text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white">
        <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Hotels
      </Link>

      <form
        onSubmit={handleSubmit}
        noValidate
        className="rounded-2xl border border-gray-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-900/50 p-4 sm:p-6 space-y-5"
      >
        <p className="text-sm text-gray-600 dark:text-slate-400">
          Start with the vendor, the name and the city. On the next screen you add the photos, the address, the room
          types and the prices. The vendor can do that too.
        </p>

        {/* Vendor */}
        <div>
          <span className={labelCls}>Vendor <span className="text-red-500">*</span></span>
          {vendor ? (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 dark:border-slate-800 px-4 py-3">
              <div className="min-w-0">
                <p className="font-medium text-gray-900 dark:text-white wrap-break-word">{vendor.businessNameEn}</p>
                <p className="text-xs text-gray-500 dark:text-slate-400 break-all">{vendor.user.email} · {vendor.country.nameEn}</p>
              </div>
              <button type="button" onClick={() => pickVendor(null)} className={`shrink-0 min-h-11 px-2 text-sm cursor-pointer ${linkCls}`}>
                Change
              </button>
            </div>
          ) : (
            <>
              <div className="relative">
                <Search className="absolute inset-s-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 dark:text-slate-500" />
                <input
                  type="text"
                  aria-label="Search vendors"
                  placeholder="Search by business name or email..."
                  value={vendorSearch}
                  onChange={(e) => handleVendorSearch(e.target.value)}
                  className={`${inputCls} ps-10`}
                />
              </div>
              <ul aria-label="Approved vendors" className="mt-2 max-h-64 overflow-y-auto rounded-xl border border-gray-200 dark:border-slate-800 divide-y divide-gray-100 dark:divide-slate-800/60">
                {vendorList.map((v) => (
                  <li key={v.id}>
                    <button
                      type="button"
                      onClick={() => pickVendor(v)}
                      className="w-full min-h-11 px-4 py-2.5 text-start hover:bg-gray-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <span className="block text-sm font-medium text-gray-900 dark:text-white wrap-break-word">{v.businessNameEn}</span>
                      <span className="block text-xs text-gray-500 dark:text-slate-400 break-all">{v.user.email}</span>
                    </button>
                  </li>
                ))}
                {vendorList.length === 0 && (
                  <li className="px-4 py-3 text-sm text-gray-500 dark:text-slate-400">
                    {vendorsLoading ? 'Loading vendors...' : 'No approved vendor matches.'}
                  </li>
                )}
              </ul>
              <p className={hintCls}>
                Only approved vendors are listed.
                {vendors && vendors.total > vendorList.length && ' Search to find the others.'}
              </p>
            </>
          )}
          {shown('vendor') && <p role="alert" className={errorCls}>{shown('vendor')}</p>}
        </div>

        {/* Names */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="hotel-title-en" className={labelCls}>Hotel name (English) <span className="text-red-500">*</span></label>
            <input id="hotel-title-en" value={titleEn} onChange={(e) => setTitleEn(e.target.value)} maxLength={200} placeholder="e.g. Pearl Hotel" className={inputCls} />
            {shown('titleEn') && <p role="alert" className={errorCls}>{shown('titleEn')}</p>}
          </div>
          <div>
            <label htmlFor="hotel-title-ar" className={labelCls}>Hotel name (Arabic) <span className="text-red-500">*</span></label>
            <input id="hotel-title-ar" value={titleAr} onChange={(e) => setTitleAr(e.target.value)} maxLength={200} dir="rtl" placeholder="مثال: فندق اللؤلؤة" className={inputCls} />
            {shown('titleAr') && <p role="alert" className={errorCls}>{shown('titleAr')}</p>}
          </div>
        </div>

        {/* City and area */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <span className={labelCls}>City <span className="text-red-500">*</span></span>
            <CustomSelect
              options={cityOptions.map((c) => ({ value: c.id, label: c.nameEn }))}
              value={cityId}
              onChange={pickCity}
              placeholder="Choose a city"
              disabled={!vendor}
              disabledPlaceholder="Choose a vendor first"
              required
            />
            {vendor && cities && cityOptions.length === 0 && (
              <p className={hintCls}>
                {vendor.country.nameEn} has no cities yet. Add one under{' '}
                <Link href="/admin/cities" className={linkCls}>Countries &amp; Cities</Link>.
              </p>
            )}
            {shown('city') && <p role="alert" className={errorCls}>{shown('city')}</p>}
          </div>
          <div>
            <span className={labelCls}>Area</span>
            <CustomSelect
              options={(areas ?? []).map((a) => ({ value: a.id, label: a.nameEn }))}
              value={areaId}
              onChange={setAreaId}
              placeholder="No area"
              disabled={!cityId}
              disabledPlaceholder="Choose a city first"
            />
            <p className={hintCls}>
              {cityId && areas?.length === 0
                ? 'This city has no areas yet. You can add them under Countries & Cities and choose one later.'
                : 'Optional. The part of the city, like West Bay.'}
            </p>
          </div>
        </div>

        {/* Stars */}
        <div>
          <span className={labelCls}>Stars</span>
          <div className="flex flex-wrap items-center gap-x-3">
            <div className="flex" role="group" aria-label="Stars">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-label={n === 1 ? '1 star' : `${n} stars`}
                  aria-pressed={stars === n}
                  onClick={() => setStars(stars === n ? null : n)}
                  className="flex h-11 w-11 items-center justify-center cursor-pointer"
                >
                  <Star className={`h-7 w-7 ${stars && n <= stars ? 'fill-amber-400 text-amber-400' : 'text-gray-300 dark:text-slate-600'}`} />
                </button>
              ))}
            </div>
            <span className="text-sm text-gray-500 dark:text-slate-400">{stars ? `${stars} of 5` : 'Not set'}</span>
          </div>
          <p className={hintCls}>Optional now. The hotel needs its stars before it can go live. Tap the same star again to clear it.</p>
        </div>

        {/* Commission */}
        <div className="sm:max-w-xs">
          <label htmlFor="hotel-commission" className={labelCls}>Commission %</label>
          <input
            id="hotel-commission"
            inputMode="decimal"
            autoComplete="off"
            value={pct}
            onChange={(e) => setPct(e.target.value)}
            placeholder="Vendor's usual"
            className={inputCls}
          />
          {shown('pct')
            ? <p role="alert" className={errorCls}>{shown('pct')}</p>
            : <p className={hintCls}>Optional. Leave it empty to use the vendor&apos;s usual commission.</p>}
        </div>

        {create.isError && (
          <p role="alert" className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-sm text-red-700 dark:text-red-300">
            {hotelErrorWords(create.error) ?? getApiError(create.error, 'Could not add the hotel.')}
          </p>
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3 pt-1">
          <Link
            href="/admin/hotels"
            className="inline-flex min-h-11 items-center justify-center px-4 py-2.5 text-sm font-medium text-gray-700 dark:text-slate-300 bg-gray-100 dark:bg-slate-800 rounded-xl hover:bg-gray-200 dark:hover:bg-slate-700 transition-colors"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={create.isPending || create.isSuccess}
            className="inline-flex min-h-11 items-center justify-center px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-xl hover:bg-blue-700 transition-all disabled:opacity-50 cursor-pointer"
          >
            {create.isPending ? 'Adding...' : 'Add hotel'}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function AdminNewHotelPage() {
  return (
    <AdminLayout title="New hotel" subtitle="Add a hotel to an approved vendor's account">
      <NewHotelForm />
    </AdminLayout>
  );
}
