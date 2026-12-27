'use client';

import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, BedSingle, Plus } from 'lucide-react';
import { HOTEL_BED_TYPES, HOTEL_LIMITS, hotelOptionLabel } from '@/lib/hotel-constants';
import type { HotelDetail, HotelRoomType } from '@/lib/hotel-types';
import { cn } from '@/lib/utils';
import { moveId, roomFromPrice } from './hotel-form';
import HotelRoomForm from './hotel-room-form';
import { Btn, Card, Confirm, StatusBadge, byLang, cardCls, money, mutedCls, useHotel } from './hotel-ui';

const iconBtn =
  'flex h-11 w-11 items-center justify-center rounded-xl border border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer';
// The shape of StatusBadge in the warning colour, for a room type that is approved but cannot be booked.
const offSaleCls =
  'inline-flex shrink-0 items-center px-2.5 py-1 rounded-lg text-xs font-medium bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400';
// Stands in for the reason while its sentence is translated, so the sentence can be cut around it.
const REASON = '\u0001';

interface Job {
  call: () => Promise<unknown>;
  /** The message shown when it worked (a key under vendor.hotels). */
  ok: string;
}

export default function HotelRooms({ hotel }: { hotel: HotelDetail }) {
  const { tt, lang, mode, api, hotelId, currency, fail, done, reload, setHotel } = useHotel();
  const admin = mode === 'admin';
  const rooms = hotel.roomTypes;
  const ids = rooms.map((r) => r.id);

  // null = the list; 'new' or a room type id = the form.
  const [editing, setEditing] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ room: HotelRoomType; what: 'remove' | 'refuse' } | null>(null);

  // One runner for every small action on the list (move, pause, approve, remove),
  // one action at a time. The buttons are disabled while it runs, but only from
  // the next render on: the ref also stops a second tap that lands before that.
  const running = useRef(false);
  const run = useMutation({
    mutationFn: (job: Job) => job.call(),
    onSuccess: (_data, job) => {
      done(job.ok);
      reload();
    },
    onError: fail,
    onSettled: () => {
      running.current = false;
      setAsk(null);
    },
  });
  const start = (job: Job) => {
    if (running.current) return;
    running.current = true;
    run.mutate(job);
  };
  const setStatus = (room: HotelRoomType, status: 'ACTIVE' | 'INACTIVE' | 'BLOCKED', ok: string, reason?: string) =>
    start({ call: () => api.roomStatus(hotelId, room.id, reason ? { status, reason } : { status }), ok });
  const move = (room: HotelRoomType, step: -1 | 1) => {
    const next = moveId(ids, room.id, step);
    if (!next) return;
    start({
      // The answer is the list in its new order. It goes on screen at once, so
      // the next tap starts from it and cannot send the same order again.
      call: () => api.orderRooms(hotelId, next).then((roomTypes) => setHotel({ ...hotel, roomTypes })),
      ok: 'rooms.moved',
    });
  };

  if (editing) {
    return <HotelRoomForm key={editing} room={rooms.find((r) => r.id === editing)} onClose={() => setEditing(null)} />;
  }

  const full = rooms.length >= HOTEL_LIMITS.maxRoomTypes;
  return (
    <div className="space-y-4">
      <Card title={tt('rooms.title')} hint={tt('rooms.hint')}>
        {rooms.length === 0 && <p className={cn(mutedCls, 'mb-3')}>{tt('rooms.empty')}</p>}
        {full && <p className={cn(mutedCls, 'mb-3')}>{tt('rooms.full', { max: HOTEL_LIMITS.maxRoomTypes })}</p>}
        <Btn kind="primary" className="max-sm:w-full" disabled={full} onClick={() => setEditing('new')}>
          <Plus className="h-4 w-4" />
          {tt('rooms.add')}
        </Btn>
      </Card>

      {rooms.map((room, i) => {
        const from = roomFromPrice(room);
        const name = byLang(lang, room.nameEn, room.nameAr);
        // Approved and switched on, but no rate is on: guests cannot book it, so it is not called "On sale".
        const offSale = room.status === 'ACTIVE' && from == null;
        return (
          <section key={room.id} className={cardCls}>
            <div className="flex items-start gap-3">
              {room.photos[0] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={room.photos[0]} alt="" loading="lazy" className="h-16 w-16 shrink-0 rounded-xl object-cover" />
              ) : (
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-stone-100 dark:bg-slate-800 text-gray-400">
                  <BedSingle className="h-6 w-6" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="min-w-0 break-words font-semibold text-gray-900 dark:text-white">{name}</h3>
                  {offSale ? <span className={offSaleCls}>{tt('rooms.offSale')}</span> : <StatusBadge status={room.status} tt={tt} room />}
                </div>
                <p className={mutedCls}>
                  {hotelOptionLabel(HOTEL_BED_TYPES, room.bedType, lang)} · {tt('rooms.count', { count: room.totalRooms })}
                </p>
                {offSale ? (
                  <p className="text-sm text-amber-600 dark:text-amber-400">{tt('rooms.noRateOn')}</p>
                ) : (
                  <p className="text-sm font-medium text-gray-800 dark:text-slate-200">
                    {from == null ? tt('rooms.noPrice') : tt('fromPrice', { price: money(from), currency })}
                  </p>
                )}
              </div>
            </div>

            {room.status === 'BLOCKED' && (
              <p className="mt-3 rounded-xl bg-red-50 dark:bg-red-900/20 p-3 text-sm text-red-700 dark:text-red-300">
                {room.statusReason ? <Refused reason={room.statusReason} /> : tt('roomStatus.BLOCKED')}
                {!admin && ` ${tt('rooms.refusedNext')}`}
              </p>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" className={iconBtn} aria-label={tt('rooms.moveUp', { name })} disabled={i === 0 || run.isPending} onClick={() => move(room, -1)}>
                <ArrowUp className="h-4 w-4" />
              </button>
              <button
                type="button"
                className={iconBtn}
                aria-label={tt('rooms.moveDown', { name })}
                disabled={i === rooms.length - 1 || run.isPending}
                onClick={() => move(room, 1)}
              >
                <ArrowDown className="h-4 w-4" />
              </button>
              <span className="flex-1" />
              {admin ? (
                <>
                  {room.status !== 'ACTIVE' && (
                    <Btn kind="primary" disabled={run.isPending} onClick={() => setStatus(room, 'ACTIVE', 'rooms.approved')}>
                      {tt('rooms.approve')}
                    </Btn>
                  )}
                  {room.status === 'ACTIVE' && (
                    <Btn disabled={run.isPending} onClick={() => setStatus(room, 'INACTIVE', 'rooms.paused')}>
                      {tt('admin.offline')}
                    </Btn>
                  )}
                  {room.status !== 'BLOCKED' && (
                    <Btn kind="dangerOutline" disabled={run.isPending} onClick={() => setAsk({ room, what: 'refuse' })}>
                      {tt('admin.refuse')}
                    </Btn>
                  )}
                </>
              ) : (
                // A vendor may pause and resume a room type only after Jadwal approved it once.
                room.approvedAt &&
                (room.status === 'ACTIVE' || room.status === 'INACTIVE') && (
                  <Btn
                    disabled={run.isPending}
                    onClick={() =>
                      room.status === 'ACTIVE' ? setStatus(room, 'INACTIVE', 'rooms.paused') : setStatus(room, 'ACTIVE', 'rooms.resumed')
                    }
                  >
                    {tt(room.status === 'ACTIVE' ? 'rooms.pause' : 'rooms.resume')}
                  </Btn>
                )
              )}
              <Btn onClick={() => setEditing(room.id)}>{tt('edit')}</Btn>
              <Btn kind="dangerOutline" disabled={run.isPending} onClick={() => setAsk({ room, what: 'remove' })}>
                {tt('rooms.remove')}
              </Btn>
            </div>
          </section>
        );
      })}

      {ask?.what === 'remove' && (
        <Confirm
          title={tt('rooms.removeTitle', { name: byLang(lang, ask.room.nameEn, ask.room.nameAr) })}
          body={tt('rooms.removeBody')}
          yes={tt('rooms.remove')}
          danger
          busy={run.isPending}
          onYes={() => start({ call: () => api.removeRoom(hotelId, ask.room.id), ok: 'rooms.removed' })}
          onClose={() => setAsk(null)}
        />
      )}
      {ask?.what === 'refuse' && (
        <Confirm
          title={tt('rooms.refuseTitle', { name: ask.room.nameEn })}
          body={tt('admin.confirmBody.BLOCKED')}
          yes={tt('admin.refuse')}
          danger
          reason
          busy={run.isPending}
          onYes={(reason) => setStatus(ask.room, 'BLOCKED', 'rooms.refused', reason)}
          onClose={() => setAsk(null)}
        />
      )}
    </div>
  );
}

/**
 * "Not approved: <reason>". The reason is an admin's own words, often English
 * inside an Arabic sentence. <bdi> keeps its words and punctuation in order.
 */
function Refused({ reason }: { reason: string }) {
  const { tt } = useHotel();
  const [before, after = ''] = tt('rooms.refusedWhy', { reason: REASON }).split(REASON);
  return (
    <>
      {before}
      <bdi>{reason}</bdi>
      {after}
    </>
  );
}
