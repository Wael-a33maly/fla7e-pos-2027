// Arabic Number-to-Words (Tafqeet / التفقيط) for Invoices & Accounting Vouchers

const ONES_MASC = [
  '',
  'واحد',
  'اثنان',
  'ثلاثة',
  'أربعة',
  'خمسة',
  'ستة',
  'سبعة',
  'ثمانية',
  'تسعة',
];

const TEENS_MASC = [
  'عشرة',
  'أحد عشر',
  'اثنا عشر',
  'ثلاثة عشر',
  'أربعة عشر',
  'خمسة عشر',
  'ستة عشر',
  'سبعة عشر',
  'ثمانية عشر',
  'تسعة عشر',
];

const TENS = [
  '',
  'عشرة',
  'عشرون',
  'ثلاثون',
  'أربعون',
  'خمسون',
  'ستون',
  'سبعون',
  'ثمانون',
  'تسعون',
];

const HUNDREDS = [
  '',
  'مائة',
  'مائتان',
  'ثلاثمائة',
  'أربعمائة',
  'خمسمائة',
  'ستمائة',
  'سبعمائة',
  'ثمانمائة',
  'تسعمائة',
];

interface CurrencyGrammar {
  singular: string;
  dual: string;
  plural: string;
  subSingular: string;
  subDual: string;
  subPlural: string;
  defaultDecimals: 2 | 3;
}

const CURRENCY_MAP: Record<string, CurrencyGrammar> = {
  'د.ك': {
    singular: 'دينار كويتي',
    dual: 'ديناران كويتيان',
    plural: 'دنانير كويتية',
    subSingular: 'فلس',
    subDual: 'فلسان',
    subPlural: 'فلساً',
    defaultDecimals: 3,
  },
  KWD: {
    singular: 'دينار كويتي',
    dual: 'ديناران كويتيان',
    plural: 'دنانير كويتية',
    subSingular: 'فلس',
    subDual: 'فلسان',
    subPlural: 'فلساً',
    defaultDecimals: 3,
  },
  'ر.س': {
    singular: 'ريال سعودي',
    dual: 'ريالان سعوديان',
    plural: 'ريالات سعودية',
    subSingular: 'هللة',
    subDual: 'هللتان',
    subPlural: 'هللات',
    defaultDecimals: 2,
  },
  SAR: {
    singular: 'ريال سعودي',
    dual: 'ريالان سعوديان',
    plural: 'ريالات سعودية',
    subSingular: 'هللة',
    subDual: 'هللتان',
    subPlural: 'هللات',
    defaultDecimals: 2,
  },
  'د.إ': {
    singular: 'درهم إماراتي',
    dual: 'درهمان إماراتيان',
    plural: 'دراهم إماراتية',
    subSingular: 'فلس',
    subDual: 'فلسان',
    subPlural: 'فلساً',
    defaultDecimals: 2,
  },
  AED: {
    singular: 'درهم إماراتي',
    dual: 'درهمان إماراتيان',
    plural: 'دراهم إماراتية',
    subSingular: 'فلس',
    subDual: 'فلسان',
    subPlural: 'فلساً',
    defaultDecimals: 2,
  },
  'ر.ق': {
    singular: 'ريال قطري',
    dual: 'ريالان قطريان',
    plural: 'ريالات قطرية',
    subSingular: 'درهم',
    subDual: 'درهمان',
    subPlural: 'دراهم',
    defaultDecimals: 2,
  },
  'د.ب': {
    singular: 'دينار بحريني',
    dual: 'ديناران بحرينيان',
    plural: 'دنانير بحرينية',
    subSingular: 'فلس',
    subDual: 'فلسان',
    subPlural: 'فلساً',
    defaultDecimals: 3,
  },
  'ر.ع': {
    singular: 'ريال عماني',
    dual: 'ريالان عمانيان',
    plural: 'ريالات عمانية',
    subSingular: 'بيسة',
    subDual: 'بيستان',
    subPlural: 'بيسات',
    defaultDecimals: 3,
  },
  'ج.م': {
    singular: 'جنيه مصري',
    dual: 'جنيهان مصريان',
    plural: 'جنيهات مصرية',
    subSingular: 'قرش',
    subDual: 'قرشان',
    subPlural: 'قروش',
    defaultDecimals: 2,
  },
  $: {
    singular: 'دولار أمريكي',
    dual: 'دولاران أمريكيان',
    plural: 'دولارات أمريكية',
    subSingular: 'سنت',
    subDual: 'سنتان',
    subPlural: 'سنتات',
    defaultDecimals: 2,
  },
  USD: {
    singular: 'دولار أمريكي',
    dual: 'دولاران أمريكيان',
    plural: 'دولارات أمريكية',
    subSingular: 'سنت',
    subDual: 'سنتان',
    subPlural: 'سنتات',
    defaultDecimals: 2,
  },
};

