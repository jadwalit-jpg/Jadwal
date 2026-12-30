'use client';

import { useEffect, useRef, useState } from 'react';
import { Star, User } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { dateLocale } from '@/lib/date-locale';
import { Button } from '@/components/ui';

/** A review as the public listing endpoint sends it (newest first). */
export interface PublicReview {
  id: string;
  rating: number;
  /** The customer's comment, sent only once an admin approved it. */
  text: string | null;
  vendorReply?: string | null;
  createdAt: string;
  /** Already formatted by the API ("Sara M." / "سارة م."); null when the account has no usable name. */
  customer: { displayName: string | null } | null;
}

/** Cards shown before "Show more reviews". */
const FIRST_SHOWN = 3;

/**
 * The review cards on the listing page: name, stars, date and, when there is
 * one, the approved comment. Three cards side by side (stacked on a phone);
 * the button reveals the rest of what the API sent.
 *
 * A comment is customer text: it is rendered as plain text only, never as
 * HTML and never turned into links.
 */
export default function ReviewList({ reviews }: { reviews: PublicReview[] }) {
  const { t, i18n } = useTranslation();
  const [showAll, setShowAll] = useState(false);
  const firstRevealed = useRef<HTMLElement>(null);

  // The button goes away once used: keyboard focus moves to the first new card.
  useEffect(() => {
    if (showAll) firstRevealed.current?.focus({ preventScroll: true });
  }, [showAll]);

  // Arabic month names with the same Western digits as the prices and the
  // booking calendar (it was 'ar-EG': Arabic-Indic digits on this card only).
  const reviewDateLocale = dateLocale(i18n.language);
  const shown = showAll ? reviews : reviews.slice(0, FIRST_SHOWN);

  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {shown.map((review, index) => {
          const name = review.customer?.displayName?.trim() || null;
          const label = name ?? t('activity.reviewGuest');
          return (
            <article
              key={review.id}
              ref={index === FIRST_SHOWN ? firstRevealed : undefined}
              tabIndex={index === FIRST_SHOWN ? -1 : undefined}
              data-testid="review-card"
              className="min-w-0 p-3 rounded-xl border border-jadwal-border-subtle bg-jadwal-surface"
            >
              <div className="flex items-center gap-2.5 mb-1.5">
                <div
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white font-bold text-xs bg-[linear-gradient(135deg,var(--jadwal-accent),var(--jadwal-primary))]"
                  aria-hidden="true"
                >
                  {(Array.from(label)[0] ?? '').toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div
                    data-testid="review-card-name"
                    className="text-[13px] font-semibold text-jadwal-text break-words"
                  >
                    {name ? (
                      // bdi: an Arabic name on the English page keeps its own direction.
                      <bdi>{name}</bdi>
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <User className="h-4 w-4" aria-hidden="true" />
                        {label}
                      </span>
                    )}
                  </div>
                  <div className="flex max-sm:flex-wrap items-center gap-x-1.5">
                    <div className="flex shrink-0 gap-0.5">
                      {[1, 2, 3, 4, 5].map((i) => (
                        <Star
                          key={i}
                          className={cn(
                            'h-3 w-3 sm:h-[10px] sm:w-[10px]',
                            i <= review.rating
                              ? 'fill-jadwal-accent text-jadwal-accent'
                              : 'text-jadwal-text-faint',
                          )}
                          aria-hidden="true"
                        />
                      ))}
                    </div>
                    <span
                      className="text-[11px] text-jadwal-text-muted"
                      suppressHydrationWarning
                    >
                      {new Date(review.createdAt).toLocaleDateString(reviewDateLocale, {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </span>
                  </div>
                </div>
              </div>
              {review.text ? (
                // Plain text. Line breaks are kept, a long word or address wraps
                // instead of pushing the card wider, and dir="auto" lets an
                // Arabic comment read right to left on the English page.
                <p
                  dir="auto"
                  data-testid="review-card-comment"
                  className="m-0 mt-2 text-[13px] leading-relaxed text-jadwal-text whitespace-pre-line break-words [overflow-wrap:anywhere]"
                >
                  {review.text}
                </p>
              ) : null}
            </article>
          );
        })}
      </div>
      {!showAll && reviews.length > FIRST_SHOWN ? (
        <div className="mt-3 flex justify-center">
          <Button
            variant="secondary"
            size="sm"
            className="min-h-11"
            onClick={() => setShowAll(true)}
            data-testid="reviews-show-more"
          >
            {t('activity.showMoreReviews')}
          </Button>
        </div>
      ) : null}
    </>
  );
}
