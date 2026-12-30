'use client';

/**
 * The canonical navbar — used by every route in the app. Lighter than the
 * legacy navbar that lives at `_archive/navbar-legacy.tsx` (kept for
 * reference, never imported): no glass pill wrapping the desktop nav links,
 * no `backdrop-blur` on the header or the mobile menu, no bar-mounted
 * notification-bell popover. The notifications surface lives inside the menu
 * (a row that links to `/notifications`) on both mobile *and* the desktop
 * avatar dropdown — same shared `['notifications', 'unread-count']` cache
 * as everywhere else.
 *
 * `variant` prop:
 *   - `'transparent'` (default) — overlay style: transparent over the hero,
 *     opaque past it (`scrollY > innerHeight - 80`). Use on routes that
 *     start with a full-viewport hero (`/home`).
 *   - `'solid'` — always-opaque. Skip the scroll listener. Use everywhere
 *     else (`/explore`, `/bookings`, `/likes`, `/profile`, `/notifications`,
 *     activity / contact / auth flows, etc.).
 *
 * Mobile menu items each have a leading lucide icon (Home / Compass / Tag /
 * Store / Bell / Globe / etc.). The mobile menu is a floating overlay with
 * `role="dialog"`, body-scroll lock, and Escape-to-close.
 */

import { LocaleLink as Link } from '@/components/locale-link';
import { Fragment, useEffect, useRef, useState, useCallback } from 'react';
import { useTheme } from 'next-themes';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/context/auth-context';
import { useLangSwitch } from '@/context/i18n-provider';
import api from '@/lib/api';
import { CountryPicker } from '@/components/country-picker';
import { useLandingNav } from '@/context/landing-nav-context';
import {
  Sun, Moon, Menu, X, Globe,
  Home, Compass, Tag, Store, BookOpen, Waves,
  Bell, CalendarDays, Heart, User, LogOut, ChevronDown, Sparkles,
} from 'lucide-react';

