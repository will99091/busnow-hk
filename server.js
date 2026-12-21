import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import express from 'express';
import compression from 'compression';
import { fetchEtas } from 'hk-bus-eta';

// Prefer IPv4 so HK gov APIs (KMB, MTR Bus, TD XML, etc.) never stall on IPv6
dns.setDefaultResultOrder('ipv4first');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PKG_VERSION = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
    return pkg?.version ? `v${pkg.version}` : 'v1.1.4';
  } catch {
    return 'v1.1.4';
  }
})();

const DATA_URL = 'https://hkbus.github.io/hk-bus-crawling/routeFareList.min.json';
const TD_TRAFFIC_V1_URL = 'https://resource.data.one.gov.hk/td/tc/specialtrafficnews.xml';
const TD_TRAFFIC_V2_URL = 'https://www.td.gov.hk/tc/special_news/trafficnews.xml';
const RTHK_TRAFFIC_URL = 'https://programme.rthk.hk/channel/radio/trafficnews/index.php';
const CR881903_TRAFFIC_URL = 'https://www.881903.com/news/traffic';
const TD_DETECTOR_XML_URL = 'https://resource.data.one.gov.hk/td/traffic-detectors/rawSpeedVol-all.xml';
const TD_JOURNEY_TIME_URL = 'https://resource.data.one.gov.hk/td/jss/Journeytimev2.xml';
const TD_DETECTOR_CSV_URL =
  'https://static.data.gov.hk/td/traffic-data-strategic-major-roads/info/traffic_speed_volume_occ_info.csv';
const BUNDLED_DETECTORS_CSV_PATH = path.join(__dirname, 'data', 'td_detectors.csv');
const BUNDLED_GZ_PATH = path.join(__dirname, 'data', 'routeFareList.min.json.gz');
const DIST_DIR = path.join(__dirname, 'dist');
const REFRESH_INTERVAL_MS = 12 * 60 * 60 * 1000;
const TRAFFIC_REFRESH_MS = 2 * 60 * 1000; // Refresh multi-source HK traffic every 2 minutes
const TRAFFIC_SOURCE_CACHE_MAX_AGE_MS = 10 * 60 * 1000;
const ETA_CACHE_TTL_MS = 10 * 1000;
const EARTH_RADIUS_M = 6371000;
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

const FERRY_OPERATORS = new Set(['sunferry', 'fortuneferry', 'hkkf']);

const MTR_LINE_NAMES = {
  TWL: { zh: '荃灣綫', en: 'Tsuen Wan Line' },
  KTL: { zh: '觀塘綫', en: 'Kwun Tong Line' },
  ISL: { zh: '港島綫', en: 'Island Line' },
  EAL: { zh: '東鐵綫', en: 'East Rail Line' },
  TML: { zh: '屯馬綫', en: 'Tuen Ma Line' },
  TCL: { zh: '東涌綫', en: 'Tung Chung Line' },
  AEL: { zh: '機場快綫', en: 'Airport Express' },
  TKL: { zh: '將軍澳綫', en: 'Tseung Kwan O Line' },
  SIL: { zh: '南港島綫', en: 'South Island Line' },
  DRL: { zh: '迪士尼綫', en: 'Disneyland Resort Line' },
};

// Major Hong Kong corridors, tunnels, bridges, and trunk roads for traffic congestion matching
// Sorted descending by length so specific names match before shorter substrings.
const HK_TRAFFIC_CORRIDORS = [
  '紅磡海底隧道', '海底隧道', '紅隧',
  '東區海底隧道', '東隧',
  '西區海底隧道', '西隧',
  '獅子山隧道公路', '獅子山隧道', '獅隧',
  '大老山隧道', '城門隧道公路', '城門隧道', '大欖隧道', '香港仔隧道', '將軍澳隧道',
  '將軍澳藍田隧道', '將藍隧道', '尖山隧道', '沙田嶺隧道', '啟德隧道', '長青隧道', '南灣隧道',
  '龍山隧道', '長山隧道',
  '中環灣仔繞道', '觀塘繞道', '馬鞍山繞道', '粉嶺繞道',
  '西九龍走廊西', '西九龍走廊', '西九龍公路',
  '青朗公路', '長青公路', '青葵公路', '青沙公路',
  '屯門公路', '吐露港公路', '粉嶺公路', '新田公路', '元朗公路', '北大嶼山公路', '港深西部公路',
  '青馬大橋', '汀九橋', '昂船洲大橋', '汲水門大橋', '深圳灣公路大橋', '長青橋', '美孚橋',
  '龍翔道', '呈祥道',
  '大埔公路沙田段', '大埔公路大埔滘段', '大埔公路馬料水段', '大埔公路元洲仔段', '大埔公路',
  '青山公路元朗段', '青山公路洪水橋段', '青山公路屏山段', '青山公路藍地段',
  '青山公路葵涌段', '青山公路荃灣段', '青山公路',
  '觀塘道', '彌敦道', '亞皆老街', '界限街',
  '太子道東', '太子道西', '太子道', '告士打道', '干諾道西天橋', '干諾道中', '干諾道西', '干諾道',
  '德輔道中', '紅棉路', '夏愨道', '花園道', '梳士巴利道', '佐敦道',
  '軒尼詩道', '英皇道', '維園道', '東區走廊', '薄扶林道',
  '新清水灣道', '清水灣道', '葵涌道', '葵涌交匯處', '葵涌交滙處', '窩打老道', '公主道',
  '漆咸道北', '漆咸道南', '漆咸道', '康莊道', '加士居道', '啟福道',
  '長沙灣道', '荔枝角道', '渡船街', '堅拿道天橋', '堅拿道', '黃泥涌峽天橋',
  '黃竹坑道', '香港仔海旁道', '石排灣道', '馬鞍山路',
  '沙田路', '大老山公路', '大涌橋路', '荃灣路', '青衣北橋', '青衣南橋',
  '皇珠路', '青田路', '朗天路', '象鼻山路', '將軍澳道', '汀角路', '廣東道', '裕東路', '大帽山道',
].sort((a, b) => b.length - a.length);

function canonicalizeRoad(road) {
  const r = String(road || '').trim();
  if (!r) return '';
  if (r === '紅隧' || r === '海底隧道') return '紅磡海底隧道';
  if (r === '東隧') return '東區海底隧道';
  if (r === '西隧') return '西區海底隧道';
  if (r === '獅隧' || r === '獅子山隧道公路') return '獅子山隧道';
  if (r === '將藍隧道') return '將軍澳藍田隧道';
  if (r === '城門隧道公路') return '城門隧道';
  if (r === '西九龍走廊西') return '西九龍走廊';
  if (r === '漆咸道北' || r === '漆咸道南') return '漆咸道';
  if (r === '干諾道中' || r === '干諾道西' || r === '干諾道西天橋') return '干諾道';
  if (r.startsWith('大埔公路')) return '大埔公路';
  if (r.startsWith('青山公路')) return '青山公路';
  if (r === '葵涌交匯處' || r === '葵涌交滙處') return '葵涌道';
  if (r === '堅拿道天橋') return '堅拿道';
  return r;
}

const TRAFFIC_KEYWORDS_REGEX =
  /塞車|擠塞|交通繁忙|車龍|龍尾|交通意外|壞車|封閉|封路|改道|延誤|受阻|行車緩慢|車多|慢駛|慢車|慢線|快線|中線|暫停服務|服務受阻|班次延誤|臨時交通|水管爆裂|道路事故|交通消息/;
const HSR_EXCLUDE_REGEX = /高速鐵路|高鐵|內地鐵路|西九龍站前往|12306|便民安排預告/;

const SC_TO_TC_PAIRS = [
  ['观', '觀'], ['湾', '灣'], ['铜', '銅'], ['锣', '鑼'], ['东', '東'],
  ['铁', '鐵'], ['线', '綫'], ['轻', '輕'], ['场', '場'], ['机', '機'],
  ['岛', '島'], ['龙', '龍'], ['红', '紅'], ['蓝', '藍'], ['马', '馬'],
  ['军', '軍'], ['坚', '堅'], ['环', '環'], ['乐', '樂'], ['黄', '黃'],
  ['钻', '鑽'], ['云', '雲'], ['启', '啟'], ['凤', '鳳'], ['宝', '寶'],
  ['调', '調'], ['岭', '嶺'], ['鸭', '鴨'], ['华', '華'], ['后', '後'],
  ['钟', '鐘'], ['长', '長'], ['窝', '窩'], ['围', '圍'], ['罗', '羅'],
  ['门', '門'], ['锦', '錦'], ['屿', '嶼'], ['总', '總'], ['码', '碼'],
  ['头', '頭'], ['广', '廣'], ['医', '醫'], ['学', '學'], ['桥', '橋'],
  ['号', '號'], ['车', '車'], ['园', '園'], ['楼', '樓'], ['旧', '舊'],
  ['区', '區'], ['办', '辦'], ['经', '經'], ['轮', '輪'], ['渡', '渡'],
];

function normalizeSearchQuery(str) {
  let out = String(str || '').trim().toLowerCase();
  for (const [sc, tc] of SC_TO_TC_PAIRS) {
    if (out.includes(sc)) out = out.replaceAll(sc, tc);
  }
  return out;
}

