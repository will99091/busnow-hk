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
    return pkg?.version ? `v${pkg.version}` : 'v1.1.3';
  } catch {
    return 'v1.1.3';
  }
})();

const DATA_URL = 'https://hkbus.github.io/hk-bus-crawling/routeFareList.min.json';
const TRAFFIC_NEWS_URL = 'https://resource.data.one.gov.hk/td/tc/specialtrafficnews.xml';
const BUNDLED_GZ_PATH = path.join(__dirname, 'data', 'routeFareList.min.json.gz');
const DIST_DIR = path.join(__dirname, 'dist');
const REFRESH_INTERVAL_MS = 12 * 60 * 60 * 1000;
const TRAFFIC_REFRESH_MS = 2 * 60 * 1000; // Refresh HK TD special traffic news every 2 minutes
const ETA_CACHE_TTL_MS = 10 * 1000;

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
const HK_TRAFFIC_CORRIDORS = [
  '紅磡海底隧道', '海底隧道', '紅隧',
  '東區海底隧道', '東隧',
  '西區海底隧道', '西隧',
  '獅子山隧道', '大老山隧道', '城門隧道', '大欖隧道', '香港仔隧道', '將軍澳隧道',
  '將軍澳藍田隧道', '將藍隧道', '尖山隧道', '沙田嶺隧道', '啟德隧道', '長青隧道',
  '中環灣仔繞道', '觀塘繞道', '西九龍走廊', '西九龍公路',
  '屯門公路', '吐露港公路', '粉嶺公路', '新田公路', '元朗公路', '北大嶼山公路',
  '青馬大橋', '汀九橋', '昂船洲大橋', '汲水門大橋', '青葵公路',
  '龍翔道', '呈祥道', '大埔公路', '青山公路', '觀塘道', '彌敦道', '亞皆老街',
  '太子道', '告士打道', '干諾道', '軒尼詩道', '英皇道', '東區走廊', '薄扶林道',
  '清水灣道', '葵涌道', '窩打老道', '公主道', '漆咸道', '康莊道', '加士居道',
  '長沙灣道', '荔枝角道', '渡船街', '堅拿道', '黃竹坑道', '石排灣道', '馬鞍山路',
  '沙田路', '大老山公路', '荃灣路', '青衣北橋', '青衣南橋', '皇珠路', '朗天路',
];

const TRAFFIC_KEYWORDS_REGEX =
  /塞車|擠塞|交通繁忙|車龍|龍尾|交通意外|壞車|封閉|封路|改道|延誤|受阻|行車緩慢|車多|慢線|快線|中線|暫停服務|服務受阻|班次延誤|臨時交通/;
const HSR_EXCLUDE_REGEX = /高速鐵路|高鐵|內地鐵路|西九龍站前往/;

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
  for (const [stopId, stopInfo] of Object.entries(stopList)) {
    const serving = stopToRoutes.get(stopId);
    if (!serving || serving.length === 0) continue;
    const zh = stopInfo.name?.zh || '';
    const en = stopInfo.name?.en || '';
    stopSearchList.push({
      stopId,
      name: { zh, en },
      searchKey: `${zh.toLowerCase()} ${en.toLowerCase()}`,
      lat: Number(stopInfo.location?.lat ?? 0),
      lng: Number(stopInfo.location?.lng ?? 0),
      routes: serving,
    });
  }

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

// --- Real-Time HK Transport Department Traffic Congestion Feed ---
let trafficState = {
  incidents: [],
  fetchedAt: 0,
};

function decodeXmlEntities(str) {
  return String(str || '')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function extractXmlTag(block, tag) {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i');
  const m = block.match(re);
  return m ? decodeXmlEntities(m[1]).trim() : '';
}

async function refreshTrafficNews() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(TRAFFIC_NEWS_URL, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const blocks = xml.match(/<message>[\s\S]*?<\/message>/gi) || [];
    const parsed = [];

    for (const block of blocks) {
      const msgID = extractXmlTag(block, 'msgID');
      const status = extractXmlTag(block, 'CurrentStatus');
      const chinText = extractXmlTag(block, 'ChinText');
      const chinShort = extractXmlTag(block, 'ChinShort') || chinText;
      const engText = extractXmlTag(block, 'EngText');
      const refDate = extractXmlTag(block, 'ReferenceDate');

      if (!chinText) continue;
      // Ignore cleared/cancelled statuses if CurrentStatus === '4' (expired/cleared)
      if (status === '4') continue;
      // Only include genuine road/transit traffic disruptions & congestion
      if (!TRAFFIC_KEYWORDS_REGEX.test(chinText)) continue;
      if (HSR_EXCLUDE_REGEX.test(chinText)) continue;

      let severity = 'congestion';
      if (/交通意外|封路|封閉|暫停服務|服務受阻/.test(chinText)) severity = 'incident';
      else if (/延誤|改道/.test(chinText)) severity = 'delay';

      const firstLine = chinShort
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find(Boolean) || chinShort.slice(0, 80);

      parsed.push({
        id: `td_${msgID || parsed.length}`,
        severity,
        summaryZh: firstLine.length > 68 ? `${firstLine.slice(0, 66)}…` : firstLine,
        detailZh: chinText.replace(/\n{3,}/g, '\n\n'),
        detailEn: engText.replace(/\n{3,}/g, '\n\n'),
        updatedAt: refDate || '',
        source: '運輸署特別交通消息',
      });
    }

    trafficState = {
      incidents: parsed,
      fetchedAt: Date.now(),
    };
  } catch (err) {
    console.warn('TD traffic news refresh skipped:', err?.message || err);
  }
}

