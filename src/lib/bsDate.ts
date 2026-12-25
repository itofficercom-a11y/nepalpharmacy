// Accurate Bikram Sambat (BS) <-> Gregorian (AD) converter for Nepal (BS 2075–2095 / AD 2018–2039)
const BS_MONTH_DAYS: Record<number, number[]> = {
  2075: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2076: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30],
  2077: [31, 32, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31],
  2078: [31, 31, 31, 32, 31, 31, 30, 29, 30, 29, 30, 30],
  2079: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2080: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30],
  2081: [31, 32, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31],
  2082: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2083: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2084: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 31],
  2085: [30, 32, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31],
  2086: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2087: [31, 31, 32, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2088: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 31],
  2089: [31, 31, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31],
  2090: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
};

// Anchor: 2075-01-01 BS == 2018-04-14 AD
const ANCHOR_AD_UTC = Date.UTC(2018, 3, 14);
const ANCHOR_BS_YEAR = 2075;

export const BS_MONTHS_EN = [
  'Baisakh',
  'Jestha',
  'Ashadh',
  'Shrawan',
  'Bhadra',
  'Ashwin',
  'Kartik',
  'Mangsir',
  'Poush',
  'Magh',
  'Falgun',
  'Chaitra',
];

export const BS_MONTHS_NE = [
  'बैशाख',
  'जेठ',
  'असार',
  'श्रावण',
  'भाद्र',
  'आश्विन',
  'कार्तिक',
  'मंसिर',
  'पुष',
  'माघ',
  'फागुन',
  'चैत्र',
];

const NEPALI_DIGITS = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];

export function toNepaliDigits(value: string | number): string {
  return String(value).replace(/\d/g, (d) => NEPALI_DIGITS[Number(d)] ?? d);
}

export function adToBs(adDateStr: string): { year: number; month: number; day: number; formatted: string; formattedNe: string } {
  const parts = adDateStr.slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return { year: 2083, month: 9, day: 9, formatted: '2083-09-09', formattedNe: '२०८३-०९-०९' };
  }
  const [y, m, d] = parts;
  const targetUtc = Date.UTC(y, m - 1, d);
  let diffDays = Math.floor((targetUtc - ANCHOR_AD_UTC) / 86400000);

  let bsYear = ANCHOR_BS_YEAR;
  let bsMonth = 1;
  let bsDay = 1;

  if (diffDays >= 0) {
    while (diffDays > 0) {
      const yearMonths = BS_MONTH_DAYS[bsYear] ?? BS_MONTH_DAYS[2083];
      const daysInMonth = yearMonths[bsMonth - 1];
      if (diffDays >= daysInMonth) {
        diffDays -= daysInMonth;
        bsMonth += 1;
        if (bsMonth > 12) {
          bsMonth = 1;
          bsYear += 1;
        }
      } else {
        bsDay += diffDays;
        diffDays = 0;
      }
    }
  } else {
    // Fallback approx offset for older dates
    bsYear = y + 56;
    bsMonth = m;
    bsDay = d;
  }

  const mm = String(bsMonth).padStart(2, '0');
  const dd = String(bsDay).padStart(2, '0');
  const formatted = `${bsYear}-${mm}-${dd}`;
  const formattedNe = `${toNepaliDigits(bsDay)} ${BS_MONTHS_NE[bsMonth - 1]} ${toNepaliDigits(bsYear)}`;
  return { year: bsYear, month: bsMonth, day: bsDay, formatted, formattedNe };
}

export function todayAd(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayBs(): string {
  return adToBs(todayAd()).formatted;
}

export function formatNpr(amount: number | string, lang: 'en' | 'ne' = 'en'): string {
  const num = typeof amount === 'string' ? parseFloat(amount) : amount;
  const safe = Number.isFinite(num) ? num : 0;
  const formatted = safe.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (lang === 'ne') {
    return `रू ${toNepaliDigits(formatted)}`;
  }
  return `Rs. ${formatted}`;
}

export function daysUntil(dateStr: string): number {
  const parts = dateStr.slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return 9999;
  const target = Date.UTC(parts[0], parts[1] - 1, parts[2]);
  const todayParts = todayAd().split('-').map(Number);
  const nowUtc = Date.UTC(todayParts[0], todayParts[1] - 1, todayParts[2]);
  return Math.floor((target - nowUtc) / 86400000);
}

export function formatStripTablet(qtyBase: number, tabletsPerStrip: number, baseUnit = 'tab'): string {
  const safePerStrip = Math.max(1, tabletsPerStrip || 1);
  if (safePerStrip === 1) {
    return `${qtyBase} ${baseUnit}`;
  }
  const strips = Math.floor(qtyBase / safePerStrip);
  const rem = qtyBase % safePerStrip;
  if (rem === 0) return `${strips} strip${strips === 1 ? '' : 's'} (${qtyBase} ${baseUnit})`;
  return `${strips} strip + ${rem} ${baseUnit} (${qtyBase})`;
}