function compareRouteNumbers(a, b) {
  const parse = (r) => {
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

function matchesMode(co, mode) {
  if (!mode || mode === 'all') return true;
  if (mode === 'bus') return co.some((c) => c === 'kmb' || c === 'ctb' || c === 'nlb' || c === 'lrtfeeder');
  if (mode === 'kmb') return co.includes('kmb');
  if (mode === 'ctb') return co.includes('ctb');
  if (mode === 'nlb') return co.includes('nlb');
  if (mode === 'minibus') return co.includes('gmb');
  if (mode === 'mtr') return co.includes('mtr');
  if (mode === 'lrt') return co.includes('lightRail');
  if (mode === 'ferry') return co.some((c) => FERRY_OPERATORS.has(c));
  return true;
}

function getPrimaryStops(routeEntry) {
  const coList = routeEntry.co || [];
  for (const c of coList) {
    if (routeEntry.stops?.[c]?.length) {
      return routeEntry.stops[c];
    }
  }
  const firstKey = Object.keys(routeEntry.stops || {})[0];
  return firstKey ? routeEntry.stops[firstKey] || [] : [];
}

function isHongKongHolidayToday(holidays) {
  const nowHk = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Hong_Kong' }));
  if (nowHk.getDay() === 0) return true;
  const yyyy = nowHk.getFullYear();
  const mm = String(nowHk.getMonth() + 1).padStart(2, '0');
  const dd = String(nowHk.getDate()).padStart(2, '0');
  const yyyymmdd = `${yyyy}${mm}${dd}`;
  if (Array.isArray(holidays) && holidays.includes(yyyymmdd)) return true;
  return false;
}

function getCurrentBoardingFare(routeEntry, seq, holidays) {
  const isHoliday = isHongKongHolidayToday(holidays);
  const holidayFares = Array.isArray(routeEntry.faresHoliday) ? routeEntry.faresHoliday : null;
  const normalFares = Array.isArray(routeEntry.fares) ? routeEntry.fares : null;
  const raw =
    (isHoliday && holidayFares && holidayFares[seq] !== undefined && holidayFares[seq] !== null
      ? holidayFares[seq]
      : normalFares?.[seq]) ?? null;
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim();
  if (!str || str === '0' || str === '0.0' || str === '0.00') return null;
  return str;
}

let transitState = {
  db: null,
  routesLite: [],
  routeLiteByKey: new Map(),
  routesLiteJson: '[]',
  stopSearchList: [],
  variantsByRouteCo: new Map(),
  routeCorridors: new Map(),
  updatedAt: 0,
};

function formatScheduleHhmm(s) {
  if (!s || s.length !== 4) return s || '';
  let hh = parseInt(s.slice(0, 2), 10);
  const mm = s.slice(2, 4);
  if (!Number.isFinite(hh)) return s;
  if (hh >= 24) hh -= 24;
  return `${String(hh).padStart(2, '0')}:${mm}`;
}

function summarizeServiceDays(bits) {
  if (!Array.isArray(bits) || bits.length < 7) return '';
  const str = bits.map((x) => (Number(x) ? '1' : '0')).join('');
  if (str === '1111111') return '每日';
  if (str === '0111111') return '一至六';
  if (str === '0111110') return '一至五';
  if (str === '1000000') return '日及假期';
  if (str === '1000001') return '六日及假期';
  if (str === '0000001') return '星期六';
  const names = ['日', '一', '二', '三', '四', '五', '六'];
  const picked = [];
  for (let i = 1; i <= 6; i++) {
    if (str[i] === '1') picked.push(names[i]);
  }
  if (str[0] === '1') picked.push('日/假');
  return picked.length > 0 ? `星期${picked.join('、')}` : '';
}

function summarizeRouteFreq(freq, serviceDayMap) {
  if (!freq || typeof freq !== 'object') return '';
  const entries = Object.entries(freq);
  if (entries.length === 0) return '';

  const parts = [];
  let totalFixed = 0;
  let hasInterval = false;
  const combinedMask = [0, 0, 0, 0, 0, 0, 0];
  let minStart = 9999;
  let maxEnd = -1;

  for (const [dayCode, schedule] of entries) {
    const bits = serviceDayMap?.[dayCode];
    if (Array.isArray(bits)) {
      for (let idx = 0; idx < 7; idx++) {
        if (Number(bits[idx])) combinedMask[idx] = 1;
      }
    }
    const dayLabel = summarizeServiceDays(bits);
    if (!schedule || typeof schedule !== 'object') continue;
    const times = Object.keys(schedule).sort();
    if (times.length === 0) continue;

    let groupHasInterval = false;
    for (const t of times) {
      const n = parseInt(t, 10);
      if (Number.isFinite(n)) {
        if (n < minStart) minStart = n;
        if (n > maxEnd) maxEnd = n;
      }
      const val = schedule[t];
      if (Array.isArray(val) && val[0]) {
        groupHasInterval = true;
        hasInterval = true;
        const endN = parseInt(val[0], 10);
        if (Number.isFinite(endN) && endN > maxEnd) maxEnd = endN;
      }
    }
    if (!groupHasInterval) totalFixed += times.length;
    parts.push({ dayLabel, times, groupHasInterval });
  }

  if (parts.length === 0) return '';

  // Specific sparse fixed departures (<= 4 total across all day types): show exact times
  if (!hasInterval && totalFixed > 0 && totalFixed <= 4) {
    return parts
      .map((p) => `${p.dayLabel ? `${p.dayLabel} ` : ''}${p.times.map(formatScheduleHhmm).join('、')}`)
      .join(' · ');
  }

  // Moderate fixed-departure timetable (each day group <= 8 departures): show per-day counts clearly
  if (!hasInterval && parts.every((p) => p.times.length <= 8)) {
    if (parts.length === 1) {
      const p = parts[0];
      const span = `${formatScheduleHhmm(p.times[0])}–${formatScheduleHhmm(p.times[p.times.length - 1])}`;
      return `${p.dayLabel ? `${p.dayLabel} ` : ''}${span}（${p.times.length}班）`;
    }
    return parts
      .map((p) => `${p.dayLabel ? `${p.dayLabel} ` : ''}${p.times.length}班`)
      .join(' · ');
  }

  const dayAll = summarizeServiceDays(combinedMask);
  const span =
    minStart < 9999 && maxEnd >= 0
      ? `${formatScheduleHhmm(String(minStart).padStart(4, '0'))}–${formatScheduleHhmm(String(maxEnd).padStart(4, '0'))}`
      : '';
  return [dayAll, span].filter(Boolean).join(' ');
}

function cleanViaStopLabel(zh) {
  return String(zh || '')
    .trim()
    .replace(/[(（][^()（）]{1,12}[)）]/g, '')
    .replace(/\s*[,，]\s*.*$/g, '')
    .trim();
}

function pickViaClusterRep(names) {
  const preferred = names.find((n) =>
    /(懲教所|街市|總站|碼頭|醫院|中學|學校|大學|廣場|中心|海洋公園|機場|口岸|邨)/.test(n)
  );
  if (preferred) return preferred;
  return [...names].sort((a, b) => a.length - b.length)[0];
}

function buildIndexes(db) {
  const routeList = db.routeList || {};
  const stopList = db.stopList || {};
  const routesLite = [];
  const routeLiteByKey = new Map();
  const variantsByRouteCo = new Map();
  const sameDirGroups = new Map();
  const stopNamesByKey = new Map();
  const stopToRoutes = new Map();
  const routeCorridors = new Map();

  for (const [key, r] of Object.entries(routeList)) {
    const primaryStops = getPrimaryStops(r);
    const fare = getCurrentBoardingFare(r, 0, db.holidays) ?? undefined;
    const item = {
      key,
      route: r.route,
      co: r.co || [],
      orig: r.orig || { zh: '', en: '' },
      dest: r.dest || { zh: '', en: '' },
      serviceType: String(r.serviceType || '1'),
      fare,
      stopCount: primaryStops.length,
    };
    routesLite.push(item);
    routeLiteByKey.set(key, item);

    const groupId = `${r.route}::${(r.co || []).join(',')}`;
    const arr = variantsByRouteCo.get(groupId);
    if (arr) arr.push(item);
    else variantsByRouteCo.set(groupId, [item]);

    const sameDirKey = `${groupId}::${item.orig.zh}::${item.dest.zh}`;
    const sdArr = sameDirGroups.get(sameDirKey);
    if (sdArr) sdArr.push({ item, raw: r });
    else sameDirGroups.set(sameDirKey, [{ item, raw: r }]);

    // Precompute corridor & landmark keywords along this route for accurate traffic alert matching
    const textParts = [r.orig?.zh || '', r.dest?.zh || ''];
    const cleanStops = [];
    for (let seq = 0; seq < primaryStops.length; seq++) {
      const stopId = primaryStops[seq];
      const stopInfo = stopList[stopId];
      if (!stopInfo) continue;
      if (stopInfo.name?.zh) {
        textParts.push(stopInfo.name.zh);
        const cleaned = cleanViaStopLabel(stopInfo.name.zh);
        if (cleaned) cleanStops.push(cleaned);
      }

      let list = stopToRoutes.get(stopId);
      if (!list) {
        list = [];
        stopToRoutes.set(stopId, list);
      }
      list.push({
        key,
        route: r.route,
        co: r.co || [],
        dest: r.dest || { zh: '', en: '' },
        orig: r.orig || { zh: '', en: '' },
        serviceType: String(r.serviceType || '1'),
        seq,
      });
    }
    stopNamesByKey.set(key, cleanStops);

    const joinedRouteText = textParts.join(' ');
    const matchedCorridors = [];
    for (const c of HK_TRAFFIC_CORRIDORS) {
      if (joinedRouteText.includes(c)) matchedCorridors.push(c);
    }
    routeCorridors.set(key, matchedCorridors);
  }

  // Enrich multi-variant same-direction groups (e.g. NLB 1, CTB 1, KMB 107) with viaSummary & freqSummary
  for (const [sameDirKey, members] of sameDirGroups.entries()) {
    if (members.length <= 1) continue;

    members.sort((a, b) => {
      const sa = Number(a.item.serviceType);
      const sb = Number(b.item.serviceType);
      if (Number.isFinite(sa) && Number.isFinite(sb) && sa !== sb) return sa - sb;
      return a.item.serviceType.localeCompare(b.item.serviceType);
    });

    const stopSets = members.map((m) => new Set(stopNamesByKey.get(m.item.key) || []));
    const varStopPatterns = new Map();

    for (const m of members) {
      const names = stopNamesByKey.get(m.item.key) || [];
      for (const name of names) {
        if (!name || varStopPatterns.has(name)) continue;
        if (stopSets.every((s) => s.has(name))) continue;
        const pattern = stopSets.map((s) => (s.has(name) ? '1' : '0')).join('');
        varStopPatterns.set(name, pattern);
      }
    }

    const patternClusters = new Map();
    for (const [name, pattern] of varStopPatterns.entries()) {
      const list = patternClusters.get(pattern);
      if (list) list.push(name);
      else patternClusters.set(pattern, [name]);
    }

    const clusters = [];
    for (const [pattern, names] of patternClusters.entries()) {
      clusters.push({ pattern, rep: pickViaClusterRep(names) });
    }

    members.forEach((m, idx) => {
      const included = [];
      const excluded = [];
      const seenInc = new Set();
      const seenExc = new Set();

      for (const c of clusters) {
        if (c.pattern[idx] === '1') {
          if (!seenInc.has(c.rep)) {
            seenInc.add(c.rep);
            included.push(c.rep);
          }
        } else if (!seenExc.has(c.rep)) {
          seenExc.add(c.rep);
          excluded.push(c.rep);
        }
      }

      let viaSummary = '';
      if (included.length > 0 && included.length <= 3) {
        viaSummary = `經 ${included.join('、')}`;
      } else if (included.length > 3) {
        viaSummary = `經 ${included.slice(0, 2).join('、')}等`;
      } else if (excluded.length > 0) {
        viaSummary = `不經 ${excluded.slice(0, 2).join('、')}${excluded.length > 2 ? '等' : ''}`;
      }

      let freqSummary = summarizeRouteFreq(m.raw.freq, db.serviceDayMap);
      if (!freqSummary && m.item.serviceType === '1' && excluded.length === 0 && included.length > 0) {
        freqSummary = '常規全站';
      } else if (!freqSummary && m.item.serviceType === '1') {
        freqSummary = '常規班次';
      }

      m.item.variantGroupKey = sameDirKey;
      m.item.variantCount = members.length;
      if (viaSummary) m.item.viaSummary = viaSummary;
      if (freqSummary) m.item.freqSummary = freqSummary;
    });
  }

  routesLite.sort((a, b) => {
    const cmp = compareRouteNumbers(a.route, b.route);
    if (cmp !== 0) return cmp;
    const origCmp = a.orig.zh.localeCompare(b.orig.zh, 'zh-Hant');
    if (origCmp !== 0) return origCmp;
    const destCmp = a.dest.zh.localeCompare(b.dest.zh, 'zh-Hant');
    if (destCmp !== 0) return destCmp;
    const sa = Number(a.serviceType);
    const sb = Number(b.serviceType);
    if (Number.isFinite(sa) && Number.isFinite(sb) && sa !== sb) return sa - sb;
    return a.serviceType.localeCompare(b.serviceType);
  });

  const stopSearchList = [];
  const nextStopLandmarks = [];
  const seenLandmarkByZh = new Map();
  for (const [stopId, stopInfo] of Object.entries(stopList)) {
    const serving = stopToRoutes.get(stopId);
    if (!serving || serving.length === 0) continue;
    const zh = stopInfo.name?.zh || '';
    const en = stopInfo.name?.en || '';
    const lat = Number(stopInfo.location?.lat ?? 0);
    const lng = Number(stopInfo.location?.lng ?? 0);
    stopSearchList.push({
      stopId,
      name: { zh, en },
      searchKey: `${zh.toLowerCase()} ${en.toLowerCase()}`,
      lat,
      lng,
      routes: serving,
    });
    if (zh && (lat || lng)) {
      const existingClusters = seenLandmarkByZh.get(zh);
      if (!existingClusters) {
        const entry = { zh, lat, lng, count: 1 };
        seenLandmarkByZh.set(zh, [entry]);
        nextStopLandmarks.push(entry);
      } else {
        const near = existingClusters.find((c) => haversineMeters(c.lat, c.lng, lat, lng) <= 1000);
        if (near) {
          near.lat = (near.lat * near.count + lat) / (near.count + 1);
          near.lng = (near.lng * near.count + lng) / (near.count + 1);
          near.count += 1;
        } else {
          const entry = { zh, lat, lng, count: 1 };
          existingClusters.push(entry);
          nextStopLandmarks.push(entry);
        }
      }
    }
  }
  stopLandmarkList = nextStopLandmarks.map(({ zh, lat, lng }) => ({ zh, lat, lng }));

  transitState = {
    db,
    routesLite,
    routeLiteByKey,
    routesLiteJson: JSON.stringify({ routes: routesLite, updatedAt: Date.now() }),
    stopSearchList,
    variantsByRouteCo,
    routeCorridors,
    updatedAt: Date.now(),
  };
}

function loadBundledDataset() {
  try {
    if (fs.existsSync(BUNDLED_GZ_PATH)) {
      const raw = zlib.gunzipSync(fs.readFileSync(BUNDLED_GZ_PATH)).toString('utf8');
      const parsed = JSON.parse(raw);
      if (parsed && parsed.routeList && parsed.stopList) {
        buildIndexes(parsed);
        console.log(
          `Loaded bundled HK transit dataset: ${transitState.routesLite.length} routes, ${transitState.stopSearchList.length} stops`
        );
        return true;
      }
    }
  } catch (err) {
    console.error('Failed loading bundled dataset:', err);
  }
  return false;
}

async function refreshDatasetFromUpstream() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const res = await fetch(DATA_URL, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const parsed = await res.json();
    if (parsed && parsed.routeList && parsed.stopList && Object.keys(parsed.routeList).length > 1000) {
      buildIndexes(parsed);
      console.log(`Refreshed HK transit dataset: ${transitState.routesLite.length} routes`);
    }
  } catch (err) {
    console.warn('Upstream transit dataset refresh skipped:', err?.message || err);
  }
}

// --- Multi-Source Real-Time HK Traffic Congestion & Incident Engine ---
// Sources: TD Special Traffic News v2, TD Special Traffic News v1, RTHK 交通消息,
//          Commercial Radio 881903 馬路的事, TD Live Traffic Detectors (807 sensors),
//          and TD Journey Time Indicators v2.
let trafficState = {
  incidents: [],
  detectorIncidents: [],
  sourceCounts: {
    tdV2: 0,
    tdV1: 0,
    rthk: 0,
    cr881903: 0,
    detectors: 0,
    jtis: 0,
  },
  fetchedAt: 0,
};

let lastSourceCache = {
  tdV2: { items: [], clears: [], ts: 0 },
  tdV1: { items: [], clears: [], ts: 0 },
  rthk: { items: [], clears: [], ts: 0 },
  cr881903: { items: [], clears: [], ts: 0 },
  detectors: { items: [], ts: 0 },
  jtis: { items: [], ts: 0 },
};

let detectorMetaMap = new Map();
let detectorGrid = new Map();
let detectorsByCanonicalRoad = new Map();
let stopLandmarkList = [];

function parseCsvLine(line) {
  const fields = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function loadDetectorMetadataFromCsv(csvText) {
  const map = new Map();
  const grid = new Map();
  const byRoad = new Map();
  const lines = String(csvText || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return false;

  const header = parseCsvLine(lines[0]).map((h) => h.trim());
  const idxId = header.indexOf('AID_ID_Number');
  const idxDistrict = header.indexOf('District');
  const idxRoadTc = header.indexOf('Road_TC');
  const idxLat = header.indexOf('Latitude');
  const idxLng = header.indexOf('Longitude');
  const idxDir = header.indexOf('Direction');
  const idxRot = header.indexOf('Rotation');
  if (idxId === -1 || idxRoadTc === -1 || idxLat === -1 || idxLng === -1) return false;

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const id = (cols[idxId] || '').trim();
    const roadTc = (cols[idxRoadTc] || '').trim();
    const lat = Number(cols[idxLat]);
    const lng = Number(cols[idxLng]);
    const rotation = idxRot !== -1 ? Number(cols[idxRot]) : NaN;
    if (!id || !roadTc || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const roadBase = roadTc.split('近')[0].split('-')[0].trim();
    const canonicalRoad = canonicalizeRoad(roadBase);
    const entry = {
      id,
      district: idxDistrict !== -1 ? (cols[idxDistrict] || '').trim() : '',
      roadTc,
      roadBase,
      canonicalRoad,
      lat,
      lng,
      direction: idxDir !== -1 ? (cols[idxDir] || '').trim() : '',
      rotation: Number.isFinite(rotation) ? ((rotation % 360) + 360) % 360 : null,
    };
    map.set(id, entry);

    const gKey = `${Math.floor(lat * 100)}_${Math.floor(lng * 100)}`;
    const list = grid.get(gKey);
    if (list) list.push(entry);
    else grid.set(gKey, [entry]);

    if (canonicalRoad) {
      const roadList = byRoad.get(canonicalRoad);
      const roadItem = { roadTc, lat, lng };
      if (roadList) roadList.push(roadItem);
      else byRoad.set(canonicalRoad, [roadItem]);
    }
  }

  if (map.size > 0) {
    detectorMetaMap = map;
    detectorGrid = grid;
    detectorsByCanonicalRoad = byRoad;
    return true;
  }
  return false;
}

function loadBundledDetectors() {
  try {
    if (fs.existsSync(BUNDLED_DETECTORS_CSV_PATH)) {
      const csvText = fs.readFileSync(BUNDLED_DETECTORS_CSV_PATH, 'utf8');
      if (loadDetectorMetadataFromCsv(csvText)) {
        console.log(`Loaded bundled TD traffic detectors: ${detectorMetaMap.size}`);
      }
    }
  } catch (err) {
    console.warn('Failed loading bundled TD detectors CSV:', err?.message || err);
  }
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function extractXmlTag(block, tag) {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i');
  const m = block.match(re);
  return m ? decodeXmlEntities(m[1]).trim() : '';
}

function parseHktIsoToMs(str) {
  const s = String(str || '').trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2}(?::\d{2})?)/);
  if (!m) return 0;
  const timePart = m[2].length === 5 ? `${m[2]}:00` : m[2];
  const ms = Date.parse(`${m[1]}T${timePart}+08:00`);
  return Number.isFinite(ms) ? ms : 0;
}

function parseTdV1DateToMs(str) {
  const s = String(str || '').trim();
  const m = s.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})\s*(上午|下午|AM|PM)?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?/i);
  if (!m) return 0;
  const yyyy = m[1];
  const mm = String(m[2]).padStart(2, '0');
  const dd = String(m[3]).padStart(2, '0');
  const mer = (m[4] || '').toUpperCase();
  let hh = parseInt(m[5], 10);
  const min = String(m[6]).padStart(2, '0');
  const sec = String(m[7] || '00').padStart(2, '0');
  if ((mer === '下午' || mer === 'PM') && hh < 12) hh += 12;
  if ((mer === '上午' || mer === 'AM') && hh === 12) hh = 0;
  const ms = Date.parse(`${yyyy}-${mm}-${dd}T${String(hh).padStart(2, '0')}:${min}:${sec}+08:00`);
  return Number.isFinite(ms) ? ms : 0;
}

function parseRthkDateToMs(dateStr, hhmm) {
  if (!dateStr || !hhmm) return 0;
  const ms = Date.parse(`${dateStr}T${hhmm}:00+08:00`);
  return Number.isFinite(ms) ? ms : 0;
}

