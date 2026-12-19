import type { OperatorCode, TransitModeFilter } from '../types';

export interface OperatorBadgeStyle {
  labelZh: string;
  labelEn: string;
  bgClass: string;
  textClass: string;
  dotColor: string;
}

export const MTR_LINE_META: Record<
  string,
  { zh: string; en: string; color: string; textLight: boolean }
> = {
  TWL: { zh: '荃灣綫', en: 'Tsuen Wan Line', color: '#E2231A', textLight: true },
  KTL: { zh: '觀塘綫', en: 'Kwun Tong Line', color: '#00AB4E', textLight: true },
  ISL: { zh: '港島綫', en: 'Island Line', color: '#0075C9', textLight: true },
  EAL: { zh: '東鐵綫', en: 'East Rail Line', color: '#53B7E8', textLight: false },
  TML: { zh: '屯馬綫', en: 'Tuen Ma Line', color: '#9A3820', textLight: true },
  TCL: { zh: '東涌綫', en: 'Tung Chung Line', color: '#F7943E', textLight: false },
  AEL: { zh: '機場快綫', en: 'Airport Express', color: '#00888A', textLight: true },
  TKL: { zh: '將軍澳綫', en: 'Tseung Kwan O Line', color: '#7D499D', textLight: true },
  SIL: { zh: '南港島綫', en: 'South Island Line', color: '#CBD300', textLight: false },
  DRL: { zh: '迪士尼綫', en: 'Disneyland Resort', color: '#F173AC', textLight: false },
};

export function isFerryOperator(co: OperatorCode[]): boolean {
  return co.some((c) => c === 'sunferry' || c === 'fortuneferry' || c === 'hkkf');
}

export function isLwbRoute(route: string, co: OperatorCode[]): boolean {
  if (!co.includes('kmb')) return false;
  if (/^(A|E|S|NA)\d/i.test(route)) return true;
  if (/^(N30|N31|N42|N64|R8|R33|R42|X33|X36|X40|X43|X47)/i.test(route)) return true;
  return false;
}

export function getOperatorStyle(co: OperatorCode[], route: string): OperatorBadgeStyle {
  if (co.includes('mtr')) {
    const line = MTR_LINE_META[route.toUpperCase()];
    return {
      labelZh: line ? line.zh : '港鐵',
      labelEn: line ? line.en : 'MTR',
      bgClass: 'bg-[#1D1D22] dark:bg-[#2C2C30]',
      textClass: 'text-white',
      dotColor: line?.color ?? '#A31F34',
    };
  }
  if (co.includes('lightRail')) {
    return {
      labelZh: '輕鐵',
      labelEn: 'Light Rail',
      bgClass: 'bg-[#D3A809]/15 dark:bg-[#D3A809]/25',
      textClass: 'text-[#8F7000] dark:text-[#F7CA2A]',
      dotColor: '#D3A809',
    };
  }
  if (co.includes('lrtfeeder')) {
    return {
      labelZh: '港鐵巴士',
      labelEn: 'MTR Bus',
      bgClass: 'bg-[#1C3F94]/12 dark:bg-[#3B6CE6]/25',
      textClass: 'text-[#1C3F94] dark:text-[#7EA3FF]',
      dotColor: '#2553C2',
    };
  }
  if (co.includes('gmb')) {
    return {
      labelZh: '專線小巴',
      labelEn: 'Green Minibus',
      bgClass: 'bg-[#00843D]/12 dark:bg-[#10B981]/25',
      textClass: 'text-[#006B31] dark:text-[#34D399]',
      dotColor: '#00843D',
    };
  }
  if (co.includes('nlb')) {
    return {
      labelZh: '嶼巴',
      labelEn: 'NLB',
      bgClass: 'bg-[#007B83]/12 dark:bg-[#14B8A6]/25',
      textClass: 'text-[#00646A] dark:text-[#2DD4BF]',
      dotColor: '#007B83',
    };
  }
  if (co.includes('sunferry')) {
    return {
      labelZh: '新渡輪',
      labelEn: 'Sun Ferry',
      bgClass: 'bg-sky-500/14 dark:bg-sky-500/25',
      textClass: 'text-sky-700 dark:text-sky-300',
      dotColor: '#0284C7',
    };
  }
  if (co.includes('fortuneferry')) {
    return {
      labelZh: '富裕小輪',
      labelEn: 'Fortune Ferry',
      bgClass: 'bg-cyan-500/14 dark:bg-cyan-500/25',
      textClass: 'text-cyan-700 dark:text-cyan-300',
      dotColor: '#0891B2',
    };
  }
  if (co.includes('hkkf')) {
    return {
      labelZh: '港九小輪',
      labelEn: 'HKKF',
      bgClass: 'bg-indigo-500/14 dark:bg-indigo-500/25',
      textClass: 'text-indigo-700 dark:text-indigo-300',
      dotColor: '#4F46E5',
    };
  }
  if (co.includes('kmb') && co.includes('ctb')) {
    return {
      labelZh: '九巴・城巴',
      labelEn: 'KMB · CTB',
      bgClass:
        'bg-gradient-to-r from-[#E30613]/14 to-[#F59E0B]/20 dark:from-[#E30613]/30 dark:to-[#F59E0B]/30',
      textClass: 'text-[#B91C1C] dark:text-[#FCD34D]',
      dotColor: '#E30613',
    };
  }
  if (co.includes('kmb')) {
    if (isLwbRoute(route, co)) {
      return {
        labelZh: '龍運',
        labelEn: 'LWB',
        bgClass: 'bg-[#F37021]/14 dark:bg-[#F37021]/25',
        textClass: 'text-[#C2510D] dark:text-[#FB923C]',
        dotColor: '#F37021',
      };
    }
    return {
      labelZh: '九巴',
      labelEn: 'KMB',
      bgClass: 'bg-[#E30613]/12 dark:bg-[#E30613]/25',
      textClass: 'text-[#C80510] dark:text-[#F87171]',
      dotColor: '#E30613',
    };
  }
  if (co.includes('ctb')) {
    return {
      labelZh: '城巴',
      labelEn: 'Citybus',
      bgClass: 'bg-[#F5B800]/20 dark:bg-[#FACC15]/22',
      textClass: 'text-[#8A6300] dark:text-[#FDE047]',
      dotColor: '#F5B800',
    };
  }
  return {
    labelZh: '渡輪',
    labelEn: 'Ferry',
    bgClass: 'bg-sky-500/14 dark:bg-sky-500/25',
    textClass: 'text-sky-700 dark:text-sky-300',
    dotColor: '#0284C7',
  };
}

