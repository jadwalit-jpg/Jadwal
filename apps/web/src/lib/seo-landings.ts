/**
 * SEO keyword landing-page registry (data-driven — one route renders all of them).
 *
 * Strategy (approved 2026-06-16): capture the full keyword map in code, but only
 * INDEX the pages backed by real inventory (`launched: true`) — those go in the
 * sitemap and are crawlable. The rest are built but `noindex` + excluded from the
 * sitemap (dormant) until their category/inventory exists; flip `launched` to turn
 * one on. This avoids thin/"doorway" pages while keeping the strategy ready to scale.
 *
 * Each page filters activities by either a real category slug OR a free-text
 * `search` keyword (search is precise across the broad live categories). Pages
 * render their SEO copy + a server-rendered grid of matching activities (graceful
 * empty state) + optional details (paragraph, comparison table, labelled lines,
 * links) + optional FAQ + internal links + BreadcrumbList/FAQPage JSON-LD.
 *
 * Bilingual: copy renders EN/AR via the existing cookie i18n; only EN URLs are
 * indexed for now (per-language /ar/ URLs are the deferred P1#4 migration).
 */

export type LandingLang = 'en' | 'ar';

export interface LandingCopy {
  h1: string;
  intro: string;
  metaTitle: string;
  metaDescription: string;
}

/** A link in a landing page's details block. `href` is the English path; the page adds `/ar` for Arabic. */
export interface LandingLink {
  label: string;
  href: string;
}

/**
 * Extra page text shown under the cards and above the FAQ. Every part is
 * optional and they render in this order: paragraph, table, labelled lines,
 * links.
 */
export interface LandingDetails {
  /** A short paragraph with its heading. */
  about?: { heading: string; text: string };
  /**
   * A simple comparison table: one header row, then the rows. The first cell
   * of a row names it. Every row must have as many cells as `head`.
   */
  table?: { heading: string; head: string[]; rows: string[][]; note?: string };
  /** Short labelled lines, such as "What's included", "Getting there", "What to bring". */
  lines?: { label: string; text: string }[];
  /** Internal links to other landing pages and guides, in groups (a group may carry a label such as "Guides"). */
  links?: { heading: string; intro?: string; groups: { label?: string; items: LandingLink[] }[] };
}

export interface SeoLanding {
  slug: string;
  cluster: string;
  /**
   * How to surface matching activities: a real category slug, a free-text
   * search, OR a list of SUB-category slugs (resolved to ids at request time and
   * queried via the catalog's `categoryId` filter, which honours child
   * categories — the `category` slug filter does not).
   */
  filter: { category?: string; search?: string; subCategories?: string[] };
  /** Indexed + in sitemap only when true. Others are built but noindex (dormant). */
  launched: boolean;
  /** Sitemap priority (used only when launched). */
  priority: number;
  /** Related LAUNCHED landing slugs for internal links (filtered to launched at render). */
  related: string[];
  /** Primary keyword — drives the templated fallback copy for unlaunched pages. */
  keyword: string;
  keywordAr: string;
  /** Full bilingual copy for launched pages; unlaunched derive from the keyword. */
  copy?: Partial<Record<LandingLang, LandingCopy>>;
  /**
   * Paid-ads landing page: cards show duration + "per person / per group",
   * a WhatsApp enquiry button next to "View", and the first few card images
   * load eagerly. Off by default so the other landing pages are unchanged.
   */
  adLanding?: boolean;
  /**
   * FAQ rendered under the cards. A language with no entry renders no FAQ.
   * Answers may contain
   * `[…]` placeholders while facts are pending — the page then skips the
   * FAQPage structured data so placeholders never reach Google's rich results.
   */
  faq?: Partial<Record<LandingLang, { q: string; a: string }[]>>;
  /**
   * Extra page text rendered under the cards and above the FAQ: a paragraph, a
   * comparison table, a few labelled lines and internal links. A page or a
   * language without an entry renders exactly as before.
   */
  details?: Partial<Record<LandingLang, LandingDetails>>;
}

