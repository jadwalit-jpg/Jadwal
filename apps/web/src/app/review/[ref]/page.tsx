'use client';

/**
 * /review/<booking reference> — the one stable link that opens the review
 * form for a booking (sent in the review-ask email and by the WhatsApp
 * inbox agent; Arabic under /ar/review/<ref>).
 *
 * Two ways in:
 *  - With the signed token from the email or notification link (?t=<token>):
 *    no sign-in. The token rates that one booking and nothing else. It is
 *    taken out of the address at once and kept for this tab only.
 *  - Without a token: sign-in required. A visitor is sent to login and comes
 *    back here.
 * Both use the same rules (stars plus an optional comment, one review per
 * customer per activity, active listing).
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle, Star } from 'lucide-react';
import api from '@/lib/api';
import { getApiError } from '@/lib/api-error';
import { localized } from '@/lib/localize';
import { localePath } from '@/lib/locale-path';
import { REVIEW_TOKEN_PARAM as TOKEN_PARAM, reviewTokenKey as tokenKey } from '@/lib/review-link';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/components/toast';
import Navbar from '@/components/navbar';
import Footer from '@/components/footer';
import { Button } from '@/components/ui';
import { ReviewStars } from '@/components/review-stars';
import type { ReviewPromptData } from '@/components/review-prompt';

interface ByRefResponse {
  prompt: ReviewPromptData;
  alreadyReviewed: boolean;
  canReview: boolean;
  /** AL Jadwal's Google review link (one constant, in the API). */
  googleReviewUrl?: string;
}

/** Longest comment the API accepts. */
const COMMENT_MAX = 500;

type LinkRefusal = 'invalid' | 'expired';

/**
 * The link token this page view works with, and the one the API refused
 * (kept so the same token is not tried again).
 */
interface LinkState {
  token: string | null;
  refused: { token: string; reason: LinkRefusal } | null;
}

const NO_LINK: LinkState = { token: null, refused: null };

/** Nothing to listen to: the store below only tells the server render from the browser. */
const noSubscription = () => () => {};

function readStoredToken(ref: string): string | null {
  try {
    return window.sessionStorage.getItem(tokenKey(ref));
  } catch {
    return null; // storage blocked
  }
}

function storeToken(ref: string, token: string): void {
  try {
    window.sessionStorage.setItem(tokenKey(ref), token);
  } catch {
    /* storage blocked: the token then lasts for this page view only */
  }
}

function forgetToken(ref: string): void {
  try {
    window.sessionStorage.removeItem(tokenKey(ref));
  } catch {
    /* storage blocked: nothing was kept */
  }
}

/** The token in the address, or null. An empty "t" is not a token. */
function tokenInAddress(): string | null {
  return new URLSearchParams(window.location.search).get(TOKEN_PARAM) || null;
}

/** What the link brought: the token in the address or, after a reload, the one kept for this tab. */
function firstLook(ref: string): LinkState {
  if (typeof window === 'undefined') return NO_LINK; // server render
  return { token: tokenInAddress() ?? readStoredToken(ref), refused: null };
}

/** The current address without the token (same path, other query and hash kept), or null when it has none. */
function addressWithoutToken(): string | null {
  const url = new URL(window.location.href);
  if (!url.searchParams.has(TOKEN_PARAM)) return null;
  url.searchParams.delete(TOKEN_PARAM);
  return `${url.pathname}${url.search}${url.hash}`;
}

function httpStatus(err: unknown): number | undefined {
  return (err as { response?: { status?: number } } | null)?.response?.status;
}

/** Why the API refused the link token, or null for any other error. */
function linkRefusal(err: unknown): LinkRefusal | null {
  const status = httpStatus(err);
  if (status === 403) return 'invalid';
  if (status === 410) return 'expired';
  return null;
}

/** Length the way a person counts it, and the way the API does: one emoji or one Arabic letter is one character. */
function commentLength(value: string): number {
  return Array.from(value).length;
}

