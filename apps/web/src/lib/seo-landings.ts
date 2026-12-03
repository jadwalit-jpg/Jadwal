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
 * empty state) + internal links + ItemList/BreadcrumbList JSON-LD.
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
    copy: {
      en: {
        h1: 'Desert Safari in Qatar',
        // Max 3 lines on a phone (measured with the real Outfit font at 360,
        // 375, 390 and 412px): the price line + the WhatsApp line only.
        // Prices confirmed by the business (Nov 2026): full-day camp trip QAR 150
        // per person, overnight Sealine camp QAR 250 per person. The private 4x4
        // safaris (QAR 1,700 / 1,800) were removed from the catalog on 4 Nov, so
        // they are not quoted. WhatsApp replies: 24/7 (confirmed by the business).
        intro:
          'Day trips from QAR 150 per person, overnight from QAR 250 per person. Book online or WhatsApp us: we reply within 15 minutes, 24/7.',
        metaTitle: 'Desert Safari Qatar from QAR 150 | Sealine Camps',
        metaDescription:
          // No camel rides (none of the trips include one) and no dune bashing
          // (not included on the camp trips; only the private Safari Trip has it).
          'Book a desert safari in Qatar at Sealine: a full-day camp from QAR 150 or an overnight camp from QAR 250 per person, with dinner, sandboarding and swimming.',
      },
      ar: {
        h1: 'سفاري الصحراء في قطر',
        // Gulf wording. Same facts as the English intro, 3 lines on a phone
        // (measured with the real Tajawal font at 360–412px).
        intro:
          'سفاري اليوم الكامل من 150 ريال للشخص، ومبيت مخيم سيلين من 250 ريال للشخص. احجز أونلاين أو راسلنا على واتساب: نرد خلال 15 دقيقة على مدار الساعة.',
        metaTitle: 'سفاري الصحراء في قطر من 150 ريال — مخيمات سيلين',
        metaDescription:
          'احجز سفاري الصحراء في قطر في سيلين: مخيم يوم كامل من 150 ريال للشخص أو مبيت من 250 ريال للشخص، مع العشاء والتزلج على الرمال والسباحة.',
      },
    },
    adLanding: true,
    // Answers use the camp facts confirmed by the business (Nov 2026): hours,
    // prices, pickup, children's prices, bathrooms and payment.
    // Dec 2026 (SEO batch 2): the QAR 500 minimum per tent (as in PR #737),
    // the drive time to Sealine, cancellation (both Sealine listings are
    // NON_REFUNDABLE in the catalog) and the best season (from our own guide)
    // were added. Al Rehlah Camp is no longer in the catalog; the private camp
    // at the same place and price is now Al Maha Camp (Al Shahaniya, Rawdat
    // Rashid, QAR 1,500 a day, up to 20 guests).
    // The Arabic FAQ carries the same facts, with the names used in the Arabic
    // intro (سفاري اليوم الكامل، مخيم سيلين، واتساب، على مدار الساعة).
    faq: {
      en: [
        {
          q: 'How much does a desert safari in Qatar cost?',
          a: 'The full-day camp trip is QAR 150 per person and the overnight camp is QAR 250 per person, with a minimum of QAR 500 per tent. A private family camp at Al Maha Camp in Al Shahaniya is QAR 1,500 a day for up to 20 guests.',
        },
        {
          q: 'How long does it take?',
          a: 'The full-day trip runs from 2pm to 9pm. The overnight camp runs from 2pm to 9am the next morning.',
        },
        {
          q: 'Is pickup from Doha included?',
          a: "No. You drive to Sealine Beach Resort, 45 minutes to an hour south of central Doha, and the camp transport takes you to the camp from there. If you'd like pickup from your location in Doha, or dune bashing, our private Safari Trip includes both. Message us on WhatsApp with your group size and location for a price.",
        },
        {
          q: 'Is it suitable for children and families?',
          a: 'Yes. Children under 3 go free, children aged 3 to 10 pay QAR 90 for the full day or QAR 150 overnight, and from 11 years they pay the adult price. Message us on WhatsApp to book with children\'s prices.',
        },
        {
          q: 'What should we bring?',
          a: 'Sunglasses, light clothes, swimwear and water, plus a light jacket for winter evenings. Soft drinks and water are included on the camp trips, and the camp has bathrooms.',
        },
        {
          q: 'Can we stay overnight?',
          a: 'Yes. The overnight camp at Sealine is QAR 250 per person, from 2pm to 9am the next morning. It includes everything in the full-day trip plus breakfast and dome tents for sleeping, 2 to 3 people per tent. Each tent is a minimum of QAR 500 a night, so a guest on their own pays QAR 500. For a private group camp, Al Maha Camp in Rawdat Rashid has two majlis, an outdoor majlis, a children\'s play area and a BBQ area for up to 20 guests.',
        },
        {
          q: 'Can I cancel or change my booking?',
          a: 'Desert camp bookings are non-refundable once paid, so check your date before you book. For anything else, message us on WhatsApp.',
        },
        {
          q: 'When is the best time for a desert safari in Qatar?',
          a: 'November to March, with December to February the most comfortable. Desert evenings get cool, so bring a light jacket. Our month-by-month guide on the blog has the details.',
        },
        {
          q: 'How do I book?',
          a: 'Choose a trip above and book online, or message us on WhatsApp and we reply within 15 minutes, 24/7. Payment is made online by card when you book.',
        },
      ],
      ar: [
        {
          q: 'كم تكلفة سفاري الصحراء في قطر؟',
          a: 'سعر سفاري اليوم الكامل 150 ريال للشخص، وسعر مبيت مخيم سيلين 250 ريال للشخص بحد أدنى 500 ريال للخيمة. أما المخيم العائلي الخاص في مخيم المها بالشحانية فسعره 1,500 ريال لليوم حتى 20 ضيفاً.',
        },
        {
          q: 'كم تستغرق الرحلة؟',
          a: 'تمتد رحلة سفاري اليوم الكامل من الساعة 2 ظهراً حتى 9 مساءً. ويمتد المبيت في المخيم من الساعة 2 ظهراً حتى 9 صباح اليوم التالي.',
        },
        {
          q: 'هل يشمل السعر التوصيل من الدوحة؟',
          a: 'لا. تصل بسيارتك إلى منتجع شاطئ سيلين، على بُعد 45 دقيقة إلى ساعة جنوب وسط الدوحة، ومن هناك تنقلك مواصلات المخيم إلى المخيم. وإذا رغبت في التوصيل من موقعك في الدوحة أو في التطعيس، فرحلة السفاري الخاصة تشملهما. راسلنا على واتساب بعدد أفراد مجموعتك وموقعك لنرسل لك السعر.',
        },
        {
          q: 'هل الرحلة مناسبة للأطفال والعائلات؟',
          a: 'نعم. الأطفال دون 3 سنوات مجاناً، ومن 3 إلى 10 سنوات يدفعون 90 ريال لسفاري اليوم الكامل أو 150 ريال للمبيت، ومن 11 سنة يدفعون سعر البالغين. راسلنا على واتساب للحجز بأسعار الأطفال.',
        },
        {
          q: 'ماذا نحضر معنا؟',
          a: 'نظارات شمسية وملابس خفيفة وملابس سباحة وماء، وسترة خفيفة لأمسيات الشتاء. وتشمل رحلات المخيم المشروبات الغازية والماء، وتتوفر دورات مياه في المخيم.',
        },
        {
          q: 'هل يمكننا المبيت؟',
          a: 'نعم. سعر مبيت مخيم سيلين 250 ريال للشخص، من الساعة 2 ظهراً حتى 9 صباح اليوم التالي. ويشمل كل ما في سفاري اليوم الكامل، بالإضافة إلى الفطور وخيام قبّة للنوم تتسع الواحدة منها لشخصين إلى 3 أشخاص، والحد الأدنى لكل خيمة 500 ريال في الليلة، فالضيف الواحد يدفع 500 ريال. وللتخييم الخاص بمجموعتك، يضم مخيم المها في روضة راشد مجلسين ومجلساً خارجياً ومنطقة ألعاب للأطفال ومنطقة شواء، ويتسع حتى 20 ضيفاً.',
        },
        {
          q: 'هل يمكن إلغاء الحجز أو تغييره؟',
          a: 'حجوزات مخيمات الصحراء غير قابلة للاسترداد بعد الدفع، فتأكد من التاريخ قبل الحجز. ولأي استفسار آخر راسلنا على واتساب.',
        },
        {
          q: 'ما أفضل وقت لسفاري الصحراء في قطر؟',
          a: 'من نوفمبر إلى مارس، وأكثرها راحة من ديسمبر إلى فبراير. أمسيات الصحراء تبرد، فأحضر سترة خفيفة. وفي دليلنا شهراً بشهر على المدونة كل التفاصيل.',
        },
        {
          q: 'كيف أحجز؟',
          a: 'اختر رحلة من الأعلى واحجز أونلاين، أو راسلنا على واتساب ونرد خلال 15 دقيقة على مدار الساعة. يتم الدفع أونلاين بالبطاقة عند الحجز.',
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
    related: ['yacht-rental-qatar', 'doha-boat-tour', 'dhow-cruise-doha', 'desert-safari-qatar'],
    keyword: 'Water Activities Qatar',
    keywordAr: 'الأنشطة المائية في قطر',
    copy: {
      en: {
        h1: 'Water Sports & Boat Trips in Qatar',
        intro:
          'Kayaks, speedboats, wakeboarding, banana rides, fishing trips, yachts, houseboats and a traditional dhow, most leaving from Box Park at Old Doha Port or The Pearl. Kayaking starts at QAR 100 an hour. Compare real prices and book in minutes on AL Jadwal.',
        metaTitle: 'Water Sports in Qatar: Kayaks, Speedboats & Yachts',
        metaDescription:
          'Book water sports in Doha: kayaks from QAR 100, private speedboats from QAR 350, wakeboarding, banana rides, fishing trips, yachts and houseboats.',
      },
      ar: {
        h1: 'الرياضات المائية ورحلات القوارب في قطر',
        intro:
          'كاياك وقوارب سريعة وتزلج على الماء وركوب البنانا ورحلات صيد ويخوت وبيوت عائمة ومحمل تقليدي، وأغلبها ينطلق من بوكس بارك في ميناء الدوحة القديم أو من اللؤلؤة. يبدأ الكاياك من 100 ريال للساعة. قارن الأسعار واحجز خلال دقائق عبر AL Jadwal.',
        metaTitle: 'الرياضات المائية في قطر: كاياك وقوارب سريعة ويخوت',
        metaDescription:
          'احجز الرياضات المائية في الدوحة: كاياك من 100 ريال، وقوارب سريعة خاصة من 350 ريال، وتزلج على الماء وبنانا ورحلات صيد ويخوت وبيوت عائمة.',
      },
    },
    // Dec 2026 (SEO batch 2). Prices from the live catalog (2 Dec 2026):
    // kayak ride QAR 100 / single kayak QAR 180 / double kayak QAR 280, 1 hour,
    // Box Park; speedboat for up to 4 QAR 350 / 1 hour; fishing trips QAR 1,500
    // / 4 hours; C-Ray yacht from QAR 1,200; flyboard and jetboat QAR 1,000.
    faq: {
      en: [
        {
          q: 'How much do water sports cost in Doha?',
          a: 'A kayak ride starts at QAR 100 for an hour and a private speedboat for up to 4 people at QAR 350 an hour. Four-hour fishing trips start at QAR 1,500 and private yachts at QAR 1,200.',
        },
        {
          q: 'Where do the trips leave from?',
          a: 'Most leave from Box Park at Old Doha Port. Some yachts and houseboats leave from The Pearl. Each listing shows its meeting point.',
        },
        {
          q: 'Can I go kayaking in Doha?',
          a: 'Yes, from Box Park at Old Doha Port, for one hour: a kayak ride for QAR 100, a single kayak for QAR 180, or a double kayak for two people for QAR 280.',
        },
        {
          q: 'Can I rent a jet ski?',
          a: 'We don\'t list jet ski rentals yet. The closest are flyboarding powered by a jet ski and the jetboat ride, both from QAR 1,000.',
        },
        {
          q: 'How do I book?',
          a: 'Choose an activity above and book online, or message us on WhatsApp and we reply within 15 minutes, 24/7. Payment is made online by card when you book.',
        },
      ],
      ar: [
        {
          q: 'كم تكلفة الرياضات المائية في الدوحة؟',
          a: 'يبدأ الكاياك من 100 ريال للساعة، والقارب السريع الخاص حتى 4 أشخاص من 350 ريال للساعة. وتبدأ رحلات الصيد لمدة 4 ساعات من 1,500 ريال، واليخوت الخاصة من 1,200 ريال.',
        },
        {
          q: 'من أين تنطلق الرحلات؟',
          a: 'أغلبها من بوكس بارك في ميناء الدوحة القديم، وبعض اليخوت والبيوت العائمة من اللؤلؤة. وكل إعلان يوضح نقطة الالتقاء.',
        },
        {
          q: 'هل يمكنني ركوب الكاياك في الدوحة؟',
          a: 'نعم، من بوكس بارك في ميناء الدوحة القديم ولمدة ساعة: جولة كاياك بـ100 ريال، أو كاياك فردي بـ180 ريال، أو كاياك مزدوج لشخصين بـ280 ريال.',
        },
        {
          q: 'هل يمكنني استئجار جت سكي؟',
          a: 'لا نعرض تأجير الجت سكي حالياً. وأقرب الخيارات الفلاي بورد بقوة الجت سكي ورحلة الجت بوت، وكلاهما من 1,000 ريال.',
        },
        {
          q: 'كيف أحجز؟',
          a: 'اختر نشاطاً من الأعلى واحجز أونلاين، أو راسلنا على واتساب ونرد خلال 15 دقيقة على مدار الساعة. يتم الدفع أونلاين بالبطاقة عند الحجز.',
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
    related: ['dhow-cruise-doha', 'yacht-rental-qatar', 'water-activities-qatar'],
    keyword: 'Doha Boat Tour',
    keywordAr: 'جولة قارب في الدوحة',
    copy: {
      en: {
        h1: 'Boat Rental & Boat Tours in Doha',
        intro:
          'Private speedboats, fishing trips, houseboats and jetboat rides, most leaving from Box Park at Old Doha Port. A private speedboat for up to 4 people starts at QAR 350 an hour. Compare boats by size, time and price and book online on AL Jadwal.',
        metaTitle: 'Boat Rental Doha | Speedboats from QAR 350 & Dhow Trips',
        metaDescription:
          'Rent a private boat in Doha: speedboats from QAR 350 an hour for up to 4 people, fishing trips, houseboats and a traditional dhow from Old Doha Port.',
      },
      ar: {
        h1: 'تأجير القوارب وجولات القوارب في الدوحة',
        intro:
          'قوارب سريعة خاصة ورحلات صيد وبيوت عائمة ورحلات جت بوت، وأغلبها ينطلق من بوكس بارك في ميناء الدوحة القديم. يبدأ القارب السريع الخاص حتى 4 أشخاص من 350 ريال للساعة. قارن القوارب حسب الحجم والمدة والسعر واحجز عبر AL Jadwal.',
        metaTitle: 'تأجير قوارب في الدوحة — قوارب سريعة من 350 ريال ورحلات محمل',
        metaDescription:
          'استأجر قارباً خاصاً في الدوحة: قوارب سريعة من 350 ريال للساعة حتى 4 أشخاص، ورحلات صيد وبيوت عائمة ومحمل تقليدي من ميناء الدوحة القديم.',
      },
    },
    // Dec 2026 (SEO batch 2). Prices from the live catalog (2 Dec 2026):
    // speedboats for up to 4 / 5 / 8 people QAR 350 / 450 / 600 for 1 hour;
    // fishing trips QAR 1,500 / 4 hours; Traditional Dhow QAR 2,000 per dhow /
    // 4 hours, up to 35 guests, BBQ QAR 100 per person, Old Doha Port.
    faq: {
      en: [
        {
          q: 'How much does it cost to rent a boat in Doha?',
          a: 'A private speedboat for an hour is QAR 350 for up to 4 people, QAR 450 for up to 5 and QAR 600 for up to 8. A 4-hour fishing trip starts at QAR 1,500.',
        },
        {
          q: 'Can I rent a traditional dhow?',
          a: 'Yes. A private dhow from Old Doha Port is QAR 2,000 for 4 hours for up to 35 guests, and you can add a BBQ for QAR 100 per person. See our dhow cruise page.',
        },
        {
          q: 'Where do the boats leave from?',
          a: 'Most leave from Box Park at Old Doha Port. Each listing shows its meeting point.',
        },
        {
          q: 'How do I book?',
          a: 'Choose a boat above and book online, or message us on WhatsApp and we reply within 15 minutes, 24/7. Payment is made online by card when you book.',
        },
      ],
      ar: [
        {
          q: 'كم تكلفة استئجار قارب في الدوحة؟',
          a: 'القارب السريع الخاص لمدة ساعة بـ350 ريال حتى 4 أشخاص، و450 ريال حتى 5 أشخاص، و600 ريال حتى 8 أشخاص. وتبدأ رحلة الصيد لمدة 4 ساعات من 1,500 ريال.',
        },
        {
          q: 'هل يمكنني استئجار محمل تقليدي؟',
          a: 'نعم. المحمل الخاص من ميناء الدوحة القديم بـ2,000 ريال لمدة 4 ساعات حتى 35 ضيفاً، ويمكنك إضافة شواء بـ100 ريال للشخص. شاهد صفحة رحلات المحمل.',
        },
        {
          q: 'من أين تنطلق القوارب؟',
          a: 'أغلبها من بوكس بارك في ميناء الدوحة القديم، وكل إعلان يوضح نقطة الالتقاء.',
        },
        {
          q: 'كيف أحجز؟',
          a: 'اختر قارباً من الأعلى واحجز أونلاين، أو راسلنا على واتساب ونرد خلال 15 دقيقة على مدار الساعة. يتم الدفع أونلاين بالبطاقة عند الحجز.',
        },
      ],
    },
  },
  {
    slug: 'dhow-cruise-doha',
    cluster: 'water',
    // Launched Dec 2026 (SEO batch 2): "dhow cruise doha" gets about 590 searches
    // a month in Qatar (Semrush, 2 Dec 2026). Backed by the "Traditional Dhow
    // renting" listing (Qit, Old Doha Port): QAR 2,000 per dhow for 4 hours, up
    // to 35 guests per dhow, BBQ QAR 100 per person, NON_REFUNDABLE.
    filter: { search: 'dhow' },
    launched: true,
    priority: 0.6,
    related: ['doha-boat-tour', 'water-activities-qatar', 'yacht-rental-qatar'],
    keyword: 'Dhow Cruise Doha',
    keywordAr: 'رحلة داو في الدوحة',
    copy: {
      en: {
        h1: 'Dhow Cruise in Doha',
        intro:
          'Rent a whole traditional wooden dhow from Old Doha Port for 4 hours: QAR 2,000 for up to 35 guests, with an optional BBQ at QAR 100 per person. It suits family gatherings, company outings and celebrations. Book online on AL Jadwal.',
        metaTitle: 'Dhow Cruise Doha | Private Dhow from QAR 2,000',
        metaDescription:
          'Book a private dhow cruise in Doha: a traditional dhow from Old Doha Port for 4 hours, up to 35 guests, QAR 2,000 per boat. Add a BBQ for QAR 100 a person.',
      },
      ar: {
        h1: 'رحلة محمل في الدوحة',
        intro:
          'استأجر محملاً خشبياً تقليدياً كاملاً من ميناء الدوحة القديم لمدة 4 ساعات: 2,000 ريال حتى 35 ضيفاً، مع إمكانية إضافة شواء بـ100 ريال للشخص. مناسب للجمعات العائلية وطلعات الشركات والمناسبات. احجز أونلاين عبر AL Jadwal.',
        metaTitle: 'رحلة محمل في الدوحة — محمل خاص من 2,000 ريال',
        metaDescription:
          'احجز رحلة محمل خاصة في الدوحة: محمل خشبي تقليدي من ميناء الدوحة القديم لمدة 4 ساعات حتى 35 ضيفاً بـ2,000 ريال للمحمل، مع إمكانية إضافة شواء بـ100 ريال للشخص.',
      },
    },
    faq: {
      en: [
        {
          q: 'How much is a dhow cruise in Doha?',
          a: 'QAR 2,000 for a private dhow for 4 hours, for up to 35 guests.',
        },
        {
          q: 'Is the dhow private?',
          a: 'Yes. You rent the whole dhow, so only your group is on board.',
        },
        {
          q: 'Where does it leave from?',
          a: 'Old Doha Port, in the Mina District.',
        },
        {
          q: 'Can we add food?',
          a: 'Yes. A BBQ can be added for QAR 100 per person when you book.',
        },
        {
          q: 'Can I cancel?',
          a: 'Dhow bookings are non-refundable once paid, so check your date before you book. For anything else, message us on WhatsApp.',
        },
      ],
      ar: [
        {
          q: 'كم تكلفة رحلة المحمل في الدوحة؟',
          a: '2,000 ريال لمحمل خاص لمدة 4 ساعات، حتى 35 ضيفاً.',
        },
        {
          q: 'هل المحمل خاص؟',
          a: 'نعم. تستأجر المحمل كاملاً، فلا يكون على متنه إلا مجموعتك.',
        },
        {
          q: 'من أين تنطلق الرحلة؟',
          a: 'من ميناء الدوحة القديم في منطقة الميناء.',
        },
        {
          q: 'هل يمكن إضافة أكل؟',
          a: 'نعم. يمكن إضافة شواء بـ100 ريال للشخص عند الحجز.',
        },
        {
          q: 'هل يمكن إلغاء الحجز؟',
          a: 'حجوزات المحمل غير قابلة للاسترداد بعد الدفع، فتأكد من التاريخ قبل الحجز. ولأي استفسار آخر راسلنا على واتساب.',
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