export function getDisplayRouteLabel(route: string, co: OperatorCode[]): string {
  if (co.includes('mtr')) {
    return MTR_LINE_META[route.toUpperCase()]?.zh ?? route;
  }
  if (isFerryOperator(co) && /^\d{4,}$/.test(route)) {
    return '渡輪';
  }
  return route;
}

export function matchesModeFilter(co: OperatorCode[], mode: TransitModeFilter): boolean {
  if (mode === 'all' || mode === 'recent') return true;
  if (mode === 'bus') {
    return co.some((c) => c === 'kmb' || c === 'ctb' || c === 'nlb' || c === 'lrtfeeder');
  }
  if (mode === 'kmb') return co.includes('kmb');
  if (mode === 'ctb') return co.includes('ctb');
  if (mode === 'nlb') return co.includes('nlb');
  if (mode === 'minibus') return co.includes('gmb');
  if (mode === 'mtr') return co.includes('mtr');
  if (mode === 'lrt') return co.includes('lightRail');
  if (mode === 'ferry') return isFerryOperator(co);
  return true;
}

export function compareRouteNumbers(a: string, b: string): number {
  const parse = (r: string) => {
    const m = r.match(/^([A-Za-z]*)(\d+)(.*)$/);
    if (!m) return { prefix: 'ZZZ', num: 99999, suffix: r };
    return { prefix: m[1].toUpperCase(), num: parseInt(m[2], 10), suffix: m[3].toUpperCase() };
  };
  const pa = parse(a);
  const pb = parse(b);
  if (pa.prefix !== pb.prefix) {
    if (pa.prefix === '') return -1;
    if (pb.prefix === '') return 1;
    return pa.prefix.localeCompare(pb.prefix);
  }
  if (pa.num !== pb.num) return pa.num - pb.num;
  return pa.suffix.localeCompare(pb.suffix);
}

export function formatSingleOperator(co: string): string {
  switch (co) {
    case 'kmb':
      return '九巴';
    case 'ctb':
      return '城巴';
    case 'nlb':
      return '嶼巴';
    case 'gmb':
      return '小巴';
    case 'mtr':
      return '港鐵';
    case 'lightRail':
      return '輕鐵';
    case 'lrtfeeder':
      return '港鐵巴士';
    case 'sunferry':
      return '新渡輪';
    case 'fortuneferry':
      return '富裕小輪';
    case 'hkkf':
      return '港九小輪';
    default:
      return co.toUpperCase();
  }
}
