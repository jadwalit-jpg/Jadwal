'use client';

/**
 * A page's own bar at the bottom of the screen (the listing's Book bar, the
 * Red Sea page's WhatsApp bar) tells the rest of the page how tall it is.
 *
 * WHY THIS EXISTS
 * ---------------
 * The WhatsApp button, toasts, the cookie banner and the prompts are all fixed
 * to the bottom of the screen and knew nothing about each other or about a
 * page's Book bar. On Arabic listing pages the WhatsApp button sat on top of
 * the "احجز الآن" button and took its taps. Each of those helpers now reads
 * `--jadwal-bottom-bar` (see `.jadwal-float-bottom` in globals.css) and moves
 * up by that much. With no bar on the page the variable is unset and counts
 * as 0, so nothing moves.
 */
import { useEffect, useRef } from 'react';

export const BOTTOM_BAR_VAR = '--jadwal-bottom-bar';

/**
 * Attach the returned ref to the bar. While the bar is on screen its height
 * (safe-area padding included) is published on <html>; when a breakpoint hides
 * it (`lg:hidden`) or the page is left, the variable is removed again.
 */
export function useBottomBarSpace<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const publish = () => {
      // offsetHeight is 0 while the bar is display:none at a wider breakpoint.
      const height = el.offsetHeight;
      if (height > 0) root.style.setProperty(BOTTOM_BAR_VAR, `${height}px`);
      else root.style.removeProperty(BOTTOM_BAR_VAR);
    };
    publish();
    if (typeof ResizeObserver === 'undefined') {
      return () => root.style.removeProperty(BOTTOM_BAR_VAR);
    }
    const observer = new ResizeObserver(publish);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty(BOTTOM_BAR_VAR);
    };
  }, []);

  return ref;
}