// Representative GPS coordinates for Hong Kong regions/districts used to filter opposite-direction traffic alerts
const HK_DIRECTION_ANCHORS = [
  { names: ['港島', '香港島', '香港'], lat: 22.279, lng: 114.175 },
  { names: ['中環', '金鐘', '上環'], lat: 22.282, lng: 114.158 },
  { names: ['灣仔', '銅鑼灣', '跑馬地'], lat: 22.279, lng: 114.181 },
  { names: ['北角', '鰂魚涌', '太古', '西灣河', '筲箕灣', '柴灣', '小西灣', '港島東'], lat: 22.277, lng: 114.230 },
  { names: ['西環', '堅尼地城', '薄扶林', '香港仔', '黃竹坑', '南區'], lat: 22.256, lng: 114.148 },
  { names: ['九龍', '油尖旺', '旺角', '尖沙咀', '佐敦', '油麻地', '紅磡', '何文田'], lat: 22.313, lng: 114.174 },
  { names: ['九龍東', '觀塘', '九龍灣', '牛頭角', '藍田', '油塘', '秀茂坪'], lat: 22.312, lng: 114.226 },
  { names: ['九龍西', '深水埗', '長沙灣', '荔枝角', '美孚', '石硤尾'], lat: 22.334, lng: 114.152 },
  { names: ['黃大仙', '鑽石山', '彩虹', '慈雲山', '樂富', '九龍塘'], lat: 22.340, lng: 114.194 },
  { names: ['荃灣', '葵涌', '葵青', '葵芳', '青衣'], lat: 22.368, lng: 114.115 },
  { names: ['屯門'], lat: 22.391, lng: 113.972 },
  { names: ['元朗', '天水圍', '錦田'], lat: 22.445, lng: 114.022 },
  { names: ['沙田', '大圍', '火炭', '馬鞍山'], lat: 22.388, lng: 114.200 },
  { names: ['大埔'], lat: 22.450, lng: 114.169 },
  { names: ['粉嶺', '上水', '北區', '落馬洲', '古洞'], lat: 22.495, lng: 114.138 },
  { names: ['將軍澳', '坑口', '寶琳', '調景嶺', '康城', '西貢'], lat: 22.315, lng: 114.265 },
  { names: ['機場', '東涌', '大嶼山', '欣澳', '迪士尼', '港珠澳大橋'], lat: 22.298, lng: 113.935 },
  { names: ['新界'], lat: 22.415, lng: 114.110 },
];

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
 * Verifies whether a Transport Department traffic incident's direction matches the route's
 * actual post-boarding travel vector (GPS coordinates from boarding/corridor stop toward terminus).
 */