export default function Navbar({ variant = 'transparent' }: { variant?: 'transparent' | 'solid' } = {}) {
  const { switchLanguage } = useLangSwitch();
  const { user, logout, loading: authLoading } = useAuth();
  // `resolvedTheme` (not `theme`) is the effective light/dark — `theme` can be
  // the literal `'system'`, so `theme === 'dark'` is false even when the page
  // renders dark. Same bug-fix as on the production `<Navbar/>`.
  const { setTheme, resolvedTheme } = useTheme();
  const { t, i18n } = useTranslation();
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  // "Activities" menu: desktop dropdown + mobile sub-list of the launched landing pages.
  const [activitiesOpen, setActivitiesOpen] = useState(false);
  const [mobileActivitiesOpen, setMobileActivitiesOpen] = useState(false);
  const activitiesRef = useRef<HTMLDivElement>(null);
  const activitiesButtonRef = useRef<HTMLButtonElement>(null);
  // Set when a mouse hover opened the dropdown, so the click that usually
  // follows the hover keeps it open instead of toggling it shut.
  const activitiesHoverOpenedRef = useRef(false);
  const landingNav = useLandingNav();
  const userMenuRef = useRef<HTMLDivElement>(null);
  // Stash the body's prior `overflow` value when we lock the page scroll for
  // the mobile menu, so we can restore exactly that on close — not just `''`,
  // which would clobber any other overlay's lock that happened to be active.
  const prevBodyOverflowRef = useRef<string | null>(null);
  const isAr = i18n.language === 'ar';
  const isCustomer = user?.role === 'CUSTOMER';

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    // `variant='solid'` is always-opaque — skip the listener entirely so we
    // don't burn cycles on a scroll event we won't act on. Only `transparent`
    // (hero overlay) needs to flip the header to opaque past the viewport.
    if (variant === 'solid') return;
    const onScroll = () => setScrolled(window.scrollY > window.innerHeight - 80);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [variant]);

  // The single source of truth for "navbar is opaque". `variant='solid'`
  // forces it on; `variant='transparent'` follows the scroll state. All
  // visual class branches below use this — never `scrolled` directly.
  const isOpaque = variant === 'solid' || scrolled;

  // Close user dropdown on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
      if (activitiesRef.current && !activitiesRef.current.contains(e.target as Node)) {
        setActivitiesOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Lock body scroll while the mobile menu is open — the menu is a fixed
  // overlay panel on top of the page; without this, scrolling the panel ends
  // up scrolling the page underneath. Restore the *previous* overflow value
  // on close (not just `''`) so we don't clobber any other component that
  // also locked the scroll.
  useEffect(() => {
    if (open) {
      if (prevBodyOverflowRef.current === null) {
        prevBodyOverflowRef.current = document.body.style.overflow;
      }
      document.body.style.overflow = 'hidden';
    } else if (prevBodyOverflowRef.current !== null) {
      document.body.style.overflow = prevBodyOverflowRef.current;
      prevBodyOverflowRef.current = null;
    }
    return () => {
      if (prevBodyOverflowRef.current !== null) {
        document.body.style.overflow = prevBodyOverflowRef.current;
        prevBodyOverflowRef.current = null;
      }
    };
  }, [open]);

  // Escape closes the desktop Activities dropdown and returns focus to its button.
  useEffect(() => {
    if (!activitiesOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActivitiesOpen(false);
        activitiesButtonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [activitiesOpen]);

  // Escape closes the mobile menu — overlay is modal-like, so a keyboard user
  // who can't reach the hamburger toggle needs a way out without a click.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const toggleLanguage = useCallback(() => {
    // Delegate to the shared switcher (i18n-provider): flips the language and
    // shows the blur + spinner mask while the RSC refresh settles.
    switchLanguage(isAr ? 'en' : 'ar');
  }, [switchLanguage, isAr]);

  // Unread-count for the Notifications row inside the mobile menu (customer
  // only). *Same `queryKey` as `<NotificationBell/>` uses on the production
  // navbar* (`['notifications', 'unread-count']`), so the cache is shared —
  // no duplicate polling between `/home`'s `<Navbar/>` and this menu.
  // Gated on `isCustomer` because admins/vendors don't see a Notifications row.
  const { data: unreadData } = useQuery<{ unreadCount: number }>({
    queryKey: ['notifications', 'unread-count'],
    queryFn: () => api.get('/notifications/unread-count').then(r => r.data),
    enabled: isCustomer,
    refetchInterval: 30_000,
    staleTime: 10_000,
  });
  const unreadCount = unreadData?.unreadCount ?? 0;

  const links = [
    { href: '/', label: t('nav.home'), icon: Home },
    { href: '/explore', label: t('nav.explore'), icon: Compass },
    { href: '/blog', label: t('nav.guides'), icon: BookOpen },
    { href: '/redsea', label: t('nav.redSea'), icon: Waves },
    { href: '/offers', label: t('nav.offers'), icon: Tag },
  ];

  // Tone the inline link / icon-button colors to the opaque state. On
  // `variant='solid'` we never go transparent, so these always pick the
  // gray-on-white treatment. On `variant='transparent'` they flip with the
  // scroll position via `isOpaque`.
  const linkCls = isOpaque
    ? 'text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
    : 'text-white/85 hover:bg-white/15 hover:text-white';
  const iconBtnCls = isOpaque
    ? 'border-gray-200 text-gray-500 hover:bg-gray-100 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800'
    : 'border-white/20 text-white/80 hover:bg-white/10';

  return (
    <>
      <header
        className={`fixed top-0 inset-x-0 z-100 transition-colors duration-300 ${
          isOpaque
            ? 'bg-white/95 dark:bg-slate-900/95 border-b border-sky-100 dark:border-slate-800 shadow-sm'
            : 'bg-transparent border-b border-transparent'
        }`}
      >
        {/* Phones: the three header buttons are 44px tall, so the row's padding
            is 13px instead of 16px and the header keeps its 71px height (the
            menu panel below is placed at top-[72px]). */}
        <nav className="max-w-7xl mx-auto flex items-center justify-between px-6 py-4 max-sm:py-[13px] gap-3">
        {/* Wordmark — switches `AL Jadwal` ↔ `الجدول` with the lang. The server
            and the first client render resolve the same language (see
            I18nProvider), so there is no mounted gate: an Arabic page no longer
            shows the English wordmark until hydration. Phones: the padding makes
            the tap area 44px tall and the negative margin keeps the layout (the
            gradient text itself is left alone). */}
        <Link
          href="/"
          className="text-lg sm:text-2xl font-bold tracking-tight bg-[linear-gradient(90deg,#F6B34B_0%,#F07D4C_18%,#E84D6E_38%,#8E58A3_58%,#2E9D93_78%,#3D98D1_100%)] bg-clip-text text-transparent shrink-0 max-sm:py-2 max-sm:-my-2"
        >
          {isAr ? 'الجدول' : 'AL Jadwal'}
        </Link>

        {/* Desktop links — Home / Explore / Offers (+ Become a Vendor for
            non-customers). Auth-loading shows a skeleton row to avoid the
            flash of "Become a Vendor → empty" when the user is actually a
            CUSTOMER. */}
        {authLoading ? (
          <div className="hidden lg:flex items-center gap-1">
            <div className={`h-7 w-14 rounded-full animate-pulse ${isOpaque ? 'bg-gray-200/80 dark:bg-slate-700/60' : 'bg-white/15'}`} />
            <div className={`h-7 w-16 rounded-full animate-pulse ${isOpaque ? 'bg-gray-200/80 dark:bg-slate-700/60' : 'bg-white/15'}`} />
            <div className={`h-7 w-16 rounded-full animate-pulse ${isOpaque ? 'bg-gray-200/80 dark:bg-slate-700/60' : 'bg-white/15'}`} />
            <div className={`h-7 w-28 rounded-full animate-pulse ${isOpaque ? 'bg-gray-200/80 dark:bg-slate-700/60' : 'bg-white/15'}`} />
          </div>
        ) : (
          <div className="hidden lg:flex items-center gap-0.5 xl:gap-1">
            {links.map((l) => (
              <Fragment key={l.href}>
                <Link
                  href={l.href}
                  className={`px-2.5 xl:px-4 py-1.5 rounded-full text-sm font-medium transition-colors ${l.href === '/redsea' ? (isOpaque ? 'text-[#856A21] dark:text-[#D4AF6E] hover:text-[#7D6231] dark:hover:text-[#E6C988]' : 'text-[#D4AF6E] hover:text-[#E6C988]') : linkCls}`}
                >
                  {l.label}
                </Link>
                {l.href === '/explore' && landingNav.length > 0 ? (
                  // Activities dropdown: every launched landing page, labelled
                  // with its H1. The list is always in the HTML (hidden until
                  // opened) so crawlers see the links; it opens on mouse hover
                  // or on click/tap, and closes on Escape or an outside click.
                  <div
                    ref={activitiesRef}
                    className="relative"
                    onPointerEnter={(e) => {
                      if (e.pointerType !== 'mouse' || activitiesOpen) return;
                      activitiesHoverOpenedRef.current = true;
                      setActivitiesOpen(true);
                    }}
                    onPointerLeave={(e) => {
                      if (e.pointerType !== 'mouse') return;
                      activitiesHoverOpenedRef.current = false;
                      setActivitiesOpen(false);
                    }}
                  >
                    <button
                      ref={activitiesButtonRef}
                      type="button"
                      aria-expanded={activitiesOpen}
                      aria-controls="navbar-activities-menu"
                      onClick={() => {
                        if (activitiesHoverOpenedRef.current) {
                          activitiesHoverOpenedRef.current = false;
                          return; // hover already opened it — the click confirms, not toggles
                        }
                        setActivitiesOpen((v) => !v);
                      }}
                      className={`flex items-center gap-1 px-2.5 xl:px-4 py-1.5 rounded-full text-sm font-medium transition-colors cursor-pointer ${linkCls}`}
                    >
                      {t('nav.activities')}
                      <ChevronDown
                        aria-hidden="true"
                        className={`w-3.5 h-3.5 transition-transform ${activitiesOpen ? 'rotate-180' : ''}`}
                      />
                    </button>
                    <div
                      id="navbar-activities-menu"
                      className={`absolute inset-s-0 top-full pt-2 z-50 transition-opacity ${activitiesOpen ? 'visible opacity-100' : 'invisible opacity-0'}`}
                    >
                      <ul className="w-72 py-2 rounded-2xl bg-white dark:bg-slate-900 border border-gray-200/60 dark:border-slate-700/60 shadow-xl shadow-black/10 dark:shadow-black/30">
                        {landingNav.map((item) => (
                          <li key={item.slug}>
                            <Link
                              href={`/${item.slug}`}
                              onClick={() => setActivitiesOpen(false)}
                              className="block px-4 py-2.5 text-sm text-gray-700 dark:text-slate-300 hover:bg-gray-50 hover:text-gray-900 dark:hover:bg-slate-800 dark:hover:text-white transition-colors"
                            >
                              {isAr ? item.h1.ar : item.h1.en}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                ) : null}
              </Fragment>
            ))}
            {!isCustomer && (
              <Link
                href="/register/vendor"
                className={`px-2.5 xl:px-4 py-1.5 rounded-full text-sm font-medium transition-colors whitespace-nowrap ${linkCls}`}
              >
                {t('nav.becomeVendor')}
              </Link>
            )}
          </div>
        )}

        <div className="flex items-center gap-2 sm:gap-3 lg:gap-2 xl:gap-3">
          {/* Language toggle — `EN` / `ع`. Shown on the header at EVERY
              breakpoint (mobile included, alongside the theme toggle) so
              switching language is a one-tap action that doesn't require
              opening the hamburger menu. Also mirrored as a labelled row inside
              the mobile menu below. */}
          <button
            type="button"
            onClick={toggleLanguage}
            aria-label={isAr ? 'EN: Switch to English' : 'التبديل إلى العربية'}
            title={isAr ? 'English' : 'العربية'}
            className={`flex items-center justify-center w-9 h-9 max-sm:w-11 max-sm:h-11 rounded-lg border transition-colors ${iconBtnCls}`}
          >
            <span className="text-xs font-bold leading-none">
              {isAr ? 'EN' : 'ع'}
            </span>
          </button>

          {/* Country picker — desktop only. Mobile users get the same control
              as a row inside the hamburger menu (see below). Hidden inside the
              component via `hidden lg:block`. */}
          <CountryPicker variant="desktop" isOpaque={isOpaque} />

          {/* Theme toggle. Icon driven by `dark:` against `<html class>` so the
              right icon shows on first paint with no mounted gate; click gated
              on `mounted` so `resolvedTheme` is known before we flip. */}
          <button
            type="button"
            onClick={() => { if (mounted) setTheme(resolvedTheme === 'dark' ? 'light' : 'dark'); }}
            aria-label={t('nav.toggleTheme')}
            className={`p-2 max-sm:grid max-sm:size-11 max-sm:place-items-center rounded-lg border transition-colors ${iconBtnCls}`}
          >
            <Sun className="hidden h-4 w-4 dark:block" aria-hidden="true" />
            <Moon className="block h-4 w-4 dark:hidden" aria-hidden="true" />
          </button>

          {/* Admin / Vendor dashboard button — desktop only. */}
          {user && (user.role === 'ADMIN' || user.role === 'VENDOR') && (
            <Link
              href={user.role === 'ADMIN' ? '/admin/dashboard' : `/vendor/${user.vendor?.slug ?? 'portal'}/dashboard`}
              className={`hidden lg:inline-flex px-4 py-2 text-sm font-medium rounded-xl transition-colors border ${
                isOpaque
                  ? 'bg-sky-600 hover:bg-sky-700 text-white border-sky-600 dark:bg-blue-600 dark:hover:bg-blue-700 dark:border-blue-600'
                  : 'bg-white/20 hover:bg-white/30 text-white border-white/20'
              }`}
            >
              {t('nav.dashboard')}
            </Link>
          )}

          {/* Customer avatar dropdown — desktop only. */}
          {user && user.role === 'CUSTOMER' && (
            <div ref={userMenuRef} className="relative hidden lg:block">
              <button
                type="button"
                onClick={() => setUserMenuOpen((v) => !v)}
                aria-expanded={userMenuOpen}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-xl transition-colors border ${
                  isOpaque
                    ? 'bg-white border-gray-200 hover:bg-gray-50 dark:bg-slate-800 dark:border-slate-700 dark:hover:bg-slate-700'
                    : 'bg-white/10 border-white/20 hover:bg-white/20'
                }`}
              >
                <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                  isOpaque ? 'bg-sky-600 text-white dark:bg-blue-600' : 'bg-white/20 text-white'
                }`}>
                  {user.fullName?.charAt(0).toUpperCase() ?? 'U'}
                </span>
                <span className={`text-sm font-medium max-w-[100px] truncate ${
                  isOpaque ? 'text-gray-800 dark:text-white' : 'text-white'
                }`}>
                  {user.fullName?.split(' ')[0]}
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={`w-3.5 h-3.5 transition-transform ${userMenuOpen ? 'rotate-180' : ''} ${
                    isOpaque ? 'text-gray-400 dark:text-slate-500' : 'text-white/60'
                  }`}
                />
              </button>
              {userMenuOpen && (
                <div
                  className="absolute inset-e-0 mt-2 w-52 rounded-2xl bg-white dark:bg-slate-900 border border-gray-200/60 dark:border-slate-700/60 shadow-xl shadow-black/10 dark:shadow-black/30 overflow-hidden z-50"
                >
                  <div className="px-4 py-3 border-b border-gray-100 dark:border-slate-800">
                    <p className="text-sm font-semibold text-gray-900 dark:text-white truncate">{user.fullName}</p>
                    <p className="text-xs text-gray-400 dark:text-slate-500 truncate">{user.email}</p>
                  </div>
                  <div className="py-1.5">
                    {/* Notifications row — top of the dropdown so desktop
                        customers have a parallel surface to the mobile menu
                        row. Same `/notifications` destination and same
                        shared `useQuery` cache for the unread badge. */}
                    <Link
                      href="/notifications"
                      onClick={() => setUserMenuOpen(false)}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm text-gray-700 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800 hover:text-sky-600 dark:hover:text-white transition-colors"
                    >
                      <span className="flex items-center gap-3">
                        <Bell aria-hidden="true" className="w-4 h-4 text-gray-400 dark:text-slate-500" />
                        {t('notifications.title')}
                      </span>
                      {unreadCount > 0 && (
                        <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 bg-red-500 text-white text-[10px] font-bold rounded-full">
                          {unreadCount > 99 ? '99+' : unreadCount}
                        </span>
                      )}
                    </Link>
                    <Link
                      href="/bookings"
                      onClick={() => setUserMenuOpen(false)}
                      className="flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800 hover:text-sky-600 dark:hover:text-white transition-colors"
                    >
                      <CalendarDays aria-hidden="true" className="w-4 h-4 text-gray-400 dark:text-slate-500" />
                      {t('nav.myBookings')}
                    </Link>
                    <Link
                      href="/likes"
                      onClick={() => setUserMenuOpen(false)}
                      className="flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800 hover:text-sky-600 dark:hover:text-white transition-colors"
                    >
                      <Heart aria-hidden="true" className="w-4 h-4 text-gray-400 dark:text-slate-500" />
                      {t('nav.likedActivities')}
                    </Link>
                    <Link
                      href="/profile"
                      onClick={() => setUserMenuOpen(false)}
                      className="flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800 hover:text-sky-600 dark:hover:text-white transition-colors"
                    >
                      <User aria-hidden="true" className="w-4 h-4 text-gray-400 dark:text-slate-500" />
                      {t('nav.profile')}
                    </Link>
                  </div>
                  <div className="border-t border-gray-100 dark:border-slate-800 py-1.5">
                    <button
                      type="button"
                      onClick={() => { setUserMenuOpen(false); logout(); }}
                      className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                    >
                      <LogOut aria-hidden="true" className="w-4 h-4" />
                      {t('nav.logout')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Auth-loading skeleton — desktop only. Reserves the width of
              Login + Signup combined so the row doesn't jump when auth
              resolves. Mobile has no auth-related elements on the bar (Login
              / Logout live inside the hamburger menu), so no mobile skeleton
              is needed here. */}
          {authLoading && (
            <div className={`hidden lg:block w-32 h-9 rounded-xl animate-pulse ${
              isOpaque ? 'bg-gray-100 dark:bg-slate-700' : 'bg-white/10'
            }`} />
          )}

          {/* Logged-out — Login + Signup. Desktop only on the bar; on mobile
              the user opens the hamburger menu to log in (see the menu below).
              Logout when logged-in is also menu-only on mobile. */}
          {!authLoading && !user && (
            <>
              <Link
                href="/login"
                className={`hidden lg:inline-flex px-4 py-2 text-sm font-medium transition-colors ${
                  isOpaque
                    ? 'text-gray-600 hover:text-sky-600 dark:text-slate-400 dark:hover:text-white'
                    : 'text-white/85 hover:text-white'
                }`}
              >
                {t('nav.login')}
              </Link>
              <Link
                href="/register"
                className={`hidden lg:inline-flex px-4 py-2 text-sm font-semibold rounded-xl transition-colors shadow-md ${
                  isOpaque
                    ? 'bg-sky-600 hover:bg-sky-700 text-white dark:bg-blue-600 dark:hover:bg-blue-700'
                    : 'bg-white text-sky-700 hover:bg-white/90'
                }`}
              >
                {t('nav.signup')}
              </Link>
            </>
          )}

          {/* Mobile hamburger */}
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-label={t('nav.toggleMenu')}
            aria-expanded={open}
            aria-controls="navbar-basic-mobile-menu"
            className={`lg:hidden p-2 max-sm:grid max-sm:size-11 max-sm:place-items-center rounded-lg border transition-colors ${iconBtnCls}`}
          >
            {open ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
          </button>
        </div>
        </nav>
      </header>

      {/* Mobile menu — floating overlay panel, same visual pattern as the
          production `<Navbar/>` (so `/home-test` and `/explore` feel identical
          when you tap the hamburger). Backdrop dimming + slide-down animation,
          panel positioned `top-[72px] inset-x-4` so it floats just below the
          header. `bg-white/95` solid-translucent — no `backdrop-blur`, which
          is mobile-expensive (the dark backdrop is plenty of separation). */}
      {open && (
        <>
          <div
            className="fixed inset-0 z-99 bg-black/40 lg:hidden animate-[fade-in_0.2s_ease-out] motion-reduce:animate-none"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          <div className="fixed top-[72px] inset-x-4 z-101 lg:hidden animate-[slide-down-in_0.25s_ease-out] motion-reduce:animate-none">
            {/* The overlay is modal-like (locks body scroll, closes on
                backdrop / Escape), so mark it as such for AT users. Labelled
                with `aria-label` rather than `aria-labelledby` since the menu
                has no visible title element — `<Menu>` is the common pattern. */}
            {/* max-h + overflow-y-auto: the panel used to be `overflow-hidden`
                with no height cap, so on shorter/taller-content combinations
                (a signed-in user adds ~6 rows: name, notifications, bookings,
                likes, profile, LOGOUT) the menu grew past the bottom of the
                screen, got clipped, and — because the body scroll is locked
                while it's open — the bottom items were completely unreachable.
                Reported on iPhone: "couldn't log out". Now it scrolls inside
                itself. 5.5rem = the 72px top offset + a little breathing room;
                `svh` (not `vh`) accounts for mobile browser chrome, and
                `overscroll-contain` stops the scroll chaining to the page. */}
            <div
              id="navbar-basic-mobile-menu"
              role="dialog"
              aria-modal="true"
              aria-label={t('nav.menu')}
              className="rounded-2xl bg-white/95 dark:bg-slate-900/95 border border-gray-200/50 dark:border-slate-700/50 shadow-2xl shadow-black/10 dark:shadow-black/30 max-h-[calc(100svh-5.5rem)] overflow-y-auto overscroll-contain"
            >
              <div className="p-3 space-y-1">
                {links.map((l) => (
                  <Fragment key={l.href}>
                    <Link
                      href={l.href}
                      onClick={() => setOpen(false)}
                      className={`flex min-h-11 items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium hover:bg-sky-50 dark:hover:bg-slate-800 transition-colors ${l.href === '/redsea' ? 'text-[#856A21] dark:text-[#D4AF6E] hover:text-[#7D6231] dark:hover:text-[#E6C988]' : 'text-gray-700 dark:text-slate-300 hover:text-sky-600 dark:hover:text-white'}`}
                    >
                      <l.icon aria-hidden="true" className={`h-4 w-4 ${l.href === '/redsea' ? 'text-[#856A21] dark:text-[#D4AF6E]' : 'text-gray-400 dark:text-slate-500'}`} />
                      {l.label}
                    </Link>
                    {l.href === '/explore' && landingNav.length > 0 ? (
                      <div>
                        <button
                          type="button"
                          aria-expanded={mobileActivitiesOpen}
                          aria-controls="navbar-mobile-activities"
                          onClick={() => setMobileActivitiesOpen((v) => !v)}
                          className="flex w-full min-h-11 items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium text-gray-700 dark:text-slate-300 hover:bg-sky-50 hover:text-sky-600 dark:hover:bg-slate-800 dark:hover:text-white transition-colors"
                        >
                          <Sparkles aria-hidden="true" className="h-4 w-4 text-gray-400 dark:text-slate-500" />
                          {t('nav.activities')}
                          <ChevronDown
                            aria-hidden="true"
                            className={`ms-auto h-4 w-4 text-gray-400 dark:text-slate-500 transition-transform ${mobileActivitiesOpen ? 'rotate-180' : ''}`}
                          />
                        </button>
                        {mobileActivitiesOpen ? (
                          <ul id="navbar-mobile-activities" className="ms-6 ps-3 border-s border-gray-200 dark:border-slate-700 space-y-0.5">
                            {landingNav.map((item) => (
                              <li key={item.slug}>
                                <Link
                                  href={`/${item.slug}`}
                                  onClick={() => setOpen(false)}
                                  className="flex max-sm:min-h-11 items-center px-4 py-2.5 rounded-xl text-sm text-gray-600 dark:text-slate-400 hover:bg-sky-50 hover:text-sky-600 dark:hover:bg-slate-800 dark:hover:text-white transition-colors"
                                >
                                  {isAr ? item.h1.ar : item.h1.en}
                                </Link>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    ) : null}
                  </Fragment>
                ))}

                {/* Become a Vendor — same `!isCustomer` gate as desktop. */}
                {!authLoading && !isCustomer && (
                  <Link
                    href="/register/vendor"
                    onClick={() => setOpen(false)}
                    className="flex min-h-11 items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium text-gray-700 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-800 hover:text-sky-600 dark:hover:text-white transition-colors"
                  >
                    <Store aria-hidden="true" className="h-4 w-4 text-gray-400 dark:text-slate-500" />
                    {t('nav.becomeVendor')}
                  </Link>
                )}

                {/* Country picker — same surface as the desktop pill. Closing
                    `onSelect` collapses the hamburger menu on pick. */}
                <CountryPicker variant="mobile" onSelect={() => setOpen(false)} />

                {/* Language toggle */}
                <button
                  type="button"
                  onClick={() => { toggleLanguage(); setOpen(false); }}
                  aria-label={isAr ? 'Switch to English' : 'التبديل إلى العربية'}
                  className="flex w-full min-h-11 items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium text-gray-700 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-800 hover:text-sky-600 dark:hover:text-white transition-colors"
                >
                  <Globe aria-hidden="true" className="h-4 w-4 text-gray-400 dark:text-slate-500" />
                  <span>{isAr ? 'English' : 'العربية'}</span>
                </button>
              </div>

              {/* Logged-out — single Login filled CTA (user feedback: "remove
                  the signup and instead of it put login"). Sign Up is dropped
                  on mobile; users who want to register can do so from the
                  login page. */}
              {!authLoading && !user && (
                <div className="p-3 pt-0">
                  <div className="border-t border-gray-100 dark:border-slate-800 pt-3">
                    <Link
                      href="/login"
                      onClick={() => setOpen(false)}
                      className="flex w-full min-h-11 items-center justify-center py-3 text-center bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold rounded-xl transition-colors"
                    >
                      {t('nav.login')}
                    </Link>
                  </div>
                </div>
              )}

              {/* Admin / Vendor — Dashboard CTA + Logout. */}
              {user && (user.role === 'ADMIN' || user.role === 'VENDOR') && (
                <div className="p-3 pt-0">
                  <div className="border-t border-gray-100 dark:border-slate-800 pt-3 space-y-1">
                    <Link
                      href={user.role === 'ADMIN' ? '/admin/dashboard' : `/vendor/${user.vendor?.slug ?? 'portal'}/dashboard`}
                      onClick={() => setOpen(false)}
                      className="flex w-full min-h-11 items-center justify-center py-3 text-center bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold rounded-xl transition-colors"
                    >
                      {t('nav.dashboard')}
                    </Link>
                    <button
                      type="button"
                      onClick={() => { setOpen(false); logout(); }}
                      className="w-full flex min-h-11 items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                    >
                      <LogOut aria-hidden="true" className="h-4 w-4" />
                      {t('nav.logout')}
                    </button>
                  </div>
                </div>
              )}

              {/* Customer — name / email header + notifications / bookings / likes / profile / logout. */}
              {user && user.role === 'CUSTOMER' && (
                <div className="p-3 pt-0">
                  <div className="border-t border-gray-100 dark:border-slate-800 pt-3 space-y-1">
                    {/* Name and email wrap instead of being cut off: the panel
                        scrolls, so a second line costs nothing. The email is
                        LTR text; in Arabic it stays on the right. */}
                    <div className="px-3 py-2 mb-1">
                      <p className="user-text text-sm font-semibold text-gray-900 dark:text-white">{user.fullName}</p>
                      <p dir="ltr" className="user-text text-xs text-gray-400 dark:text-slate-500 rtl:text-right">{user.email}</p>
                    </div>
                    {/* Notifications row — replaces the missing bar bell on
                        `/home-test`. Links to the full-page list (`/notifications`)
                        rather than embedding the bell's popover here (the popover
                        is desktop-bar-anchored — nesting it inside a fixed mobile
                        overlay creates positioning fights). Unread badge reads
                        from the shared `useQuery` above. */}
                    <Link
                      href="/notifications"
                      onClick={() => setOpen(false)}
                      className="flex max-sm:min-h-11 items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-gray-700 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-800 hover:text-sky-600 dark:hover:text-white transition-all"
                    >
                      <span className="flex items-center gap-3">
                        <Bell aria-hidden="true" className="h-4 w-4 text-gray-400 dark:text-slate-500" />
                        {t('notifications.title')}
                      </span>
                      {unreadCount > 0 && (
                        <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 bg-red-500 text-white text-[10px] font-bold rounded-full">
                          {unreadCount > 99 ? '99+' : unreadCount}
                        </span>
                      )}
                    </Link>
                    <Link
                      href="/bookings"
                      onClick={() => setOpen(false)}
                      className="flex max-sm:min-h-11 items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-gray-700 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-800 hover:text-sky-600 dark:hover:text-white transition-all"
                    >
                      <CalendarDays aria-hidden="true" className="h-4 w-4 text-gray-400 dark:text-slate-500" />
                      {t('nav.myBookings')}
                    </Link>
                    <Link
                      href="/likes"
                      onClick={() => setOpen(false)}
                      className="flex max-sm:min-h-11 items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-gray-700 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-800 hover:text-sky-600 dark:hover:text-white transition-all"
                    >
                      <Heart aria-hidden="true" className="h-4 w-4 text-gray-400 dark:text-slate-500" />
                      {t('nav.likedActivities')}
                    </Link>
                    <Link
                      href="/profile"
                      onClick={() => setOpen(false)}
                      className="flex max-sm:min-h-11 items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-gray-700 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-800 hover:text-sky-600 dark:hover:text-white transition-all"
                    >
                      <User aria-hidden="true" className="h-4 w-4 text-gray-400 dark:text-slate-500" />
                      {t('nav.profile')}
                    </Link>
                    <button
                      type="button"
                      onClick={() => { setOpen(false); logout(); }}
                      className="w-full flex max-sm:min-h-11 items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 transition-all"
                    >
                      <LogOut aria-hidden="true" className="h-4 w-4" />
                      {t('nav.logout')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