function formatHktHhmm(ms) {
  if (!ms || !Number.isFinite(ms)) return '';
  try {
    return new Date(ms).toLocaleTimeString('en-GB', {
      timeZone: 'Asia/Hong_Kong',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return '';
  }
}

function getHktDateStr(ms) {
  const d = new Date(ms + 8 * 3600 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function isScheduledNoticeExpired(text, itemTsMs, nowMs) {
  const t = String(text || '');
  const m = t.match(/(?:直至|至)(凌晨|上午|中午|下午|晚上)?\s*(\d{1,2}):(\d{2})/);
  if (!m) return false;
  if (!itemTsMs) return false;
  // Don't expire future-date announcements (e.g. tomorrow/next week notices)
  if (/明日|明天|下週|下周|翌日/.test(t)) return false;

  const mer = m[1] || '';
  let hh = parseInt(m[2], 10);
  const mm = parseInt(m[3], 10);
  if (hh > 23 || mm > 59) return false;
  if (mer === '中午' && hh < 12) hh = 12;
  else if ((mer === '下午' || mer === '晚上') && hh < 12) hh += 12;
  else if (mer === '凌晨' && hh === 12) hh = 0;

  const dateStr = getHktDateStr(itemTsMs);
  let endMs = Date.parse(`${dateStr}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+08:00`);
  if (!Number.isFinite(endMs)) return false;
  // If end clock time is earlier than post time (e.g. posted 23:30 "直至05:00"), roll end time to next day
  if (endMs < itemTsMs - 30 * 60 * 1000) {
    endMs += 24 * 3600 * 1000;
  }
  return nowMs > endMs + 10 * 60 * 1000;
}

const CLEAR_RE =
  /已經清理|已清理|意外清場|已經清場|已清場|已離場|已經離場|已經拖走|已拖走|現已解封|已經解封|已經重開|已重開|全線重開|交通回復正常|交通回復暢順|強風措施取消|已經處理|已處理|清理\)|解封\)/;
const FULL_RECOVER_RE = /交通回復正常|交通回復暢順|全線現已重開|強風措施取消/;
const RESIDUAL_RE = /龍尾|仍然車多|仍然擠塞|仍然繁忙|一帶車多|慢駛|慢車/;

function classifyTrafficUpdate(text, title = '', statusCn = '', statusEn = '') {
  const sCn = String(statusCn || '').trim();
  const sEn = String(statusEn || '').trim().toUpperCase();
  if (sCn === '完結' || sEn === 'CLOSED') return 'cleared';
  const combined = `${title} ${text}`;
  if (FULL_RECOVER_RE.test(combined)) return 'cleared';
  if (CLEAR_RE.test(combined)) {
    return RESIDUAL_RE.test(text) ? 'residual' : 'cleared';
  }
  return 'active';
}

// Representative GPS coordinates for Hong Kong regions/districts used to filter opposite-direction traffic alerts
const HK_DIRECTION_ANCHORS = [
  { names: ['港島', '香港島', '香港', '過海'], lat: 22.279, lng: 114.175 },
  { names: ['中環', '金鐘', '上環', '西隧'], lat: 22.282, lng: 114.158 },
  { names: ['灣仔', '銅鑼灣', '跑馬地', '紅隧'], lat: 22.279, lng: 114.181 },
  { names: ['北角', '鰂魚涌', '太古', '西灣河', '筲箕灣', '柴灣', '小西灣', '港島東', '東隧'], lat: 22.277, lng: 114.230 },
  { names: ['西環', '堅尼地城', '薄扶林', '香港仔', '黃竹坑', '南區'], lat: 22.256, lng: 114.148 },
  { names: ['尖沙咀', '梳士巴利道', '天星碼頭', '尖東'], lat: 22.296, lng: 114.172 },
  { names: ['九龍', '油尖旺', '旺角', '佐敦', '油麻地', '紅磡', '何文田'], lat: 22.313, lng: 114.174 },
  { names: ['九龍東', '觀塘', '九龍灣', '牛頭角', '藍田', '油塘', '秀茂坪'], lat: 22.312, lng: 114.226 },
  { names: ['九龍西', '深水埗', '長沙灣', '荔枝角', '美孚', '石硤尾'], lat: 22.334, lng: 114.152 },
  { names: ['黃大仙', '鑽石山', '彩虹', '慈雲山', '樂富', '九龍塘'], lat: 22.340, lng: 114.194 },
  { names: ['荃灣', '葵涌', '葵青', '葵芳', '青衣'], lat: 22.368, lng: 114.115 },
  { names: ['屯門'], lat: 22.391, lng: 113.972 },
  { names: ['元朗', '天水圍', '錦田'], lat: 22.445, lng: 114.022 },
  { names: ['沙田', '大圍', '火炭', '馬鞍山'], lat: 22.388, lng: 114.200 },
  { names: ['大埔', '大尾督'], lat: 22.450, lng: 114.169 },
  { names: ['粉嶺', '上水', '北區', '落馬洲', '古洞'], lat: 22.495, lng: 114.138 },
  { names: ['將軍澳', '坑口', '寶琳', '調景嶺', '康城', '西貢'], lat: 22.315, lng: 114.265 },
  { names: ['機場', '東涌', '大嶼山', '欣澳', '迪士尼', '港珠澳大橋'], lat: 22.298, lng: 113.935 },
  { names: ['新界'], lat: 22.415, lng: 114.110 },
];

const LANDMARK_STRIP_SUFFIX_RE =
  /(?:一帶|附近|交界|支路|出口|入口|快線|慢線|中線|部分|部份|行車線|對開|對面|天橋底|橋底|方向|有|的|車多|慢駛|慢車|擠塞|塞車|交通|壞車|意外|封路|封閉|受阻|工程|管道|往[\u4e00-\u9fff]*|去[\u4e00-\u9fff]*|出[\u4e00-\u9fff]*|入[\u4e00-\u9fff]*).*$/;
const LANDMARK_GENERIC_RE =
  /^(?:管道|收費廣場|出口|入口|交匯處|交滙處|支路|快線|慢線|中線|行車線|方向|往|現場)$/;

function extractNearLandmark(part) {
  const s = String(part || '').trim();
  if (!s) return '';
  const m =
    s.match(/近\s*([\u4e00-\u9fffA-Za-z0-9]{2,14})/) ||
    s.match(/於\s*([\u4e00-\u9fffA-Za-z0-9]{2,14})/);
  if (!m || !m[1]) return '';
  const cleaned = m[1].replace(LANDMARK_STRIP_SUFFIX_RE, '').trim();
  if (cleaned.length < 2 || LANDMARK_GENERIC_RE.test(cleaned)) return '';
  return cleaned;
}

function averageCoordsAndSpread(points) {
  if (!points.length) return null;
  let sumLat = 0;
  let sumLng = 0;
  for (const p of points) {
    sumLat += p.lat;
    sumLng += p.lng;
  }
  const lat = sumLat / points.length;
  const lng = sumLng / points.length;
  let maxSpreadM = 0;
  for (const p of points) {
    const d = haversineMeters(lat, lng, p.lat, p.lng);
    if (d > maxSpreadM) maxSpreadM = d;
  }
  return { lat, lng, maxSpreadM };
}

function resolvePointsWithCentroid(points, roadCentroid) {
  if (!points.length) return null;
  if (roadCentroid) {
    const withDist = points
      .map((p) => ({ ...p, dist: haversineMeters(roadCentroid.lat, roadCentroid.lng, p.lat, p.lng) }))
      .filter((p) => p.dist <= 10000)
      .sort((a, b) => a.dist - b.dist);
    if (withDist.length > 0) {
      const closest = withDist[0];
      const cluster = withDist.filter(
        (p) => haversineMeters(closest.lat, closest.lng, p.lat, p.lng) <= 800
      );
      const avg = averageCoordsAndSpread(cluster);
      return avg ? { lat: avg.lat, lng: avg.lng } : null;
    }
    return null;
  }
  const avg = averageCoordsAndSpread(points);
  if (avg && avg.maxSpreadM <= 2500) {
    return { lat: avg.lat, lng: avg.lng };
  }
  return null;
}

function resolveLandmarkCoords(landmark, canonicalRoad = '') {
  const raw = String(landmark || '').trim();
  if (raw.length < 2) return null;

  const variantSet = new Set([raw]);
  if (/港鐵站$/.test(raw)) {
    variantSet.add(raw.replace(/港鐵站$/, '站'));
    variantSet.add(raw.replace(/港鐵站$/, ''));
  }
  if (raw.endsWith('站') && raw.length >= 3) {
    variantSet.add(raw.slice(0, -1));
  }
  const variants = Array.from(variantSet).filter((v) => v.length >= 2);
  if (variants.length === 0) return null;

  // Priority 1: Detectors on the same canonical road
  const roadDets = canonicalRoad ? detectorsByCanonicalRoad.get(canonicalRoad) || [] : [];
  if (roadDets.length > 0) {
    const matched = roadDets.filter((d) => variants.some((v) => d.roadTc.includes(v)));
    if (matched.length > 0) {
      const avg = averageCoordsAndSpread(matched);
      if (avg) return { lat: avg.lat, lng: avg.lng };
    }
  }

  const roadCentroid = roadDets.length > 0 ? averageCoordsAndSpread(roadDets) : null;

  // Priority 2: HK transit stop landmarks (exact match first, then substring)
  if (stopLandmarkList.length > 0) {
    const exact = stopLandmarkList.filter((s) => variants.some((v) => s.zh === v));
    const exactRes = resolvePointsWithCentroid(exact, roadCentroid);
    if (exactRes) return exactRes;

    const sub = stopLandmarkList.filter((s) => variants.some((v) => s.zh.includes(v)));
    const subRes = resolvePointsWithCentroid(sub, roadCentroid);
    if (subRes) return subRes;
  }

  // Priority 3: All TD detectors
  if (detectorMetaMap.size > 0) {
    const allMatched = [];
    for (const d of detectorMetaMap.values()) {
      if (variants.some((v) => d.roadTc.includes(v))) {
        allMatched.push(d);
      }
    }
    const detRes = resolvePointsWithCentroid(allMatched, roadCentroid);
    if (detRes) return detRes;
  }

  return null;
}

function extractPrimaryAndTailbackRoads(text, explicitLocationCn = '') {
  const full = String(text || '').trim();
  const parts = full.split(/[，,。]?\s*(?:龍尾[：:︰]|車龍(?:尾|至|排至))/);
  const headPart = parts[0] || full;
  const tailPart = parts.slice(1).join(' ');

  let primaryRoad = '';
  const explicit = String(explicitLocationCn || '').trim();
  if (explicit) {
    primaryRoad =
      HK_TRAFFIC_CORRIDORS.find((c) => explicit.includes(c) || c.includes(explicit)) || explicit;
  }
  if (!primaryRoad) {
    // Pick the earliest matching corridor in headPart (prefer longer match on tie since HK_TRAFFIC_CORRIDORS is length-sorted)
    let bestPos = Infinity;
    for (const c of HK_TRAFFIC_CORRIDORS) {
      const idx = headPart.indexOf(c);
      if (idx !== -1 && idx < bestPos) {
        bestPos = idx;
        primaryRoad = c;
      }
    }
  }
  if (!primaryRoad) {
    let bestPos = Infinity;
    for (const c of HK_TRAFFIC_CORRIDORS) {
      const idx = full.indexOf(c);
      if (idx !== -1 && idx < bestPos) {
        bestPos = idx;
        primaryRoad = c;
      }
    }
  }

  const canonicalPrimary = canonicalizeRoad(primaryRoad);
  const tailbackRoads = [];
  const seenTail = new Set();
  if (tailPart) {
    for (const c of HK_TRAFFIC_CORRIDORS) {
      if (tailPart.includes(c)) {
        const canon = canonicalizeRoad(c);
        if (canon && canon !== canonicalPrimary && !seenTail.has(canon)) {
          seenTail.add(canon);
          tailbackRoads.push(canon);
        }
      }
    }
  }

  return {
    primaryRoad,
    canonicalRoad: canonicalPrimary,
    tailbackRoads,
    headPart,
    tailPart,
    nearLandmark: extractNearLandmark(headPart),
    tailLandmark: extractNearLandmark(tailPart) || '',
  };
}

function extractDirectionPhrases(text) {
  const s = String(text || '');
  const phrases = [];
  const re = /(?:往|去|出|入)([\u4e00-\u9fff]{2,6})(?:方向)?/g;
  for (const m of s.matchAll(re)) {
    const p = m[1];
    if (!p || /^[口入現發外場]/.test(p)) continue;
    phrases.push(p);
  }
  return phrases;
}

function extractDirectionKey(text, explicitDirectionCn = '') {
  const s = `${explicitDirectionCn || ''} ${text || ''}`;
  if (/來回方向|雙向|來回線/.test(s)) return 'both';

  const exp = String(explicitDirectionCn || '').trim();
  if (exp) {
    for (const anchor of HK_DIRECTION_ANCHORS) {
      if (anchor.names.some((name) => exp.includes(name))) {
        return `anchor:${anchor.names[0]}`;
      }
    }
    if (/北行/.test(exp)) return 'card:北行';
    if (/南行/.test(exp)) return 'card:南行';
    if (/東行/.test(exp)) return 'card:東行';
    if (/西行/.test(exp)) return 'card:西行';
  }

  const phrases = extractDirectionPhrases(text);
  for (const phrase of phrases) {
    for (const anchor of HK_DIRECTION_ANCHORS) {
      if (anchor.names.some((name) => phrase.includes(name))) {
        return `anchor:${anchor.names[0]}`;
      }
    }
  }

  const hasN = /北行/.test(s);
  const hasS = /南行/.test(s);
  const hasE = /東行/.test(s);
  const hasW = /西行/.test(s);
  if (hasN && !hasS) return 'card:北行';
  if (hasS && !hasN) return 'card:南行';
  if (hasE && !hasW) return 'card:東行';
  if (hasW && !hasE) return 'card:西行';
  return '';
}

function areDirectionKeysCompatible(keyA, keyB) {
  if (!keyA || !keyB || keyA === 'both' || keyB === 'both') return true;
  return keyA === keyB;
}

function detectSeverity(text) {
  if (/交通意外|封路|封閉|暫停服務|服務受阻|水管爆裂|道路事故/.test(text)) return 'incident';
  if (/延誤|改道/.test(text)) return 'delay';
  return 'congestion';
}

function makeShortSummary(text) {
  const firstLine =
    String(text || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) || String(text || '').slice(0, 80);
  return firstLine.length > 68 ? `${firstLine.slice(0, 66)}…` : firstLine;
}

async function fetchTextWithTimeout(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept-Language': 'zh-HK,zh;q=0.9,en;q=0.8',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTdV2Traffic(nowMs) {
  const xml = await fetchTextWithTimeout(TD_TRAFFIC_V2_URL, 8000);
  const blocks = xml.match(/<message>[\s\S]*?<\/message>/gi) || [];
  const items = [];
  const clears = [];

  for (const block of blocks) {
    const idRaw = extractXmlTag(block, 'ID') || extractXmlTag(block, 'INCIDENT_NUMBER');
    const contentCn = extractXmlTag(block, 'CONTENT_CN');
    const contentEn = extractXmlTag(block, 'CONTENT_EN');
    const locCn = extractXmlTag(block, 'LOCATION_CN');
    const dirCn = extractXmlTag(block, 'DIRECTION_CN');
    const statusCn = extractXmlTag(block, 'INCIDENT_STATUS_CN');
    const statusEn = extractXmlTag(block, 'INCIDENT_STATUS_EN');
    const annDate = extractXmlTag(block, 'ANNOUNCEMENT_DATE');

    if (!contentCn) continue;
    if (HSR_EXCLUDE_REGEX.test(contentCn)) continue;

    const tsMs = parseHktIsoToMs(annDate) || nowMs;
    const roadInfo = extractPrimaryAndTailbackRoads(contentCn, locCn);
    const directionKey = extractDirectionKey(contentCn, dirCn);
    const state = classifyTrafficUpdate(contentCn, '', statusCn, statusEn);

    if (state === 'cleared' || state === 'residual') {
      if (roadInfo.canonicalRoad) {
        clears.push({ canonicalRoad: roadInfo.canonicalRoad, directionKey, timestampMs: tsMs });
      }
      if (state === 'cleared') continue;
    }

    if (!TRAFFIC_KEYWORDS_REGEX.test(contentCn)) continue;
    if (isScheduledNoticeExpired(contentCn, tsMs, nowMs)) continue;

    const updatedAt = formatHktHhmm(tsMs) || annDate;
    items.push({
      id: `td2_${idRaw || items.length}`,
      severity: state === 'residual' ? 'congestion' : detectSeverity(contentCn),
      summaryZh: makeShortSummary(contentCn),
      detailZh: contentCn.replace(/\n{3,}/g, '\n\n').trim(),
      detailEn: contentEn.replace(/\n{3,}/g, '\n\n').trim(),
      updatedAt,
      timestampMs: tsMs,
      source: '運輸署',
      sources: ['運輸署'],
      primaryRoad: roadInfo.primaryRoad,
      canonicalRoad: roadInfo.canonicalRoad,
      tailbackRoads: roadInfo.tailbackRoads,
      tailPart: roadInfo.tailPart,
      nearLandmark: roadInfo.nearLandmark,
      tailLandmark: roadInfo.tailLandmark,
      directionKey,
      isResidual: state === 'residual',
    });
  }

  return { items, clears };
}

async function fetchTdV1Traffic(nowMs) {
  const xml = await fetchTextWithTimeout(TD_TRAFFIC_V1_URL, 8000);
  const blocks = xml.match(/<message>[\s\S]*?<\/message>/gi) || [];
  const items = [];
  const clears = [];

  for (const block of blocks) {
    const msgID = extractXmlTag(block, 'msgID');
    const status = extractXmlTag(block, 'CurrentStatus');
    const chinText = extractXmlTag(block, 'ChinText');
    const chinShort = extractXmlTag(block, 'ChinShort') || chinText;
    const engText = extractXmlTag(block, 'EngText');
    const refDate = extractXmlTag(block, 'ReferenceDate');

    if (!chinText) continue;
    if (HSR_EXCLUDE_REGEX.test(chinText)) continue;

    const tsMs = parseTdV1DateToMs(refDate) || nowMs;
    const roadInfo = extractPrimaryAndTailbackRoads(chinText);
    const directionKey = extractDirectionKey(chinText);
    const state = status === '4' ? 'cleared' : classifyTrafficUpdate(chinText);

    if (state === 'cleared' || state === 'residual') {
      if (roadInfo.canonicalRoad) {
        clears.push({ canonicalRoad: roadInfo.canonicalRoad, directionKey, timestampMs: tsMs });
      }
      if (state === 'cleared') continue;
    }

    if (!TRAFFIC_KEYWORDS_REGEX.test(chinText)) continue;
    if (isScheduledNoticeExpired(chinText, tsMs, nowMs)) continue;

    const updatedAt = formatHktHhmm(tsMs) || refDate;
    items.push({
      id: `td_${msgID || items.length}`,
      severity: state === 'residual' ? 'congestion' : detectSeverity(chinText),
      summaryZh: makeShortSummary(chinShort),
      detailZh: chinText.replace(/\n{3,}/g, '\n\n').trim(),
      detailEn: engText.replace(/\n{3,}/g, '\n\n').trim(),
      updatedAt,
      timestampMs: tsMs,
      source: '運輸署',
      sources: ['運輸署'],
      primaryRoad: roadInfo.primaryRoad,
      canonicalRoad: roadInfo.canonicalRoad,
      tailbackRoads: roadInfo.tailbackRoads,
      tailPart: roadInfo.tailPart,
      nearLandmark: roadInfo.nearLandmark,
      tailLandmark: roadInfo.tailLandmark,
      directionKey,
      isResidual: state === 'residual',
    });
  }

  return { items, clears };
}

async function fetchRthkTraffic(nowMs) {
  const html = await fetchTextWithTimeout(RTHK_TRAFFIC_URL, 8000);
  const blocks = html.match(/<ul[^>]*class="[^"]*dec[^"]*"[^>]*>[\s\S]*?<\/ul>/gi) || [];
  const items = [];
  const clears = [];

  for (let i = 0; i < blocks.length; i++) {
    const raw = decodeXmlEntities(blocks[i].replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    if (!raw) continue;

    const tm = raw.match(/(\d{4}-\d{2}-\d{2})\s*HKT\s*(\d{2}:\d{2})/i);
    const tsMs = tm ? parseRthkDateToMs(tm[1], tm[2]) : 0;
    const text = tm ? raw.replace(tm[0], '').trim() : raw;
    if (!text || HSR_EXCLUDE_REGEX.test(text)) continue;

    const roadInfo = extractPrimaryAndTailbackRoads(text);
    const directionKey = extractDirectionKey(text);
    const state = classifyTrafficUpdate(text);

    if (state === 'cleared' || state === 'residual') {
      if (roadInfo.canonicalRoad && tsMs > 0) {
        clears.push({ canonicalRoad: roadInfo.canonicalRoad, directionKey, timestampMs: tsMs });
      }
      if (state === 'cleared') continue;
    }

    if (!TRAFFIC_KEYWORDS_REGEX.test(text)) continue;
    if (isScheduledNoticeExpired(text, tsMs, nowMs)) continue;

    const severity = state === 'residual' ? 'congestion' : detectSeverity(text);
    // Apply recency TTLs so old rush-hour reports retire cleanly
    if (tsMs > 0) {
      const ageMs = nowMs - tsMs;
      if (ageMs < -10 * 60 * 1000) continue;
      if (state === 'residual' && ageMs > 25 * 60 * 1000) continue;
      if (severity === 'incident' && ageMs > 90 * 60 * 1000) continue;
      if (severity !== 'incident' && ageMs > 45 * 60 * 1000) continue;
    }

    items.push({
      id: `rthk_${tm ? `${tm[1]}_${tm[2]}` : i}_${roadInfo.canonicalRoad || i}`,
      severity,
      summaryZh: makeShortSummary(text),
      detailZh: text,
      detailEn: '',
      updatedAt: tm ? tm[2] : formatHktHhmm(tsMs),
      timestampMs: tsMs || nowMs,
      source: '香港電台',
      sources: ['香港電台'],
      primaryRoad: roadInfo.primaryRoad,
      canonicalRoad: roadInfo.canonicalRoad,
      tailbackRoads: roadInfo.tailbackRoads,
      tailPart: roadInfo.tailPart,
      nearLandmark: roadInfo.nearLandmark,
      tailLandmark: roadInfo.tailLandmark,
      directionKey,
      isResidual: state === 'residual',
    });
  }

  return { items, clears };
}

function extractBalancedJsonAfter(text, marker) {
  const idx = text.indexOf(marker);
  if (idx === -1) return null;
  const start = idx + marker.length;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') {
      inStr = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }
  return null;
}

async function fetchCr881903Traffic(nowMs) {
  const html = await fetchTextWithTimeout(CR881903_TRAFFIC_URL, 8000);
  const jsonText = extractBalancedJsonAfter(html, 'VueApp.main(');
  if (!jsonText) return { items: [], clears: [] };

  const payload = JSON.parse(jsonText);
  const contentList = Array.isArray(payload?.traffic_info?.content)
    ? payload.traffic_info.content
    : [];

  const items = [];
  const clears = [];

  for (const row of contentList) {
    const title = String(row?.title || '').trim();
    const body = String(row?.preview_content || '')
      .replace(/【[^】]*交通消息】/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const text = body || title;
    if (!text || HSR_EXCLUDE_REGEX.test(`${title} ${text}`)) continue;

    const tsMs = Number.isFinite(Number(row?.display_ts))
      ? Number(row.display_ts) * 1000
      : nowMs;

    const roadInfo = extractPrimaryAndTailbackRoads(`${title} ${text}`);
    const directionKey = extractDirectionKey(`${title} ${text}`);
    const state = classifyTrafficUpdate(text, title);

    if (state === 'cleared' || state === 'residual') {
      if (roadInfo.canonicalRoad) {
        clears.push({ canonicalRoad: roadInfo.canonicalRoad, directionKey, timestampMs: tsMs });
      }
      if (state === 'cleared') continue;
    }

    if (!TRAFFIC_KEYWORDS_REGEX.test(`${title} ${text}`)) continue;
    if (isScheduledNoticeExpired(text, tsMs, nowMs)) continue;

    const severity = state === 'residual' ? 'congestion' : detectSeverity(`${title} ${text}`);
    const ageMs = nowMs - tsMs;
    if (ageMs < -10 * 60 * 1000) continue;
    if (state === 'residual' && ageMs > 25 * 60 * 1000) continue;
    if (severity === 'incident' && ageMs > 90 * 60 * 1000) continue;
    if (severity !== 'incident' && ageMs > 45 * 60 * 1000) continue;

    items.push({
      id: `cr881_${row?.content_id || items.length}`,
      severity,
      summaryZh: makeShortSummary(title || text),
      detailZh: text,
      detailEn: '',
      updatedAt: formatHktHhmm(tsMs),
      timestampMs: tsMs,
      source: '商業電台',
      sources: ['商業電台'],
      primaryRoad: roadInfo.primaryRoad,
      canonicalRoad: roadInfo.canonicalRoad,
      tailbackRoads: roadInfo.tailbackRoads,
      tailPart: roadInfo.tailPart,
      nearLandmark: roadInfo.nearLandmark,
      tailLandmark: roadInfo.tailLandmark,
      directionKey,
      isResidual: state === 'residual',
    });
  }

  return { items, clears };
}

const TRUNK_ROAD_RE =
  /公路|繞道|走廊|天橋|隧道|大橋|荃灣路|葵涌道|呈祥道|龍翔道|沙田路|告士打道|公主道|加士居道|康莊道|漆咸道|觀塘道|窩打老道|干諾道/;

function getDetectorDirBucket(meta) {
  const tc = meta.roadTc || '';
  if (tc.includes('北行')) return 'card:北行';
  if (tc.includes('南行')) return 'card:南行';
  if (tc.includes('東行')) return 'card:東行';
  if (tc.includes('西行')) return 'card:西行';
  if (meta.rotation !== null) {
    if (meta.rotation >= 315 || meta.rotation < 45) return 'card:北行';
    if (meta.rotation >= 45 && meta.rotation < 135) return 'card:東行';
    if (meta.rotation >= 135 && meta.rotation < 225) return 'card:南行';
    return 'card:西行';
  }
  return '';
}

function parseDetectorPeriod(periodXml) {
  const map = new Map();
  const detBlocks = periodXml.match(/<detector>[\s\S]*?<\/detector>/gi) || [];
  for (const detXml of detBlocks) {
    const did = extractXmlTag(detXml, 'detector_id');
    if (!did) continue;
    const laneBlocks = detXml.match(/<lane>[\s\S]*?<\/lane>/gi) || [];
    let volSum = 0;
    let spdVolSum = 0;
    let spdSum = 0;
    let occSum = 0;
    let validCount = 0;

    for (const laneXml of laneBlocks) {
      if (extractXmlTag(laneXml, 'valid') !== 'Y') continue;
      const spd = Number(extractXmlTag(laneXml, 'speed'));
      const occ = Number(extractXmlTag(laneXml, 'occupancy'));
      const vol = Number(extractXmlTag(laneXml, 'volume'));
      if (!Number.isFinite(spd) || !Number.isFinite(occ) || !Number.isFinite(vol)) continue;
      if (vol <= 0 && occ <= 0) continue;
      validCount++;
      volSum += vol;
      spdSum += spd;
      spdVolSum += spd * vol;
      occSum += occ;
    }

    if (validCount === 0) continue;
    const avgSpd = volSum > 0 ? spdVolSum / volSum : spdSum / validCount;
    const avgOcc = occSum / validCount;
    map.set(did, { avgSpd, avgOcc, vol: volSum });
  }
  return map;
}

async function fetchTdDetectorCongestion(nowMs) {
  if (detectorMetaMap.size === 0) return { items: [] };
  const xml = await fetchTextWithTimeout(TD_DETECTOR_XML_URL, 10000);
  const periodBlocks = xml.match(/<period>[\s\S]*?<\/period>/gi) || [];
  if (periodBlocks.length === 0) return { items: [] };

  const latestPeriodXml = periodBlocks[periodBlocks.length - 1];
  const prevPeriodXml = periodBlocks.length > 1 ? periodBlocks[0] : latestPeriodXml;
  const dateStr = extractXmlTag(xml, 'date');
  const periodTo = extractXmlTag(latestPeriodXml, 'period_to');
  const tsMs = dateStr && periodTo ? parseHktIsoToMs(`${dateStr}T${periodTo}`) || nowMs : nowMs;
  const updatedAt = periodTo ? periodTo.slice(0, 5) : formatHktHhmm(tsMs);

  const latestMap = parseDetectorPeriod(latestPeriodXml);
  const prevMap = prevPeriodXml === latestPeriodXml ? latestMap : parseDetectorPeriod(prevPeriodXml);
  const byRoadDir = new Map();

  for (const [did, cur] of latestMap.entries()) {
    const prev = prevMap.get(did);
    if (!prev) continue;
    const meta = detectorMetaMap.get(did);
    if (!meta) continue;

    const avgSpd = (cur.avgSpd + prev.avgSpd) / 2;
    const avgOcc = (cur.avgOcc + prev.avgOcc) / 2;
    const vol1m = cur.vol + prev.vol;
    const isTrunk = TRUNK_ROAD_RE.test(meta.roadBase) || TRUNK_ROAD_RE.test(meta.canonicalRoad);

    const congestedTrunk =
      isTrunk &&
      ((avgSpd <= 24 && avgOcc >= 25 && vol1m >= 6 && cur.avgSpd <= 28 && prev.avgSpd <= 28) ||
        (avgSpd <= 12 && avgOcc >= 30 && vol1m >= 4));
    const congestedUrban =
      !isTrunk &&
      avgSpd <= 16 &&
      avgOcc >= 35 &&
      vol1m >= 6 &&
      cur.avgSpd <= 20 &&
      prev.avgSpd <= 20;

    if (!congestedTrunk && !congestedUrban) continue;

    const dirKey = getDetectorDirBucket(meta);
    const groupKey = `${meta.canonicalRoad}::${dirKey}`;
    const existing = byRoadDir.get(groupKey);
    if (!existing || avgSpd < existing.speedKmh) {
      const cleanRoadTc = meta.roadTc.replace(/\s*-\s*/, ' ').trim();
      const speedRound = Math.max(1, Math.round(avgSpd));
      const occRound = Math.round(avgOcc);
      byRoadDir.set(groupKey, {
        id: `det_${meta.canonicalRoad}_${dirKey || did}`,
        severity: 'congestion',
        summaryZh: `${cleanRoadTc} 行車緩慢（約 ${speedRound} km/h）`,
        detailZh: `實時道路探測器顯示 ${cleanRoadTc} 行車緩慢，平均車速約 ${speedRound} km/h（道路佔用率 ${occRound}%），建議預留額外行車時間。`,
        detailEn: `Live traffic detector indicates slow traffic on ${cleanRoadTc} (avg ${speedRound} km/h, occupancy ${occRound}%).`,
        updatedAt,
        timestampMs: tsMs,
        source: '運輸署實時路況探測器',
        sources: ['運輸署實時路況探測器'],
        primaryRoad: meta.roadBase,
        canonicalRoad: meta.canonicalRoad,
        tailbackRoads: [],
        directionKey: dirKey,
        roadTc: cleanRoadTc,
        lat: meta.lat,
        lng: meta.lng,
        rotation: meta.rotation,
        speedKmh: avgSpd,
        occupancyPct: occRound,
      });
    }
  }

  return { items: Array.from(byRoadDir.values()) };
}

function mapJtisEntryToCorridor(locId, destId) {
  const loc = String(locId || '').trim().toUpperCase();
  const dest = String(destId || '').trim().toUpperCase();
  if (!loc || !dest) return null;

  if (dest === 'CH') {
    if (loc.startsWith('H')) return { road: '紅磡海底隧道', dirZh: '往九龍方向', directionKey: 'anchor:九龍' };
    if (loc.startsWith('K')) return { road: '紅磡海底隧道', dirZh: '往港島方向', directionKey: 'anchor:港島' };
    return null;
  }
  if (dest === 'EH') {
    if (loc.startsWith('H')) return { road: '東區海底隧道', dirZh: '往九龍方向', directionKey: 'anchor:九龍' };
    if (loc.startsWith('K') || loc.startsWith('N')) {
      return { road: '東區海底隧道', dirZh: '往港島方向', directionKey: 'anchor:港島' };
    }
    return null;
  }
  if (dest === 'WH') {
    if (loc.startsWith('H')) return { road: '西區海底隧道', dirZh: '往九龍方向', directionKey: 'anchor:九龍' };
    if (loc.startsWith('K')) return { road: '西區海底隧道', dirZh: '往港島方向', directionKey: 'anchor:港島' };
    return null;
  }
  if (dest === 'ABT') return { road: '香港仔隧道', dirZh: '往灣仔方向', directionKey: 'anchor:灣仔' };
  if (dest === 'PFL') return { road: '薄扶林道', dirZh: '往中環方向', directionKey: 'anchor:中環' };
  if (dest === 'LRT') return { road: '獅子山隧道', dirZh: '往九龍方向', directionKey: 'anchor:九龍' };
  if (dest === 'TCT') return { road: '大老山隧道', dirZh: '往九龍方向', directionKey: 'anchor:九龍' };
  if (dest === 'SMT') return { road: '城門隧道', dirZh: '往荃灣方向', directionKey: 'anchor:荃灣' };
  if (dest === 'TSCA') return { road: '青沙公路', dirZh: '往九龍西方向', directionKey: 'anchor:九龍西' };
  if (dest === 'TLH') return { road: '吐露港公路', dirZh: '往沙田方向', directionKey: 'anchor:沙田' };
  if (dest === 'TPR' || dest === 'KTPR') {
    return { road: '大埔公路', dirZh: '往九龍方向', directionKey: 'anchor:九龍' };
  }
  if (dest === 'TKOT') return { road: '將軍澳隧道', dirZh: '往九龍方向', directionKey: 'anchor:九龍' };
  if (dest === 'TKOLTT') return { road: '將軍澳藍田隧道', dirZh: '往九龍方向', directionKey: 'anchor:九龍' };
  if (dest === 'TKTL') return { road: '大欖隧道', dirZh: '往荃灣及九龍方向', directionKey: 'anchor:九龍' };
  if (dest === 'TKTM' || dest === 'TWTM') {
    return {
      road: '屯門公路',
      dirZh: '往荃灣及九龍方向',
      directionKey: 'anchor:九龍',
      landmarkCoords: { lat: 22.371, lng: 114.015 },
    };
  }
  if (dest === 'TWCP') {
    return {
      road: '青山公路',
      dirZh: '往荃灣方向',
      directionKey: 'anchor:荃灣',
      landmarkCoords: { lat: 22.367, lng: 114.060 },
    };
  }
  if (dest === 'SSYLH') {
    return {
      road: '元朗公路',
      dirZh: '往上水方向',
      directionKey: 'anchor:上水',
      landmarkCoords: { lat: 22.4415, lng: 114.0394 },
    };
  }
  if (dest === 'CWBR') return { road: '清水灣道', dirZh: '往九龍方向', directionKey: 'anchor:九龍' };
  if (dest === 'ATL' || dest === 'ACTT' || dest === 'ATSCA') {
    return { road: '北大嶼山公路', dirZh: '往機場方向', directionKey: 'anchor:機場' };
  }
  return null;
}

async function fetchTdJourneyTime(nowMs) {
  const xml = await fetchTextWithTimeout(TD_JOURNEY_TIME_URL, 8000);
  const blocks = xml.match(/<jtis_journey_time>[\s\S]*?<\/jtis_journey_time>/gi) || [];
  const groups = new Map();

  for (const block of blocks) {
    const locId = extractXmlTag(block, 'LOCATION_ID');
    const destId = extractXmlTag(block, 'DESTINATION_ID');
    const captureDate = extractXmlTag(block, 'CAPTURE_DATE');
    const mins = Number(extractXmlTag(block, 'JOURNEY_DATA'));
    const colour = extractXmlTag(block, 'COLOUR_ID').trim();

    if (!Number.isFinite(mins) || mins <= 0) continue;
    if (colour !== '1' && colour !== '2' && colour !== '3') continue;

    const meta = mapJtisEntryToCorridor(locId, destId);
    if (!meta) continue;

    const canonicalRoad = canonicalizeRoad(meta.road);
    if (!canonicalRoad) continue;
    const key = `${canonicalRoad}::${meta.directionKey}`;
    const tsMs = parseHktIsoToMs(captureDate) || nowMs;

    let grp = groups.get(key);
    if (!grp) {
      grp = {
        meta,
        canonicalRoad,
        totalCount: 0,
        redCount: 0,
        slowCount: 0,
        slowMins: [],
        latestTsMs: 0,
      };
      groups.set(key, grp);
    }
    grp.totalCount += 1;
    if (colour === '1') grp.redCount += 1;
    if (colour === '1' || colour === '2') {
      grp.slowCount += 1;
      grp.slowMins.push(Math.round(mins));
    }
    if (tsMs > grp.latestTsMs) grp.latestTsMs = tsMs;
  }

  const items = [];
  for (const grp of groups.values()) {
    const shouldEmit =
      grp.redCount >= 1 ||
      ((grp.slowCount >= 2 || grp.totalCount === 1) && grp.slowCount / grp.totalCount >= 0.5);
    if (!shouldEmit || grp.slowMins.length === 0) continue;

    const { road, dirZh, directionKey, landmarkCoords } = grp.meta;
    const statusLabel = grp.redCount >= 1 ? '交通擠塞' : '行車緩慢';
    const minLo = Math.min(...grp.slowMins);
    const minHi = Math.max(...grp.slowMins);
    const minRangeStr = minLo === minHi ? String(minLo) : `${minLo}–${minHi}`;
    const tsMs = grp.latestTsMs || nowMs;

    items.push({
      id: `jtis_${grp.canonicalRoad}_${directionKey}`,
      severity: 'congestion',
      summaryZh: `${road}（${dirZh}）${statusLabel}（估計約 ${minRangeStr} 分鐘）`,
      detailZh: `運輸署行車時間指示系統顯示 ${road}（${dirZh}）現時${statusLabel}，由主要幹道前往估計行車時間約 ${minRangeStr} 分鐘，建議預留額外行車時間。`,
      detailEn: '',
      updatedAt: formatHktHhmm(tsMs),
      timestampMs: tsMs,
      source: '運輸署行車時間',
      sources: ['運輸署行車時間'],
      primaryRoad: road,
      canonicalRoad: grp.canonicalRoad,
      tailbackRoads: [],
      tailPart: '',
      nearLandmark: '',
      tailLandmark: '',
      landmarkCoords: landmarkCoords ?? null,
      directionKey,
      statusLabel,
      minRangeStr,
    });
  }

  return { items };
}

const SEVERITY_RANK = { incident: 3, delay: 2, congestion: 1 };

async function refreshTrafficNews() {
  const nowMs = Date.now();
  const [rTd2, rTd1, rRthk, rCr, rDet, rJtis] = await Promise.allSettled([
    fetchTdV2Traffic(nowMs),
    fetchTdV1Traffic(nowMs),
    fetchRthkTraffic(nowMs),
    fetchCr881903Traffic(nowMs),
    fetchTdDetectorCongestion(nowMs),
    fetchTdJourneyTime(nowMs),
  ]);

  const resolveNewsSource = (key, result) => {
    if (result.status === 'fulfilled') {
      lastSourceCache[key] = { ...result.value, ts: nowMs };
      return result.value;
    }
    console.warn(`Traffic source ${key} refresh skipped:`, result.reason?.message || result.reason);
    const cached = lastSourceCache[key];
    if (cached && nowMs - cached.ts <= TRAFFIC_SOURCE_CACHE_MAX_AGE_MS) {
      return cached;
    }
    return { items: [], clears: [] };
  };

  const td2 = resolveNewsSource('tdV2', rTd2);
  const td1 = resolveNewsSource('tdV1', rTd1);
  const rthk = resolveNewsSource('rthk', rRthk);
  const cr = resolveNewsSource('cr881903', rCr);

  let detItems = [];
  if (rDet.status === 'fulfilled') {
    lastSourceCache.detectors = { items: rDet.value.items, ts: nowMs };
    detItems = rDet.value.items;
  } else {
    console.warn('Traffic source detectors refresh skipped:', rDet.reason?.message || rDet.reason);
    if (nowMs - lastSourceCache.detectors.ts <= TRAFFIC_SOURCE_CACHE_MAX_AGE_MS) {
      detItems = lastSourceCache.detectors.items;
    }
  }

  let jtisItems = [];
  if (rJtis.status === 'fulfilled') {
    lastSourceCache.jtis = { items: rJtis.value.items, ts: nowMs };
    jtisItems = rJtis.value.items;
  } else {
    console.warn('Traffic source jtis refresh skipped:', rJtis.reason?.message || rJtis.reason);
    if (nowMs - lastSourceCache.jtis.ts <= TRAFFIC_SOURCE_CACHE_MAX_AGE_MS) {
      jtisItems = lastSourceCache.jtis.items;
    }
  }

  const allClears = [...td2.clears, ...td1.clears, ...rthk.clears, ...cr.clears];
  const rawNews = [...td2.items, ...td1.items, ...rthk.items, ...cr.items];

  // 1. Clearance suppression: drop active incidents that have a newer clearance on the same road + compatible direction
  const activeNews = rawNews.filter((inc) => {
    if (!inc.canonicalRoad) return true;
    const isSuppressed = allClears.some((clr) => {
      if (clr.canonicalRoad !== inc.canonicalRoad) return false;
      if (!areDirectionKeysCompatible(clr.directionKey, inc.directionKey)) return false;
      if (inc.isResidual && clr.timestampMs === inc.timestampMs) return false;
      return clr.timestampMs >= inc.timestampMs - 5 * 60 * 1000 && (!inc.isResidual || clr.timestampMs > inc.timestampMs);
    });
    return !isSuppressed;
  });

  // 2. Cross-source deduplication: merge same (canonicalRoad, directionKey) into a single richer alert
  const mergedMap = new Map();
  for (const inc of activeNews) {
    const dedupKey = inc.canonicalRoad
      ? `road:${inc.canonicalRoad}::${inc.directionKey || 'any'}`
      : `txt:${inc.summaryZh.slice(0, 18)}`;
    const existing = mergedMap.get(dedupKey);
    if (!existing) {
      mergedMap.set(dedupKey, {
        ...inc,
        sources: [...new Set(inc.sources)],
        tailbackRoads: [...new Set(inc.tailbackRoads || [])],
      });
    } else {
      const mergedSources = [...new Set([...existing.sources, ...inc.sources])];
      const mergedTailbacks = [...new Set([...(existing.tailbackRoads || []), ...(inc.tailbackRoads || [])])];
      const existingRank = SEVERITY_RANK[existing.severity] || 0;
      const newRank = SEVERITY_RANK[inc.severity] || 0;
      const preferNew =
        inc.timestampMs > existing.timestampMs + 60 * 1000 ||
        (Math.abs(inc.timestampMs - existing.timestampMs) <= 60 * 1000 &&
          (newRank > existingRank || inc.detailZh.length > existing.detailZh.length));

      const base = preferNew ? inc : existing;
      mergedMap.set(dedupKey, {
        ...base,
        severity: newRank > existingRank ? inc.severity : existing.severity,
        source: mergedSources.join('・'),
        sources: mergedSources,
        tailbackRoads: mergedTailbacks,
        tailPart: base.tailPart || existing.tailPart || inc.tailPart || '',
        nearLandmark: base.nearLandmark || existing.nearLandmark || inc.nearLandmark || '',
        tailLandmark: base.tailLandmark || existing.tailLandmark || inc.tailLandmark || '',
      });
    }
  }

  const dedupedNews = Array.from(mergedMap.values())
    .sort(
      (a, b) => (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0) || b.timestampMs - a.timestampMs
    )
    .map((inc) => ({
      ...inc,
      landmarkCoords: inc.nearLandmark ? resolveLandmarkCoords(inc.nearLandmark, inc.canonicalRoad) : null,
    }));

  // 2b. Merge TD Journey Time Indicators v2 (enrich matching news items, otherwise add as alert)
  for (const jt of jtisItems) {
    const matchingNews = dedupedNews.find(
      (inc) =>
        inc.canonicalRoad === jt.canonicalRoad &&
        areDirectionKeysCompatible(inc.directionKey, jt.directionKey)
    );
    if (matchingNews) {
      if (!matchingNews.detailZh.includes('運輸署行車時間：')) {
        matchingNews.detailZh += `\n（運輸署行車時間：${jt.statusLabel}，估計約 ${jt.minRangeStr} 分鐘）`;
        if (!matchingNews.sources.includes('運輸署行車時間')) {
          matchingNews.sources.push('運輸署行車時間');
        }
      }
    } else {
      dedupedNews.push(jt);
    }
  }

  // 3. Enrich existing news items with live detector speed instead of emitting duplicate detector alerts
  const isDetectorCompatibleWithNews = (det, inc) => {
    if (areDirectionKeysCompatible(inc.directionKey, det.directionKey)) return true;
    if (inc.directionKey?.startsWith('anchor:') && det.rotation !== null) {
      const anchor = HK_DIRECTION_ANCHORS.find((a) => `anchor:${a.names[0]}` === inc.directionKey);
      if (anchor) {
        const toAnchorBrg = bearingDeg(det.lat, det.lng, anchor.lat, anchor.lng);
        return toAnchorBrg !== null && angleDiffDeg(det.rotation, toAnchorBrg) <= 75;
      }
    }
    return false;
  };

  const standaloneDetectors = [];
  for (const det of detItems) {
    const matchingNews = dedupedNews.find(
      (inc) =>
        inc.canonicalRoad === det.canonicalRoad &&
        isDetectorCompatibleWithNews(det, inc)
    );
    if (matchingNews) {
      if (!matchingNews.detailZh.includes('實時探測器平均車速')) {
        const spd = Math.max(1, Math.round(det.speedKmh));
        matchingNews.detailZh += `\n（實時探測器平均車速：約 ${spd} km/h）`;
        if (!matchingNews.sources.includes('運輸署探測器')) {
          matchingNews.sources.push('運輸署探測器');
        }
      }
    } else {
      standaloneDetectors.push(det);
    }
  }

  trafficState = {
    incidents: dedupedNews,
    detectorIncidents: standaloneDetectors,
    sourceCounts: {
      tdV2: td2.items.length,
      tdV1: td1.items.length,
      rthk: rthk.items.length,
      cr881903: cr.items.length,
      detectors: detItems.length,
      jtis: jtisItems.length,
    },
    fetchedAt: nowMs,
  };
}

function extractLocationFromRemark(rZh) {
  const text = String(rZh || '').trim();
  if (!text) return '沿途路段';

  // e.g. "受阻於興華街西(海盈邨)", "擠塞於紅磡海底隧道", "延誤於屯門公路", "改道經..."
  let m = text.match(
    /(?:受阻於|擠塞於|塞車於|延誤於|慢駛於|車龍至|龍尾到|龍尾已到|改道經|途經)\s*([^，。；,;.]+)/
  );
  if (m && m[1]?.trim()) return m[1].trim();

  // e.g. "因紅磡海底隧道交通擠塞" or "紅磡海底隧道一帶交通繁忙"
  m = text.match(
    /^(?:因|由於)?\s*([^，。；,;.]+?)(?:一帶)?(?:交通擠塞|交通繁忙|塞車|受阻|延誤|交通意外|封路)/
  );
  if (m && m[1]?.trim()) return m[1].trim();

  const corridor = HK_TRAFFIC_CORRIDORS.find((c) => text.includes(c));
  if (corridor) return corridor;

  const stripped = text
    .replace(/^(?:因|由於|現時|目前|巴士|班次)/, '')
    .replace(/(?:受阻於|受阻|交通擠塞|交通繁忙|塞車|延誤|改道|慢駛|一帶)/g, '')
    .trim();
  return stripped || '沿途路段';
}

function buildLocationTokens(label) {
  const clean = String(label || '').trim();
  if (!clean) return [];
  const tokens = new Set([clean]);
  const withoutParens = clean.replace(/[(（][^()（）]*[)）]/g, '').trim();
  if (withoutParens.length >= 2) tokens.add(withoutParens);
  const parenMatches = clean.matchAll(/[(（]([^()（）]+)[)）]/g);
  for (const pm of parenMatches) {
    const inner = pm[1].trim();
    if (inner.length >= 2) tokens.add(inner);
  }
  return Array.from(tokens).filter((t) => t.length >= 2);
}

function getOrderedStopsForRoute(routeEntry, stopList) {
  const primaryIds = getPrimaryStops(routeEntry);
  return primaryIds.map((stopId, idx) => {
    const info = stopList?.[stopId];
    return {
      seq: idx,
      stopId,
      zh: info?.name?.zh || '',
      lat: Number(info?.location?.lat ?? 0),
      lng: Number(info?.location?.lng ?? 0),
    };
  });
}

function bearingDeg(lat1, lng1, lat2, lng2) {
  const cosLat = Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  const dy = (lat2 - lat1) * 111320;
  const dx = (lng2 - lng1) * 111320 * cosLat;
  if (Math.hypot(dx, dy) < 1) return null;
  return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
}

function angleDiffDeg(a, b) {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
}

function pointToSegmentMeters(plat, plng, lat1, lng1, lat2, lng2) {
  const cosLat = Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  const x2 = (lng2 - lng1) * 111320 * cosLat;
  const y2 = (lat2 - lat1) * 111320;
  const xp = (plng - lng1) * 111320 * cosLat;
  const yp = (plat - lat1) * 111320;
  const len2 = x2 * x2 + y2 * y2;
  if (len2 < 1e-6) return Math.hypot(xp, yp);
  const t = Math.max(0, Math.min(1, (xp * x2 + yp * y2) / len2));
  return Math.hypot(xp - t * x2, yp - t * y2);
}

/**
 * Checks whether a congested location appears ON OR AFTER the user's boarding stop `seq`.
 * If the location only appears before `seq` (already passed before the user boards), returns ahead=false.
 */
function findLocationAlongRemainingStops(locationLabel, stops, seq, destZh = '') {
  if (!stops.length || seq >= stops.length - 1) {
    return { ahead: false, matchIdx: -1, matchedBeforeOnly: false };
  }
  const tokens = buildLocationTokens(locationLabel);
  if (tokens.length === 0) {
    return { ahead: false, matchIdx: -1, matchedBeforeOnly: false };
  }

  let aheadIdx = -1;
  for (let i = Math.max(0, seq); i < stops.length; i++) {
    const zh = stops[i].zh;
    if (tokens.some((tok) => zh.includes(tok) || (zh.length >= 2 && tok.includes(zh)))) {
      aheadIdx = i;
      break;
    }
  }
  if (aheadIdx === -1 && destZh && tokens.some((tok) => destZh.includes(tok))) {
    aheadIdx = stops.length - 1;
  }

  if (aheadIdx !== -1) {
    return { ahead: true, matchIdx: aheadIdx, matchedBeforeOnly: false };
  }

  let beforeIdx = -1;
  for (let i = 0; i < Math.min(seq, stops.length); i++) {
    const zh = stops[i].zh;
    if (tokens.some((tok) => zh.includes(tok) || (zh.length >= 2 && tok.includes(zh)))) {
      beforeIdx = i;
      break;
    }
  }

  return { ahead: false, matchIdx: -1, matchedBeforeOnly: beforeIdx !== -1 };
}

/**
 * Verifies whether a traffic incident's direction matches the route's
 * actual post-boarding travel vector (GPS coordinates from boarding/corridor stop toward terminus).
 */
function isTrafficDirectionCompatible(
  detailZh,
  stops,
  seq,
  matchIdx,
  destZh = '',
  refCoords = null,
  hopFromIdx = -1,
  hopToIdx = -1
) {
  // Bidirectional / both ways always affects the route
  if (/來回方向|雙向|來回線/.test(detailZh)) return true;

  const n = stops.length;
  if (n < 2 || seq >= n - 1) return false;

  const anchorIdx = matchIdx >= seq && matchIdx < n ? matchIdx : seq;
  const fromStop = stops[Math.max(seq, anchorIdx - 1)];
  const localToStop = stops[Math.min(n - 1, anchorIdx + 3)];
  const endStop = stops[n - 1];

  const useOverall =
    Math.hypot(localToStop.lat - fromStop.lat, localToStop.lng - fromStop.lng) < 0.002;
  const vLat = (useOverall ? endStop.lat : localToStop.lat) - fromStop.lat;
  const vLng = (useOverall ? endStop.lng : localToStop.lng) - fromStop.lng;

  // 1. Check cardinal directions (東行 / 西行 / 南行 / 北行)
  const hasNorth = /北行/.test(detailZh);
  const hasSouth = /南行/.test(detailZh);
  const hasEast = /東行/.test(detailZh);
  const hasWest = /西行/.test(detailZh);

  if (hasNorth && !hasSouth && vLat < -0.002 && Math.abs(vLat) > Math.abs(vLng) * 0.35) {
    return false;
  }
  if (hasSouth && !hasNorth && vLat > 0.002 && Math.abs(vLat) > Math.abs(vLng) * 0.35) {
    return false;
  }
  if (hasEast && !hasWest && vLng < -0.002 && Math.abs(vLng) > Math.abs(vLat) * 0.35) {
    return false;
  }
  if (hasWest && !hasEast && vLng > 0.002 && Math.abs(vLng) > Math.abs(vLat) * 0.35) {
    return false;
  }

  // 2. Check explicit HK destination/region directions (往/去/出/入 XXX方向)
  const phrases = extractDirectionPhrases(detailZh);
  const mentionedAnchors = [];
  for (const phrase of phrases) {
    for (const anchor of HK_DIRECTION_ANCHORS) {
      if (anchor.names.some((name) => phrase.includes(name))) {
        mentionedAnchors.push(anchor);
        break;
      }
    }
  }

  if (mentionedAnchors.length > 0) {
    const afterIdx = Math.max(anchorIdx, hopFromIdx) + 1;
    const remainingText = `${destZh} ${stops.slice(afterIdx).map((s) => s.zh).join(' ')}`;
    // If any mentioned direction target is literally on our remaining stops/destination, it matches
    for (const anchor of mentionedAnchors) {
      if (anchor.names.some((name) => remainingText.includes(name))) {
        return true;
      }
    }

    // Otherwise verify GPS travel direction via cosine similarity (lng scaled by cos(22.35°)=0.925)
    const LNG_SCALE = 0.925;
    const refStop = stops[anchorIdx];
    const refLat = refCoords?.lat ?? refStop.lat;
    const refLng = refCoords?.lng ?? refStop.lng;

    const vectors = [];
    let rLat = endStop.lat - refStop.lat;
    let rLng = (endStop.lng - refStop.lng) * LNG_SCALE;
    if (Math.hypot(rLat, rLng) < 0.002) {
      rLat = endStop.lat - stops[seq].lat;
      rLng = (endStop.lng - stops[seq].lng) * LNG_SCALE;
    }
    const rMag = Math.hypot(rLat, rLng);
    if (rMag >= 0.002) {
      vectors.push({ dLat: rLat, dLng: rLng, mag: rMag });
    }

    if (hopFromIdx >= seq && hopToIdx > hopFromIdx && hopToIdx < n) {
      const hFrom = stops[hopFromIdx];
      const hTo = stops[hopToIdx];
      const hDistM = haversineMeters(hFrom.lat, hFrom.lng, hTo.lat, hTo.lng);
      if (hDistM >= 350) {
        const hLat = hTo.lat - hFrom.lat;
        const hLng = (hTo.lng - hFrom.lng) * LNG_SCALE;
        const hMag = Math.hypot(hLat, hLng);
        if (hMag > 0.001) {
          vectors.push({ dLat: hLat, dLng: hLng, mag: hMag });
        }
      }
    }

    if (vectors.length > 0) {
      let anyAligned = false;
      for (const anchor of mentionedAnchors) {
        const aLat = anchor.lat - refLat;
        const aLng = (anchor.lng - refLng) * LNG_SCALE;
        const aMag = Math.hypot(aLat, aLng);
        if (aMag < 0.003) {
          anyAligned = true;
          continue;
        }
        for (const vec of vectors) {
          const cosSim = (vec.dLat * aLat + vec.dLng * aLng) / (vec.mag * aMag);
          if (cosSim >= 0.45) {
            anyAligned = true;
            break;
          }
        }
        if (anyAligned) break;
      }
      if (!anyAligned) return false;
    }
  }

  return true;
}

/**
 * Infers all HK major corridors, tunnels, bridges, and trunk roads traversed by
 * the route AFTER `boardingSeq` using:
 *   Layer 1: Stop names
 *   Layer 2: Nearby direction-aligned TD detector segments (urban roads < 2.2 km)
 *   Layer 3: Deterministic HK expressway hop rules (non-stop hops >= 1.8 km)
 */
function inferPostBoardingCorridors(stops, boardingSeq, destZh = '') {
  const inferred = new Map();
  const add = (road, matchIdx, hopFromIdx, hopToIdx, viaExpressHop, opts = {}) => {
    const canon = canonicalizeRoad(road);
    if (!canon) return;
    const reqNearby = Boolean(opts.requireNearbyLandmark);
    const localLandmarkRe = opts.localLandmarkRe || null;
    const newHop = viaExpressHop
      ? { fromIdx: hopFromIdx, toIdx: hopToIdx, requireNearbyLandmark: reqNearby, localLandmarkRe }
      : null;
    const existing = inferred.get(canon);
    if (!existing) {
      inferred.set(canon, {
        displayName: road,
        matchIdx,
        hopFromIdx,
        hopToIdx,
        viaExpressHop,
        requireNearbyLandmark: reqNearby,
        localLandmarkRe,
        expressHops: newHop ? [newHop] : [],
      });
      return;
    }
    const nextExpressHops = Array.isArray(existing.expressHops) ? existing.expressHops : [];
    if (newHop && !nextExpressHops.some((h) => h.fromIdx === newHop.fromIdx)) {
      nextExpressHops.push(newHop);
    }
    existing.expressHops = nextExpressHops;
    if (!existing.requireNearbyLandmark && reqNearby) return;
    if (
      (existing.requireNearbyLandmark && !reqNearby) ||
      matchIdx < existing.matchIdx ||
      (existing.viaExpressHop && !viaExpressHop)
    ) {
      inferred.set(canon, {
        displayName: road,
        matchIdx,
        hopFromIdx,
        hopToIdx,
        viaExpressHop,
        requireNearbyLandmark: reqNearby,
        localLandmarkRe,
        expressHops: nextExpressHops,
      });
    }
  };

  const n = stops.length;
  if (n === 0 || boardingSeq >= n - 1) return inferred;

  const remainingAllText = `${stops.slice(boardingSeq).map((s) => s.zh).join(' ')} ${destZh}`;

  // Layer 1: Direct stop-name corridor matches
  for (let i = boardingSeq; i < n; i++) {
    const zh = stops[i].zh || '';
    if (!zh) continue;
    for (const c of HK_TRAFFIC_CORRIDORS) {
      if (zh.includes(c)) {
        add(c, i, Math.max(boardingSeq, i - 1), Math.min(n - 1, i + 1), false);
      }
    }
  }
  for (const c of HK_TRAFFIC_CORRIDORS) {
    if (destZh.includes(c)) {
      add(c, n - 1, Math.max(boardingSeq, n - 2), n - 1, false);
    }
  }

  // Layer 2 & 3: Segment-level detector proximity & expressway hop inference
  for (let i = boardingSeq; i < n - 1; i++) {
    const s1 = stops[i];
    const s2 = stops[i + 1];
    if ((!s1.lat && !s1.lng) || (!s2.lat && !s2.lng)) continue;
    const hopDistM = haversineMeters(s1.lat, s1.lng, s2.lat, s2.lng);
    const segBrg = bearingDeg(s1.lat, s1.lng, s2.lat, s2.lng);

    // Layer 2: Urban segments < 2.2 km matched tightly to nearby same-direction TD detectors
    if (hopDistM < 2200 && detectorGrid.size > 0 && segBrg !== null) {
      const twoStopBrg =
        i + 2 < n && haversineMeters(s2.lat, s2.lng, stops[i + 2].lat, stops[i + 2].lng) < 1500
          ? bearingDeg(s1.lat, s1.lng, stops[i + 2].lat, stops[i + 2].lng)
          : null;
      const minLatCell = Math.floor((Math.min(s1.lat, s2.lat) - 0.002) * 100);
      const maxLatCell = Math.floor((Math.max(s1.lat, s2.lat) + 0.002) * 100);
      const minLngCell = Math.floor((Math.min(s1.lng, s2.lng) - 0.002) * 100);
      const maxLngCell = Math.floor((Math.max(s1.lng, s2.lng) + 0.002) * 100);
      for (let gx = minLatCell; gx <= maxLatCell; gx++) {
        for (let gy = minLngCell; gy <= maxLngCell; gy++) {
          const list = detectorGrid.get(`${gx}_${gy}`);
          if (!list) continue;
          for (const det of list) {
            if (det.rotation !== null && angleDiffDeg(segBrg, det.rotation) > 35) continue;
            if (twoStopBrg !== null && det.rotation !== null && angleDiffDeg(twoStopBrg, det.rotation) > 45) {
              continue;
            }
            const dPerp = pointToSegmentMeters(det.lat, det.lng, s1.lat, s1.lng, s2.lat, s2.lng);
            if (dPerp <= 150) {
              add(det.canonicalRoad, i, i, i + 1, false);
            }
          }
        }
      }
    }

    // Layer 3: Deterministic HK expressway / tunnel hop rules (>= 1.8 km)
    if (hopDistM < 1800) continue;

    const endpoints = [s1, s2];
    const hasTaiLam = s1.zh.includes('大欖隧道') || s2.zh.includes('大欖隧道');
    const addHop = (road) => add(road, i, i, i + 1, true);
    const ylEastOpts = {
      requireNearbyLandmark: true,
      localLandmarkRe: /博愛|十八鄉|朗暉|元朗東|形點|青朗/,
    };
    const tmTingKauOpts = {
      requireNearbyLandmark: true,
      localLandmarkRe: /汀九|麗城|荃灣|柴灣角|油柑頭|荃景圍/,
    };

    // 3a. Tai Lam Tunnel North (Tai Lam <-> Yuen Long / San Tin / North District)
    if (hasTaiLam) {
      const other = s1.zh.includes('大欖隧道') ? s2 : s1;
      if (other.lat >= 22.43) {
        addHop('大欖隧道');
        addHop('青朗公路');
        if (other.lng >= 114.03) {
          add('元朗公路', i, i, i + 1, true, ylEastOpts);
        } else {
          addHop('元朗公路');
        }
        if (other.lng >= 114.07 || /上水|粉嶺|新田|落馬洲|皇崗/.test(other.zh)) {
          addHop('新田公路');
        }
      }
      // 3b. Tai Lam Tunnel South (verified 5-bucket HK topology)
      if (other.lat <= 22.385) {
        addHop('大欖隧道');
        addHop('青朗公路');
        if (other.lat >= 22.362 && other.lng <= 114.122) {
          // Bucket 1: Tsuen Wan M-routes (68M / 69M / 269M)
          add('屯門公路', i, i, i + 1, true, tmTingKauOpts);
        } else if (other.lat >= 22.342 && other.lat < 22.362 && other.lng <= 114.118) {
          // Bucket 2: Tsing Yi routes (279X / 68E)
          addHop('汀九橋');
          addHop('長青公路');
        } else if (
          other.lat >= 22.330 &&
          other.lat <= 22.355 &&
          other.lng >= 114.120 &&
          other.lng <= 114.160
        ) {
          // Bucket 3a: Kwai Chung / Mei Foo / Lai Chi Kok via Tsuen Wan Rd (68X / 69X / 265B)
          add('屯門公路', i, i, i + 1, true, tmTingKauOpts);
          addHop('荃灣路');
          addHop('葵涌道');
        } else if (
          other.lat >= 22.316 &&
          other.lat < 22.332 &&
          other.lng >= 114.155 &&
          other.lng <= 114.178
        ) {
          // Bucket 3b: Mong Kok Express via Tsuen Wan Rd + West Kowloon Corridor (268X)
          add('屯門公路', i, i, i + 1, true, tmTingKauOpts);
          addHop('荃灣路');
          addHop('葵涌道');
          addHop('西九龍走廊');
        } else if (other.lng >= 114.160 && other.lat >= 22.332) {
          // Bucket 4: East Kowloon via Route 3 + Ching Cheung Rd (268C / 269C)
          addHop('汀九橋');
          addHop('長青公路');
          addHop('長青隧道');
          addHop('青葵公路');
          addHop('呈祥道');
          addHop('龍翔道');
        } else if (other.lat < 22.316) {
          // Bucket 5: West Kowloon Station / WHC via Route 3 + West Kowloon Hwy (268B / 269B / 968 / 978)
          addHop('汀九橋');
          addHop('長青公路');
          addHop('長青隧道');
          addHop('青葵公路');
          addHop('西九龍公路');
        } else {
          // Fallback
          addHop('汀九橋');
          addHop('長青公路');
          addHop('長青隧道');
          addHop('青葵公路');
        }
      }
      continue;
    }

    // 3c. Tuen Mun Road corridor (non-Tai Lam west <-> east, excluding Yuen Long <-> North District)
    const westTM = endpoints.find((p) => p.lng <= 114.035 && p.lat >= 22.37);
    const eastTM = endpoints.find((p) => p.lng >= 114.06 && p.lat <= 22.395);
    if (westTM && eastTM) {
      addHop('屯門公路');
      if (westTM.lat >= 22.42) addHop('元朗公路');
      if (westTM.lat <= 22.392 && westTM.lng <= 113.98) addHop('皇珠路');
      if (eastTM.lat <= 22.355 && eastTM.lng >= 114.12) {
        addHop('荃灣路');
        addHop('葵涌道');
        if (eastTM.lat < 22.328) {
          addHop('西九龍走廊');
          addHop('西九龍公路');
        }
        if (eastTM.lng >= 114.165 && eastTM.lat >= 22.332) {
          addHop('呈祥道');
          addHop('龍翔道');
        }
      }
    }

    // 3d. Tsuen Wan / Kwai Chung <-> Kowloon
    const twKc = endpoints.find((p) => p.lat >= 22.345 && p.lng >= 114.09 && p.lng <= 114.14);
    const kln = endpoints.find((p) => p !== twKc && p.lat <= 22.345 && p.lng >= 114.135);
    if (twKc && kln) {
      addHop('葵涌道');
      if (twKc.lat >= 22.36) addHop('荃灣路');
      if (kln.lat < 22.33 && kln.lng <= 114.18) {
        addHop('西九龍走廊');
        addHop('西九龍公路');
      }
      if (kln.lng >= 114.16 && kln.lat >= 22.33) {
        addHop('呈祥道');
        addHop('龍翔道');
      }
    }

    // 3e. Tolo Hwy / Fanling Hwy
    const northTolo = endpoints.find((p) => p.lat >= 22.435 && p.lng >= 114.11);
    const southTolo = endpoints.find((p) => p.lat <= 22.415);
    if (northTolo && southTolo) {
      addHop('吐露港公路');
      addHop('大埔公路');
      if (northTolo.lat >= 22.475) addHop('粉嶺公路');
      if (southTolo.lng >= 114.205 || remainingAllText.includes('大老山')) {
        addHop('大老山公路');
        addHop('大老山隧道');
      } else if (southTolo.lng >= 114.17) {
        addHop('沙田路');
        addHop('獅子山隧道');
      } else {
        addHop('青沙公路');
        addHop('尖山隧道');
        addHop('沙田嶺隧道');
      }
    }

    // 3f. North Lantau Hwy / Lantau Link
    const lantauEnd = endpoints.find((p) => p.lng <= 114.04 && p.lat <= 22.345);
    const urbanEnd = endpoints.find((p) => p.lng >= 114.08);
    if (lantauEnd && urbanEnd) {
      addHop('北大嶼山公路');
      addHop('汲水門大橋');
      addHop('青馬大橋');
      addHop('長青公路');
      if (urbanEnd.lng >= 114.135) {
        addHop('青葵公路');
        addHop('西九龍公路');
        addHop('昂船洲大橋');
        addHop('青沙公路');
      }
    }

    // 3g. Three Harbour Crossings
    const klnSide = endpoints.find((p) => p.lat >= 22.294);
    const hkSide = endpoints.find((p) => p.lat <= 22.290);
    if (klnSide && hkSide) {
      if (
        /西區海底隧道|西隧/.test(remainingAllText) ||
        (klnSide.lng <= 114.168 && hkSide.lng <= 114.165)
      ) {
        addHop('西區海底隧道');
        addHop('西九龍公路');
        addHop('干諾道');
      } else if (
        /東區海底隧道|東隧/.test(remainingAllText) ||
        (klnSide.lng >= 114.205 && hkSide.lng >= 114.205)
      ) {
        addHop('東區海底隧道');
        addHop('東區走廊');
        addHop('觀塘繞道');
      } else {
        addHop('紅磡海底隧道');
        addHop('康莊道');
        addHop('告士打道');
        addHop('堅拿道');
      }
    }

    // 3h. HK Island East-West Express
    if (
      s1.lat <= 22.295 &&
      s2.lat <= 22.295 &&
      Math.abs(s1.lng - s2.lng) >= 0.02 &&
      Math.min(s1.lng, s2.lng) <= 114.19 &&
      Math.max(s1.lng, s2.lng) >= 114.19
    ) {
      addHop('東區走廊');
      addHop('中環灣仔繞道');
      addHop('告士打道');
    }

    // 3i. Aberdeen Tunnel
    const abSouth = endpoints.find((p) => p.lat <= 22.256);
    const abNorth = endpoints.find((p) => p.lat >= 22.270 && p.lng >= 114.170);
    if (abSouth && abNorth) {
      addHop('香港仔隧道');
      addHop('黃竹坑道');
      addHop('堅拿道');
    }

    // 3j. TKO / Tseung Lam / Kwun Tong Bypass
    const tkoEnd = endpoints.find((p) => p.lng >= 114.248);
    const tkoWest = endpoints.find((p) => p.lng <= 114.235);
    if (tkoEnd && tkoWest) {
      if (/將藍|將軍澳藍田|康城|調景嶺/.test(remainingAllText)) {
        addHop('將軍澳藍田隧道');
        addHop('觀塘繞道');
      } else {
        addHop('將軍澳隧道');
        addHop('將軍澳道');
        addHop('觀塘道');
        addHop('觀塘繞道');
      }
    }

    // 3k. Shing Mun Tunnel
    const smWest = endpoints.find((p) => p.lng <= 114.14 && p.lat >= 22.36);
    const smEast = endpoints.find((p) => p.lng >= 114.175 && p.lat >= 22.365);
    if (smWest && smEast) {
      addHop('城門隧道');
      addHop('象鼻山路');
    }

    // 3l. Sha Tin <-> Kowloon
    const stEnd = endpoints.find((p) => p.lat >= 22.365 && p.lng >= 114.16);
    const stKln = endpoints.find((p) => p.lat <= 22.345);
    if (stEnd && stKln && !(northTolo && southTolo)) {
      if (stEnd.lng >= 114.20 || stKln.lng >= 114.205) {
        addHop('大老山隧道');
        addHop('大老山公路');
      } else if (stEnd.lng >= 114.17) {
        addHop('獅子山隧道');
        addHop('窩打老道');
        addHop('龍翔道');
      } else {
        addHop('青沙公路');
        addHop('尖山隧道');
        addHop('沙田嶺隧道');
      }
    }

    // 3m. East Kowloon Bypass
    const ekEast = endpoints.find((p) => p.lng >= 114.205 && p.lat >= 22.30 && p.lat <= 22.335);
    const ekWest = endpoints.find((p) => p.lng <= 114.192 && p.lat >= 22.30 && p.lat <= 22.335);
    if (ekEast && ekWest) {
      addHop('觀塘繞道');
      addHop('啟福道');
      addHop('啟德隧道');
      addHop('觀塘道');
    }

    // 3n. San Tin Hwy / Fanling Hwy / Yuen Long Hwy East (276 / 276P / 76K / B1)
    const ylSide = endpoints.find(
      (p) => p.lat >= 22.425 && p.lat <= 22.475 && p.lng >= 113.99 && p.lng <= 114.06
    );
    const ndSide = endpoints.find((p) => p !== ylSide && p.lat >= 22.475 && p.lng >= 114.07);
    if (ylSide && ndSide) {
      addHop('新田公路');
      addHop('粉嶺公路');
      if (ylSide.lng >= 114.03) {
        add('元朗公路', i, i, i + 1, true, ylEastOpts);
      } else {
        addHop('元朗公路');
      }
    }
  }

  return inferred;
}

function minDistToPostSegments(lat, lng, stops, startIdx) {
  let minD = Infinity;
  for (let i = Math.max(0, startIdx); i < stops.length - 1; i++) {
    const s1 = stops[i];
    const s2 = stops[i + 1];
    if ((!s1.lat && !s1.lng) || (!s2.lat && !s2.lng)) continue;
    const d = pointToSegmentMeters(lat, lng, s1.lat, s1.lng, s2.lat, s2.lng);
    if (d < minD) minD = d;
  }
  return minD;
}

function minDistToPreStops(lat, lng, stops, boardingSeq) {
  let minD = Infinity;
  for (let i = 0; i < Math.min(boardingSeq, stops.length); i++) {
    const s = stops[i];
    if (!s.lat && !s.lng) continue;
    const d = haversineMeters(lat, lng, s.lat, s.lng);
    if (d < minD) minD = d;
  }
  return minD;
}

function getTrafficAlertsForRoute(routeKey, seq = 0, etas = []) {
  const alerts = [];
  const seenIds = new Set();
  const db = transitState.db;
  const routeEntry = db?.routeList?.[routeKey];
  if (!routeEntry) return alerts;

  const stops = getOrderedStopsForRoute(routeEntry, db.stopList);
  const boardingSeq = Math.max(0, Number(seq) || 0);
  // If user is boarding at the very last stop, there is no ride after boarding
  if (stops.length > 1 && boardingSeq >= stops.length - 1) {
    return alerts;
  }

  const destZh = routeEntry.dest?.zh || '';

  // 1. Live operator ETA remarks: ONLY show if congestion affects stops ON OR AFTER boarding `seq`
  for (const e of etas) {
    const rZh = e.remark?.zh || '';
    if (/塞車|擠塞|交通繁忙|延誤|受阻|改道|慢駛/.test(rZh)) {
      const locationLabel = extractLocationFromRemark(rZh);
      const isUpstreamSpecific =
        /受阻於|擠塞於|塞車於|延誤於|慢駛於/.test(rZh) ||
        /Delayed journey from/i.test(e.remark?.en || '');

      if (locationLabel && locationLabel !== '沿途路段') {
        const check = findLocationAlongRemainingStops(locationLabel, stops, boardingSeq, destZh);
        // Hide if the congested location is strictly BEFORE the user's boarding stop (or upstream-only and not ahead)
        if (!check.ahead && (check.matchedBeforeOnly || isUpstreamSpecific)) {
          continue;
        }
      } else if (isUpstreamSpecific) {
        continue;
      }

      const id = `eta_${routeKey}_${boardingSeq}_${rZh}`;
      if (!seenIds.has(id)) {
        seenIds.add(id);
        alerts.push({
          id,
          severity: 'delay',
          summaryZh: `班次備註：${rZh}`,
          detailZh: `營辦商實時班次備註顯示前方路段受交通情況影響：${rZh}${e.remark?.en ? ` (${e.remark.en})` : ''}。建議預留額外行車時間。`,
          detailEn: e.remark?.en || '',
          matchedReason: locationLabel,
          updatedAt: '',
          source: '營辦商實時預報',
          _priority: 2,
        });
      }
    }
  }

  const isFerry = (routeEntry.co || []).some((c) => FERRY_OPERATORS.has(c));
  const isMtr = (routeEntry.co || []).includes('mtr');
  const isLrt = (routeEntry.co || []).includes('lightRail');
  const routeCode = String(routeEntry.route || '').toUpperCase();
  const mtrZhName = isMtr ? MTR_LINE_NAMES[routeCode]?.zh || '' : '';

  const inferredCorridors =
    isMtr || isFerry ? new Map() : inferPostBoardingCorridors(stops, boardingSeq, destZh);

  const escapedCode = routeCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const routeMentionRe = new RegExp(`(?:^|[^A-Za-z0-9])${escapedCode}(?:號|線|綫|[^A-Za-z0-9]|$)`, 'i');

  // 2. Multi-source news alerts (TD v2 + TD v1 + RTHK + CR881903)
  for (const inc of trafficState.incidents) {
    if (seenIds.has(inc.id)) continue;

    let matchedReason = null;

    if (isMtr && mtrZhName && inc.detailZh.includes(mtrZhName)) {
      if (isTrafficDirectionCompatible(inc.detailZh, stops, boardingSeq, boardingSeq, destZh)) {
        matchedReason = mtrZhName;
      }
    } else if (isFerry) {
      if (
        /渡輪|碼頭|航線/.test(inc.detailZh) &&
        ((stops[boardingSeq]?.zh && inc.detailZh.includes(stops[boardingSeq].zh)) ||
          (destZh && inc.detailZh.includes(destZh)))
      ) {
        matchedReason =
          (destZh && inc.detailZh.includes(destZh) && destZh) || stops[boardingSeq]?.zh || '碼頭';
      }
    } else {
      // 2a. Match canonical primary road against inferred post-boarding corridors (stop names + urban detectors + expressway hops)
      if (inc.canonicalRoad && inferredCorridors.has(inc.canonicalRoad)) {
        const entry = inferredCorridors.get(inc.canonicalRoad);
        const lmCoords =
          inc.landmarkCoords !== undefined
            ? inc.landmarkCoords
            : inc.nearLandmark
              ? resolveLandmarkCoords(inc.nearLandmark, inc.canonicalRoad)
              : null;

        let spatialOk = true;
        let dirHopFrom = entry.hopFromIdx;
        let dirHopTo = entry.hopToIdx;

        if (lmCoords) {
          if (entry.viaExpressHop && entry.expressHops?.length > 0) {
            let bestHop = null;
            let bestDist = Infinity;
            for (const hop of entry.expressHops) {
              const sFrom = stops[hop.fromIdx];
              const sTo = stops[hop.toIdx];
              if (!sFrom || !sTo) continue;
              const d = pointToSegmentMeters(lmCoords.lat, lmCoords.lng, sFrom.lat, sFrom.lng, sTo.lat, sTo.lng);
              if (d < bestDist) {
                bestDist = d;
                bestHop = hop;
              }
            }
            const maxAllowed = bestHop?.requireNearbyLandmark ? 2800 : 3500;
            if (!bestHop || bestDist > maxAllowed) {
              spatialOk = false;
            } else {
              dirHopFrom = bestHop.fromIdx;
              dirHopTo = bestHop.toIdx;
              if (boardingSeq > 0) {
                const dPre = minDistToPreStops(lmCoords.lat, lmCoords.lng, stops, boardingSeq);
                if (dPre < 800 && bestDist > dPre + 600) {
                  spatialOk = false;
                }
              }
            }
          } else {
            const dPost = minDistToPostSegments(lmCoords.lat, lmCoords.lng, stops, boardingSeq);
            const maxAllowed = entry.requireNearbyLandmark ? 2800 : 1500;
            if (dPost > maxAllowed) {
              spatialOk = false;
            } else if (boardingSeq > 0) {
              const dPre = minDistToPreStops(lmCoords.lat, lmCoords.lng, stops, boardingSeq);
              if (dPre < 800 && dPost > dPre + 600) {
                spatialOk = false;
              }
            }
          }
        } else if (entry.requireNearbyLandmark) {
          if (entry.expressHops?.length > 0) {
            const okHop = entry.expressHops.find(
              (h) => !h.requireNearbyLandmark || (h.localLandmarkRe && h.localLandmarkRe.test(inc.detailZh))
            );
            if (!okHop) {
              spatialOk = false;
            } else {
              dirHopFrom = okHop.fromIdx;
              dirHopTo = okHop.toIdx;
            }
          } else if (!entry.localLandmarkRe || !entry.localLandmarkRe.test(inc.detailZh)) {
            spatialOk = false;
          }
        }

        if (
          spatialOk &&
          isTrafficDirectionCompatible(
            inc.detailZh,
            stops,
            boardingSeq,
            entry.matchIdx,
            destZh,
            lmCoords,
            dirHopFrom,
            dirHopTo
          )
        ) {
          matchedReason = inc.primaryRoad || entry.displayName;
        }
      }

      // 2b. Tailback road matching (e.g. Tuen Mun Rd incident whose tailback reaches Yuen Long Hwy)
      if (!matchedReason && Array.isArray(inc.tailbackRoads) && inc.tailbackRoads.length > 0) {
        const usesTaiLamNotTm =
          inferredCorridors.has('大欖隧道') && !inferredCorridors.has('屯門公路');
        const stopsNearTmYuenLong = stops
          .slice(boardingSeq)
          .some((s) => /洪水橋|藍地|福亨村|虎地|兆康/.test(s.zh));

        for (const tailCanon of inc.tailbackRoads) {
          if (!inferredCorridors.has(tailCanon)) continue;
          // Guard against false crossover between Tuen Mun Road incidents and Tai Lam Tunnel routes
          if (
            inc.canonicalRoad === '屯門公路' &&
            tailCanon === '元朗公路' &&
            usesTaiLamNotTm &&
            !stopsNearTmYuenLong
          ) {
            continue;
          }
          const entry = inferredCorridors.get(tailCanon);
          if (
            !isTrafficDirectionCompatible(
              inc.detailZh,
              stops,
              boardingSeq,
              entry.matchIdx,
              destZh,
              null,
              entry.hopFromIdx,
              entry.hopToIdx
            )
          ) {
            continue;
          }
          // Skip if tailback landmark appears strictly before boarding stop or misses required local segment
          const tailLmRaw =
            inc.tailLandmark ||
            (inc.tailPart
              ? inc.tailPart
                  .split(/[，,。；]/)[0]
                  .replace(/^.*?近/, '')
                  .trim()
              : '');
          if (entry.requireNearbyLandmark) {
            const tailCoords = tailLmRaw ? resolveLandmarkCoords(tailLmRaw, tailCanon) : null;
            if (tailCoords) {
              const sFrom = stops[entry.hopFromIdx];
              const sTo = stops[entry.hopToIdx];
              const dHop =
                sFrom && sTo
                  ? pointToSegmentMeters(tailCoords.lat, tailCoords.lng, sFrom.lat, sFrom.lng, sTo.lat, sTo.lng)
                  : Infinity;
              if (dHop > 2800) continue;
            } else if (!entry.localLandmarkRe || !entry.localLandmarkRe.test(inc.tailPart || '')) {
              continue;
            }
          }
          if (tailLmRaw.length >= 2) {
            const tailCheck = findLocationAlongRemainingStops(tailLmRaw, stops, boardingSeq, destZh);
            if (tailCheck.matchedBeforeOnly) continue;
          }
          matchedReason = `${tailCanon}（龍尾）`;
          break;
        }
      }

      // 2c. Explicit route number mention
      if (
        !matchedReason &&
        /巴士|小巴|輕鐵|路線/.test(inc.detailZh) &&
        routeCode.length >= 2 &&
        routeMentionRe.test(inc.detailZh)
      ) {
        const mentionedCorridor = inc.primaryRoad || HK_TRAFFIC_CORRIDORS.find((c) => inc.detailZh.includes(c));
        if (mentionedCorridor) {
          const locCheck = findLocationAlongRemainingStops(mentionedCorridor, stops, boardingSeq, destZh);
          if (
            locCheck.ahead &&
            isTrafficDirectionCompatible(inc.detailZh, stops, boardingSeq, locCheck.matchIdx, destZh)
          ) {
            matchedReason = mentionedCorridor;
          } else {
            const entry = inferredCorridors.get(canonicalizeRoad(mentionedCorridor));
            if (
              entry &&
              isTrafficDirectionCompatible(
                inc.detailZh,
                stops,
                boardingSeq,
                entry.matchIdx,
                destZh,
                null,
                entry.hopFromIdx,
                entry.hopToIdx
              )
            ) {
              matchedReason = mentionedCorridor;
            }
          }
        } else if (isTrafficDirectionCompatible(inc.detailZh, stops, boardingSeq, boardingSeq, destZh)) {
          matchedReason = `路線 ${routeCode}`;
        }
      }
    }

    if (matchedReason) {
      seenIds.add(inc.id);
      alerts.push({
        id: inc.id,
        severity: inc.severity,
        summaryZh: inc.summaryZh,
        detailZh: inc.detailZh,
        detailEn: inc.detailEn || '',
        matchedReason,
        updatedAt: inc.updatedAt || '',
        source: inc.source,
        _priority: inc.severity === 'incident' ? 4 : 3,
      });
    }
  }

  // 3. Standalone TD live detector congestion alerts (road buses/minibuses only, bearing- & distance-checked per segment)
  if (!isMtr && !isFerry && !isLrt && trafficState.detectorIncidents.length > 0) {
    for (const det of trafficState.detectorIncidents) {
      if (seenIds.has(det.id)) continue;
      const entry = inferredCorridors.get(det.canonicalRoad);
      if (!entry) continue;

      let matchedSegIdx = -1;
      for (let i = boardingSeq; i < stops.length - 1; i++) {
        const s1 = stops[i];
        const s2 = stops[i + 1];
        if ((!s1.lat && !s1.lng) || (!s2.lat && !s2.lng)) continue;
        const hopDistM = haversineMeters(s1.lat, s1.lng, s2.lat, s2.lng);
        const segBrg = bearingDeg(s1.lat, s1.lng, s2.lat, s2.lng);
        const dPerp = pointToSegmentMeters(det.lat, det.lng, s1.lat, s1.lng, s2.lat, s2.lng);

        if (hopDistM < 2200) {
          if (dPerp > 150 || segBrg === null) continue;
          if (det.rotation !== null && angleDiffDeg(segBrg, det.rotation) > 35) continue;
          if (i + 2 < stops.length && haversineMeters(s2.lat, s2.lng, stops[i + 2].lat, stops[i + 2].lng) < 1500) {
            const twoStopBrg = bearingDeg(s1.lat, s1.lng, stops[i + 2].lat, stops[i + 2].lng);
            if (twoStopBrg !== null && det.rotation !== null && angleDiffDeg(twoStopBrg, det.rotation) > 45) {
              continue;
            }
          }
          matchedSegIdx = i;
          break;
        }

        const expHop = entry.expressHops?.find((h) => h.fromIdx === i);
        if (expHop) {
          const maxExpressDist = expHop.requireNearbyLandmark ? 2800 : 3500;
          if (dPerp > maxExpressDist) continue;
          if (segBrg !== null && det.rotation !== null && angleDiffDeg(segBrg, det.rotation) > 60) {
            continue;
          }
          matchedSegIdx = i;
          break;
        }
      }

      if (matchedSegIdx === -1) continue;
      if (
        !isTrafficDirectionCompatible(
          det.roadTc,
          stops,
          boardingSeq,
          matchedSegIdx,
          destZh,
          { lat: det.lat, lng: det.lng },
          matchedSegIdx,
          matchedSegIdx + 1
        )
      ) {
        continue;
      }

      seenIds.add(det.id);
      alerts.push({
        id: det.id,
        severity: 'congestion',
        summaryZh: det.summaryZh,
        detailZh: det.detailZh,
        detailEn: det.detailEn || '',
        matchedReason: `${det.canonicalRoad}（緩慢）`,
        updatedAt: det.updatedAt || '',
        source: det.source,
        _priority: 1,
      });
    }
  }

  alerts.sort((a, b) => b._priority - a._priority);
  return alerts.slice(0, 5).map(({ _priority, ...rest }) => rest);
}

loadBundledDataset();
loadBundledDetectors();
if (process.env.BUSNOW_NO_LISTEN !== '1') {
  refreshTrafficNews();
  setTimeout(() => {
    refreshDatasetFromUpstream();
  }, 3000);
  setInterval(() => {
    refreshDatasetFromUpstream();
  }, REFRESH_INTERVAL_MS).unref();
  setInterval(() => {
    refreshTrafficNews();
  }, TRAFFIC_REFRESH_MS).unref();
}

// ETA micro-cache + concurrency helper
const etaCache = new Map();

async function fetchSingleStopEta(routeKey, seq) {
  const cacheKey = `${routeKey}::${seq}`;
  const now = Date.now();
  const cached = etaCache.get(cacheKey);
  if (cached && now - cached.ts < ETA_CACHE_TTL_MS) {
    return cached.data;
  }

  const db = transitState.db;
  if (!db) return [];
  const routeEntry = db.routeList?.[routeKey];
  if (!routeEntry) return [];

  const timeoutPromise = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('ETA_TIMEOUT')), 7000)
  );

  try {
    const rawEtas = await Promise.race([
      fetchEtas({
        ...routeEntry,
        seq: Number(seq),
        routeStops: routeEntry.stops,
        stopList: db.stopList,
        holidays: db.holidays,
        serviceDayMap: db.serviceDayMap,
        language: 'zh',
      }),
      timeoutPromise,
    ]);

    const normalized = (Array.isArray(rawEtas) ? rawEtas : [])
      .map((item) => {
        let etaMin = null;
        if (item.eta) {
          const parsedMs = Date.parse(item.eta);
          if (!Number.isNaN(parsedMs)) {
            etaMin = Math.floor((parsedMs - Date.now()) / 60000);
          }
        }
        return {
          eta: item.eta || '',
          etaMin,
          remark: {
            zh: item.remark?.zh || '',
            en: item.remark?.en || '',
          },
          co: item.co || routeEntry.co?.[0] || '',
          dest: item.dest?.zh || item.dest?.en ? item.dest : undefined,
        };
      })
      .filter((e) => e.etaMin === null || e.etaMin >= -1)
      .sort((a, b) => {
        if (a.etaMin === null && b.etaMin === null) return 0;
        if (a.etaMin === null) return 1;
        if (b.etaMin === null) return -1;
        return a.etaMin - b.etaMin;
      })
      .slice(0, 4);

    etaCache.set(cacheKey, { ts: now, data: normalized });
    if (etaCache.size > 2000) {
      for (const [k, v] of etaCache.entries()) {
        if (now - v.ts > ETA_CACHE_TTL_MS * 3) etaCache.delete(k);
      }
    }
    return normalized;
  } catch (err) {
    console.warn(`ETA fetch fallback for ${routeKey}#${seq}:`, err?.message || err);
    return [];
  }
}

