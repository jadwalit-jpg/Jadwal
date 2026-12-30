import type { ReactNode } from 'react';
import { LocaleLink as Link } from '@/components/locale-link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface SectionHeaderProps {
  title: string;
  seeAllHref?: string;
  seeAllLabel?: string;
  rtl?: boolean;
  className?: string;
  /** Custom right-side control (e.g. a "View all / Show less" toggle button).
   *  Takes precedence over the seeAll link when provided. */
  action?: ReactNode;
}

export function SectionHeader({
  title,
  seeAllHref,
  seeAllLabel,
  rtl,
  className,
  action,
}: SectionHeaderProps) {
  const Chevron = rtl ? ChevronLeft : ChevronRight;
  return (
    <div className={cn('flex items-end justify-between gap-3 mb-5', className)}>
      {/* ltr: only. Negative letter-spacing squeezes joined Arabic letters. */}
      <h2 className="min-w-0 font-display text-[22px] sm:text-[26px] font-semibold ltr:tracking-[-0.6px] sm:ltr:tracking-[-0.8px] text-jadwal-text leading-[1.15] m-0">
        {title}
      </h2>
      {action ? (
        action
      ) : seeAllHref && seeAllLabel ? (
        <Link
          href={seeAllHref}
          // Phones: a 44px tap area around the one line of text. The negative
          // margin keeps the text where it was.
          className="inline-flex shrink-0 items-center gap-1 cphone:min-h-11 cphone:-my-3 text-sm font-medium text-jadwal-primary hover:underline"
        >
          {seeAllLabel}
          <Chevron className="h-[14px] w-[14px]" aria-hidden="true" />
        </Link>
      ) : null}
    </div>
  );
}
