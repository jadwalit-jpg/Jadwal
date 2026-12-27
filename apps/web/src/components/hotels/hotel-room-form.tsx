'use client';

import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import CustomSelect from '@/components/custom-select';
import { HOTEL_BED_TYPES, HOTEL_LIMITS } from '@/lib/hotel-constants';
import type { HotelRoomType } from '@/lib/hotel-types';
import { cn } from '@/lib/utils';
import { roomInput, roomToForm, validateRoom, type Errors, type RoomForm } from './hotel-form';
import HotelPhotos from './hotel-photos';
import { Btn, Card, Field, NumInput, SaveBar, Toggle, byLang, inputCls, showFirstError, useHotel } from './hotel-ui';

const grid = 'grid grid-cols-1 sm:grid-cols-2 gap-4';
type NumberField = 'sizeSqm' | 'totalRooms' | 'minNights' | 'baseAdults' | 'maxAdults' | 'maxKids' | 'maxExtraBeds';

/** Add a room type (no `room`) or edit a saved one. Takes the place of the list while open. */
export default function HotelRoomForm({ room, onClose }: { room?: HotelRoomType; onClose: () => void }) {
  const { tt, lang, api, hotelId, currency, fail, done, reload, setDirty } = useHotel();
  const [start] = useState(() => roomToForm(room));
  const [form, setForm] = useState(start);
  const [errors, setErrors] = useState<Errors>({});
  // A photo is still uploading. A save now would leave it out.
  const [uploading, setUploading] = useState(false);

  // A photo that is still uploading is unsaved work too: leaving now would lose it.
  const dirty = JSON.stringify(form) !== JSON.stringify(start) || uploading;
  useEffect(() => {
    setDirty('room', dirty);
    return () => setDirty('room', false);
  }, [dirty, setDirty]);
  // The list is long on a phone; the form opens at its top. The braces matter:
  // newer browsers return a promise from scrollTo, and an effect may only return a clean-up.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, []);

  const set = (patch: Partial<RoomForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    if (Object.keys(patch).some((k) => errors[k])) {
      setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in patch))));
    }
  };

  const save = useMutation({
    mutationFn: () => {
      const body = roomInput(form, room);
      return room ? api.editRoom(hotelId, room.id, body) : api.addRoom(hotelId, body);
    },
    onSuccess: () => {
      done(room ? 'saved' : 'rooms.added');
      reload();
      onClose();
    },
    onError: fail,
  });

  const submit = () => {
    if (uploading) return;
    const found = validateRoom(form);
    setErrors(found);
    if (Object.keys(found).length) showFirstError();
    else save.mutate();
  };
  const close = () => {
    if (!dirty || window.confirm(tt('unsaved'))) onClose();
  };

  const text = (field: 'nameEn' | 'nameAr', rtl?: boolean) => (
    <Field label={tt(`rooms.${field}`)} required error={errors[field]}>
      <input
        value={form[field]}
        onChange={(e) => set({ [field]: e.target.value })}
        maxLength={HOTEL_LIMITS.nameMax}
        className={inputCls(!!errors[field])}
        dir={rtl ? 'rtl' : 'ltr'}
      />
    </Field>
  );
  const area = (field: 'descriptionEn' | 'descriptionAr', rtl?: boolean) => (
    <Field label={tt(`details.${field}`)} error={errors[field]}>
      <textarea
        value={form[field]}
        onChange={(e) => set({ [field]: e.target.value })}
        maxLength={HOTEL_LIMITS.roomDescriptionMax}
        className={cn(inputCls(!!errors[field]), 'min-h-24 resize-y')}
        dir={rtl ? 'rtl' : 'ltr'}
      />
    </Field>
  );
  const num = (field: NumberField, required = true, hint = true) => (
    <Field label={tt(`rooms.${field}`)} hint={hint ? tt(`rooms.${field}Hint`) : undefined} required={required} error={errors[field]}>
      <NumInput value={form[field]} onChange={(v) => set({ [field]: v })} bad={!!errors[field]} maxLength={5} />
    </Field>
  );
  const rate = (kind: 'refundable' | 'nonRefundable') => (
    <div className="rounded-xl border border-gray-200 dark:border-slate-700 p-3">
      <Toggle
        checked={form[kind].on}
        onChange={(on) => set({ [kind]: { ...form[kind], on } })}
        label={tt(`rooms.${kind}`)}
        hint={tt(`rooms.${kind}Hint`)}
      />
      <Field label={tt('rooms.pricePerNight')} error={errors[kind]} className="mt-2">
        <NumInput
          money
          value={form[kind].price}
          onChange={(price) => set({ [kind]: { ...form[kind], price } })}
          bad={!!errors[kind]}
          suffix={currency}
        />
      </Field>
    </div>
  );

  return (
    <div>
      {/* Nothing can be changed while a save is on its way: the form closes when the answer comes. */}
      <fieldset disabled={save.isPending} className="min-w-0 space-y-4">
        <Card title={room ? tt('rooms.editTitle', { name: byLang(lang, room.nameEn, room.nameAr) }) : tt('rooms.add')} hint={room ? undefined : tt('rooms.newNote')}>
          <div className={grid}>
            {text('nameEn')}
            {text('nameAr', true)}
            {area('descriptionEn')}
            {area('descriptionAr', true)}
          </div>
        </Card>

        <Card title={tt('details.photos')} hint={tt('rooms.photosHint', { max: HOTEL_LIMITS.maxPhotos })}>
          <HotelPhotos value={form.photos} onChange={(photos) => set({ photos })} onBusy={setUploading} />
        </Card>

        <Card title={tt('rooms.theRoom')}>
          <div className={grid}>
            <Field label={tt('rooms.bedType')} required error={errors.bedType}>
              <CustomSelect
                required
                className="[&>button]:min-h-11"
                options={HOTEL_BED_TYPES.map((b) => ({ value: b.code, label: byLang(lang, b.en, b.ar) }))}
                value={form.bedType}
                onChange={(bedType) => set({ bedType })}
                placeholder={tt('rooms.choose')}
              />
            </Field>
            {num('sizeSqm', false, false)}
            {num('totalRooms')}
            {num('minNights')}
          </div>
        </Card>

        <Card title={tt('rooms.guests')} hint={tt('rooms.guestsHint')}>
          <div className={grid}>
            {num('baseAdults')}
            {num('maxAdults', true, false)}
            {num('maxKids', true, false)}
            {num('maxExtraBeds')}
          </div>
        </Card>

        <Card title={tt('rooms.rates')} hint={tt('rooms.ratesHint')}>
          <div className={grid}>
            {rate('refundable')}
            {rate('nonRefundable')}
          </div>
          {!form.refundable.on && !form.nonRefundable.on && (
            <p className="mt-3 text-sm text-amber-600 dark:text-amber-400">{tt('rooms.noRateOn')}</p>
          )}
        </Card>
      </fieldset>

      <SaveBar note={room ? undefined : tt('rooms.newNote')} wait={uploading ? tt('form.photosUploading') : undefined}>
        <Btn onClick={close} disabled={save.isPending}>
          {tt('cancel')}
        </Btn>
        <Btn kind="primary" busy={save.isPending} disabled={uploading} onClick={submit}>
          {tt('save')}
        </Btn>
      </SaveBar>
    </div>
  );
}