async function runWithConcurrency(tasks, limit = 10) {
  const results = new Array(tasks.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    while (idx < tasks.length) {
      const current = idx++;
      results[current] = await tasks[current]();
    }
  });
  await Promise.all(workers);
  return results;
}

const app = express();
app.use(compression());
app.use(express.json({ limit: '256kb' }));

// Keep raw JSON API endpoints out of search results while keeping the web app & SEO/GEO files fully indexable
app.use('/api', (_req, res, next) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});

app.get('/robots.txt', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('text/plain; charset=utf-8').sendFile(path.join(DIST_DIR, 'robots.txt'));
});

app.get('/sitemap.xml', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('application/xml; charset=utf-8').sendFile(path.join(DIST_DIR, 'sitemap.xml'));
});

app.get('/llms.txt', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('text/plain; charset=utf-8').sendFile(path.join(DIST_DIR, 'llms.txt'));
});

app.get('/llm.md', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('text/markdown; charset=utf-8').sendFile(path.join(DIST_DIR, 'llm.md'));
});

app.get('/api/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: Boolean(transitState.db),
    version: PKG_VERSION,
    routes: transitState.routesLite.length,
    stops: transitState.stopSearchList.length,
    activeTrafficIncidents:
      trafficState.incidents.length + trafficState.detectorIncidents.length,
    trafficSources: trafficState.sourceCounts,
    updatedAt: transitState.updatedAt,
  });
});