export const SEO_LANDINGS: SeoLanding[] = [
  // ───────────── LAUNCHED (indexed + sitemap) — backed by real inventory ─────────────
  {
    slug: 'desert-safari-qatar',
    cluster: 'desert',
    // Sub-categories of "Leisure & Fun" (admin: Category → Sub-category on the
    // listing). "Desert Camp" holds the safari trips, "camping" the private
    // camp. The old `category: 'leisure-fun'` filter also pulled in the
    // "Tour Trip" city tours. NOTE: the API's categoryId filter ALSO matches a
    // Leisure & Fun listing that has NO sub-category set at all, so every
    // leisure listing should carry a sub-category in the admin.
    filter: { subCategories: ['desert-camp', 'camping'] },
    launched: true,
    priority: 0.8,
    related: ['caravan-rental-qatar', 'water-activities-qatar'],
    keyword: 'Desert Safari Qatar',
    keywordAr: 'سفاري الصحراء في قطر',
    // Every number is the listing's own, re-read from the live catalog on 30 Dec
    // 2026: full-day camp QAR 150 per person (2 PM to 10 PM); overnight camp
    // QAR 350 per person, minimum 2 guests (check-in 2 PM, check-out 11 AM);
    // children 3 to 10 QAR 90 / QAR 150, under 3 free; dune bashing is an add-on
    // to either camp, QAR 1,000 per car for up to 6 people; Al Rehlah Camp
    // QAR 1,500 per day for up to 30 guests. There is no pickup from Doha and no
    // private safari trip any more. If the catalog changes, change the intro,
    // the meta description, the details block and the FAQ together.
    copy: {
      en: {
        h1: 'Desert Safari in Qatar',
        // Max 3 lines on a phone (measured with the real Outfit font at 360,
        // 375, 390 and 412px): the price line + the WhatsApp line only.
        intro:
          'Day trips from QAR 150 per person, overnight from QAR 350 per person. Book online or WhatsApp us: we reply within 15 minutes, 24/7.',
        metaTitle: 'Desert Safari Qatar | Sealine Camps from QAR 150',
        // No camel rides: none of the trips includes one. Dune bashing is an
        // add-on, so the text says "add", never "included".
        metaDescription:
          'Sealine desert camps in Qatar: full day QAR 150 per person, overnight with dinner and breakfast QAR 350 per person. Add 4x4 dune bashing when you book.',
      },
      ar: {
        h1: 'سفاري الصحراء في قطر',
        // Gulf wording. Same facts as the English intro, 3 lines on a phone
        // (measured with the real Tajawal font at 360–412px).
        intro:
          'سفاري اليوم الكامل من 150 ريال للشخص، ومبيت مخيم سيلين من 350 ريال للشخص. احجز أونلاين أو راسلنا على واتساب: نرد خلال 15 دقيقة على مدار الساعة.',
        metaTitle: 'سفاري الصحراء في قطر — مخيمات سيلين من 150 ريال',
        metaDescription:
          'مخيمات سيلين في قطر: يوم كامل بـ150 ريال للشخص، ومبيت مع العشاء والفطور بـ350 ريال للشخص. وتقدر تضيف التطعيس بسيارة دفع رباعي عند الحجز.',
      },
    },
    adLanding: true,
    // Text under the cards and above the FAQ (see LandingDetails).
    details: {
      en: {
        about: {
          heading: 'About the camps',
          text:
            'Both camps are at Sealine, where the dunes meet the sea, 45 to 60 minutes\' drive south of central Doha. You drive to Sealine Beach Resort, and the camp\'s transport takes you on from there. The full-day camp runs from 2 PM to 10 PM at QAR 150 per person, with dinner, soft drinks and water, sandboarding, volleyball, board games and swimming. The overnight camp adds dome tents for sleeping and breakfast, at QAR 350 per person with a minimum of 2 guests, and check-out is at 11 AM. Either camp can add a 4x4 dune bashing ride at QAR 1,000 per car for up to 6 people. For a private group, Al Rehlah Camp in Rawdat Rashid takes up to 30 guests at QAR 1,500 a day.',
        },
        table: {
          heading: 'Compare the trips',
          head: ['Trip', 'Hours', 'Price', 'Children 3 to 10', 'Includes'],
          rows: [
            [
              'Full-day camp, Sealine',
              '2 PM to 10 PM',
              'QAR 150 per person',
              'QAR 90',
              'Transport from Sealine Beach Resort, dinner, an Arabian tent with a bonfire, soft drinks and water, sandboarding, volleyball, board games, swimming',
            ],
            [
              'Overnight camp, Sealine',
              '2 PM to 11 AM the next day',
              'QAR 350 per person, minimum 2 guests',
              'QAR 150',
              'The same, plus breakfast and dome tents for sleeping. VIP cabin QAR 100 more per person',
            ],
            [
              'Dune bashing, add-on to either camp',
              'Not stated',
              'QAR 1,000 per car, up to 6 people',
              'Not stated',
              'A 4x4 ride in the dunes',
            ],
            [
              'Al Rehlah Camp, private, Rawdat Rashid',
              '10 AM to 4 AM',
              'QAR 1,500 per day, up to 30 guests',
              'Not stated',
              'Indoor and outdoor seating, toilets, a bonfire area and a TV. QAR 1,000 refundable deposit on arrival',
            ],
          ],
          note: 'Under 3 go free at both Sealine camps.',
        },
        lines: [
          {
            label: 'What to bring',
            text:
              'Sunglasses and sunscreen, light clothes for the day and a jacket for the evening (desert nights are cold in winter), shoes you don\'t mind filling with sand, and swimwear if you want to swim.',
          },
        ],
        links: {
          heading: 'More',
          groups: [
            {
              items: [
                { label: 'Caravan Rental in Qatar', href: '/caravan-rental-qatar' },
                { label: 'Resorts & Chalets in Qatar', href: '/resorts-chalets-qatar' },
              ],
            },
            {
              label: 'Guides',
              items: [
                { label: 'Best time for a desert safari in Qatar', href: '/blog/best-time-for-desert-safari-qatar' },
                { label: 'Things to do in Qatar', href: '/blog/things-to-do-in-qatar' },
              ],
            },
          ],
        },
      },
      ar: {
        about: {
          heading: 'عن المخيمات',
          text:
            'المخيمان في سيلين، حيث تلتقي الكثبان بالبحر، على بُعد 45 دقيقة إلى ساعة بالسيارة جنوب الدوحة. توصل بسيارتك إلى منتجع شاطئ سيلين، ومن هناك تنقلك مواصلات المخيم. سفاري اليوم الكامل من الساعة 2 ظهراً حتى 10 مساءً بـ150 ريال للشخص، ويشمل العشاء والمشروبات الغازية والماء، والتزلج على الرمال والكرة الطائرة وألعاب الطاولة والسباحة. والمبيت يضيف خيام قبة للنوم والفطور، بـ350 ريال للشخص وبحد أدنى شخصين، والخروج الساعة 11 صباحاً. وتقدر تضيف جولة تطعيس بسيارة دفع رباعي لأي مخيم بـ1,000 ريال للسيارة، حتى 6 أشخاص. وللمجموعات الخاصة، مخيم الرحلة في روضة راشد يتسع حتى 30 ضيفاً بـ1,500 ريال لليوم.',
        },
        table: {
          heading: 'قارن الرحلات',
          head: ['الرحلة', 'الوقت', 'السعر', 'الأطفال من 3 إلى 10', 'يشمل'],
          rows: [
            [
              'سفاري اليوم الكامل، سيلين',
              'من 2 ظهراً حتى 10 مساءً',
              '150 ريال للشخص',
              '90 ريال',
              'المواصلات من منتجع شاطئ سيلين، العشاء، خيمة عربية مع شبة نار، مشروبات غازية وماء، تزلج على الرمال، كرة طائرة، ألعاب طاولة، سباحة',
            ],
            [
              'مبيت مخيم سيلين',
              'من 2 ظهراً حتى 11 صباح اليوم التالي',
              '350 ريال للشخص، بحد أدنى شخصين',
              '150 ريال',
              'نفس الشي، مع الفطور وخيام قبة للنوم. كابينة VIP بـ100 ريال إضافية للشخص',
            ],
            ['التطعيس، إضافة لأي مخيم', 'غير محدد', '1,000 ريال للسيارة، حتى 6 أشخاص', 'غير محدد', 'جولة بسيارة دفع رباعي في الكثبان'],
            [
              'مخيم الرحلة الخاص، روضة راشد',
              'من 10 صباحاً حتى 4 فجراً',
              '1,500 ريال لليوم، حتى 30 ضيفاً',
              'غير محدد',
              'جلسات داخلية وخارجية، دورات مياه، مكان لشبة النار وتلفزيون. تأمين 1,000 ريال يُدفع عند الوصول ويُرجع',
            ],
          ],
          note: 'دون 3 سنوات مجاناً في مخيمي سيلين.',
        },
        lines: [
          {
            label: 'وش تجيب معك؟',
            text:
              'نظارة شمسية وواقي شمس، وملابس خفيفة للنهار وجاكيت للمساء لأن ليالي الصحراء باردة في الشتاء، وحذاء ما يضرك يتعبّى رمل، وملابس سباحة إذا تبي تسبح.',
          },
        ],
        links: {
          heading: 'المزيد',
          groups: [
            {
              items: [
                { label: 'تأجير الكرفانات في قطر', href: '/caravan-rental-qatar' },
                { label: 'المنتجعات والشاليهات في قطر', href: '/resorts-chalets-qatar' },
              ],
            },
            {
              label: 'الأدلة',
              items: [
                { label: 'أفضل وقت لسفاري الصحراء في قطر', href: '/blog/best-time-for-desert-safari-qatar' },
                { label: 'أفضل الأنشطة في قطر', href: '/blog/things-to-do-in-qatar' },
              ],
            },
          ],
        },
      },
    },
    // Eight questions per language. The Arabic uses the names of the Arabic
    // intro (سفاري اليوم الكامل، مخيم سيلين، واتساب، على مدار الساعة).
    faq: {
      en: [
        {
          q: 'How much does a desert safari in Qatar cost?',
          a:
            'The full-day camp at Sealine is QAR 150 per person, and the overnight camp is QAR 350 per person with a minimum of 2 guests. Children aged 3 to 10 pay QAR 90 for the full day or QAR 150 overnight, and under 3 go free. The booking calendar shows the price for your date.',
        },
        {
          q: 'Is dune bashing included?',
          a:
            'Not in the camp price. You can add a 4x4 dune bashing ride to either camp when you book: QAR 1,000 per car, for up to 6 people.',
        },
        {
          q: 'What time does it start and finish?',
          a:
            'The full-day camp runs from 2 PM to 10 PM. The overnight camp starts at 2 PM, and check-out is at 11 AM the next morning.',
        },
        {
          q: 'Is pickup from Doha included?',
          a:
            'No. You drive to Sealine Beach Resort, 45 to 60 minutes from central Doha, and the camp\'s transport takes you to the camp from there.',
        },
        {
          q: 'What\'s included?',
          a:
            'Both camps include transport from Sealine Beach Resort, dinner, a traditional Arabian tent with a bonfire, soft drinks and water, sandboarding, volleyball, board games and swimming. The overnight camp adds breakfast and dome tents for sleeping. A VIP cabin is QAR 100 more per person.',
        },
        {
          q: 'Can we bring children?',
          a:
            'Yes, and children\'s prices apply when you book online. Under 3 go free; children aged 3 to 10 pay QAR 90 for the full day or QAR 150 overnight; from 11 they pay the adult price.',
        },
        {
          q: 'Is there a private camp for our group?',
          a:
            'Yes. Al Rehlah Camp in Rawdat Rashid is a private camp for up to 30 guests at QAR 1,500 per day, from 10 AM to 4 AM, with a QAR 1,000 refundable deposit paid on arrival.',
        },
        {
          q: 'How do I book, and can I cancel?',
          a:
            'Book and pay online. Desert camp bookings are non-refundable, so check your date before you pay. For questions, WhatsApp us on +974 7749 9399; we reply within 15 minutes, 24/7.',
        },
      ],
      ar: [
        {
          q: 'كم سعر سفاري الصحراء في قطر؟',
          a:
            'سفاري اليوم الكامل في سيلين بـ150 ريال للشخص، ومبيت مخيم سيلين بـ350 ريال للشخص بحد أدنى شخصين. الأطفال من 3 إلى 10 سنوات بـ90 ريال لليوم الكامل أو 150 ريال للمبيت، ودون 3 سنوات مجاناً. وتقويم الحجز يوضح السعر لتاريخك.',
        },
        {
          q: 'هل التطعيس مشمول؟',
          a: 'لا، لكن تقدر تضيفه لأي مخيم عند الحجز: 1,000 ريال للسيارة، وتتسع حتى 6 أشخاص.',
        },
        {
          q: 'متى تبدأ الرحلة ومتى تنتهي؟',
          a:
            'سفاري اليوم الكامل من الساعة 2 ظهراً حتى 10 مساءً، والمبيت يبدأ الساعة 2 ظهراً والخروج الساعة 11 صباح اليوم التالي.',
        },
        {
          q: 'هل التوصيل من الدوحة مشمول؟',
          a:
            'لا. توصل بسيارتك إلى منتجع شاطئ سيلين، على بُعد 45 دقيقة إلى ساعة من وسط الدوحة، ومن هناك تنقلك مواصلات المخيم.',
        },
        {
          q: 'وش يشمل السعر؟',
          a:
            'المخيمان يشملان المواصلات من منتجع شاطئ سيلين، والعشاء، وخيمة عربية مع شبة نار، والمشروبات الغازية والماء، والتزلج على الرمال والكرة الطائرة وألعاب الطاولة والسباحة. والمبيت يضيف الفطور وخيام قبة للنوم، والكابينة VIP بـ100 ريال إضافية للشخص.',
        },
        {
          q: 'هل الرحلة تناسب الأطفال؟',
          a:
            'نعم، وسعر الأطفال ينحسب عند الحجز أونلاين: دون 3 سنوات مجاناً، ومن 3 إلى 10 سنوات 90 ريال لليوم الكامل أو 150 ريال للمبيت، ومن 11 سنة بسعر الكبار.',
        },
        {
          q: 'فيه مخيم خاص لمجموعتنا؟',
          a:
            'نعم. مخيم الرحلة في روضة راشد مخيم خاص حتى 30 ضيفاً بـ1,500 ريال لليوم، من الساعة 10 صباحاً حتى 4 فجراً، مع تأمين 1,000 ريال يُدفع عند الوصول ويُرجع.',
        },
        {
          q: 'كيف أحجز؟ وهل أقدر ألغي؟',
          a:
            'احجز وادفع أونلاين. حجوزات مخيمات الصحراء غير قابلة للاسترداد، فتأكد من التاريخ قبل الدفع. ولأي استفسار راسلنا على واتساب، ونرد خلال 15 دقيقة على مدار الساعة.',
        },
      ],
    },
  },
  {
    slug: 'water-activities-qatar',
    cluster: 'water',
    filter: { category: 'water-activities' },
    launched: true,
    priority: 0.8,
    related: ['yacht-rental-qatar', 'doha-boat-tour', 'desert-safari-qatar'],
    keyword: 'Water Activities Qatar',
    keywordAr: 'الأنشطة المائية في قطر',
    // Rewritten Dec 2026 as a water sports page (yachts, speedboats, houseboats
    // and dhows have their own pages and are only linked from here). Every
    // number is the listing's own, re-read from the live catalog on 30 Dec 2026.
    // The H1 is also the link label in the navbar menu, the footer and the
    // breadcrumb.
    copy: {
      en: {
        h1: 'Water Sports in Qatar',
        intro:
          'Book water sports in Doha online and see the full price before you pay. Most rides start from Box Park at Old Doha Port. A kayak is QAR 100 for an hour, a double kayak QAR 280 for two, wakeboarding QAR 550 an hour for up to 5, and flyboarding behind a supercharged jet ski QAR 1,000 an hour for up to 3, age 15 and over. Groups can book a banana boat, or a 5-hour trip to Safliyah Island with jet skiing, donut and banana rides and a BBQ, at QAR 2,500 per boat for up to 15. Prefer fishing? Four-hour boat trips are QAR 1,500 per boat, gear included.',
        metaTitle: 'Water Sports in Qatar | Kayaks from QAR 100',
        metaDescription:
          'Book water sports in Doha online: kayaks from QAR 100 an hour, wakeboard QAR 550, flyboard QAR 1,000, banana boats and a Safliyah Island jet ski trip.',
      },
      ar: {
        h1: 'الرياضات المائية في قطر',
        intro:
          'احجز رياضتك المائية في الدوحة أونلاين، والسعر كامل قدامك قبل الدفع. أغلب الأنشطة تنطلق من بوكس بارك في ميناء الدوحة القديم: الكاياك بـ100 ريال للساعة، والكاياك لشخصين بـ280 ريال، والويك بورد بـ550 ريال للساعة حتى 5 أشخاص، والفلاي بورد مع جت سكي بـ1,000 ريال للساعة حتى 3 أشخاص من عمر 15 سنة وفوق. وللمجموعات: قارب الموز، أو رحلة 5 ساعات إلى جزيرة السافلية فيها جت سكي ودونات وموزة وشواء، بـ2,500 ريال للقارب حتى 15 شخص. وإذا تحب الصيد، رحلات الصيد 4 ساعات بـ1,500 ريال للقارب مع العدة.',
        metaTitle: 'الرياضات المائية في قطر | كاياك من 100 ريال',
        metaDescription:
          'احجز الرياضات المائية في الدوحة أونلاين: كاياك من 100 ريال للساعة، ويك بورد 550 ريال، فلاي بورد 1,000 ريال، قارب الموز ورحلة جزيرة السافلية مع الجت سكي.',
      },
    },
    details: {
      en: {
        table: {
          heading: 'Compare water sports in Doha',
          head: ['Activity', 'Time', 'Price (whole booking)', 'Leaves from'],
          rows: [
            ['Kayak Ride', '1 hour', 'QAR 100, 1 person', 'Box Park'],
            ['Single Kayaking', '1 hour', 'QAR 180, 1 person', 'Box Park'],
            ['Double Kayaking', '1 hour', 'QAR 280, 2 people', 'Box Park'],
            ['Wakeboard Experience', '1 hour', 'QAR 550, up to 5', 'Box Park'],
            ['Banana Ride', '1 hour', 'QAR 600, up to 5', 'Box Park'],
            ['Banana Boat Ride', '1 hour', 'QAR 865, up to 6', 'Box Park'],
            ['Fly Board with Supercharge Jetski', '1 hour', 'QAR 1,000, up to 3, age 15+', 'Box Park'],
            ['Safliyah Island Water Sports Trip', '5 hours', 'QAR 2,500 per boat, up to 15', 'Old Doha Port'],
            ['Speedboat Fishing Trip', '4 hours', 'QAR 1,500 per boat, up to 4', 'Doha Port, Al Meena Street'],
            ['Balhambar Boat Fishing Trip', '4 hours', 'QAR 1,500 per boat, up to 7', 'Box Park'],
            ['Marlin Speed Boat Fishing Trip', '4 hours', 'QAR 1,500 per boat, up to 7', 'Box Park'],
          ],
          note:
            'Prices cover the whole booking, not each person. On the 1-hour activities you can book more hours, and the price goes up by the hour.',
        },
        lines: [
          {
            label: 'What\'s included',
            text:
              'Fishing trips: fishing equipment, lines with squid bait, life jackets, GPS, and water and soft drinks with an ice box. Safliyah Island trip: jet ski, donut rides, banana rides, and BBQ food and drinks.',
          },
          {
            label: 'Getting there',
            text:
              'Box Park is at Old Doha Port in the Mina District. The speedboat fishing trip meets at Doha Port on Al Meena Street. Each listing shows its meeting point on a map.',
          },
          {
            label: 'What to bring',
            text: 'Swimwear, a towel, sunscreen, a hat and a change of clothes.',
          },
        ],
        links: {
          heading: 'More on the water',
          intro: 'Yachts, speedboats, houseboats and dhows have their own pages:',
          groups: [
            {
              items: [
                { label: 'Yacht Rental in Qatar', href: '/yacht-rental-qatar' },
                { label: 'Boat Rental and Boat Trips in Doha', href: '/doha-boat-tour' },
                { label: 'Dhow Cruise in Doha', href: '/dhow-cruise-doha' },
              ],
            },
            {
              label: 'Guide',
              items: [
                { label: 'Best water activities in Doha', href: '/blog/best-water-activities-in-doha' },
              ],
            },
          ],
        },
      },
      ar: {
        table: {
          heading: 'قارن الأنشطة المائية في الدوحة',
          head: ['النشاط', 'المدة', 'السعر (للحجز كامل)', 'نقطة الانطلاق'],
          rows: [
            ['رحلة كاياك', 'ساعة', '100 ريال، شخص واحد', 'بوكس بارك'],
            ['كاياك فردي', 'ساعة', '180 ريال، شخص واحد', 'بوكس بارك'],
            ['كاياك لشخصين', 'ساعة', '280 ريال، شخصين', 'بوكس بارك'],
            ['ويك بورد', 'ساعة', '550 ريال، حتى 5 أشخاص', 'بوكس بارك'],
            ['ركوب الموزة', 'ساعة', '600 ريال، حتى 5 أشخاص', 'بوكس بارك'],
            ['قارب الموز', 'ساعة', '865 ريال، حتى 6 أشخاص', 'بوكس بارك'],
            ['فلاي بورد مع جت سكي', 'ساعة', '1,000 ريال، حتى 3 أشخاص، من 15 سنة', 'بوكس بارك'],
            ['رحلة جزيرة السافلية للرياضات المائية', '5 ساعات', '2,500 ريال للقارب، حتى 15 شخص', 'ميناء الدوحة القديم'],
            ['رحلة صيد بالقارب السريع', '4 ساعات', '1,500 ريال للقارب، حتى 4 أشخاص', 'ميناء الدوحة، شارع الميناء'],
            ['رحلة صيد بقارب بالهامبار', '4 ساعات', '1,500 ريال للقارب، حتى 7 أشخاص', 'بوكس بارك'],
            ['رحلة صيد بقارب مارلين', '4 ساعات', '1,500 ريال للقارب، حتى 7 أشخاص', 'بوكس بارك'],
          ],
          note:
            'السعر للحجز كامل، مو لكل شخص. وفي الأنشطة اللي مدتها ساعة تقدر تحجز ساعات أكثر ويزيد السعر حسب الساعات.',
        },
        lines: [
          {
            label: 'وش يشمل؟',
            text:
              'رحلات الصيد: عدة الصيد، خيوط مع طعم حبار، سترات نجاة، جهاز GPS، ومياه ومشروبات غازية مع صندوق ثلج. رحلة جزيرة السافلية: جت سكي، دونات، موزة، وأكل شواء ومشروبات.',
          },
          {
            label: 'كيف توصل؟',
            text:
              'بوكس بارك في ميناء الدوحة القديم (حي الميناء). رحلة الصيد بالقارب السريع تنطلق من ميناء الدوحة في شارع الميناء. كل نشاط يوضح نقطة الالتقاء على الخريطة.',
          },
          {
            label: 'وش تجيب معك؟',
            text: 'ملابس سباحة، فوطة، واقي شمس، قبعة، وملابس للتبديل.',
          },
        ],
        links: {
          heading: 'أنشطة بحرية ثانية',
          intro: 'اليخوت والقوارب السريعة والبيوت العائمة والسنبوك لها صفحاتها:',
          groups: [
            {
              items: [
                { label: 'تأجير اليخوت في قطر', href: '/yacht-rental-qatar' },
                { label: 'تأجير القوارب والرحلات البحرية في الدوحة', href: '/doha-boat-tour' },
                { label: 'رحلات السنبوك في الدوحة', href: '/dhow-cruise-doha' },
              ],
            },
            {
              label: 'الدليل',
              items: [
                { label: 'أفضل الأنشطة المائية في الدوحة', href: '/blog/best-water-activities-in-doha' },
              ],
            },
          ],
        },
      },
    },
    // The Arabic answer about age leaves out the phone number on purpose: a
    // number displays reversed inside Arabic text, and the page has a WhatsApp
    // button.
    faq: {
      en: [
        {
          q: 'How much do water sports cost in Doha?',
          a:
            'From QAR 100 for an hour in a kayak. Wakeboarding is QAR 550 an hour for up to 5, banana rides QAR 600 for up to 5 or QAR 865 for up to 6, and flyboarding QAR 1,000 an hour for up to 3. The 5-hour Safliyah Island trip is QAR 2,500 per boat for up to 15.',
        },
        {
          q: 'Can I rent a jet ski in Doha?',
          a:
            'Not on its own yet. Jet skiing is part of the Safliyah Island trip (QAR 2,500 per boat, 5 hours, up to 15), and the flyboard is powered by a supercharged jet ski (QAR 1,000 for 1 hour, up to 3).',
        },
        {
          q: 'Where do water sports start?',
          a:
            'Most start from Box Park at Old Doha Port. The Safliyah Island trip leaves from Old Doha Port, and the speedboat fishing trip from Doha Port on Al Meena Street.',
        },
        {
          q: 'Is there an age limit?',
          a:
            'Flyboarding is for ages 15 and over. The other listings don\'t state an age limit; for young children, message us on WhatsApp at +974 7749 9399 before booking.',
        },
        {
          q: 'How long does each activity last?',
          a:
            'Kayaks, wakeboarding, banana rides and flyboarding are booked by the hour, from 1 hour. Fishing trips last 4 hours and the Safliyah Island trip 5 hours.',
        },
        {
          q: 'What\'s included on a fishing trip?',
          a:
            'Fishing equipment, lines with squid bait, life jackets, GPS, and water and soft drinks with an ice box. Trips are QAR 1,500 per boat for 4 hours, for up to 4 or 7 people depending on the boat.',
        },
        {
          q: 'Can I cancel a water sports booking?',
          a: 'No. These bookings are non-refundable, so check the date and time before you pay.',
        },
      ],
      ar: [
        {
          q: 'كم أسعار الرياضات المائية في الدوحة؟',
          a:
            'تبدأ من 100 ريال لساعة كاياك. الويك بورد 550 ريال للساعة حتى 5 أشخاص، وركوب الموزة 600 ريال حتى 5 أشخاص أو 865 ريال حتى 6، والفلاي بورد 1,000 ريال للساعة حتى 3 أشخاص. ورحلة جزيرة السافلية 5 ساعات بـ2,500 ريال للقارب حتى 15 شخص.',
        },
        {
          q: 'أقدر أستأجر جت سكي في الدوحة؟',
          a:
            'مو لحاله حالياً. الجت سكي ضمن رحلة جزيرة السافلية (2,500 ريال للقارب، 5 ساعات، حتى 15 شخص)، والفلاي بورد يشتغل بجت سكي سوبرتشارج (1,000 ريال للساعة، حتى 3 أشخاص).',
        },
        {
          q: 'من وين تنطلق الأنشطة؟',
          a:
            'أغلبها من بوكس بارك في ميناء الدوحة القديم. رحلة جزيرة السافلية تنطلق من ميناء الدوحة القديم، ورحلة الصيد بالقارب السريع من ميناء الدوحة في شارع الميناء.',
        },
        {
          q: 'فيه حد أدنى للعمر؟',
          a:
            'الفلاي بورد من عمر 15 سنة وفوق. باقي الأنشطة ما تحدد عمر معيّن، وإذا معك أطفال صغار راسلنا على الواتساب قبل الحجز.',
        },
        {
          q: 'كم مدة كل نشاط؟',
          a:
            'الكاياك والويك بورد والموزة والفلاي بورد بالساعة، من ساعة وحدة. رحلات الصيد 4 ساعات، ورحلة جزيرة السافلية 5 ساعات.',
        },
        {
          q: 'وش تشمل رحلة الصيد؟',
          a:
            'عدة الصيد، خيوط مع طعم حبار، سترات نجاة، جهاز GPS، ومياه ومشروبات غازية مع صندوق ثلج. السعر 1,500 ريال للقارب لمدة 4 ساعات، حتى 4 أو 7 أشخاص حسب القارب.',
        },
        {
          q: 'أقدر ألغي الحجز؟',
          a: 'لا، حجوزات الأنشطة المائية غير قابلة للاسترداد، فتأكد من التاريخ والوقت قبل الدفع.',
        },
      ],
    },
  },
  {
    slug: 'resorts-chalets-qatar',
    cluster: 'stays',
    filter: { category: 'resorts-more-' },
    launched: true,
    priority: 0.8,
    related: ['caravan-rental-qatar', 'desert-safari-qatar'],
    keyword: 'Resorts & Chalets Qatar',
    keywordAr: 'منتجعات وشاليهات قطر',
    copy: {
      en: {
        h1: 'Resorts, Chalets & Caravans in Qatar',
        intro:
          'Day-use resorts, private chalets, beach villas and luxury caravans across Qatar — from Doha to Al Shahaniya and the north coast. Book your day-out or overnight stay with trusted hosts and see real prices on AL Jadwal.',
        metaTitle: 'Resorts & Chalets for Rent in Qatar | Book Now',
        metaDescription:
          'Explore resorts rental Qatar options for family getaways, private stays and relaxing escapes. Browse resorts and chalets and book with AL Jadwal.',
      },
      ar: {
        h1: 'منتجعات وشاليهات وكرفانات في قطر',
        intro:
          'منتجعات لليوم الواحد وشاليهات خاصة وفلل شاطئية وكرفانات فاخرة في قطر — من الدوحة إلى الشحانية وشمال البلاد. احجز يومك أو إقامتك مع مضيفين موثوقين عبر AL Jadwal.',
        metaTitle: 'منتجعات وشاليهات وكرفانات في قطر',
        metaDescription:
          'احجز المنتجعات والشاليهات والفلل والكرفانات في قطر لقضاء اليوم أو المبيت. قارن المواقع والأسعار والتقييمات عبر AL Jadwal.',
      },
    },
  },
  {
    slug: 'yacht-rental-qatar',
    cluster: 'water',
    filter: { search: 'yacht' },
    launched: true,
    priority: 0.7,
    related: ['doha-boat-tour', 'water-activities-qatar'],
    keyword: 'Yacht Rental Qatar',
    keywordAr: 'تأجير يخت في قطر',
    copy: {
      en: {
        h1: 'Yacht Rental in Qatar',
        intro:
          'Charter a private yacht in Doha and The Pearl — sunset cruises, celebrations and day trips on the Arabian Gulf. Compare yachts by capacity and price from trusted Qatar operators and book securely on AL Jadwal.',
        metaTitle: 'Yacht Rental Qatar | Hire Premium Charters Today',
        metaDescription:
          'Hire a luxury yacht in Qatar with AL Jadwal. Sunset cruises, corporate events and weekend escapes on the Gulf. Instant confirmation — book today!',
      },
      ar: {
        h1: 'تأجير يخت في قطر',
        intro:
          'استأجر يختاً خاصاً في الدوحة واللؤلؤة — رحلات الغروب والمناسبات ورحلات اليوم في الخليج العربي. قارن اليخوت حسب السعة والسعر من مشغّلين موثوقين واحجز بأمان عبر AL Jadwal.',
        metaTitle: 'تأجير يخت في قطر — رحلات يخت خاصة في الدوحة واللؤلؤة',
        metaDescription:
          'استأجر يختاً خاصاً في قطر — رحلات غروب ورحلات يومية في الدوحة واللؤلؤة. قارن اليخوت والسعة والأسعار والتقييمات عبر AL Jadwal.',
      },
    },
  },
  {
    slug: 'caravan-rental-qatar',
    cluster: 'stays',
    filter: { search: 'caravan' },
    launched: true,
    priority: 0.7,
    related: ['resorts-chalets-qatar', 'desert-safari-qatar'],
    keyword: 'Caravan Rental Qatar',
    keywordAr: 'تأجير كرفان في قطر',
    copy: {
      en: {
        h1: 'Caravan Rental in Qatar',
        intro:
          'VIP and family caravans for desert getaways and weekend escapes across Qatar — fully equipped, air-conditioned and ready to book. Compare caravans by location, capacity and price on AL Jadwal.',
        metaTitle: 'Caravan Rental Qatar | Desert Glamping Getaways',
        metaDescription:
          'Rent a cozy caravan in Qatar and explore the desert in style. Perfect for families and couples seeking a unique glamping adventure. Affordable rates!',
      },
      ar: {
        h1: 'تأجير كرفان في قطر',
        intro:
          'كرفانات VIP وعائلية للعطلات الصحراوية ونهايات الأسبوع في قطر — مجهّزة بالكامل ومكيّفة وجاهزة للحجز. قارن الكرفانات حسب الموقع والسعة والسعر عبر AL Jadwal.',
        metaTitle: 'تأجير كرفان في قطر — كرفانات صحراوية VIP وعائلية',
        metaDescription:
          'استأجر كرفاناً في قطر — كرفانات صحراوية VIP وعائلية مجهّزة بالكامل ومكيّفة. قارن المواقع والأسعار والتقييمات عبر AL Jadwal.',
      },
    },
  },
  {
    slug: 'doha-boat-tour',
    cluster: 'water',
    filter: { search: 'boat' },
    launched: true,
    priority: 0.7,
    related: ['yacht-rental-qatar', 'water-activities-qatar', 'dhow-cruise-doha'],
    keyword: 'Doha Boat Tour',
    keywordAr: 'جولة قارب في الدوحة',
    // Rewritten Dec 2026 as a boat rental page. Every number is the listing's
    // own, re-read from the live catalog on 30 Dec 2026, and every boat in the
    // table is one of the 13 listings the `search: 'boat'` filter returns today.
    // The H1 is also the link label in the navbar menu, the footer and the
    // breadcrumb. In Arabic the dhow is called السنبوك, as on /dhow-cruise-doha.
    copy: {
      en: {
        h1: 'Boat Rental and Boat Trips in Doha',
        intro:
          'Rent a whole boat in Doha by the hour or for half a day. Speedboats from Box Park at Old Doha Port start at QAR 350 per boat for 1 hour with up to 4 guests, and take up to 8 guests for QAR 600. Fishing trips run 4 hours at QAR 1,500 per boat, with the gear included. For bigger groups, a traditional dhow takes up to 35 guests for QAR 2,000 for 4 hours, and houseboats at Katara and The Pearl take up to 25 from QAR 3,000 for 4 hours. Every price is for the whole boat, not per person. Compare them below and book online.',
        metaTitle: 'Boat Rental Qatar | Speedboats from QAR 350',
        metaDescription:
          'Rent a private boat in Doha: speedboats from QAR 350 for 1 hour, 4-hour fishing trips, a dhow for 35 and houseboats for 25. Every price is per boat.',
      },
      ar: {
        h1: 'تأجير القوارب والرحلات البحرية في الدوحة',
        intro:
          'استأجر قارباً كاملاً لك ولجماعتك في الدوحة، بالساعة أو لنص يوم. الطرادات (القوارب السريعة) تنطلق من بوكس بارك في ميناء الدوحة القديم، وتبدأ من 350 ريال للقارب لمدة ساعة وحتى 4 أشخاص، وتتسع حتى 8 أشخاص بـ600 ريال. رحلات الصيد مدتها 4 ساعات بـ1,500 ريال للقارب مع عدة الصيد. وللمجموعات الكبيرة، سنبوك تقليدي يتسع حتى 35 شخصاً بـ2,000 ريال لـ4 ساعات، وبيوت عائمة في كتارا واللؤلؤة تتسع حتى 25 شخصاً من 3,000 ريال لـ4 ساعات. كل الأسعار للقارب كامل وليست للشخص. قارن الخيارات تحت واحجز أونلاين.',
        metaTitle: 'تأجير قوارب في قطر | قوارب سريعة من 350 ريال',
        metaDescription:
          'استأجر قارباً خاصاً في الدوحة: طرادات من 350 ريال لساعة، رحلات صيد 4 ساعات، سنبوك حتى 35 شخصاً وبيوت عائمة حتى 25. السعر للقارب كامل.',
      },
    },
    // Boat column: English uses the leading words of each listing's title;
    // Arabic uses the listing's Arabic title as it is in the catalog (without
    // the part after the dash and the closing "في قطر" / "في الدوحة").
    details: {
      en: {
        table: {
          heading: 'Compare the boats',
          head: ['Boat', 'Time', 'Guests', 'Price', 'Leaves from'],
          rows: [
            ['Speed Boat for Up to 4', '1 hour', 'up to 4', 'QAR 350 per boat', 'Box Park, Old Doha Port'],
            ['Speed Boat for Up to 5', '1 hour', 'up to 5', 'QAR 450 per boat', 'Box Park, Old Doha Port'],
            ['C Princess Speedboat', '1 hour', 'up to 5', 'QAR 500 per boat', 'Box Park, Old Doha Port'],
            ['Speed Boat Rental', '1 hour', 'up to 7', 'QAR 550 per boat', 'Box Park, Old Doha Port'],
            ['Speed Boat for Up to 8', '1 hour', 'up to 8', 'QAR 600 per boat', 'Box Park, Old Doha Port'],
            ['Banana Boat Ride', '1 hour', 'up to 6', 'QAR 865 per ride', 'Box Park, Old Doha Port'],
            ['Jetboat', '1 hour', 'up to 6', 'QAR 1,000 per boat', 'The Chedi Katara Hotel, Katara'],
            ['Speedboat Fishing Trip', '4 hours', 'up to 4', 'QAR 1,500 per boat', 'Doha Port, Al Meena Street'],
            ['Balhambar Boat Fishing Trip', '4 hours', 'up to 7', 'QAR 1,500 per boat', 'Box Park, Old Doha Port'],
            ['Marlin Speed Boat Fishing Trip', '4 hours', 'up to 7', 'QAR 1,500 per boat', 'Box Park, Old Doha Port'],
            ['Private Dhow Cruise', '4 hours', 'up to 35', 'QAR 2,000 per dhow', 'Old Doha Port'],
            [
              'Royal Home Houseboat',
              '4 hours',
              'up to 25',
              'QAR 3,000 per boat, plus a QAR 1,000 refundable deposit',
              'The Chedi Katara Hotel, Katara',
            ],
            ['Houseboat Rental', '4 hours', 'up to 25', 'QAR 3,600 per boat, plus a QAR 1,000 refundable deposit', 'The Pearl'],
          ],
          note: 'Every booking on this page is non-refundable.',
        },
        lines: [
          {
            label: 'What\'s included',
            text:
              'Fishing trips: fishing equipment, lines with squid bait, life jackets, a GPS, water and soft drinks, and an ice box. Speedboats for 4, 5 and 8: a sound system, with a wakeboard or donut ride at QAR 300 each per booking. Houseboat at The Pearl: 2 living rooms, 3 outdoor seating areas, 3 bathrooms, a kitchen, a BBQ grill, Wi-Fi, TV and air conditioning. Royal Home Houseboat: 2 master bedrooms, a big hall, Wi-Fi, a coffee machine and a sound system. Dhow: BBQ at QAR 100 per person.',
          },
          {
            label: 'Getting there',
            text:
              'Most boats leave from Box Park at Old Doha Port, and the speedboat fishing trip from Doha Port on Al Meena Street. The jetboat and the Royal Home Houseboat leave from The Chedi Katara Hotel in Katara, and the Houseboat Rental from The Pearl. Each listing shows its meeting point on a map.',
          },
          {
            label: 'What to bring',
            text:
              'Sunglasses, sunscreen and a hat for day trips, and a light jacket after sunset in winter.',
          },
        ],
        links: {
          heading: 'More',
          groups: [
            {
              items: [
                { label: 'Yacht Rental in Qatar', href: '/yacht-rental-qatar' },
                { label: 'Dhow Cruise in Doha', href: '/dhow-cruise-doha' },
                { label: 'Water Sports in Qatar', href: '/water-activities-qatar' },
              ],
            },
            {
              label: 'Guide',
              items: [
                { label: 'Best water activities in Doha', href: '/blog/best-water-activities-in-doha' },
              ],
            },
          ],
        },
      },
      ar: {
        table: {
          heading: 'قارن القوارب',
          head: ['القارب', 'المدة', 'العدد', 'السعر', 'نقطة الانطلاق'],
          rows: [
            ['رحلة بحرية خاصة على متن قارب سريع يتسع لأربعة أشخاص', 'ساعة', 'حتى 4', '350 ريال للقارب', 'بوكس بارك، ميناء الدوحة القديم'],
            ['رحلة بحرية خاصة على متن قارب سريع يتسع لخمسة أشخاص', 'ساعة', 'حتى 5', '450 ريال للقارب', 'بوكس بارك، ميناء الدوحة القديم'],
            ['قارب الأميرة السريع', 'ساعة', 'حتى 5', '500 ريال للقارب', 'بوكس بارك، ميناء الدوحة القديم'],
            ['تأجير قوارب سريعة', 'ساعة', 'حتى 7', '550 ريال للقارب', 'بوكس بارك، ميناء الدوحة القديم'],
            ['رحلة بحرية خاصة على متن قارب سريع يتسع لثمانية أشخاص', 'ساعة', 'حتى 8', '600 ريال للقارب', 'بوكس بارك، ميناء الدوحة القديم'],
            ['رحلة قارب الموز', 'ساعة', 'حتى 6', '865 ريال للرحلة', 'بوكس بارك، ميناء الدوحة القديم'],
            ['قارب نفاث', 'ساعة', 'حتى 6', '1,000 ريال للقارب', 'فندق ذا شيدي كتارا، كتارا'],
            ['رحلة صيد بالقارب السريع', '4 ساعات', 'حتى 4', '1,500 ريال للقارب', 'ميناء الدوحة، شارع الميناء'],
            ['رحلة صيد بقارب بالهامبار', '4 ساعات', 'حتى 7', '1,500 ريال للقارب', 'بوكس بارك، ميناء الدوحة القديم'],
            ['رحلة صيد بقارب مارلين السريع', '4 ساعات', 'حتى 7', '1,500 ريال للقارب', 'بوكس بارك، ميناء الدوحة القديم'],
            ['تأجير سنبوك ورحلات بحرية', '4 ساعات', 'حتى 35', '2,000 ريال للسنبوك', 'ميناء الدوحة القديم'],
            ['استئجار منزل عائم فاخر', '4 ساعات', 'حتى 25', '3,000 ريال للقارب، وتأمين 1,000 ريال يُرجع', 'فندق ذا شيدي كتارا، كتارا'],
            ['استئجار بيوت عائمة', '4 ساعات', 'حتى 25', '3,600 ريال للقارب، وتأمين 1,000 ريال يُرجع', 'اللؤلؤة'],
          ],
          note: 'كل الحجوزات في هذه الصفحة غير قابلة للاسترداد.',
        },
        lines: [
          {
            label: 'وش يشمل؟',
            text:
              'رحلات الصيد: عدة الصيد، خيوط مع طُعم حبار، سترات نجاة، جهاز GPS، ماء ومشروبات غازية، وصندوق ثلج. الطرادات اللي تتسع لـ4 و5 و8 أشخاص: نظام صوت، وويك بورد أو دونات بـ300 ريال لكل واحد في الحجز. البيت العائم في اللؤلؤة: صالتان، 3 جلسات خارجية، 3 حمامات، مطبخ، شواية، واي فاي، تلفزيون وتكييف. بيت Royal Home العائم: غرفتا نوم رئيسيتان، صالة كبيرة، واي فاي، ماكينة قهوة ونظام صوت. السنبوك: شواء بـ100 ريال للشخص.',
          },
          {
            label: 'كيف توصل؟',
            text:
              'أغلب القوارب تنطلق من بوكس بارك في ميناء الدوحة القديم، ورحلة الصيد بالقارب السريع من ميناء الدوحة في شارع الميناء. القارب النفاث وبيت Royal Home العائم ينطلقان من فندق ذا شيدي كتارا في كتارا، والبيت العائم الثاني من اللؤلؤة. كل قارب يوضح نقطة الالتقاء على الخريطة.',
          },
          {
            label: 'وش تجيب معك؟',
            text: 'نظارة شمس وواقي شمس وقبعة للرحلات النهارية، وجاكيت خفيف بعد المغرب في الشتاء.',
          },
        ],
        links: {
          heading: 'المزيد',
          groups: [
            {
              items: [
                { label: 'تأجير اليخوت في قطر', href: '/yacht-rental-qatar' },
                { label: 'رحلات السنبوك في الدوحة', href: '/dhow-cruise-doha' },
                { label: 'الرياضات المائية في قطر', href: '/water-activities-qatar' },
              ],
            },
          ],
        },
      },
    },
    faq: {
      en: [
        {
          q: 'How much does it cost to rent a boat in Doha?',
          a:
            'Speedboats start at QAR 350 per boat for 1 hour for up to 4 guests, QAR 450 for up to 5 and QAR 600 for up to 8. Fishing trips are QAR 1,500 per boat for 4 hours. The private dhow is QAR 2,000 for 4 hours, and the houseboats are QAR 3,000 or QAR 3,600 for 4 hours.',
        },
        {
          q: 'Is the price per person or per boat?',
          a:
            'Per boat. Every boat on this page is private, so the price covers the whole boat for the time shown, up to its guest limit.',
        },
        {
          q: 'Where do the boats leave from?',
          a:
            'Most leave from Box Park at Old Doha Port, and the speedboat fishing trip from Doha Port on Al Meena Street. The jetboat and the Royal Home Houseboat leave from The Chedi Katara Hotel in Katara, and the Houseboat Rental from The Pearl.',
        },
        {
          q: 'How many people can go on one boat?',
          a:
            'Speedboats take 4 to 8 guests, fishing boats 4 or 7, the banana boat and the jetboat 6, the houseboats 25 and the dhow 35.',
        },
        {
          q: 'What is included on a fishing trip?',
          a:
            'Fishing equipment, lines with squid bait, life jackets, a GPS, water and soft drinks, and an ice box. Each trip is 4 hours, for up to 4 or 7 guests depending on the boat.',
        },
        {
          q: 'Can I add a wakeboard, donut ride or food?',
          a:
            'On the speedboats for 4, 5 and 8 guests, a wakeboard or donut ride is QAR 300 each per booking. On the dhow, a BBQ is QAR 100 per person. The Houseboat at The Pearl has its own kitchen and BBQ grill.',
        },
        {
          q: 'Is there a deposit?',
          a:
            'Both houseboats take a refundable QAR 1,000 security deposit on arrival, returned after the trip if there is no damage. The other boats list no deposit.',
        },
        {
          q: 'Can I cancel a boat booking?',
          a: 'No. Boat bookings are non-refundable, so check the date and time before you pay.',
        },
      ],
      ar: [
        {
          q: 'كم سعر تأجير قارب في الدوحة؟',
          a:
            'الطرادات تبدأ من 350 ريال للقارب لمدة ساعة وحتى 4 أشخاص، و450 ريال حتى 5 أشخاص، و600 ريال حتى 8. رحلات الصيد بـ1,500 ريال للقارب لـ4 ساعات. السنبوك الخاص بـ2,000 ريال لـ4 ساعات، والبيوت العائمة بـ3,000 أو 3,600 ريال لـ4 ساعات.',
        },
        {
          q: 'السعر للشخص ولا للقارب؟',
          a:
            'للقارب كامل. كل القوارب في هذه الصفحة خاصة، والسعر يشمل القارب كله للمدة المذكورة وحتى العدد المسموح.',
        },
        {
          q: 'من وين تنطلق القوارب؟',
          a:
            'أغلبها من بوكس بارك في ميناء الدوحة القديم، ورحلة الصيد بالقارب السريع من ميناء الدوحة في شارع الميناء. القارب النفاث وبيت Royal Home العائم من فندق ذا شيدي كتارا في كتارا، والبيت العائم الثاني من اللؤلؤة.',
        },
        {
          q: 'كم شخص يقدر يركب؟',
          a:
            'الطرادات من 4 إلى 8 أشخاص، قوارب الصيد 4 أو 7، قارب الموز والقارب النفاث 6، البيوت العائمة 25، والسنبوك 35.',
        },
        {
          q: 'وش تشمل رحلة الصيد؟',
          a:
            'عدة الصيد، خيوط مع طُعم حبار، سترات نجاة، جهاز GPS، ماء ومشروبات غازية، وصندوق ثلج. مدة الرحلة 4 ساعات، وحتى 4 أو 7 أشخاص حسب القارب.',
        },
        {
          q: 'أقدر أضيف ويك بورد أو دونات أو أكل؟',
          a:
            'في الطرادات اللي تتسع لـ4 و5 و8 أشخاص، الويك بورد أو الدونات بـ300 ريال لكل واحد في الحجز. في السنبوك، الشواء بـ100 ريال للشخص. والبيت العائم في اللؤلؤة فيه مطبخ وشواية.',
        },
        {
          q: 'فيه تأمين؟',
          a:
            'البيتان العائمان يطلبان تأميناً بـ1,000 ريال عند الوصول، يُرجع بعد الرحلة إذا ما فيه أضرار. باقي القوارب ما عليها تأمين.',
        },
        {
          q: 'أقدر ألغي الحجز؟',
          a: 'لا، حجوزات القوارب غير قابلة للاسترداد، فتأكد من التاريخ والوقت قبل الدفع.',
        },
      ],
    },
  },
  {
    slug: 'dhow-cruise-doha',
    cluster: 'water',
    // Launched Dec 2026: "dhow cruise doha" gets about 590 searches a month.
    // The H1 is also the link label in the navbar menu and the footer.
    // In Arabic the boat is called السنبوك (as the listing itself does), in the
    // label and in every sentence; the English says dhow.
    // Every number is the private dhow listing's
    // (/activity/traditional-dhow-renting), checked against the live catalog on
    // 9 Dec 2026: QAR 2,000 per dhow for 4 hours, up to 35 guests per dhow, BBQ
    // QAR 100 per person, Old Doha Port, non-refundable. The district is not
    // named: the catalog has it only inside the private dhow's address.
    // Seasonal listings (the Katara fireworks cruise, 14 to 17 Dec) show in the
    // grid while they are live. The copy does not quote them, so the page still
    // reads right when only the private dhow is listed.
    filter: { search: 'dhow' },
    launched: true,
    priority: 0.6,
    related: ['doha-boat-tour'],
    keyword: 'Dhow Cruise Doha',
    keywordAr: 'رحلة سنبوك في الدوحة',
    copy: {
      en: {
        h1: 'Dhow Cruise in Doha',
        intro:
          'Rent a whole traditional dhow from Old Doha Port for 4 hours: QAR 2,000 for up to 35 guests, with an optional BBQ at QAR 100 per person. It suits family gatherings, company outings and celebrations. Book online on AL Jadwal.',
        metaTitle: 'Dhow Cruise Doha | Private Dhow from QAR 2,000',
        metaDescription:
          'Book a private dhow cruise in Doha: a traditional dhow from Old Doha Port for 4 hours, up to 35 guests, QAR 2,000 per boat. Add a BBQ for QAR 100 a person.',
      },
      ar: {
        h1: 'رحلات السنبوك في الدوحة',
        intro:
          'استأجر سنبوكاً تقليدياً كاملاً من ميناء الدوحة القديم لمدة 4 ساعات: 2,000 ريال لما يصل إلى 35 ضيفاً، مع إمكانية إضافة شواء بـ100 ريال للشخص. مناسب للجمعات العائلية وطلعات الشركات والمناسبات. احجز أونلاين عبر AL Jadwal.',
        metaTitle: 'رحلة سنبوك في الدوحة — سنبوك خاص من 2,000 ريال',
        metaDescription:
          'احجز رحلة سنبوك خاصة في الدوحة: سنبوك تقليدي من ميناء الدوحة القديم لمدة 4 ساعات، حتى 35 ضيفاً، بـ2,000 ريال للسنبوك، مع إمكانية إضافة شواء بـ100 ريال للشخص.',
      },
    },
    // The answers name the private dhow where a fact is its own (whole boat,
    // BBQ), so they stay true while a shared seasonal cruise is also listed.
    faq: {
      en: [
        {
          q: 'How much is a dhow cruise in Doha?',
          a: 'QAR 2,000 for a private dhow for 4 hours, for up to 35 guests.',
        },
        {
          q: 'Is the dhow private?',
          a: 'Yes. The private dhow is rented as a whole boat, so only your group is on board.',
        },
        {
          q: 'Where does it leave from?',
          a: 'Old Doha Port.',
        },
        {
          q: 'Can we add food?',
          a: 'Yes. On the private dhow, a BBQ can be added for QAR 100 per person when you book.',
        },
        {
          q: 'Can I cancel?',
          a: 'Dhow bookings are non-refundable once paid, so check your date before you book. For anything else, message us on WhatsApp.',
        },
      ],
      ar: [
        {
          q: 'كم تكلفة رحلة السنبوك في الدوحة؟',
          a: '2,000 ريال لسنبوك خاص لمدة 4 ساعات، حتى 35 ضيفاً.',
        },
        {
          q: 'هل السنبوك خاص؟',
          a: 'نعم. السنبوك الخاص تستأجره كاملاً، فلا يكون على متنه إلا مجموعتك.',
        },
        {
          q: 'من أين تنطلق الرحلة؟',
          a: 'من ميناء الدوحة القديم.',
        },
        {
          q: 'هل يمكن إضافة أكل؟',
          a: 'نعم. في السنبوك الخاص يمكن إضافة شواء بـ100 ريال للشخص عند الحجز.',
        },
        {
          q: 'هل يمكن إلغاء الحجز؟',
          a: 'حجوزات السنبوك غير قابلة للاسترداد بعد الدفع، فتأكد من التاريخ قبل الحجز. ولأي استفسار آخر راسلنا على واتساب.',
        },
      ],
    },
  },

  // ───────────── DORMANT (built but noindex + not in sitemap) — flip `launched` when inventory grows ─────────────
  { slug: 'yacht-cruise-doha', cluster: 'water', filter: { search: 'yacht' }, launched: false, priority: 0.6, related: ['yacht-rental-qatar'], keyword: 'Yacht Cruise Doha', keywordAr: 'رحلة يخت في الدوحة' },
  { slug: 'private-yacht-doha', cluster: 'water', filter: { search: 'yacht' }, launched: false, priority: 0.6, related: ['yacht-rental-qatar'], keyword: 'Private Yacht Doha', keywordAr: 'يخت خاص في الدوحة' },
  { slug: 'the-pearl-boat-tour', cluster: 'water', filter: { search: 'boat' }, launched: false, priority: 0.6, related: ['doha-boat-tour'], keyword: 'The Pearl Boat Tour', keywordAr: 'جولة قارب في اللؤلؤة' },
  { slug: 'jet-ski-qatar', cluster: 'water', filter: { search: 'jet' }, launched: false, priority: 0.6, related: ['water-activities-qatar'], keyword: 'Jet Ski Qatar', keywordAr: 'جت سكي في قطر' },
  { slug: 'watersports-doha', cluster: 'water', filter: { search: 'water sport' }, launched: false, priority: 0.6, related: ['water-activities-qatar'], keyword: 'Watersports Doha', keywordAr: 'الرياضات المائية في الدوحة' },
  { slug: 'fishing-trip-qatar', cluster: 'fishing', filter: { search: 'fishing' }, launched: false, priority: 0.6, related: ['water-activities-qatar'], keyword: 'Fishing Trip Qatar', keywordAr: 'رحلة صيد في قطر' },
  { slug: 'deep-sea-fishing-doha', cluster: 'fishing', filter: { search: 'fishing' }, launched: false, priority: 0.6, related: ['water-activities-qatar'], keyword: 'Deep Sea Fishing Doha', keywordAr: 'صيد أعماق البحر في الدوحة' },
  { slug: 'sealine-desert-camping', cluster: 'desert', filter: { search: 'camp' }, launched: false, priority: 0.6, related: ['desert-safari-qatar'], keyword: 'Sealine Desert Camping', keywordAr: 'تخييم سيلين الصحراوي' },
  { slug: 'overnight-desert-safari-doha', cluster: 'desert', filter: { search: 'overnight' }, launched: false, priority: 0.6, related: ['desert-safari-qatar'], keyword: 'Overnight Desert Safari Doha', keywordAr: 'سفاري صحراء ليلي في الدوحة' },
  { slug: 'overnight-sealine-safari-fireworks', cluster: 'desert', filter: { search: 'overnight' }, launched: false, priority: 0.5, related: ['desert-safari-qatar'], keyword: 'Overnight Sealine Safari with Fireworks', keywordAr: 'سفاري سيلين ليلي مع الألعاب النارية' },
  { slug: 'desert-safari-qatar-price', cluster: 'desert', filter: { category: 'leisure-fun' }, launched: false, priority: 0.5, related: ['desert-safari-qatar'], keyword: 'Desert Safari Qatar Price', keywordAr: 'سعر سفاري الصحراء في قطر' },
  { slug: 'holiday-apartments-qatar', cluster: 'stays', filter: { search: 'apartment' }, launched: false, priority: 0.6, related: ['resorts-chalets-qatar'], keyword: 'Holiday Apartments Qatar', keywordAr: 'شقق عطلات في قطر' },
  { slug: 'short-stay-apartments-the-pearl', cluster: 'stays', filter: { search: 'apartment' }, launched: false, priority: 0.5, related: ['resorts-chalets-qatar'], keyword: 'Short Stay Apartments The Pearl', keywordAr: 'شقق إقامة قصيرة في اللؤلؤة' },
  { slug: 'water-city-tour-doha-corniche', cluster: 'tours', filter: { search: 'city tour' }, launched: false, priority: 0.5, related: ['desert-safari-qatar', 'doha-boat-tour'], keyword: 'Doha Corniche City Tour', keywordAr: 'جولة كورنيش الدوحة' },
  // Seasonal — keep dormant until the season; flip on ~6 weeks before.
  { slug: 'iftar-sealine-desert-camp', cluster: 'seasonal', filter: { search: 'camp' }, launched: false, priority: 0.5, related: ['desert-safari-qatar'], keyword: 'Iftar at Sealine Desert Camp', keywordAr: 'إفطار في مخيم سيلين الصحراوي' },
  { slug: 'nye-dhow-cruise-doha', cluster: 'seasonal', filter: { search: 'dhow' }, launched: false, priority: 0.5, related: ['doha-boat-tour'], keyword: 'New Year Dhow Cruise Doha', keywordAr: 'رحلة داو رأس السنة في الدوحة' },
];

