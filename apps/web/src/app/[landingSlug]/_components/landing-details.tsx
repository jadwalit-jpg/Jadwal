/**
 * Extra page text of a landing page, between the cards and the FAQ: a short
 * paragraph, a comparison table, a few labelled lines and a list of internal
 * links (`details` in lib/seo-landings.ts). Every part is optional.
 *
 * Server-rendered plain HTML, no client JS. Direction follows the page
 * (`<html dir>`), so the Arabic text, the table columns and the link rows run
 * right to left without any code here.
 *
 * The table is a normal table from 640px up. On a phone five columns of text
 * do not fit a 320 to 430px screen, so each row is shown as a small card
 * instead: the row's name, then one "column name / value" line per cell. It is
 * the same <table> in the HTML either way. On a phone the header row is hidden
 * and each cell shows its column name from `data-label`; the ARIA roles keep
 * the rows and cells a table for screen readers when the phone layout changes
 * how they are displayed.
 *
 * In the table layout a word is never split to make a column narrower
 * (`wrap-break-word`); if a table ever needs more room than the page has, it
 * scrolls inside its box. In the phone layout any long string may wrap
 * (`wrap-anywhere`), so nothing can push the page sideways.
 */

import Link from 'next/link';
import { localePath } from '@/lib/locale-path';
import type { LandingDetails, LandingLang } from '@/lib/seo-landings';

const HEADING = 'mb-3 text-lg font-bold text-jadwal-text text-start';
/** A cell this short ("4 hours", "up to 35") stays on one line in the desktop table. */
const SHORT_CELL = 12;
const TEXT = 'text-jadwal-text-muted leading-relaxed text-start wrap-anywhere';
const TABLE_HEADING_ID = 'landing-details-table';

export function LandingDetailsBlock({ details, lang }: { details: LandingDetails; lang: LandingLang }) {
  const { about, lines, links } = details;
  // A table without rows, or a links block without links, shows nothing.
  const table = details.table?.rows.length ? details.table : undefined;
  const groups = links?.groups.filter((g) => g.items.length > 0) ?? [];
  if (!about && !table && !lines?.length && groups.length === 0) return null;

  return (
    <section data-testid="landing-details" className="max-w-7xl mx-auto px-4 sm:px-6 pb-14">
      <div className="space-y-10">
        {about && (
          <div className="max-w-3xl">
            <h2 className={HEADING}>{about.heading}</h2>
            <p className={TEXT}>{about.text}</p>
          </div>
        )}

        {table && (
          <div className="max-w-5xl">
            <h2 id={TABLE_HEADING_ID} className={HEADING}>
              {table.heading}
            </h2>
            <div className="overflow-x-auto rounded-2xl border border-jadwal-border-subtle bg-jadwal-surface">
              <table
                role="table"
                aria-labelledby={TABLE_HEADING_ID}
                className="w-full border-collapse text-sm text-start max-sm:block"
              >
                <thead role="rowgroup" className="bg-jadwal-bg max-sm:hidden">
                  <tr role="row">
                    {table.head.map((h) => (
                      <th
                        key={h}
                        role="columnheader"
                        scope="col"
                        className="px-4 py-3 align-bottom font-semibold text-jadwal-text text-start"
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody role="rowgroup" className="divide-y divide-jadwal-border-subtle max-sm:block">
                  {table.rows.map((row) => (
                    <tr key={row[0]} role="row" className="max-sm:block max-sm:px-4 max-sm:py-4">
                      {row.map((cell, c) =>
                        c === 0 ? (
                          <th
                            key={c}
                            role="rowheader"
                            scope="row"
                            className="align-top font-semibold text-jadwal-text text-start wrap-break-word max-sm:block max-sm:pb-2 max-sm:wrap-anywhere sm:px-4 sm:py-3"
                          >
                            {cell}
                          </th>
                        ) : (
                          <td
                            key={c}
                            role="cell"
                            data-label={table.head[c]}
                            className={`align-top text-jadwal-text-muted text-start wrap-break-word max-sm:grid max-sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] max-sm:gap-x-3 max-sm:py-1 max-sm:wrap-anywhere max-sm:before:font-semibold max-sm:before:text-jadwal-text max-sm:before:content-[attr(data-label)] sm:px-4 sm:py-3${
                              cell.length <= SHORT_CELL ? ' sm:whitespace-nowrap' : ''
                            }`}
                          >
                            {cell}
                          </td>
                        ),
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {table.note && <p className={`mt-3 text-sm ${TEXT}`}>{table.note}</p>}
          </div>
        )}

        {lines && lines.length > 0 && (
          <dl className="max-w-3xl space-y-4">
            {lines.map((l) => (
              <div key={l.label}>
                <dt className="font-semibold text-jadwal-text text-start">{l.label}</dt>
                <dd className={`mt-1 ${TEXT}`}>{l.text}</dd>
              </div>
            ))}
          </dl>
        )}

        {links && groups.length > 0 && (
          <div className="max-w-3xl">
            <h2 className={HEADING}>{links.heading}</h2>
            {links.intro && <p className={`mb-3 ${TEXT}`}>{links.intro}</p>}
            <div className="space-y-3">
              {groups.map((g, i) => (
                <div key={g.label ?? i} className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  {g.label && <span className="text-sm font-semibold text-jadwal-text">{g.label}</span>}
                  <ul aria-label={g.label} className="flex min-w-0 flex-wrap gap-2">
                    {g.items.map((item) => (
                      <li key={item.href} className="min-w-0">
                        <Link
                          href={localePath(item.href, lang)}
                          className="inline-flex min-h-11 max-w-full items-center rounded-full border border-jadwal-border-subtle bg-jadwal-surface px-4 py-2 text-sm font-medium text-jadwal-text transition-colors hover:border-jadwal-accent"
                        >
                          {item.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
