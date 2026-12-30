/**
 * Every sentence of the Red Sea page, in English and in Arabic.
 *
 * The page is a one-off design with its own fonts, so its words stay next to
 * it instead of in the shared locale files. `_redsea-client.tsx` picks `en` or
 * `ar` from the address (/redsea or /ar/redsea).
 *
 * Not here on purpose: the prices, the WhatsApp messages, and the hotel, room
 * and package names. Those are the same in both languages, and the names stay
 * in Latin letters (they are brand names).
 */

/** A sentence with one emphasised part in the middle. */
interface Emphasis {
  title: string;
  before: string;
  strong: string;
  after: string;
}

export const en = {
  cta: 'DM us “Red Sea”',
  hero: {
    eyebrow: 'Jadwal Presents',
    imageAlt: 'InterContinental The Red Sea — turquoise sea off Shura Island',
    // The title is set in two colours: "The Red Sea" + "Escape."
    titleLead: 'The Red Sea',
    titleAccent: 'Escape.',
    tagline: 'Three nights · Direct from Doha · Curated by Jadwal',
    orMessage: 'or message',
    discover: 'Discover',
  },
  idea: {
    eyebrow: 'The Idea',
    title1: 'Tell us what you love.',
    title2: 'We design the rest.',
    body: 'A private-island resort, a turquoise sea few have reached, and days shaped entirely around you — diving, stillness, desert, or all three. You choose the feeling. We arrange every detail.',
  },
  stats: {
    hours: 'hrs',
    directFlight: 'Direct flight',
    perWeek: '/ week',
    flightDays: 'From Doha · Sun · Tue · Thu',
    nights: 'Nights · Shura Island',
  },
  included: {
    eyebrow: 'Every Escape Includes',
    title: 'Arrive. Everything else is handled.',
    // [emphasised start, rest of the line]
    items: [
      ['Three nights', ' at InterContinental The Red Sea, on Shura Island'],
      ['Daily breakfast', ' for two'],
      ['Private airport transfers', ', Red Sea International ↔ Shura Island'],
      ['A curated experience credit', ', designed around your taste'],
      ['A 24/7 bilingual concierge', ', from arrival to departure'],
    ] as [string, string][],
  },
  tiers: {
    eyebrow: 'Choose Your View',
    title: 'Four ways to wake up.',
    note: 'Per couple · Three nights · Breakfast, transfers & concierge included',
    mostChosen: 'Most Chosen',
    perCouple: 'Per couple · 3 nights',
    credit: 'Experience credit',
    enquire: 'Enquire on WhatsApp',
  },
  days: {
    eyebrow: 'Design Your Days',
    title: 'From the reef to the stars.',
    body: 'Choose what moves you. We book every experience through the resort concierge — you simply arrive.',
    // {{price}} is the amount with its currency, e.g. "SAR 2,000".
    perHour: '{{price}}/hr',
    underwater: {
      label: 'Underwater',
      title: 'Beneath the surface',
      by: 'with Galaxea',
      snorkel: 'Outer-reef snorkelling',
      dive: 'Guided double dive',
      boat: 'Private boat charter',
    },
    water: {
      label: 'On the Water',
      title: 'At your own pace',
      by: 'with WAMA',
      yoga: 'Sunrise SUP yoga',
      seabob: 'Seabob sea scooter',
      esurf: 'E-surf lesson',
    },
    land: {
      label: 'On Land',
      title: 'Desert & sky',
      by: 'with Akun',
      hike: 'Wadi Marakh hike',
      actionPass: 'The Action Pass',
      astronomy: 'Arabian astronomy night',
    },
  },
  details: {
    eyebrow: 'Good to Know',
    title: 'The fine print, kept short.',
    items: [
      {
        title: 'Flights & visa',
        before: 'Qatar Airways flies Doha\u00A0→\u00A0The Red Sea direct, roughly ',
        strong: 'QAR 1,400 return',
        after: ' per person. Flights and visa arranged on request.',
      },
      {
        title: 'Booking',
        before: 'A ',
        strong: '50% deposit',
        after: ' confirms your dates. The balance is due seven days before arrival.',
      },
      {
        title: 'Cancellation',
        before: '',
        strong: 'Free',
        after: ' up to seven days before arrival. Experiences follow the resort’s own flexible terms.',
      },
    ] as Emphasis[],
  },
  closing: {
    eyebrow: 'Ready to Escape',
    title: 'Start with two words.',
    words: '“Red Sea.”',
    body: 'Send us a message and tell us what you love. We’ll design the rest — and we reply quickly.',
    whatsapp: 'WhatsApp',
  },
  footer: {
    brand: 'Al Jadwal',
    licensed: 'Licensed travel curation · Qatar',
    partner: 'The Red Sea, Saudi Arabia · In partnership with InterContinental The Red Sea',
  },
};

export type RedSeaCopy = typeof en;