app.get('/api/transit/routes-lite', (_req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=1800');
  res.send(transitState.routesLiteJson);
});

function haversineMeters(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

function normalizeSearchStopName(zh) {
  return String(zh || '')
    .trim()
    .replace(/[(（][A-Za-z0-9\-/\s]{1,10}[)）]\s*$/g, '')
    .replace(/[\s\-_,，.。・·]+/g, '')
    .replace(/站$/g, '')
    .toLowerCase();
}

function getStopMergeCategory(routes) {
  const firstCo = routes[0]?.co || [];
  if (firstCo.includes('mtr')) return 'mtr';
  if (firstCo.includes('lightRail')) return 'lrt';
  if (
    firstCo.includes('sunferry') ||
    firstCo.includes('fortuneferry') ||
    firstCo.includes('hkkf')
  ) {
    return 'ferry';
  }
  return 'road';
}

function mergeStopSearchCandidates(candidates, limit) {
  const merged = [];
  const cap = Math.min(candidates.length, limit * 8);

  for (let i = 0; i < cap; i++) {
    const { stop } = candidates[i];
    const normName = normalizeSearchStopName(stop.name.zh);
    const category = getStopMergeCategory(stop.routes);
    let target = null;

    if (normName) {
      for (const existing of merged) {
        if (
          existing.category === category &&
          existing.normName === normName &&
          haversineMeters(existing.lat, existing.lng, stop.lat, stop.lng) <= 150
        ) {
          target = existing;
          break;
        }
      }
    }

    if (target) {
      for (const rt of stop.routes) {
        if (!target.seenRouteKeys.has(rt.key)) {
          target.seenRouteKeys.add(rt.key);
          target.routes.push(rt);
        }
      }
    } else if (merged.length < limit) {
      const seenRouteKeys = new Set();
      const routes = [];
      for (const rt of stop.routes) {
        if (!seenRouteKeys.has(rt.key)) {
          seenRouteKeys.add(rt.key);
          routes.push(rt);
        }
      }
      merged.push({
        category,
        normName,
        stopId: stop.stopId,
        name: stop.name,
        lat: stop.lat,
        lng: stop.lng,
        distanceMeters: stop.distanceMeters,
        seenRouteKeys,
        routes,
      });
    }
  }

  return merged.map((m) => {
    m.routes.sort(
      (a, b) => compareRouteNumbers(a.route, b.route) || a.dest.zh.localeCompare(b.dest.zh, 'zh-Hant')
    );
    const out = {
      stopId: m.stopId,
      name: m.name,
      lat: m.lat,
      lng: m.lng,
      routes: m.routes.slice(0, 28),
    };
    if (typeof m.distanceMeters === 'number') {
      out.distanceMeters = m.distanceMeters;
    }
    return out;
  });
}

app.get('/api/transit/search', (req, res) => {
  const rawQ = String(req.query.q || '').trim();
  const mode = String(req.query.mode || 'all');
  const latNum = req.query.lat !== undefined && req.query.lat !== '' ? Number(req.query.lat) : NaN;
  const lngNum = req.query.lng !== undefined && req.query.lng !== '' ? Number(req.query.lng) : NaN;
  const hasCoords =
    Number.isFinite(latNum) &&
    Number.isFinite(lngNum) &&
    Math.abs(latNum) <= 90 &&
    Math.abs(lngNum) <= 180;

  if (!rawQ) {
    if (!hasCoords) {
      return res.json({ routes: [], stops: [] });
    }
    const nearbyCandidates = [];
    for (const s of transitState.stopSearchList) {
      if (!s.lat && !s.lng) continue;
      if (!s.routes.some((r) => matchesMode(r.co, mode))) continue;
      const dist = haversineMeters(latNum, lngNum, s.lat, s.lng);
      nearbyCandidates.push({
        dist,
        s,
      });
    }
    nearbyCandidates.sort((a, b) => a.dist - b.dist);
    const prepared = nearbyCandidates.slice(0, 240).map(({ dist, s }) => ({
      stop: {
        stopId: s.stopId,
        name: s.name,
        lat: s.lat,
        lng: s.lng,
        distanceMeters: Math.round(dist),
        routes: s.routes.filter((r) => matchesMode(r.co, mode)),
      },
    }));
    return res.json({
      routes: [],
      stops: mergeStopSearchCandidates(prepared, 30),
    });
  }

  const qLower = rawQ.toLowerCase();
  const qNorm = normalizeSearchQuery(rawQ);
  const queries = qNorm === qLower ? [qLower] : [qLower, qNorm];

  const routeMatches = [];
  for (const r of transitState.routesLite) {
    if (!matchesMode(r.co, mode)) continue;
    const rLower = r.route.toLowerCase();
    const mtrName = r.co.includes('mtr') ? MTR_LINE_NAMES[r.route.toUpperCase()] : null;
    const text = `${rLower} ${r.orig.zh.toLowerCase()} ${r.orig.en.toLowerCase()} ${r.dest.zh.toLowerCase()} ${r.dest.en.toLowerCase()} ${mtrName ? `${mtrName.zh} ${mtrName.en.toLowerCase()}` : ''}`;

    let score = 0;
    if (rLower === qLower) score = 100;
    else if (rLower.startsWith(qLower)) score = 80;
    else if (queries.some((q) => text.includes(q))) score = 40;

    if (score > 0) {
      routeMatches.push({ score, item: r });
    }
  }

  routeMatches.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return compareRouteNumbers(a.item.route, b.item.route);
  });

  const hasCjk = /[\u4e00-\u9fff]/.test(rawQ);
  const stopMatches = [];
  if (hasCjk || rawQ.length >= 2) {
    for (const s of transitState.stopSearchList) {
      if (!queries.some((q) => s.searchKey.includes(q))) continue;
      const filteredRoutes = s.routes.filter((r) => matchesMode(r.co, mode));
      if (filteredRoutes.length === 0) continue;
      const startsMatch = queries.some(
        (q) => s.name.zh.toLowerCase().startsWith(q) || s.name.en.toLowerCase().startsWith(q)
      );
      const dist =
        hasCoords && (s.lat || s.lng) ? haversineMeters(latNum, lngNum, s.lat, s.lng) : undefined;
      stopMatches.push({
        score: startsMatch ? 2 : 1,
        dist: dist ?? Number.POSITIVE_INFINITY,
        stop: {
          stopId: s.stopId,
          name: s.name,
          lat: s.lat,
          lng: s.lng,
          distanceMeters: dist !== undefined ? Math.round(dist) : undefined,
          routes: filteredRoutes,
        },
      });
      if (!hasCoords && stopMatches.length >= 160) break;
    }

    if (hasCoords) {
      stopMatches.sort((a, b) => a.dist - b.dist || b.score - a.score);
    } else {
      stopMatches.sort((a, b) => b.score - a.score || b.stop.routes.length - a.stop.routes.length);
    }
  }

  res.json({
    routes: routeMatches.slice(0, 60).map((m) => m.item),
    stops: mergeStopSearchCandidates(stopMatches, 25),
  });
});