function convertBelow1000(num: number): string {
  if (num === 0) return '';
  const h = Math.floor(num / 100);
  const rem = num % 100;
  const parts: string[] = [];
  if (h > 0) parts.push(HUNDREDS[h]);
  if (rem > 0) {
    if (rem < 10) {
      parts.push(ONES_MASC[rem]);
    } else if (rem < 20) {
      parts.push(TEENS_MASC[rem - 10]);
    } else {
      const o = rem % 10;
      const t = Math.floor(rem / 10);
      if (o > 0) {
        parts.push(`${ONES_MASC[o]} و${TENS[t]}`);
      } else {
        parts.push(TENS[t]);
      }
    }
  }
  return parts.join(' و');
}

function formatScaleWord(
  value: number,
  singular: string,
  dual: string,
  plural: string
): string {
  if (value === 1) return singular;
  if (value === 2) return dual;
  const mod100 = value % 100;
  if (mod100 >= 3 && mod100 <= 10) {
    return `${convertBelow1000(value)} ${plural}`;
  }
  return `${convertBelow1000(value)} ${singular}`;
}

function integerToArabicWords(n: number): string {
  if (n === 0) return 'صفر';
  const billions = Math.floor(n / 1_000_000_000);
  const millions = Math.floor((n % 1_000_000_000) / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1000);
  const rest = n % 1000;

  const chunks: string[] = [];
  if (billions > 0) {
    chunks.push(formatScaleWord(billions, 'مليار', 'ملياران', 'مليارات'));
  }
  if (millions > 0) {
    chunks.push(formatScaleWord(millions, 'مليون', 'مليونان', 'ملايين'));
  }
  if (thousands > 0) {
    chunks.push(formatScaleWord(thousands, 'ألف', 'ألفان', 'آلاف'));
  }
  if (rest > 0) {
    chunks.push(convertBelow1000(rest));
  }
  return chunks.join(' و');
}

function chooseCurrencyLabel(n: number, singular: string, dual: string, plural: string): string {
  if (n === 1) return singular;
  if (n === 2) return dual;
  const mod100 = n % 100;
  if (mod100 >= 3 && mod100 <= 10) return plural;
  return singular;
}

export function numberToArabicTafqeet(
  rawAmount: number,
  currencyCode = 'د.ك',
  decimals?: 2 | 3
): string {
  const safeVal = Number.isFinite(rawAmount) ? Math.abs(rawAmount) : 0;
  const curKey = currencyCode.trim();
  const grammar: CurrencyGrammar = CURRENCY_MAP[curKey] || {
    singular: curKey || 'دينار',
    dual: `${curKey || 'دينار'} (2)`,
    plural: curKey || 'دنانير',
    subSingular: 'فلس',
    subDual: 'فلسان',
    subPlural: 'فلساً',
    defaultDecimals: decimals ?? 3,
  };

  const dec = decimals ?? grammar.defaultDecimals;
  const factor = Math.pow(10, dec);
  const roundedTotalUnits = Math.round(safeVal * factor);
  const integerPart = Math.floor(roundedTotalUnits / factor);
  const fractionPart = roundedTotalUnits % factor;

  const intWords = integerToArabicWords(integerPart);
  const currencyLabel = chooseCurrencyLabel(
    integerPart,
    grammar.singular,
    grammar.dual,
    grammar.plural
  );

  const mainPhrase =
    integerPart === 1
      ? `${grammar.singular} واحد`
      : integerPart === 2
      ? grammar.dual
      : `${intWords} ${currencyLabel}`;

  if (fractionPart === 0) {
    return `فقط ${mainPhrase} لا غير`;
  }

  const fracWords = integerToArabicWords(fractionPart);
  const subLabel = chooseCurrencyLabel(
    fractionPart,
    grammar.subSingular,
    grammar.subDual,
    grammar.subPlural
  );
  const fracPhrase =
    fractionPart === 1
      ? `${grammar.subSingular} واحد`
      : fractionPart === 2
      ? grammar.subDual
      : `${fracWords} ${subLabel}`;

  if (integerPart === 0) {
    return `فقط ${fracPhrase} لا غير`;
  }

  return `فقط ${mainPhrase} و${fracPhrase} لا غير`;
}
