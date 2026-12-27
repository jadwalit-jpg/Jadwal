'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useMutation, useQuery } from '@tanstack/react-query';
import CustomSelect from '@/components/custom-select';
import { HOTEL_AMENITIES, HOTEL_LIMITS } from '@/lib/hotel-constants';
import type { HotelDetail, HotelPlace } from '@/lib/hotel-types';
import { cn } from '@/lib/utils';
import { CANCEL_PRESETS, hotelChanges, hotelToForm, rebaseHotelForm, validateHotel, type Errors, type HotelForm } from './hotel-form';
import HotelPhotos from './hotel-photos';
import {
  Btn,
  Card,
  Field,
  GoLive,
  NumInput,
  SaveBar,
  Stars,
  Toggle,
  byLang,
  chipCls,
  inputCls,
  mutedCls,
  showFirstError,
  useHotel,
} from './hotel-ui';

// The map and the time wheel are heavy and sit below the first screen.
const skeleton = () => <div className="h-11 w-full jadwal-skeleton rounded-xl" />;
const LocationPicker = dynamic(() => import('@/components/location-picker').then((m) => m.LocationPicker), {
  ssr: false,
  loading: skeleton,
});
const TimePicker = dynamic(() => import('@/components/time-picker'), { ssr: false, loading: skeleton });
// Status buttons and commission: admin side only, so vendors never download them.
const HotelAdminPanel = dynamic(() => import('./hotel-admin-panel'), { ssr: false, loading: skeleton });

const isPreset = (hours: string) => (CANCEL_PRESETS as readonly number[]).includes(Number(hours));
const grid = 'grid grid-cols-1 sm:grid-cols-2 gap-4';