app.get('/api/transit/route/:routeKey', (req, res) => {
  const routeKey = req.params.routeKey;
  const db = transitState.db;
  if (!db) return res.status(503).json({ error: 'Transit catalog loading' });

  const r = db.routeList?.[routeKey];
  if (!r) return res.status(404).json({ error: 'Route not found' });

  const primaryStops = getPrimaryStops(r);

  const stops = primaryStops.map((stopId, seq) => {
    const info = db.stopList?.[stopId];
    return {
      seq,
      stopId,
      name: {
        zh: info?.name?.zh || stopId,
        en: info?.name?.en || stopId,
      },
      lat: Number(info?.location?.lat ?? 0),
      lng: Number(info?.location?.lng ?? 0),
      fare: getCurrentBoardingFare(r, seq, db.holidays) ?? undefined,
    };
  });

  const curOrigZh = r.orig?.zh || '';
  const curDestZh = r.dest?.zh || '';
  const curLite = transitState.routeLiteByKey.get(routeKey);
  const groupId = `${r.route}::${(r.co || []).join(',')}`;
  const allSiblings = transitState.variantsByRouteCo.get(groupId) || [];

  const sameDirRaw = allSiblings
    .filter((v) => v.orig.zh === curOrigZh && v.dest.zh === curDestZh)
    .sort((a, b) => {
      const sa = Number(a.serviceType);
      const sb = Number(b.serviceType);
      if (Number.isFinite(sa) && Number.isFinite(sb) && sa !== sb) return sa - sb;
      return a.serviceType.localeCompare(b.serviceType);
    });

  const sameDirVariants =
    sameDirRaw.length > 1
      ? sameDirRaw.map((v) => ({
          key: v.key,
          serviceType: v.serviceType,
          stopCount: v.stopCount,
          viaSummary: v.viaSummary,
          freqSummary: v.freqSummary,
        }))
      : undefined;

  // Deduplicate opposite / other-direction variants so 對頭方向 always picks the primary opposite route first
  const otherDirMap = new Map();
  for (const v of allSiblings) {
    if (v.orig.zh === curOrigZh && v.dest.zh === curDestZh) continue;
    const dirKey = `${v.orig.zh}::${v.dest.zh}`;
    const existing = otherDirMap.get(dirKey);
    const vNum = Number(v.serviceType) || 999;
    const eNum = existing ? Number(existing.serviceType) || 999 : 1000;
    if (!existing || vNum < eNum) {
      otherDirMap.set(dirKey, v);
    }
  }
  const reverseKeys = Array.from(otherDirMap.values())
    .sort((a, b) => {
      const aExactRev = a.orig.zh === curDestZh && a.dest.zh === curOrigZh ? 0 : 1;
      const bExactRev = b.orig.zh === curDestZh && b.dest.zh === curOrigZh ? 0 : 1;
      if (aExactRev !== bExactRev) return aExactRev - bExactRev;
      const aDiffDest = a.dest.zh !== curDestZh ? 0 : 1;
      const bDiffDest = b.dest.zh !== curDestZh ? 0 : 1;
      if (aDiffDest !== bDiffDest) return aDiffDest - bDiffDest;
      return a.dest.zh.localeCompare(b.dest.zh, 'zh-Hant');
    })
    .map((v) => ({
      key: v.key,
      orig: v.orig,
      dest: v.dest,
      serviceType: v.serviceType,
      co: v.co,
      stopCount: v.stopCount,
      viaSummary: v.viaSummary,
      freqSummary: v.freqSummary,
    }));

  const requestedSeq = Number.isInteger(Number(req.query.seq)) ? Math.max(0, Number(req.query.seq)) : 0;
  const trafficAlerts = getTrafficAlertsForRoute(routeKey, requestedSeq, []);

  res.setHeader('Cache-Control', 'no-cache');
  res.json({
    key: routeKey,
    route: r.route,
    co: r.co || [],
    orig: r.orig || { zh: '', en: '' },
    dest: r.dest || { zh: '', en: '' },
    serviceType: String(r.serviceType || '1'),
    viaSummary: curLite?.viaSummary,
    freqSummary: curLite?.freqSummary,
    stops,
    sameDirVariants,
    reverseKeys,
    trafficAlerts,
  });
});

