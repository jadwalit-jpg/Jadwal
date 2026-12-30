'use client';

import { LocaleLink as Link } from '@/components/locale-link';
import Image from 'next/image';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Search, MapPin, Star, Clock, Users, ChevronLeft, ChevronRight, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useState, useMemo, useCallback, Suspense } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import api from '@/lib/api';
import { localized } from '@/lib/localize';
import { displayableAddress } from '@/lib/location';
import { formatMoney } from '@/lib/money';
import Navbar from '@/components/navbar';
import Footer from '@/components/footer';
import CustomSelect from '@/components/custom-select';
import { useGeo } from '@/context/geo-context';
import { phonePageClass } from './page-window';

/* ─── Types ───────────────────────────────────────────────── */

/**
 * How many leading cards are preloaded as LCP candidates.
 *
 * Two, because that is what measurably fits: on a filtered arrival at 412x823
 * the first two card images land at 393 px and 802 px, and the third at
 * 1,211 px is off screen. Kept deliberately tight — preloading images nobody
 * sees competes for bandwidth with the ones they do.
 */
const LCP_CANDIDATE_CARDS = 2;

interface Activity {
  id: string;
  titleEn: string;
  titleAr: string;
  slug: string;
  pricePerPerson: number;
  pricingModel: string;
  capacity: number;
  hasUnits: boolean;
  unitCount: number;
  unitCapacity: number;
  locationAddress: string | null;
  gallery: string[];
  coverImage: string | null;
  bookingType: string;
  durationValue: number;
  category: { nameEn: string; nameAr: string; slug: string } | null;
  city: { nameEn: string; nameAr: string } | null;
  country: { nameEn: string; currencyCode: string } | null;
  vendor: { businessNameEn: string; slug: string } | null;
  avgRating: number | null;
  _count: { reviews: number };
}