export default function HotelDetails({ hotel, cities }: { hotel: HotelDetail; cities: HotelPlace[] }) {
  const { tt, lang, mode, api, hotelId, currency, fail, done, setDirty, setHotel } = useHotel();
  const admin = mode === 'admin';

  const saved = useMemo(() => hotelToForm(hotel), [hotel]);
  const [seen, setSeen] = useState(saved);
  const [form, setForm] = useState(saved);
  const [errors, setErrors] = useState<Errors>({});
  const [photosKey, setPhotosKey] = useState(0);
  // A photo is still uploading. A save now would leave it out.
  const [uploading, setUploading] = useState(false);
  // What is typed in the map search box. It is not part of the hotel.
  const [pinSearch, setPinSearch] = useState('');
  const [otherCancel, setOtherCancel] = useState(() => !isPreset(saved.freeCancelHours));

  /**
   * Put another form on screen: after a save, or when the hotel was loaded
   * again. The uploader reads its list only when it mounts, so another list of
   * photos needs a new uploader. A new uploader would also drop a photo that is
   * still uploading; only Discard (`dropUploads`) may do that. Discard always
   * takes a new uploader, so a tile of a failed upload goes too.
   */
  const show = (to: HotelForm, dropUploads = false) => {
    const next = uploading && !dropUploads ? { ...to, photos: form.photos } : to;
    setForm(next);
    if (dropUploads || next.photos.join('\n') !== form.photos.join('\n')) setPhotosKey((k) => k + 1);
    if (next.freeCancelHours !== form.freeCancelHours) setOtherCancel(!isPreset(next.freeCancelHours));
  };
  const discard = () => {
    show(saved, true);
    setErrors({});
    setOtherCancel(!isPreset(saved.freeCancelHours));
  };

  if (seen !== saved) {
    // The hotel was loaded again (a save here, a change on another tab, or a
    // change made on the other side). Follow it. What the user has changed and
    // not saved yet stays; every other field takes the loaded value, so a later
    // save does not send an old value back.
    setSeen(saved);
    if (Object.keys(hotelChanges(form, seen, mode)).length) {
      const next = rebaseHotelForm(form, seen, saved);
      show(next);
      // A box that now shows the loaded value no longer has the text its message was about.
      const kept = (key: string) => JSON.stringify(next[key as keyof HotelForm]) === JSON.stringify(form[key as keyof HotelForm]);
      if (Object.keys(errors).some((key) => !kept(key))) {
        setErrors(Object.fromEntries(Object.entries(errors).filter(([key]) => kept(key))));
      }
    } else {
      show(saved);
      setErrors({});
    }
  }

  const changes = useMemo(() => hotelChanges(form, saved, mode), [form, saved, mode]);
  // A photo that is still uploading is unsaved work too: leaving now would lose it.
  const dirty = Object.keys(changes).length > 0 || uploading;
  useEffect(() => {
    setDirty('details', dirty);
    return () => setDirty('details', false);
  }, [dirty, setDirty]);

  const set = (patch: Partial<HotelForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    if (Object.keys(patch).some((k) => errors[k])) {
      setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in patch))));
    }
  };

  const save = useMutation({
    mutationFn: () => api.update(hotelId, changes),
    onSuccess: (data) => {
      // Nothing can be typed during a save (see the fieldset below), so the
      // answer is the whole form.
      show(hotelToForm(data));
      setHotel(data);
      done('saved');
    },
    onError: fail,
  });

  const submit = () => {
    if (uploading) return;
    const found = validateHotel(form, saved, hotel.status === 'ACTIVE');
    setErrors(found);
    if (Object.keys(found).length) showFirstError();
    else save.mutate();
  };

  const { data: areas } = useQuery({
    queryKey: ['hotel-areas', mode, form.cityId],
    queryFn: () => api.areas(form.cityId),
    enabled: !!form.cityId,
    staleTime: 5 * 60 * 1000,
  });

  const option = (p: HotelPlace) => ({ value: p.id, label: byLang(lang, p.nameEn, p.nameAr) });
  // Until the lists arrive, the saved city and area still show their names.
  const cityOptions = (cities.some((c) => c.id === hotel.cityId) ? cities : [hotel.city, ...cities]).map(option);
  const savedArea = hotel.hotel.area && form.cityId === hotel.cityId ? [hotel.hotel.area] : [];
  const areaOptions = (areas ?? savedArea).map(option);

  const kidsFree = Number(form.kidsFreeUnderAge) > 0;
  const text = (field: 'titleEn' | 'titleAr' | 'locationAddress', rtl?: boolean) => (
    <input
      value={form[field]}
      onChange={(e) => set({ [field]: e.target.value })}
      className={inputCls(!!errors[field])}
      // English reads left to right on the Arabic screen too. The address can be in either language.
      dir={rtl ? 'rtl' : field === 'locationAddress' ? 'auto' : 'ltr'}
    />
  );
  const area = (field: 'descriptionEn' | 'descriptionAr', rtl?: boolean) => (
    <textarea
      value={form[field]}
      onChange={(e) => set({ [field]: e.target.value })}
      className={cn(inputCls(!!errors[field]), 'min-h-32 resize-y')}
      dir={rtl ? 'rtl' : 'ltr'}
    />
  );

  return (
    <div className="space-y-4">
      {admin ? (
        <HotelAdminPanel hotel={hotel} dirty={dirty} />
      ) : (
        <Card>
          <p className="text-sm text-gray-800 dark:text-slate-200">{tt(`statusNote.${hotel.status}`)}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Stars value={hotel.hotel.starRating} label={tt('details.stars')} />
            <span className={mutedCls}>{tt(hotel.hotel.starRating ? 'details.starsByJadwal' : 'details.noStars')}</span>
          </div>
          {hotel.status !== 'ACTIVE' && hotel.goLive.missing.length > 0 && (
            <div className="mt-4">
              <p className="mb-2 text-sm font-medium text-gray-800 dark:text-slate-200">{tt('details.stillNeeded')}</p>
              <GoLive missing={hotel.goLive.missing} />
            </div>
          )}
        </Card>
      )}

      {/* Nothing can be changed while a save is on its way: the answer replaces the form. */}
      <fieldset disabled={save.isPending} className="min-w-0 space-y-4">
        {admin && (
          <Card title={tt('details.stars')} hint={tt('details.starsHint')}>
            <Stars value={form.starRating} onChange={(starRating) => set({ starRating })} label={tt('details.stars')} />
          </Card>
        )}

        <Card title={tt('details.about')}>
          <div className={grid}>
            <Field label={tt('details.titleEn')} required error={errors.titleEn}>
              {text('titleEn')}
            </Field>
            <Field label={tt('details.titleAr')} required error={errors.titleAr}>
              {text('titleAr', true)}
            </Field>
            <Field label={tt('details.descriptionEn')} error={errors.descriptionEn}>
              {area('descriptionEn')}
            </Field>
            <Field label={tt('details.descriptionAr')} error={errors.descriptionAr}>
              {area('descriptionAr', true)}
            </Field>
          </div>
        </Card>

        <Card title={tt('details.location')}>
          <div className={grid}>
            <Field label={tt('details.city')} required error={errors.cityId}>
              <CustomSelect
                required
                className="[&>button]:min-h-11"
                options={cityOptions}
                value={form.cityId}
                // An area belongs to one city, so a new city starts without one.
                onChange={(cityId) => cityId !== form.cityId && set({ cityId, areaId: '' })}
              />
            </Field>
            <Field label={tt('details.area')} hint={tt('details.areaHint')}>
              <CustomSelect
                className="[&>button]:min-h-11"
                options={areaOptions}
                value={form.areaId}
                onChange={(areaId) => set({ areaId })}
                placeholder={tt('details.noArea')}
              />
            </Field>
            <Field label={tt('details.address')} hint={tt('details.addressHint')} error={errors.locationAddress} className="sm:col-span-2">
              {text('locationAddress')}
            </Field>
            <Field
              label={tt('details.pin')}
              // "lon", not "lng": i18next reads an option called lng as the language to print.
              hint={tt('details.pinAt', { lat: form.locationLat.toFixed(5), lon: form.locationLng.toFixed(5) })}
              className="sm:col-span-2"
            >
              <LocationPicker
                placeholder={tt('details.addressSearch')}
                value={{ address: pinSearch, lat: form.locationLat, lng: form.locationLng }}
                onChange={({ address, lat, lng }) => {
                  setPinSearch(address);
                  // While the user is still typing a search, the picker reports no pin: keep the saved one.
                  if (!lat || !lng) return;
                  // A found place also fills an empty address. A typed address is never replaced.
                  const found = !form.locationAddress.trim() && /\p{L}/u.test(address);
                  set({ locationLat: lat, locationLng: lng, ...(found ? { locationAddress: address.slice(0, 500) } : {}) });
                }}
              />
            </Field>
          </div>
        </Card>

        <Card title={tt('details.photos')} hint={tt('details.photosHint', { max: HOTEL_LIMITS.maxPhotos })}>
          <HotelPhotos key={photosKey} value={form.photos} onChange={(photos) => set({ photos })} onBusy={setUploading} />
        </Card>

        <Card title={tt('details.times')}>
          <div className={grid}>
            <Field label={tt('details.checkIn')} required error={errors.checkInTime}>
              <TimePicker value={form.checkInTime} onChange={(checkInTime) => set({ checkInTime })} hasError={!!errors.checkInTime} minuteStep={30} />
            </Field>
            <Field label={tt('details.checkOut')} required error={errors.checkOutTime}>
              <TimePicker value={form.checkOutTime} onChange={(checkOutTime) => set({ checkOutTime })} hasError={!!errors.checkOutTime} minuteStep={30} />
            </Field>
          </div>
        </Card>

        <Card title={tt('details.amenities')} hint={tt('details.amenitiesHint')}>
          <div className="flex flex-wrap gap-2">
            {HOTEL_AMENITIES.map((a) => {
              const on = form.amenities.includes(a.code);
              return (
                <button
                  key={a.code}
                  type="button"
                  aria-pressed={on}
                  onClick={() => set({ amenities: on ? form.amenities.filter((c) => c !== a.code) : [...form.amenities, a.code] })}
                  className={chipCls(on)}
                >
                  {byLang(lang, a.en, a.ar)}
                </button>
              );
            })}
          </div>
        </Card>

        <Card title={tt('details.policies')}>
          <div className={grid}>
            <Field label={tt('details.kidsAge')} hint={tt('details.kidsAgeHint')} error={errors.kidsFreeUnderAge}>
              <NumInput value={form.kidsFreeUnderAge} onChange={(kidsFreeUnderAge) => set({ kidsFreeUnderAge })} bad={!!errors.kidsFreeUnderAge} maxLength={2} />
            </Field>
            <div className="sm:pt-6">
              <Toggle
                checked={kidsFree && form.freeKidsDontCount}
                onChange={(freeKidsDontCount) => set({ freeKidsDontCount })}
                disabled={!kidsFree}
                label={tt('details.kidsNoPlace')}
                hint={tt('details.kidsNoPlaceHint')}
              />
            </div>
            <Field label={tt('details.extraBed')} hint={tt('details.extraBedHint')} error={errors.extraBedPrice}>
              <NumInput money value={form.extraBedPrice} onChange={(extraBedPrice) => set({ extraBedPrice })} bad={!!errors.extraBedPrice} suffix={currency} />
            </Field>
            <Field label={tt('details.breakfast')} hint={tt('details.breakfastHint')} error={errors.breakfastPrice}>
              <NumInput money value={form.breakfastPrice} onChange={(breakfastPrice) => set({ breakfastPrice })} bad={!!errors.breakfastPrice} suffix={currency} />
            </Field>
          </div>
        </Card>

        <Card title={tt('details.cancel.title')} hint={tt('details.cancel.hint')}>
          <div className="flex flex-wrap gap-2">
            {CANCEL_PRESETS.map((hours) => {
              const on = !otherCancel && Number(form.freeCancelHours) === hours;
              return (
                <button
                  key={hours}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    setOtherCancel(false);
                    set({ freeCancelHours: String(hours) });
                  }}
                  className={chipCls(on)}
                >
                  {tt(`details.cancel.h${hours}`)}
                </button>
              );
            })}
            <button type="button" aria-pressed={otherCancel} onClick={() => setOtherCancel(true)} className={chipCls(otherCancel)}>
              {tt('details.cancel.other')}
            </button>
          </div>
          {otherCancel && (
            <Field label={tt('details.cancel.hours')} error={errors.freeCancelHours} className="mt-4 sm:max-w-xs">
              <NumInput value={form.freeCancelHours} onChange={(freeCancelHours) => set({ freeCancelHours })} bad={!!errors.freeCancelHours} maxLength={4} />
            </Field>
          )}
        </Card>
      </fieldset>

      {dirty && (
        <SaveBar note={tt('unsavedNote')} wait={uploading ? tt('form.photosUploading') : undefined}>
          <Btn onClick={discard} disabled={save.isPending}>
            {tt('discard')}
          </Btn>
          <Btn kind="primary" busy={save.isPending} disabled={uploading} onClick={submit}>
            {tt('save')}
          </Btn>
        </SaveBar>
      )}
    </div>
  );
}