/** At most 500 characters, counted the same way, so an emoji is never cut in half. */
function clipComment(value: string): string {
  const chars = Array.from(value);
  return chars.length <= COMMENT_MAX ? value : chars.slice(0, COMMENT_MAX).join('');
}

export default function ReviewByRefPage() {
  const { t, i18n } = useTranslation();
  const { ref } = useParams<{ ref: string }>();
  const router = useRouter();
  const pathname = usePathname();
  const { user, loading } = useAuth();
  const { toast } = useToast();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [done, setDone] = useState(false);
  const [commentPending, setCommentPending] = useState(false);
  const [reviewedElsewhere, setReviewedElsewhere] = useState(false);
  // False on the server and while hydrating, so the first browser render
  // matches the server's whatever the link brought.
  const inBrowser = useSyncExternalStore(noSubscription, () => true, () => false);
  // Read on the first render, before the token is taken out of the address
  // below, so it is held here even in a browser that blocks storage.
  const [link, setLink] = useState<LinkState>(() => firstLook(ref));
  const addressChanged = useRef(false);

  // The link followed while this page is already open (the notification, on a
  // page opened without a token) brings no new page: the effect below keeps
  // its token for this tab, and the next render takes it up from there.
  const late = inBrowser && !link.token ? readStoredToken(ref) : null;
  if (late && late !== link.refused?.token) setLink({ token: late, refused: null });

  // The token leaves the address before anything else runs, so it is not left
  // in history, page-view analytics or screenshots. It is kept for this tab,
  // so a reload still works. After every render, not only the first: the
  // router writes a followed link's address after the page has rendered.
  useLayoutEffect(() => {
    const clean = addressWithoutToken();
    if (clean === null) return;
    const fromAddress = tokenInAddress();
    if (fromAddress && fromAddress !== link.refused?.token) storeToken(ref, fromAddress);
    // Same history state: the router keeps its own data in it.
    window.history.replaceState(window.history.state, '', clean);
    addressChanged.current = true;
  });

  // The router holds its own copy of the address and writes it back on its
  // next history update. It only learns of a change made through its wrapped
  // history.replaceState with a state that is not its own, and on a first load
  // that wrapper is installed after this page's effects: hence the microtask.
  useEffect(() => {
    if (!addressChanged.current) return;
    addressChanged.current = false;
    queueMicrotask(() => {
      const { pathname: path, search, hash } = window.location;
      window.history.replaceState(null, '', `${path}${search}${hash}`);
    });
  });

  const isCustomer = !!user && user.role === 'CUSTOMER';
  // Where the page stands with the link: not looked yet, holding a token,
  // refused by the API, or none (the signed-in flow).
  const phase = !inBrowser ? 'reading' : link.token ? 'token' : link.refused ? 'refused' : 'none';
  const linkToken = phase === 'token' ? link.token : null;
  // A refused link falls back quietly to the signed-in flow for a signed-in customer.
  const accountFlow = phase === 'none' || (phase === 'refused' && isCustomer);
  const loginHref = `/login?callbackUrl=${encodeURIComponent(pathname)}`;

  // No link token: sign-in required. Send the visitor to login and bring them back here.
  useEffect(() => {
    if (phase === 'none' && !loading && !user) router.replace(loginHref);
  }, [phase, loading, user, router, loginHref]);

  const refuseLink = (token: string, reason: LinkRefusal) => {
    forgetToken(ref);
    setLink({ token: null, refused: { token, reason } });
  };

  const byRef = useQuery<ByRefResponse>({
    queryKey: ['review-by-ref', ref, user?.id ?? null],
    queryFn: async () => (await api.get(`/customer/review-prompts/by-ref/${encodeURIComponent(ref)}`)).data,
    enabled: accountFlow && isCustomer && !!ref,
    retry: false,
  });
  const byLink = useQuery<ByRefResponse>({
    queryKey: ['review-link', ref, linkToken],
    queryFn: async () => {
      try {
        return (await api.post('/reviews/link/open', { ref, token: linkToken })).data;
      } catch (err) {
        // 400 here is the API's format check on the reference or the token: the link itself is wrong.
        const reason = linkRefusal(err) ?? (httpStatus(err) === 400 ? 'invalid' : null);
        if (reason && linkToken) refuseLink(linkToken, reason);
        throw err;
      }
    },
    enabled: !!linkToken && !!ref,
    retry: false,
    // Always asked afresh: the answer changes once the booking is rated.
    staleTime: 0,
    gcTime: 0,
  });
  const { data, isLoading, error } = linkToken ? byLink : byRef;

  const submit = useMutation({
    mutationFn: async () => {
      const text = comment.trim();
      const stars = { rating, ...(text ? { comment: text } : {}) };
      const res = linkToken
        ? await api.post('/reviews/link/submit', { ref, token: linkToken, ...stars })
        : await api.post('/customer/reviews', { activityId: data!.prompt.activity.id, ...stars });
      // A comment that was sent waits for an admin, unless the API kept none of it.
      return { commentPending: !!text && res.data?.commentStatus !== null };
    },
    onSuccess: (result) => {
      if (linkToken) forgetToken(ref); // the link has done its job
      toast(t('activity.toast.reviewSubmitted', { defaultValue: 'Review submitted!' }));
      setCommentPending(result.commentPending);
      setDone(true);
    },
    onError: (err) => {
      if (linkToken) {
        const reason = linkRefusal(err);
        if (reason) return refuseLink(linkToken, reason);
        if (httpStatus(err) === 409) {
          // Rated in the meantime (another tab or device).
          forgetToken(ref);
          return setReviewedElsewhere(true);
        }
      }
      toast(getApiError(err, t('reviewAsk.submitFailed', { defaultValue: 'Could not submit your rating' })), 'error');
    },
  });
  const never = useMutation({
    mutationFn: async () =>
      linkToken
        ? (await api.post('/reviews/link/dismiss', { ref, token: linkToken })).data
        : (await api.post(`/customer/review-prompts/${data!.prompt.bookingId}/dismiss`, { mode: 'never' })).data,
    onSuccess: () => toast(t('reviewAsk.neverDone', { defaultValue: 'We will not ask again for this booking.' })),
    onError: (err) => {
      const reason = linkToken ? linkRefusal(err) : null;
      if (reason && linkToken) refuseLink(linkToken, reason);
    },
  });

  const notFound = !!error && httpStatus(error) === 404;
  const activityTitle = data ? localized(data.prompt.activity, 'title') : '';
  // The listing has an Arabic address: a customer who came in on the Arabic
  // link (often with no language cookie yet) stays in Arabic.
  const listingHref = localePath(
    data ? `/activity/${data.prompt.activity.slug}` : '/explore',
    i18n.language === 'ar' ? 'ar' : 'en',
  );
  const loadingLine = (
    <p className="text-sm text-jadwal-text-muted">{t('common.loading', { defaultValue: 'Loading…' })}</p>
  );

  return (
    <div className="min-h-screen flex flex-col bg-jadwal-bg">
      <Navbar variant="solid" />
      {/* Top padding clears the fixed header, as on My Bookings. */}
      <main className="flex-1 mx-auto w-full max-w-lg px-4 pt-24 pb-16">
        <h1 className="font-display text-2xl font-semibold text-jadwal-text mb-6">
          {t('reviewAsk.pageTitle', { defaultValue: 'Rate your experience' })}
        </h1>

        {phase === 'reading' || (phase === 'refused' && loading) ? (
          loadingLine
        ) : phase === 'refused' && !isCustomer ? (
          <div className="rounded-2xl border border-jadwal-border-subtle bg-jadwal-surface p-6">
            <p className="text-sm text-jadwal-text" data-testid="review-link-error">
              {link.refused?.reason === 'expired'
                ? t('reviewAsk.linkExpired', { defaultValue: 'This review link has expired. Sign in to rate your booking.' })
                : t('reviewAsk.linkInvalid', { defaultValue: 'This review link is not valid. Sign in to rate your booking.' })}
            </p>
            <Button className="mt-4 min-h-11" onClick={() => router.push(loginHref)} data-testid="review-link-signin">
              {t('reviewAsk.signIn', { defaultValue: 'Sign in' })}
            </Button>
          </div>
        ) : accountFlow && (loading || !user) ? (
          loadingLine
        ) : accountFlow && !isCustomer ? (
          <p className="text-sm text-jadwal-text-muted" data-testid="review-not-customer">
            {t('reviewAsk.customersOnly', { defaultValue: 'Only customers can rate an activity.' })}
          </p>
        ) : isLoading ? (
          loadingLine
        ) : linkToken && !data ? (
          // The link could not be checked (no connection, too many tries): the token is kept, so trying again works.
          <div className="rounded-2xl border border-jadwal-border-subtle bg-jadwal-surface p-6" data-testid="review-load-failed">
            <p className="text-sm text-jadwal-text">{getApiError(error, t('common.error', { defaultValue: 'Something went wrong' }))}</p>
            <Button className="mt-4 min-h-11" onClick={() => byLink.refetch()} loading={byLink.isFetching}>
              {t('common.retry', { defaultValue: 'Try Again' })}
            </Button>
          </div>
        ) : notFound || !data ? (
          <div className="rounded-2xl border border-jadwal-border-subtle bg-jadwal-surface p-6" data-testid="review-not-found">
            <p className="text-sm text-jadwal-text">{t('reviewAsk.notFound', { defaultValue: 'We could not find this booking in your account.' })}</p>
            <Button className="mt-4" onClick={() => router.push('/bookings')}>{t('booking.backToBookings', { defaultValue: 'Back to my bookings' })}</Button>
          </div>
        ) : (
          <div className="rounded-2xl border border-jadwal-border-subtle bg-jadwal-surface overflow-hidden" data-testid="review-form-card">
            {data.prompt.activity.coverImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={data.prompt.activity.coverImage} alt="" className="h-44 w-full object-cover" />
            ) : null}
            <div className="p-6">
              <p className="text-[11px] uppercase tracking-[0.4px] text-jadwal-text-muted">{data.prompt.bookingRef}</p>
              <h2 className="user-text mt-1 text-xl font-semibold text-jadwal-text">{activityTitle}</h2>

              {done || reviewedElsewhere || data.alreadyReviewed ? (
                <div className="mt-5 flex items-start gap-3" data-testid="review-thanks">
                  <CheckCircle className="h-6 w-6 text-jadwal-success shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="font-semibold text-jadwal-text">{t('reviewAsk.thanksTitle', { defaultValue: 'Thank you!' })}</p>
                    <p className="mt-1 text-sm text-jadwal-text-muted">
                      {done
                        ? t('reviewAsk.thanksBody', { defaultValue: 'Your rating helps other customers and the organiser.' })
                        : t('reviewAsk.alreadyReviewed', { defaultValue: 'You already rated this activity. Thank you!' })}
                    </p>
                    {done && commentPending ? (
                      <p className="mt-1 text-sm text-jadwal-text-muted" data-testid="review-comment-pending">
                        {t('reviewAsk.thanksCommentPending', { defaultValue: 'Your comment will appear after our team has checked it.' })}
                      </p>
                    ) : null}
                    {/* Google review: shown to everyone after they rate, whatever the
                        stars — Google forbids asking only happy customers. */}
                    {data.googleReviewUrl ? (
                      <p className="mt-3 text-sm text-jadwal-text-muted" data-testid="google-review">
                        {t('reviewAsk.googleLine', { defaultValue: 'Enjoyed it? A Google review helps other families find us.' })}{' '}
                        {/* On a phone the link gets its own line, 44px tall to tap. */}
                        <a
                          href={data.googleReviewUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold text-jadwal-accent underline underline-offset-2 max-sm:flex max-sm:w-fit max-sm:min-h-11 max-sm:items-center"
                        >
                          {t('reviewAsk.googleLink', { defaultValue: 'Review us on Google' })}
                        </a>
                      </p>
                    ) : null}
                    <Button className="mt-4" onClick={() => router.push(listingHref)}>{t('reviewAsk.viewListing', { defaultValue: 'View the activity' })}</Button>
                  </div>
                </div>
              ) : !data.canReview ? (
                <p className="mt-5 text-sm text-jadwal-text-muted" data-testid="review-not-available">
                  {t('reviewAsk.notAvailable', { defaultValue: 'This booking cannot be rated.' })}
                </p>
              ) : (
                <>
                  <p className="mt-3 text-sm text-jadwal-text-muted inline-flex items-center gap-1.5">
                    <Star className="h-4 w-4 shrink-0 text-jadwal-accent" aria-hidden="true" />
                    {t('reviewAsk.promptSubtitle', { defaultValue: 'Tap a star to rate it. It takes a few seconds.' })}
                  </p>
                  <div className="mt-4">
                    <ReviewStars value={rating} onChange={setRating} disabled={submit.isPending} idPrefix="review-page-star" />
                  </div>
                  {/* Optional comment. Plain text; dir="auto" lets Arabic typed on the English page read right to left. */}
                  <div className="mt-5">
                    <label htmlFor="review-comment" className="block text-sm font-medium text-jadwal-text">
                      {t('reviewAsk.commentLabel', { defaultValue: 'Add a comment (optional)' })}
                    </label>
                    <textarea
                      id="review-comment"
                      data-testid="review-comment"
                      dir="auto"
                      rows={4}
                      // The limit is counted in characters by clipComment; this only bounds a paste (an emoji is two units here).
                      maxLength={COMMENT_MAX * 2}
                      value={comment}
                      onChange={(e) => setComment(clipComment(e.target.value))}
                      disabled={submit.isPending}
                      placeholder={t('reviewAsk.commentPlaceholder', { defaultValue: 'What did you like? What could be better?' })}
                      aria-describedby="review-comment-hint"
                      className="mt-2 block w-full resize-none rounded-xl border border-jadwal-border-subtle bg-jadwal-surface-muted px-3 py-2.5 text-base text-jadwal-text placeholder:text-jadwal-text-faint focus:outline-none focus:ring-2 focus:ring-jadwal-primary/40 disabled:opacity-50"
                    />
                    <div className="mt-1.5 flex items-start justify-between gap-3">
                      <p id="review-comment-hint" className="min-w-0 text-start text-xs text-jadwal-text-muted">
                        {t('reviewAsk.commentHint', { defaultValue: 'Your stars count straight away. Your comment appears after our team has checked it.' })}
                      </p>
                      <p dir="ltr" className="shrink-0 text-xs tabular-nums text-jadwal-text-muted" data-testid="review-comment-counter">
                        {t('reviewAsk.commentCounter', { used: commentLength(comment), max: COMMENT_MAX, defaultValue: '{{used}} / {{max}}' })}
                      </p>
                    </div>
                  </div>
                  <div className="mt-6 flex flex-col gap-2">
                    <Button full size="lg" onClick={() => submit.mutate()} disabled={rating === 0 || submit.isPending} loading={submit.isPending}>
                      {t('reviewAsk.submit', { defaultValue: 'Submit rating' })}
                    </Button>
                    <button
                      type="button"
                      onClick={() => never.mutate()}
                      disabled={never.isPending}
                      data-testid="review-page-never"
                      className="min-h-11 text-sm text-jadwal-text-muted hover:text-jadwal-text"
                    >
                      {t('reviewAsk.never', { defaultValue: "Don't ask again for this booking" })}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}