const BY_SLUG: Record<string, SeoLanding> = Object.fromEntries(SEO_LANDINGS.map((l) => [l.slug, l]));

export function getLanding(slug: string): SeoLanding | undefined {
  return BY_SLUG[slug];
}

export function allLandingSlugs(): string[] {
  return SEO_LANDINGS.map((l) => l.slug);
}

export function launchedLandings(): SeoLanding[] {
  return SEO_LANDINGS.filter((l) => l.launched);
}

/** Templated fallback copy for dormant pages (noindex, so near-duplicate copy is harmless). */
function templatedCopy(l: SeoLanding, lang: LandingLang): LandingCopy {
  const kw = lang === 'ar' ? l.keywordAr : l.keyword;
  return lang === 'ar'
    ? {
        h1: kw,
        intro: `استكشف ${kw} في قطر واحجز من مشغّلين موثوقين عبر AL Jadwal.`,
        metaTitle: kw,
        metaDescription: `احجز ${kw} في قطر مع AL Jadwal. قارن الخيارات والأسعار والتقييمات.`,
      }
    : {
        h1: kw,
        intro: `Explore ${kw} in Qatar and book trusted local operators on AL Jadwal.`,
        metaTitle: kw,
        metaDescription: `Book ${kw} in Qatar with AL Jadwal. Compare options, real prices and reviews.`,
      };
}

/** Resolve a landing page's copy for a language (full override or templated fallback). */
export function landingCopy(l: SeoLanding, lang: LandingLang): LandingCopy {
  return l.copy?.[lang] ?? templatedCopy(l, lang);
}