function isTrafficDirectionCompatible(detailZh, stops, seq, matchIdx, destZh = '') {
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
  const fullLat = endStop.lat - stops[seq].lat;
  const fullLng = endStop.lng - stops[seq].lng;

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

  // 2. Check explicit HK destination/region directions (e.g. "往九龍方向", "往港島", "往屯門方向")
  const dirMatches = Array.from(detailZh.matchAll(/往([\u4e00-\u9fff]{2,6})(?:方向)?/g));
  const mentionedAnchors = [];
  for (const dm of dirMatches) {
    const phrase = dm[1];
    for (const anchor of HK_DIRECTION_ANCHORS) {
      if (anchor.names.some((name) => phrase.includes(name))) {
        mentionedAnchors.push(anchor);
        break;
      }
    }
  }

  if (mentionedAnchors.length > 0) {
    const remainingText = `${destZh} ${stops.slice(seq).map((s) => s.zh).join(' ')}`;
    // If any mentioned direction target is literally on our remaining stops/destination, it matches
    for (const anchor of mentionedAnchors) {
      if (anchor.names.some((name) => remainingText.includes(name))) {
        return true;
      }
    }

    // Otherwise verify GPS travel direction via cosine similarity from corridor stop
    const refStop = stops[anchorIdx];
    const rLat = endStop.lat - refStop.lat || fullLat;
    const rLng = endStop.lng - refStop.lng || fullLng;
    const rMag = Math.hypot(rLat, rLng);
    if (rMag > 0.002) {
      let anyAligned = false;
      for (const anchor of mentionedAnchors) {
        const aLat = anchor.lat - refStop.lat;
        const aLng = anchor.lng - refStop.lng;
        const aMag = Math.hypot(aLat, aLng);
        if (aMag < 0.002) {
          anyAligned = true;
          continue;
        }
        const cosSim = (rLat * aLat + rLng * aLng) / (rMag * aMag);
        if (cosSim >= -0.2) {
          anyAligned = true;
        }
      }
      if (!anyAligned) return false;
    }
  }

  return true;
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
        });
      }
    }
  }

  if (trafficState.incidents.length === 0) return alerts;

  const isFerry = (routeEntry.co || []).some((c) => FERRY_OPERATORS.has(c));
  const isMtr = (routeEntry.co || []).includes('mtr');
  const routeCode = String(routeEntry.route || '').toUpperCase();
  const mtrZhName = isMtr ? MTR_LINE_NAMES[routeCode]?.zh || '' : '';

  // Corridors ONLY along remaining stops from boardingSeq to terminus (never behind the user!)
  const remainingStopsText = `${stops.slice(boardingSeq).map((s) => s.zh).join(' ')} ${destZh}`;
  const remainingCorridors = [];
  for (const c of HK_TRAFFIC_CORRIDORS) {
    if (remainingStopsText.includes(c)) remainingCorridors.push(c);
  }

  const escapedCode = routeCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const routeMentionRe = new RegExp(`(?:^|[^A-Za-z0-9])${escapedCode}(?:號|線|綫|[^A-Za-z0-9]|$)`, 'i');

  for (const inc of trafficState.incidents) {
    if (seenIds.has(inc.id)) continue;

    let matchedReason = null;
    let matchIdx = boardingSeq;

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
        matchedReason = (destZh && inc.detailZh.includes(destZh) && destZh) || stops[boardingSeq]?.zh || '碼頭';
      }
    } else {
      // Match corridors ONLY along remaining post-boarding stops AND verify same travel direction
      for (const corridor of remainingCorridors) {
        if (inc.detailZh.includes(corridor)) {
          const locCheck = findLocationAlongRemainingStops(corridor, stops, boardingSeq, destZh);
          const candidateIdx = locCheck.matchIdx >= boardingSeq ? locCheck.matchIdx : boardingSeq;
          if (isTrafficDirectionCompatible(inc.detailZh, stops, boardingSeq, candidateIdx, destZh)) {
            matchedReason = corridor;
            matchIdx = candidateIdx;
            break;
          }
        }
      }

      if (
        !matchedReason &&
        /巴士|小巴|輕鐵|路線/.test(inc.detailZh) &&
        routeCode.length >= 2 &&
        routeMentionRe.test(inc.detailZh)
      ) {
        const mentionedCorridor = HK_TRAFFIC_CORRIDORS.find((c) => inc.detailZh.includes(c));
        if (mentionedCorridor) {
          const locCheck = findLocationAlongRemainingStops(mentionedCorridor, stops, boardingSeq, destZh);
          if (
            locCheck.ahead &&
            isTrafficDirectionCompatible(inc.detailZh, stops, boardingSeq, locCheck.matchIdx, destZh)
          ) {
            matchedReason = mentionedCorridor;
            matchIdx = locCheck.matchIdx;
          }
        } else if (isTrafficDirectionCompatible(inc.detailZh, stops, boardingSeq, boardingSeq, destZh)) {
          matchedReason = `路線 ${routeCode}`;
        }
      }
    }

    if (matchedReason) {
      seenIds.add(inc.id);
      alerts.push({
        ...inc,
        matchedReason,
      });
    }
  }

  return alerts;
}

loadBundledDataset();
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
    activeTrafficIncidents: trafficState.incidents.length,
    updatedAt: transitState.updatedAt,
  });
});

app.get('/api/transit/routes-lite', (_req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=1800');
  res.send(transitState.routesLiteJson);
});

const EARTH_RADIUS_M = 6371000;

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

app.listen(port, host, () => {
  console.log(`BusNow server listening at http://localhost:${port}`);
});