app.post('/api/transit/eta-meta', (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  const db = transitState.db;
  if (!db) return res.status(503).json({ error: 'Transit catalog loading' });

  const meta = {};
  for (const it of items.slice(0, 80)) {
    if (typeof it?.routeKey !== 'string' || !Number.isInteger(Number(it?.seq))) continue;
    const seq = Math.max(0, Number(it.seq));
    const k = `${it.routeKey}::${seq}`;
    if (meta[k]) continue;

    const r = db.routeList?.[it.routeKey];
    if (!r) continue;

    const stopIdsByCo = {};
    for (const c of r.co || []) {
      const list = r.stops?.[c];
      if (Array.isArray(list) && list[seq]) {
        stopIdsByCo[c] = list[seq];
      }
    }

    const orderedStops = getOrderedStopsForRoute(r, db.stopList);
    meta[k] = {
      routeKey: it.routeKey,
      seq,
      route: r.route,
      co: r.co || [],
      bound: r.bound || {},
      serviceType: String(r.serviceType || '1'),
      gtfsId: r.gtfsId ? String(r.gtfsId) : null,
      nlbId: r.nlbId ? String(r.nlbId) : null,
      stopIdsByCo,
      fare: getCurrentBoardingFare(r, seq, db.holidays),
      destZh: r.dest?.zh || '',
      remainingStopsZh: orderedStops.slice(seq).map((s) => s.zh),
      beforeStopsZh: orderedStops.slice(0, seq).map((s) => s.zh),
      isLastStop: orderedStops.length > 1 && seq >= orderedStops.length - 1,
    };
  }

  res.setHeader('Cache-Control', 'public, max-age=1800');
  res.json({ meta });
});