export interface ActivitiesResponse {
  data: Activity[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface Category {
  id: string;
  nameEn: string;
  nameAr: string;
  slug: string;
  children: { id: string; nameEn: string; nameAr: string; slug: string }[];
}

interface Country {
  id: string;
  nameEn: string;
  nameAr: string;
  isoCode: string;
  currencyCode: string;
}

interface City {
  id: string;
  nameEn: string;
  nameAr: string;
}

/* ─── Component ───────────────────────────────────────────── */

export default function ExploreClient({
  initialActivities,
  initialCountryId,
}: {
  // Page-1 activity list fetched server-side and seeded into react-query so the
  // activity-card grid is in the crawlable SSR HTML. null on an API blip → the
  // client fetches on mount as before.
  initialActivities: ActivitiesResponse | null;
  // Which country the server fetched that list FOR ('' = unfiltered).
  //
  // This exists because the seeded data used to be silently thrown away. The
  // old `isDefaultQuery` required NO country at all, but geo detection sets one
  // on load and writes it into the URL — so on any `?countryId=` arrival the
  // server fetched, serialised and shipped a list the client immediately
  // discarded and refetched. Symptom: the server rendered SKELETONS, the card
  // images did not exist until hydration plus a client round-trip had finished,
  // and LCP could not even begin until then.
  //
  // Comparing against what the server actually fetched keeps the seed usable
  // for the filtered arrivals that are the common case, while still refetching
  // whenever the visitor picks a DIFFERENT country.
  initialCountryId: string;
}) {
  return (
    <Suspense>
      <ExploreContent
        initialActivities={initialActivities}
        initialCountryId={initialCountryId}
      />
    </Suspense>
  );
}

function ExploreContent({
  initialActivities,
  initialCountryId,
}: {
  initialActivities: ActivitiesResponse | null;
  initialCountryId: string;
}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { t, i18n } = useTranslation();

  const [search, setSearch] = useState(searchParams.get('search') ?? '');
  const [searchDebounced, setSearchDebounced] = useState(search);
  const [page, setPage] = useState(Number(searchParams.get('page')) || 1);
  const { country: geoCountry, location, locationStatus, requestLocation } = useGeo();
  const [selectedCountry, setSelectedCountry] = useState(searchParams.get('countryId') ?? '');
  const [selectedCategory, setSelectedCategory] = useState(searchParams.get('categoryId') ?? '');
  const [categorySlugFromUrl] = useState(searchParams.get('category') ?? '');
  const [selectedCity, setSelectedCity] = useState(searchParams.get('cityId') ?? '');
  // Open the filters panel by default when arriving at a *bare* /explore — the
  // "All Activities" / Explore-nav landing with no filter in the URL — so
  // browsers see the refine options immediately. Arrivals that already carry a
  // filter (a category pill, a shared filtered link, Back from an activity)
  // keep the panel collapsed since the list is already narrowed. SSR-safe: the
  // initializer only reads the URL params (no `window`), so it renders the same
  // on server and client.
  const [showFilters, setShowFilters] = useState(
    () => !['search', 'countryId', 'categoryId', 'category', 'cityId', 'minPrice', 'maxPrice', 'bookingType', 'rating'].some((k) => searchParams.get(k)),
  );

  // Advanced filter state
  const [minPrice, setMinPrice] = useState(searchParams.get('minPrice') ?? '');
  const [maxPrice, setMaxPrice] = useState(searchParams.get('maxPrice') ?? '');
  const [minPriceDebounced, setMinPriceDebounced] = useState(searchParams.get('minPrice') ?? '');
  const [maxPriceDebounced, setMaxPriceDebounced] = useState(searchParams.get('maxPrice') ?? '');
  const [bookingType, setBookingType] = useState(searchParams.get('bookingType') ?? '');
  const [ratingFilter, setRatingFilter] = useState(searchParams.get('rating') ?? '');

  // Auto-set country from geo detection if no URL param provided.
  // Must be in an effect — setState during render triggers a warning and can
  // re-render loop when the parent tree is hot/re-mounted.
  const [geoApplied, setGeoApplied] = useState(false);
  useEffect(() => {
    if (
      geoCountry?.id &&
      !selectedCountry &&
      !geoApplied &&
      !searchParams.get('countryId')
    ) {
      setSelectedCountry(geoCountry.id);
      setGeoApplied(true);
    }
  }, [geoCountry?.id, selectedCountry, geoApplied, searchParams]);

  // Debounce search input (300ms per performance rules)
  const debounceTimeout = useMemo(() => ({ id: null as ReturnType<typeof setTimeout> | null }), []);
  const handleSearchChange = useCallback((value: string) => {
    setSearch(value);
    if (debounceTimeout.id) clearTimeout(debounceTimeout.id);
    debounceTimeout.id = setTimeout(() => {
      setSearchDebounced(value);
      setPage(1);
    }, 300);
  }, [debounceTimeout]);

  // Debounce price inputs (300ms per performance rules)
  const priceDebounceTimeout = useMemo(() => ({ minId: null as ReturnType<typeof setTimeout> | null, maxId: null as ReturnType<typeof setTimeout> | null }), []);
  const handleMinPriceChange = useCallback((value: string) => {
    setMinPrice(value);
    if (priceDebounceTimeout.minId) clearTimeout(priceDebounceTimeout.minId);
    priceDebounceTimeout.minId = setTimeout(() => {
      setMinPriceDebounced(value);
      setPage(1);
    }, 300);
  }, [priceDebounceTimeout]);
  const handleMaxPriceChange = useCallback((value: string) => {
    setMaxPrice(value);
    if (priceDebounceTimeout.maxId) clearTimeout(priceDebounceTimeout.maxId);
    priceDebounceTimeout.maxId = setTimeout(() => {
      setMaxPriceDebounced(value);
      setPage(1);
    }, 300);
  }, [priceDebounceTimeout]);

  // Fetch reference data
  const { data: categories = [] } = useQuery<Category[]>({
    queryKey: ['public-categories'],
    queryFn: () => api.get('/catalog/categories').then(r => r.data),
    staleTime: 10 * 60 * 1000,
  });

  const { data: countries = [] } = useQuery<Country[]>({
    queryKey: ['public-countries'],
    queryFn: () => api.get('/catalog/countries').then(r => r.data),
    staleTime: 10 * 60 * 1000,
  });

  const { data: cities = [] } = useQuery<City[]>({
    queryKey: ['public-cities', selectedCountry],
    queryFn: () => selectedCountry
      ? api.get(`/catalog/cities/${selectedCountry}`).then(r => r.data)
      : api.get('/catalog/cities').then(r => r.data),
    staleTime: 10 * 60 * 1000,
  });

  // Grouped category options for CustomSelect
  const categoryOptions = useMemo(() => {
    const opts: { value: string; label: string; group?: string }[] = [];
    for (const cat of categories) {
      opts.push({ value: cat.id, label: localized(cat, 'name') });
      for (const sub of cat.children ?? []) {
        opts.push({ value: sub.id, label: localized(sub, 'name'), group: localized(cat, 'name') });
      }
    }
    return opts;
  }, [categories]);

  // Resolve: dropdown uses categoryId (UUID), homepage link uses category slug
  const activeCategorySlug = selectedCategory ? '' : categorySlugFromUrl;

  // Mirror the applied filter state into the URL so returning to /explore (Back
  // from an activity page) restores the exact view — page AND all filters — and
  // so any filtered view is a shareable link. Every value here is read back from
  // the URL on mount (above). We write the DEBOUNCED search/price (the applied
  // values, not each keystroke), PRESERVE any unrelated params (utm_*, gclid, …),
  // and use router.replace + a sorted-equality guard so it never adds history or
  // loops. scroll:false so it never jumps. Placed after activeCategorySlug so its
  // dependency is initialised (avoids a TDZ in the deps array).
  useEffect(() => {
    const MANAGED = ['page', 'search', 'countryId', 'categoryId', 'category', 'cityId', 'minPrice', 'maxPrice', 'bookingType', 'rating'];
    const params = new URLSearchParams(Array.from(searchParams.entries()));
    MANAGED.forEach((k) => params.delete(k));
    if (page > 1) params.set('page', String(page));
    if (searchDebounced) params.set('search', searchDebounced);
    if (selectedCountry) params.set('countryId', selectedCountry);
    if (selectedCategory) params.set('categoryId', selectedCategory);
    else if (activeCategorySlug) params.set('category', activeCategorySlug);
    if (selectedCity) params.set('cityId', selectedCity);
    if (minPriceDebounced) params.set('minPrice', minPriceDebounced);
    if (maxPriceDebounced) params.set('maxPrice', maxPriceDebounced);
    if (bookingType) params.set('bookingType', bookingType);
    if (ratingFilter) params.set('rating', ratingFilter);
    const serialize = (sp: URLSearchParams) =>
      Array.from(sp.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('&');
    if (serialize(params) === serialize(new URLSearchParams(Array.from(searchParams.entries())))) return;
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [page, searchDebounced, selectedCountry, selectedCategory, activeCategorySlug, selectedCity, minPriceDebounced, maxPriceDebounced, bookingType, ratingFilter, pathname, router, searchParams]);

  // The server-seeded `initialActivities` is the DEFAULT page-1 unfiltered list,
  // so it may seed the query ONLY when the CURRENT state is exactly that default
  // view — page 1, no filters, no geo. This MUST track live state, not the URL:
  // pagination/filter changes update component state (not the URL), so a
  // URL-based check stayed true on page 2+ and react-query kept serving the
  // seeded page-1 data for every page (it's fresh within staleTime), which broke
  // pagination and filtering. Keying off state means any page>1 / filter / geo
  // disables the seed → react-query fetches that page normally.
  // "Can the server-seeded list be used for the query the client is about to
  // run?" — NOT "are there no filters at all".
  //
  // The country is compared rather than required-absent, because the server now
  // fetches for whatever `?countryId=` the request carried. Requiring it to be
  // empty meant every geo-resolved arrival discarded the seed (see
  // `initialCountryId` above). Every OTHER filter still forces a fresh fetch,
  // since the server only ever seeds page 1 of a country.
  const isDefaultQuery =
    page === 1 &&
    !searchDebounced &&
    selectedCountry === initialCountryId &&
    !selectedCategory &&
    !activeCategorySlug &&
    !selectedCity &&
    !minPriceDebounced &&
    !maxPriceDebounced &&
    !bookingType &&
    !location;

  // Fetch activities
  const { data: activitiesData, isLoading } = useQuery<ActivitiesResponse>({
    queryKey: ['public-activities', page, searchDebounced, selectedCountry, selectedCategory, activeCategorySlug, selectedCity, minPriceDebounced, maxPriceDebounced, bookingType, location?.lat, location?.lng],
    initialData: isDefaultQuery ? (initialActivities ?? undefined) : undefined,
    queryFn: () => {
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('limit', '20');
      if (searchDebounced) params.set('search', searchDebounced);
      if (selectedCountry) params.set('countryId', selectedCountry);
      if (selectedCategory) params.set('categoryId', selectedCategory);
      else if (activeCategorySlug) params.set('category', activeCategorySlug);
      if (selectedCity) params.set('cityId', selectedCity);
      if (minPriceDebounced) params.set('minPrice', minPriceDebounced);
      if (maxPriceDebounced) params.set('maxPrice', maxPriceDebounced);
      if (bookingType) params.set('bookingType', bookingType);
      if (location) {
        params.set('lat', String(location.lat));
        params.set('lng', String(location.lng));
      }
      return api.get(`/catalog/activities?${params.toString()}`).then(r => r.data);
    },
    staleTime: 2 * 60 * 1000,
  });

  // Client-side rating filter (Prisma doesn't support aggregation in WHERE).
  // The UI offers star thresholds (3+/4+/4.5+) → filter by avgRating, not by
  // review count. Unrated activities (avgRating null → 0) never match a min
  // threshold, which is correct. (Pre-existing bug surfaced by CodeRabbit.)
  const rawActivities = activitiesData?.data ?? [];
  const activities = useMemo(() => {
    if (!ratingFilter) return rawActivities;
    const minRating = parseFloat(ratingFilter);
    return rawActivities.filter((a) => (a.avgRating ?? 0) >= minRating);
  }, [rawActivities, ratingFilter]);
  const totalPages = activitiesData?.totalPages ?? 0;

  /**
   * Ids of the cards whose image should be preloaded as the LCP candidate.
   *
   * WHY. Measured on the live mobile /explore 2026-08-26 (412x823, Slow 4G,
   * 4x CPU): the LCP element is a card image, and all three of Lighthouse's
   * LCP-discovery checks fail — no fetchpriority, loading=lazy, and not
   * discoverable in the initial document. The image itself is not the problem;
   * it downloads in ~20 ms from the CDN. Its *resource load delay* is 990 ms.
   *
   * TIED TO `showFilters`, and that is the whole subtlety. The panel opens by
   * default only on a bare /explore, and with it open the first card sits at
   * 958 px — below the 823 px fold, where preloading would just steal
   * bandwidth from whatever is actually visible. Every filtered arrival
   * (including the ?countryId= URL that geo detection sends real visitors to)
   * renders the panel collapsed, which lifts the first two cards to 393 px and
   * 802 px — both above the fold, and both previously lazy.
   *
   * Counts only activities that will actually RENDER an <Image>: the card
   * falls back to a MapPin placeholder when there is no coverImage or gallery
   * entry, so counting raw index would spend the preload budget on cards that
   * have no image at all.
   */
  const preloadImageIds = useMemo(() => {
    const ids = new Set<string>();
    if (showFilters) return ids;
    for (const a of activities) {
      if (ids.size >= LCP_CANDIDATE_CARDS) break;
      if (a.coverImage || a.gallery?.[0]) ids.add(a.id);
    }
    return ids;
  }, [activities, showFilters]);

  const clearFilters = () => {
    setSelectedCountry('');
    setSelectedCategory('');
    setSelectedCity('');
    setSearch('');
    setSearchDebounced('');
    setMinPrice('');
    setMaxPrice('');
    setMinPriceDebounced('');
    setMaxPriceDebounced('');
    setBookingType('');
    setRatingFilter('');
    setPage(1);
  };

  const hasActiveFilters = selectedCountry || selectedCategory || activeCategorySlug || selectedCity || searchDebounced || minPriceDebounced || maxPriceDebounced || bookingType || ratingFilter;

  return (
    <div className="min-h-screen bg-jadwal-bg font-outfit">
      <Navbar variant="solid" />

      {/* Hero Banner */}
      <div className="pt-20 bg-linear-to-br from-sky-600 to-blue-700 dark:from-slate-900 dark:to-slate-800">
        <div className="max-w-7xl mx-auto px-6 py-12 md:py-16">
          <h1 className="text-3xl md:text-4xl font-bold text-white">{t('explore.title')}</h1>
          <p className="mt-2 text-sky-100 dark:text-slate-400">{t('explore.subtitle')}</p>

          {/* Search Bar */}
          <div className="mt-6 max-w-2xl">
            <div className="flex items-center bg-white/95 dark:bg-slate-800/95 backdrop-blur-xl rounded-xl shadow-lg overflow-hidden">
              <div className="flex-1 min-w-0 flex items-center gap-3 px-4">
                <Search className="h-5 w-5 text-gray-400 shrink-0" />
                {/* 16px on phones (globals.css), so iOS does not zoom the page
                    on focus; a placeholder longer than the field ends with "…". */}
                <input
                  type="text"
                  value={search}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  placeholder={t('explore.searchPlaceholder')}
                  className="w-full min-w-0 py-3.5 bg-transparent text-sm text-gray-900 dark:text-white placeholder:text-gray-400 text-ellipsis outline-none"
                />
              </div>
              {/* Near Me button */}
              {locationStatus !== 'granted' && locationStatus !== 'requesting' && (
                <button
                  onClick={requestLocation}
                  aria-label={t('explore.nearMe')}
                  className="flex items-center gap-2 px-4 py-3.5 border-s border-gray-200 dark:border-slate-700 text-sm text-sky-600 dark:text-sky-400 hover:text-sky-700 dark:hover:text-sky-300 transition-colors cursor-pointer"
                >
                  <MapPin className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden sm:inline">{t('explore.nearMe')}</span>
                </button>
              )}
              {locationStatus === 'granted' && (
                <span className="flex items-center gap-2 px-4 py-3.5 border-s border-gray-200 dark:border-slate-700 text-xs text-emerald-600 dark:text-emerald-400">
                  <MapPin className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden sm:inline">{t('explore.nearbyActive')}</span>
                </span>
              )}
              <button
                onClick={() => setShowFilters(!showFilters)}
                aria-label={t('explore.filters')}
                aria-expanded={showFilters}
                className="flex items-center gap-2 px-4 py-3.5 border-s border-gray-200 dark:border-slate-700 text-sm text-gray-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-white transition-colors"
              >
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">{t('explore.filters')}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-6 py-8">
        {/* Filters Panel — no JS height animation (animating `height` is the
            costliest kind; it shows/hides instantly, which is fine). */}
        {showFilters && (
          <div
            // p-4 on phones: at 320px every control (the four rating chips are
            // the widest row) then fits inside the panel.
            className="mb-8 p-4 sm:p-6 rounded-2xl border border-gray-200/80 dark:border-slate-800/60 bg-white dark:bg-slate-900/50"
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-gray-900 dark:text-white">{t('explore.filters')}</h3>
              {hasActiveFilters && (
                // Phones: a 44px tap area around the one line of text; the
                // negative margins keep the text where it was.
                <button onClick={clearFilters} className="max-sm:min-h-11 max-sm:-my-3 max-sm:px-2 max-sm:-mx-2 text-xs text-red-500 hover:text-red-600 flex items-center gap-1">
                  <X className="h-3 w-3" /> {t('explore.clearAll')}
                </button>
              )}
            </div>

            {/* Row 1: Country, Category, City */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-gray-500 dark:text-slate-400 mb-1.5">{t('explore.country')}</label>
                <CustomSelect
                  options={countries.map(c => ({ value: c.id, label: localized(c, 'name') }))}
                  value={selectedCountry}
                  onChange={(val) => { setSelectedCountry(val); setSelectedCity(''); setPage(1); }}
                  placeholder={t('explore.allCountries')}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-500 dark:text-slate-400 mb-1.5">{t('explore.category')}</label>
                <CustomSelect
                  options={categoryOptions}
                  value={selectedCategory}
                  onChange={(val) => { setSelectedCategory(val); setPage(1); }}
                  placeholder={t('explore.allCategories')}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-500 dark:text-slate-400 mb-1.5">{t('explore.city')}</label>
                <CustomSelect
                  options={cities.map(c => ({ value: c.id, label: localized(c, 'name') }))}
                  value={selectedCity}
                  onChange={(val) => { setSelectedCity(val); setPage(1); }}
                  placeholder={t('explore.allCities')}
                />
              </div>
            </div>

            {/* Row 2: Price Range, Booking Type, Rating */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4">
              {/* Price Range */}
              <div>
                <label className="block text-xs font-medium text-gray-500 dark:text-slate-400 mb-1.5">{t('explore.priceRange')}</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="0"
                    value={minPrice}
                    onChange={(e) => handleMinPriceChange(e.target.value)}
                    placeholder={t('explore.minPrice')}
                    className="w-full min-w-0 max-sm:min-h-11 px-3 py-2 text-sm rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-white placeholder:text-gray-500 dark:placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500 transition-all"
                  />
                  <span className="text-xs text-gray-500 dark:text-slate-400 shrink-0">-</span>
                  <input
                    type="number"
                    min="0"
                    value={maxPrice}
                    onChange={(e) => handleMaxPriceChange(e.target.value)}
                    placeholder={t('explore.maxPrice')}
                    className="w-full min-w-0 max-sm:min-h-11 px-3 py-2 text-sm rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-white placeholder:text-gray-500 dark:placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500 transition-all"
                  />
                </div>
              </div>

              {/* Booking Type */}
              <div>
                <label className="block text-xs font-medium text-gray-500 dark:text-slate-400 mb-1.5">{t('explore.bookingType')}</label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { value: '', label: t('explore.allTypes') },
                    { value: 'HOURLY', label: t('explore.hourly') },
                    { value: 'DAILY', label: t('explore.daily') },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      onClick={() => { setBookingType(opt.value); setPage(1); }}
                      className={`flex-1 max-sm:min-h-11 px-3 py-2 text-xs font-medium rounded-xl border transition-all ${
                        bookingType === opt.value
                          ? 'bg-sky-600 text-white border-sky-600'
                          : 'border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-400 hover:bg-gray-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Rating */}
              <div>
                <label className="block text-xs font-medium text-gray-500 dark:text-slate-400 mb-1.5">{t('explore.rating')}</label>
                {/* Four chips in one row: narrower side padding on phones so
                    the row fits a 320px screen; it wraps if it still cannot. */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { value: '', label: t('explore.anyRating') },
                    { value: '3', label: '3+' },
                    { value: '4', label: '4+' },
                    { value: '4.5', label: '4.5+' },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      onClick={() => { setRatingFilter(opt.value); setPage(1); }}
                      className={`flex-1 max-sm:min-h-11 max-sm:px-2 px-3 py-2 text-xs font-medium rounded-xl border transition-all ${
                        ratingFilter === opt.value
                          ? 'bg-sky-600 text-white border-sky-600'
                          : 'border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-400 hover:bg-gray-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="flex items-center justify-center gap-1">
                        {opt.value && <Star className="h-3 w-3" />}
                        {opt.label}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Results Header */}
        <div className="flex items-center justify-between gap-3 mb-6">
          <p className="text-sm text-gray-500 dark:text-slate-400">
            {isLoading ? t('explore.loading') : t('explore.resultsFound', { count: activitiesData?.total ?? 0 })}
          </p>
          {hasActiveFilters && !showFilters && (
            <button onClick={clearFilters} className="shrink-0 max-sm:min-h-11 max-sm:-my-3 max-sm:px-2 max-sm:-mx-2 text-xs text-sky-600 dark:text-blue-400 hover:underline flex items-center gap-1">
              <X className="h-3 w-3" /> {t('explore.clearFilters')}
            </button>
          )}
        </div>

        {/* Activity Grid — Skeleton or Cards.
            Skeleton count = 3 (was 6) to minimize the height delta between
            the loading state and the loaded state for typical result counts.
            min-h-[800px] reserves vertical space so the footer can't shift
            up when the loaded grid is shorter than the skeleton (CLS guard).
            ~800px holds 1 row on desktop, ~2 rows on mobile, which covers
            the typical 1-6 activity result range without leaving a visible
            gap when real cards land. */}
        <div className="min-h-[800px]">
        {isLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="rounded-2xl border border-gray-200/80 dark:border-slate-800/60 bg-white dark:bg-slate-900/50 overflow-hidden animate-pulse">
                <div className="h-48 bg-gray-200 dark:bg-slate-800" />
                <div className="p-5 space-y-3">
                  <div className="h-4 bg-gray-200 dark:bg-slate-800 rounded w-3/4" />
                  <div className="h-3 bg-gray-200 dark:bg-slate-800 rounded w-1/2" />
                  <div className="h-3 bg-gray-200 dark:bg-slate-800 rounded w-1/3" />
                </div>
              </div>
            ))}
          </div>
        ) : activities.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {activities.map((activity) => (
              // No per-card JS animation — wrapping each of up to 20 cards in a
              // `motion.div` with a staggered delay mounted 20 motion components
              // and queued ~1 s of animation, which hurt INP. The cards just
              // render; the grid is fine without a fade.
                <Link
                  key={activity.id}
                  href={`/activity/${activity.slug}`}
                  className="group block rounded-2xl border border-gray-200/80 dark:border-slate-800/60 bg-white dark:bg-slate-900/50 overflow-hidden hover:shadow-lg hover:shadow-gray-200/50 dark:hover:shadow-none hover:border-blue-200 dark:hover:border-blue-800/50 transition-all"
                >
                  {/* Image — fixed h-48 (192px) parent reserves space so the
                      image swap doesn't shift surrounding content (CLS).
                      next/image with `fill` lets the optimizer pick AVIF/WebP
                      and proper srcset; `sizes` matches the grid layout. */}
                  <div className="h-48 bg-linear-to-br from-gray-100 to-gray-200 dark:from-slate-800 dark:to-slate-700 relative overflow-hidden">
                    {(activity.coverImage || activity.gallery?.[0]) ? (
                      <Image
                        src={activity.coverImage || activity.gallery[0]}
                        alt={localized(activity, 'title')}
                        fill
                        // Derived from the real layout rather than rounded
                        // guesses, because `sizes` is what picks the srcset
                        // candidate and overstating it downloads a bigger image
                        // than any screen will ever show. The grid sits in
                        // `max-w-7xl mx-auto px-6` (48px of padding) with
                        // `gap-6` (24px) between columns:
                        //   <640px   1 column  -> 100vw - 48
                        //   <1024px  2 columns -> (100vw - 48 - 24) / 2
                        //   >=1024px 3 columns -> (min(100vw,1280) - 48 - 48)/3
                        //                         = 394px at the capped width
                        // The old value claimed 100vw/50vw/33vw. On mobile that
                        // is 412px against a card that is actually 364px, and
                        // on a 1920px screen `33vw` asks for ~634px for a card
                        // that never exceeds 394px. Lighthouse measured 44 KiB
                        // of waste from this on mobile alone.
                        sizes="(max-width: 640px) calc(100vw - 48px), (max-width: 1024px) calc((100vw - 72px) / 2), 400px"
                        // `preload`, not the `priority` prop: Next 16 deprecates
                        // the latter (see get-img-props.d.ts). It emits a
                        // <link rel=preload> and drops the lazy attribute, which
                        // is what fixes all three LCP-discovery failures. The
                        // two props are mutually exclusive, hence the spread.
                        {...(preloadImageIds.has(activity.id)
                          ? ({ preload: true } as const)
                          : ({ loading: 'lazy' } as const))}
                        // Dev: API serves uploads from localhost:4000 which the
                        // Next image optimizer (running inside docker) can't
                        // reach. In prod, S3/CDN URLs are public and full
                        // AVIF/WebP negotiation runs.
                        unoptimized={process.env.NODE_ENV !== 'production'}
                        className="object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <MapPin className="h-8 w-8 text-gray-300 dark:text-slate-600" />
                      </div>
                    )}
                    {activity.category && (
                      // A long category name ends with "…" before it reaches the
                      // rating badge in the other corner.
                      <span className="absolute top-3 inset-s-3 max-w-[65%] truncate px-2.5 py-1 rounded-lg text-xs font-medium bg-white/90 dark:bg-slate-900/90 text-gray-700 dark:text-slate-300 backdrop-blur-sm">
                        {localized(activity.category, 'name')}
                      </span>
                    )}
                    {/* Rating badge — top-end corner of the cover. Star + score only
                        (no "reviews" word). Shown only when the activity has reviews. */}
                    {activity.avgRating != null && (
                      <span className="absolute top-3 inset-e-3 flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-white/90 dark:bg-slate-900/90 text-gray-800 dark:text-slate-100 backdrop-blur-sm">
                        <Star className="h-3.5 w-3.5 text-amber-500 fill-amber-500" />
                        {activity.avgRating.toFixed(1)}
                      </span>
                    )}
                  </div>

                  {/* Content */}
                  <div className="p-5">
                    {/* Two lines on phones: one line cut most titles short there. */}
                    <h2 className="user-text font-semibold text-gray-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors line-clamp-2 sm:line-clamp-1">
                      {localized(activity, 'title')}
                    </h2>

                    {/* Prefer the CITY over locationAddress, matching the shared
                        ActivityCard used on the home page. locationAddress is
                        vendor free-text: it is a single untranslated string (so an
                        Arabic visitor saw the English value) and vendors often paste
                        raw coordinates into it, which is what shipped here -
                        "25.2973927, 51.5500061" where the card should read "Box Park".
                        city carries nameEn/nameAr, so it localises properly. Fall back
                        to locationAddress only when there is no city, and never show
                        a value that is just a lat/lng pair. */}
                    {(localized(activity.city, 'name') || displayableAddress(activity.locationAddress)) && (
                      <div className="mt-1.5 flex items-center gap-1.5 text-sm text-gray-500 dark:text-slate-400">
                        <MapPin className="h-3.5 w-3.5 shrink-0" />
                        <span className="line-clamp-1">
                          {localized(activity.city, 'name') || displayableAddress(activity.locationAddress)}
                        </span>
                      </div>
                    )}

                    <div className="mt-2 flex items-center gap-3 text-xs text-gray-500 dark:text-slate-400">
                      {(() => {
                        // DAILY durationValue = the minimum-nights default; null/0
                        // means "no minimum" → show NO label (not a generic
                        // "Multi-day"), matching the shared ActivityCard. When set
                        // (>=1) we show the actual minimum ("N nights").
                        // Plural keys: Arabic has its own forms for 1, 2, 3-10
                        // and 11+ ("ليلتان", "3 ليالٍ", "11 ليلة"). English
                        // reads as before ("1 night", "2 nights", "3 hrs").
                        const durLabel = !activity.durationValue
                          ? null
                          : activity.bookingType === 'DAILY'
                            ? t('activity.durationNights', {
                                count: activity.durationValue,
                                defaultValue: '{{count}} nights',
                                defaultValue_one: '{{count}} night',
                              })
                            : t('explore.hoursCount', {
                                count: activity.durationValue,
                                defaultValue: '{{count}} hrs',
                                defaultValue_one: '{{count}} hr',
                              });
                        return durLabel ? (
                          <span className="flex items-center gap-1">
                            <Clock className="h-3.5 w-3.5" />
                            {durLabel}
                          </span>
                        ) : null;
                      })()}
                      {(activity.hasUnits && (activity.bookingType === 'DAILY' || activity.pricingModel === 'PER_UNIT')
                        ? (activity.unitCapacity ?? 0)
                        : (activity.capacity ?? 0)) > 0 && (
                        <span className="flex items-center gap-1">
                          <Users className="h-3.5 w-3.5" />
                          {/* Unit activities (per-unit hourly + daily rooms) show each
                              unit's capacity; per-person (shared) shows total seats. */}
                          {activity.hasUnits && (activity.bookingType === 'DAILY' || activity.pricingModel === 'PER_UNIT')
                            ? activity.unitCapacity
                            : activity.capacity}
                        </span>
                      )}
                    </div>

                    <div className="mt-3 pt-3 border-t border-gray-100 dark:border-slate-800/60 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="text-xs text-gray-500 dark:text-slate-400">{t('explore.from')}</span>
                        <p className="text-lg font-bold text-gray-900 dark:text-white">
                          {/* Currency in the page language ("QAR 1,500" /
                              "1,500 ر.ق"), like the cards on the home page.
                              Whole numbers, as this card always showed. */}
                          <span className="whitespace-nowrap">
                            {formatMoney(
                              Number(activity.pricePerPerson).toFixed(0),
                              activity.country?.currencyCode,
                              i18n.language,
                            )}
                          </span>{' '}
                          <span className="text-xs font-normal text-gray-500 dark:text-slate-400 whitespace-nowrap">
                            {activity.bookingType === 'DAILY'
                              ? t('explore.perNight')
                              : activity.pricingModel === 'PER_UNIT'
                                ? t('explore.perUnit')
                                : t('explore.perPerson')}
                          </span>
                        </p>
                      </div>
                      <span className="shrink-0 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-xl transition-all">
                        {t('explore.view')}
                      </span>
                    </div>
                  </div>
                </Link>
            ))}
          </div>
        ) : (
          <div className="text-center py-20">
            <Search className="h-12 w-12 text-gray-300 dark:text-slate-600 mx-auto mb-4" />
            <h3 className="text-lg font-semibold text-gray-700 dark:text-slate-300">{t('explore.noActivitiesFound')}</h3>
            <p className="mt-1 text-sm text-gray-500 dark:text-slate-400">{t('explore.tryAdjusting')}</p>
            {hasActiveFilters && (
              <button onClick={clearFilters} className="mt-4 max-sm:min-h-11 px-4 py-2 bg-sky-600 text-white text-sm font-medium rounded-xl hover:bg-sky-700 transition-colors">
                {t('explore.clearAll')}
              </button>
            )}
          </div>
        )}
        </div>

        {/* Pagination. Phones: 44px buttons and fewer page numbers (see
            page-window.ts), so the row fits from 320px; it wraps if it ever
            cannot. The arrows turn round in Arabic, where "previous" is on
            the right. */}
        {totalPages > 1 && (
          <div className="mt-10 flex flex-wrap items-center justify-center gap-2 max-sm:gap-1">
            <button
              aria-label={t('common.previousPage', { defaultValue: 'Previous page' })}
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="max-sm:grid max-sm:place-items-center max-sm:h-11 max-sm:w-11 p-2 rounded-xl border border-gray-200 dark:border-slate-700 text-gray-500 dark:text-slate-400 hover:bg-gray-50 dark:hover:bg-slate-800 disabled:opacity-30 transition-colors"
            >
              <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
            </button>
            {Array.from({ length: Math.min(totalPages, 7) }).map((_, i) => {
              let pageNum: number;
              if (totalPages <= 7) {
                pageNum = i + 1;
              } else if (page <= 4) {
                pageNum = i + 1;
              } else if (page >= totalPages - 3) {
                pageNum = totalPages - 6 + i;
              } else {
                pageNum = page - 3 + i;
              }
              return (
                <button
                  key={pageNum}
                  onClick={() => setPage(pageNum)}
                  className={`w-10 h-10 max-sm:w-11 max-sm:h-11 rounded-xl text-sm font-medium transition-colors ${phonePageClass(pageNum, page, totalPages)} ${page === pageNum ? 'bg-sky-600 text-white' : 'border border-gray-200 dark:border-slate-700 text-gray-500 dark:text-slate-400 hover:bg-gray-50 dark:hover:bg-slate-800'}`}
                >
                  {pageNum}
                </button>
              );
            })}
            <button
              aria-label={t('common.nextPage', { defaultValue: 'Next page' })}
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
              className="max-sm:grid max-sm:place-items-center max-sm:h-11 max-sm:w-11 p-2 rounded-xl border border-gray-200 dark:border-slate-700 text-gray-500 dark:text-slate-400 hover:bg-gray-50 dark:hover:bg-slate-800 disabled:opacity-30 transition-colors"
            >
              <ChevronRight className="h-4 w-4 rtl:rotate-180" />
            </button>
          </div>
        )}
      </div>

      <Footer />
    </div>
  );
}