export const ar: RedSeaCopy = {
  cta: 'أرسل لنا «البحر الأحمر»',
  hero: {
    eyebrow: 'الجدول يقدّم',
    imageAlt: 'منتجع InterContinental The Red Sea — بحر فيروزي قبالة جزيرة شورى',
    titleLead: 'رحلة',
    titleAccent: 'البحر الأحمر.',
    tagline: 'ثلاث ليالٍ · طيران مباشر من الدوحة · من تنظيم الجدول',
    orMessage: 'أو راسلنا على',
    discover: 'اكتشف',
  },
  idea: {
    eyebrow: 'الفكرة',
    title1: 'أخبرنا بما تحب.',
    title2: 'ونتولّى الباقي.',
    body: 'منتجع على جزيرة خاصة، وبحر فيروزي لم يبلغه إلا القليلون، وأيام مصمَّمة بالكامل على مقاسك: غوص أو سكينة أو صحراء، أو الثلاثة معاً. أنت تختار الأجواء، ونحن نرتّب كل التفاصيل.',
  },
  stats: {
    hours: 'ساعة',
    directFlight: 'طيران مباشر',
    perWeek: 'رحلات أسبوعياً',
    flightDays: 'من الدوحة · الأحد · الثلاثاء · الخميس',
    nights: 'ليالٍ · جزيرة شورى',
  },
  included: {
    eyebrow: 'تشمل كل رحلة',
    title: 'ما عليك إلا الوصول. والباقي علينا.',
    items: [
      ['ثلاث ليالٍ', ' في InterContinental The Red Sea، على جزيرة شورى'],
      ['فطور يومي', ' لشخصين'],
      ['نقل خاص من المطار وإليه', '، بين مطار البحر الأحمر الدولي وجزيرة شورى'],
      ['رصيد تجارب مختار بعناية', '، مصمَّم حسب ذوقك'],
      ['خدمة كونسيرج بلغتين على مدار الساعة', '، من الوصول حتى المغادرة'],
    ],
  },
  tiers: {
    eyebrow: 'اختر إطلالتك',
    title: 'أربع إطلالات تستيقظ عليها.',
    note: 'السعر لشخصين · ثلاث ليالٍ · يشمل الفطور والنقل والكونسيرج',
    mostChosen: 'الأكثر طلباً',
    perCouple: 'لشخصين · 3 ليالٍ',
    credit: 'رصيد التجارب',
    enquire: 'استفسر عبر واتساب',
  },
  days: {
    eyebrow: 'صمّم أيامك',
    title: 'من الشعاب المرجانية إلى النجوم.',
    body: 'اختر ما يستهويك. نحجز لك كل تجربة عبر كونسيرج المنتجع، وما عليك إلا الوصول.',
    perHour: '{{price}} للساعة',
    underwater: {
      label: 'تحت الماء',
      title: 'في أعماق البحر',
      by: 'مع Galaxea',
      snorkel: 'سنوركل عند الشعاب الخارجية',
      dive: 'غطستان برفقة مرشد',
      boat: 'استئجار قارب خاص',
    },
    water: {
      label: 'على الماء',
      title: 'بإيقاعك أنت',
      by: 'مع WAMA',
      yoga: 'يوغا على لوح التجديف عند الشروق',
      seabob: 'سكوتر بحري Seabob',
      esurf: 'درس ركوب اللوح الكهربائي',
    },
    land: {
      label: 'على اليابسة',
      title: 'الصحراء والسماء',
      by: 'مع Akun',
      hike: 'مسير في وادي مراخ',
      actionPass: 'باقة المغامرات',
      astronomy: 'ليلة الفلك العربي',
    },
  },
  details: {
    eyebrow: 'معلومات مهمة',
    title: 'الشروط والتفاصيل، باختصار.',
    items: [
      {
        title: 'الطيران والتأشيرة',
        before: 'تسيّر الخطوط الجوية القطرية رحلات مباشرة من الدوحة إلى البحر الأحمر، بنحو ',
        strong: '1,400 ر.ق ذهاباً وعودة',
        after: ' للشخص. نرتّب الطيران والتأشيرة عند الطلب.',
      },
      {
        title: 'الحجز',
        before: 'يتأكّد حجزك بدفع ',
        strong: 'عربون 50%',
        after: '، ويُسدَّد المبلغ المتبقي قبل الوصول بسبعة أيام.',
      },
      {
        title: 'الإلغاء',
        before: '',
        strong: 'مجاني',
        after: ' حتى سبعة أيام قبل الوصول. أما التجارب فتخضع لشروط المنتجع المرنة.',
      },
    ],
  },
  closing: {
    eyebrow: 'جاهز للرحلة',
    title: 'ابدأ بكلمتين.',
    words: '«البحر الأحمر»',
    body: 'أرسل لنا رسالة وأخبرنا بما تحب. نتولّى الباقي، ونردّ عليك سريعاً.',
    whatsapp: 'واتساب',
  },
  footer: {
    brand: 'الجدول',
    licensed: 'تنظيم رحلات مرخّص · قطر',
    partner: 'البحر الأحمر، المملكة العربية السعودية · بالشراكة مع InterContinental The Red Sea',
  },
};