app.post('/api/transit/traffic', (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  const trafficAlerts = {};
  for (const it of items.slice(0, 60)) {
    if (typeof it?.routeKey === 'string' && Number.isInteger(Number(it?.seq))) {
      const seq = Math.max(0, Number(it.seq));
      const k = `${it.routeKey}::${seq}`;
      if (trafficAlerts[k]) continue;
      const alerts = getTrafficAlertsForRoute(it.routeKey, seq, []);
      if (alerts.length > 0) trafficAlerts[k] = alerts;
    }
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ trafficAlerts });
});

app.post('/api/transit/etas', async (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  const uniqueMap = new Map();
  for (const it of items.slice(0, 60)) {
    if (typeof it?.routeKey === 'string' && Number.isInteger(Number(it?.seq))) {
      const seq = Number(it.seq);
      const k = `${it.routeKey}::${seq}`;
      if (!uniqueMap.has(k)) {
        uniqueMap.set(k, { routeKey: it.routeKey, seq, k });
      }
    }
  }

  const list = Array.from(uniqueMap.values());
  const db = transitState.db;
  const tasks = list.map(({ routeKey, seq, k }) => async () => {
    const data = await fetchSingleStopEta(routeKey, seq);
    const routeEntry = db?.routeList?.[routeKey];
    const fare = routeEntry ? getCurrentBoardingFare(routeEntry, seq, db.holidays) : null;
    const alerts = getTrafficAlertsForRoute(routeKey, seq, data);
    return { k, routeKey, data, fare, alerts };
  });

  const resolved = await runWithConcurrency(tasks, 10);
  const etas = {};
  const fares = {};
  const trafficAlerts = {};

  for (const row of resolved) {
    etas[row.k] = row.data;
    if (row.fare) fares[row.k] = row.fare;
    if (row.alerts.length > 0) {
      trafficAlerts[row.k] = row.alerts;
    }
  }

  res.setHeader('Cache-Control', 'no-store');
  res.json({ etas, fares, trafficAlerts, fetchedAt: Date.now() });
});

app.get('/sw.js', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-cache');
  next();
});

if (fs.existsSync(DIST_DIR)) {
  app.use(
    express.static(DIST_DIR, {
      maxAge: '7d',
      setHeaders(res, filePath) {
        if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );

  app.get('/{*splat}', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

const port = Number(process.env.PORT) || 8080;
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

if (process.env.BUSNOW_NO_LISTEN !== '1') {
  app.listen(port, host, () => {
    console.log(`BusNow server listening at http://localhost:${port}`);
  });
}

export const __testTraffic = {
  getTrafficAlertsForRoute,
  inferPostBoardingCorridors,
  isTrafficDirectionCompatible,
  extractPrimaryAndTailbackRoads,
  extractNearLandmark,
  resolveLandmarkCoords,
  refreshTrafficNews,
  setTrafficState(next) {
    trafficState = next;
  },
  getTrafficState() {
    return trafficState;
  },
  getTransitDb() {
    return transitState.db;
  },
  getDetectorMetaMap() {
    return detectorMetaMap;
  },
};

