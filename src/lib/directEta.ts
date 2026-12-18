import type { EtaItem, OperatorCode, TrafficAlert } from '../types';

export interface RouteEtaMeta {
  routeKey: string;
  seq: number;
  route: string;
  co: OperatorCode[];
  bound: Record<string, string>;
  serviceType: string;
  gtfsId: string | null;
  nlbId: string | null;
  stopIdsByCo: Record<string, string>;
  fare: string | null;
  destZh: string;
  remainingStopsZh: string[];
  beforeStopsZh: string[];
  isLastStop: boolean;
}

const META_CACHE_KEY = 'busnow_eta_meta_v1';
const META_TTL_MS = 24 * 60 * 60 * 1000;
const FERRY_OPS = new Set(['sunferry', 'fortuneferry', 'hkkf']);

let memoryMetaCache: Record<string, { data: RouteEtaMeta; ts: number }> | null = null;

function readMetaCache(): Record<string, { data: RouteEtaMeta; ts: number }> {
  if (memoryMetaCache) return memoryMetaCache;
  try {
    const raw = window.localStorage.getItem(META_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        memoryMetaCache = parsed;
        return memoryMetaCache!;
      }
    }
  } catch {
    // Ignore storage errors
  }
  memoryMetaCache = {};
  return memoryMetaCache;
}

function writeMetaCache(cache: Record<string, { data: RouteEtaMeta; ts: number }>) {
  memoryMetaCache = cache;
  try {
    // Cap stored entries to keep localStorage tiny and fast
    const entries = Object.entries(cache);
    if (entries.length > 160) {
      entries.sort((a, b) => b[1].ts - a[1].ts);
      memoryMetaCache = Object.fromEntries(entries.slice(0, 120));
    }
    window.localStorage.setItem(META_CACHE_KEY, JSON.stringify(memoryMetaCache));
  } catch {
    // Ignore quota errors
  }
}

export function getCachedEtaMeta(routeKey: string, seq: number): RouteEtaMeta | null {
  const k = `${routeKey}::${seq}`;
  const entry = readMetaCache()[k];
  if (!entry || Date.now() - entry.ts > META_TTL_MS) return null;
  return entry.data;
}

export async function ensureEtaMeta(
  items: { routeKey: string; seq: number }[]
): Promise<Record<string, RouteEtaMeta>> {
  const cache = readMetaCache();
  const now = Date.now();
  const result: Record<string, RouteEtaMeta> = {};
  const missing: { routeKey: string; seq: number }[] = [];

  for (const it of items) {
    const k = `${it.routeKey}::${it.seq}`;
    const cached = cache[k];
    if (cached && now - cached.ts <= META_TTL_MS) {
      result[k] = cached.data;
    } else {
      missing.push(it);
    }
  }

  if (missing.length > 0) {
    const res = await fetch('/api/transit/eta-meta', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: missing }),
    });
    if (res.ok) {
      const json = (await res.json()) as { meta: Record<string, RouteEtaMeta> };
      for (const [k, m] of Object.entries(json.meta || {})) {
        result[k] = m;
        cache[k] = { data: m, ts: now };
      }
      writeMetaCache(cache);
    }
  }

  return result;
}

export function computeEtaMinutes(etaIso: string, nowMs = Date.now()): number | null {
  if (!etaIso) return null;
  const parsed = Date.parse(etaIso);
  if (Number.isNaN(parsed)) return null;
  return Math.floor((parsed - nowMs) / 60000);
}

export function recalculateEtaMapMinutes(
  map: Record<string, EtaItem[]>,
  nowMs = Date.now()
): Record<string, EtaItem[]> {
  const next: Record<string, EtaItem[]> = {};
  for (const [k, list] of Object.entries(map)) {
    next[k] = list
      .map((item) => ({
        ...item,
        etaMin: item.eta ? computeEtaMinutes(item.eta, nowMs) : item.etaMin,
      }))
      .filter((e) => e.etaMin === null || e.etaMin >= -1);
  }
  return next;
}

function normalizeEtaList(raw: EtaItem[]): EtaItem[] {
  const now = Date.now();
  return raw
    .map((item) => ({
      ...item,
      etaMin: item.eta ? computeEtaMinutes(item.eta, now) : item.etaMin,
    }))
    .filter((e) => e.etaMin === null || e.etaMin >= -1)
    .sort((a, b) => {
      if (a.etaMin === null && b.etaMin === null) return 0;
      if (a.etaMin === null) return 1;
      if (b.etaMin === null) return -1;
      return a.etaMin - b.etaMin;
    })
    .slice(0, 4);
}

// Client-side post-boarding traffic remark parser (mirrors server.js so KMB/CTB traffic pills appear in ~80ms)
function extractLocationFromRemark(rZh: string): string {
  const text = String(rZh || '').trim();
  if (!text) return '沿途路段';
  let m = text.match(
    /(?:受阻於|擠塞於|塞車於|延誤於|慢駛於|車龍至|龍尾到|龍尾已到|改道經|途經)\s*([^，。；,;.]+)/
  );
  if (m && m[1]?.trim()) return m[1].trim();
  m = text.match(
    /^(?:因|由於)?\s*([^，。；,;.]+?)(?:一帶)?(?:交通擠塞|交通繁忙|塞車|受阻|延誤|交通意外|封路)/
  );
  if (m && m[1]?.trim()) return m[1].trim();
  const stripped = text
    .replace(/^(?:因|由於|現時|目前|巴士|班次)/, '')
    .replace(/(?:受阻於|受阻|交通擠塞|交通繁忙|塞車|延誤|改道|慢駛|一帶)/g, '')
    .trim();
  return stripped || '沿途路段';
}

function buildLocationTokens(label: string): string[] {
  const clean = label.trim();
  const set = new Set<string>([clean]);
  const noParens = clean.replace(/[(（][^()（）]*[)）]/g, '').trim();
  if (noParens.length >= 2) set.add(noParens);
  for (const m of clean.matchAll(/[(（]([^()（）]+)[)）]/g)) {
    if (m[1].trim().length >= 2) set.add(m[1].trim());
  }
  return Array.from(set).filter((t) => t.length >= 2);
}

export function extractPostBoardingRemarkAlerts(
  meta: RouteEtaMeta,
  etas: EtaItem[]
): TrafficAlert[] {
  if (meta.isLastStop) return [];
  const alerts: TrafficAlert[] = [];
  const seen = new Set<string>();

  for (const e of etas) {
    const rZh = e.remark?.zh || '';
    if (!/塞車|擠塞|交通繁忙|延誤|受阻|改道|慢駛/.test(rZh)) continue;
    const loc = extractLocationFromRemark(rZh);
    const isUpstreamSpecific =
      /受阻於|擠塞於|塞車於|延誤於|慢駛於/.test(rZh) ||
      /Delayed journey from/i.test(e.remark?.en || '');

    if (loc && loc !== '沿途路段') {
      const tokens = buildLocationTokens(loc);
      const ahead =
        meta.remainingStopsZh.some((zh) =>
          tokens.some((tok) => zh.includes(tok) || (zh.length >= 2 && tok.includes(zh)))
        ) || tokens.some((tok) => meta.destZh.includes(tok));
      const beforeOnly =
        !ahead &&
        meta.beforeStopsZh.some((zh) =>
          tokens.some((tok) => zh.includes(tok) || (zh.length >= 2 && tok.includes(zh)))
        );
      if (!ahead && (beforeOnly || isUpstreamSpecific)) continue;
    } else if (isUpstreamSpecific) {
      continue;
    }

    const id = `eta_${meta.routeKey}_${meta.seq}_${rZh}`;
    if (!seen.has(id)) {
      seen.add(id);
      alerts.push({
        id,
        severity: 'delay',
        summaryZh: `班次備註：${rZh}`,
        detailZh: `營辦商實時班次備註顯示前方路段受交通情況影響：${rZh}${e.remark?.en ? ` (${e.remark.en})` : ''}。建議預留額外行車時間。`,
        detailEn: e.remark?.en || '',
        matchedReason: loc,
        updatedAt: '',
        source: '營辦商實時預報',
      });
    }
  }
  return alerts;
}

interface PrefetchSlot {
  ts: number;
  promise: Promise<unknown>;
}

function consumePrefetched<T>(url: string): Promise<T> | null {
  try {
    const store = (window as unknown as { __BUSNOW_PREFETCH__?: Record<string, PrefetchSlot> })
      .__BUSNOW_PREFETCH__;
    const slot = store?.[url];
    if (!slot) return null;
    delete store![url];
    if (Date.now() - slot.ts > 12000) return null;
    return slot.promise as Promise<T>;
  } catch {
    return null;
  }
}

async function fetchJsonWithTimeout<T>(url: string, init?: RequestInit, timeoutMs = 4500): Promise<T> {
  if (!init || !init.method || init.method === 'GET') {
    const prefetched = consumePrefetched<T>(url);
    if (prefetched) {
      try {
        return await prefetched;
      } catch {
        // Fall through to live retry if prefetch aborted
      }
    }
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

function parseIsoOrHkTime(str: string): string {
  if (!str) return '';
  if (str.includes('T')) return str;
  // Convert "2026-12-18 23:15:00" to HK ISO "+08:00"
  return `${str.replace(' ', 'T')}+08:00`;
}

export interface DirectFetchCallbacks {
  onItemResult: (key: string, etas: EtaItem[], remarkAlerts: TrafficAlert[]) => void;
}

/**
 * Fetches live ETAs directly from Hong Kong official government HTTP/2 APIs from the browser,
 * coalescing KMB stops into 1 request per stop for maximum real-world speed (~50-180ms in HK).
 * Returns any keys that require backend fallback (e.g. ferries or transient CORS failure).
 */
export async function fetchDirectHkEtas(
  metas: Record<string, RouteEtaMeta>,
  callbacks: DirectFetchCallbacks
): Promise<{ fallbackItems: { routeKey: string; seq: number }[]; succeededCount: number }> {
  const fallbackItems: { routeKey: string; seq: number }[] = [];
  let succeededCount = 0;

  // Group KMB items by stopId so multiple KMB routes at one stop share ONE stop-eta request!
  const kmbStopGroups = new Map<string, RouteEtaMeta[]>();
  const singleTasks: (() => Promise<void>)[] = [];
  const partialBuckets = new Map<string, { meta: RouteEtaMeta; items: EtaItem[]; pendingOps: number; failed: boolean }>();

  const registerOp = (k: string, meta: RouteEtaMeta, opCount: number) => {
    partialBuckets.set(k, { meta, items: [], pendingOps: opCount, failed: false });
  };

  const completeOp = (k: string, newItems: EtaItem[] | null) => {
    const bucket = partialBuckets.get(k);
    if (!bucket) return;
    if (newItems === null) {
      bucket.failed = true;
    } else {
      bucket.items.push(...newItems);
    }
    bucket.pendingOps -= 1;
    // Progressive paint even when 1 of 2 joint operators finishes first!
    if (bucket.items.length > 0 || bucket.pendingOps <= 0) {
      if (bucket.pendingOps <= 0 && bucket.failed && bucket.items.length === 0) {
        fallbackItems.push({ routeKey: bucket.meta.routeKey, seq: bucket.meta.seq });
        return;
      }
      const normalized = normalizeEtaList(bucket.items);
      const alerts = extractPostBoardingRemarkAlerts(bucket.meta, normalized);
      callbacks.onItemResult(k, normalized, alerts);
      if (bucket.pendingOps <= 0) succeededCount += 1;
    }
  };

  for (const [k, meta] of Object.entries(metas)) {
    // Ferries use backend hk-bus-eta engine
    if (meta.co.some((c) => FERRY_OPS.has(c))) {
      fallbackItems.push({ routeKey: meta.routeKey, seq: meta.seq });
      continue;
    }

    const supportedOps = meta.co.filter((c) => meta.stopIdsByCo[c]);
    if (supportedOps.length === 0) {
      fallbackItems.push({ routeKey: meta.routeKey, seq: meta.seq });
      continue;
    }

    registerOp(k, meta, supportedOps.length);

    for (const op of supportedOps) {
      const stopId = meta.stopIdsByCo[op];

      if (op === 'kmb') {
        const list = kmbStopGroups.get(stopId);
        if (list) list.push(meta);
        else kmbStopGroups.set(stopId, [meta]);
      } else if (op === 'ctb') {
        singleTasks.push(async () => {
          try {
            const data = await fetchJsonWithTimeout<{ data?: Array<Record<string, unknown>> }>(
              `https://rt.data.gov.hk/v2/transport/citybus/eta/CTB/${stopId}/${meta.route}`
            );
            const bound = meta.bound.ctb;
            const list: EtaItem[] = (data.data || [])
              .filter(
                (e) =>
                  e.eta &&
                  (!bound || e.dir === bound) &&
                  (e.seq === undefined || Number(e.seq) === meta.seq + 1 || meta.co.length > 1)
              )
              .map((e) => ({
                eta: String(e.eta || ''),
                etaMin: null,
                remark: { zh: String(e.rmk_tc || ''), en: String(e.rmk_en || '') },
                co: 'ctb',
                dest: { zh: String(e.dest_tc || ''), en: String(e.dest_en || '') },
              }));
            completeOp(k, list);
          } catch {
            completeOp(k, null);
          }
        });
      } else if (op === 'gmb' && meta.gtfsId) {
        singleTasks.push(async () => {
          try {
            const data = await fetchJsonWithTimeout<{
              data?: Array<{
                route_seq?: number;
                stop_seq?: number;
                enabled?: boolean;
                eta?: Array<{ timestamp?: string; remarks_tc?: string; remarks_en?: string }>;
              }>;
            }>(`https://data.etagmb.gov.hk/eta/route-stop/${meta.gtfsId}/${stopId}`);
            const boundSeq = meta.bound.gmb === 'I' ? 2 : 1;
            const rows = (data.data || []).filter(
              (r) =>
                r.enabled !== false &&
                (!r.route_seq || r.route_seq === boundSeq) &&
                (!r.stop_seq || r.stop_seq === meta.seq + 1)
            );
            const picked = rows.length > 0 ? rows : (data.data || []).slice(0, 1);
            const list: EtaItem[] = picked.flatMap((r) =>
              (r.eta || [])
                .filter((e) => e.timestamp)
                .map((e) => ({
                  eta: String(e.timestamp || ''),
                  etaMin: null,
                  remark: { zh: String(e.remarks_tc || ''), en: String(e.remarks_en || '') },
                  co: 'gmb',
                }))
            );
            completeOp(k, list);
          } catch {
            completeOp(k, null);
          }
        });
      } else if (op === 'nlb' && meta.nlbId) {
        singleTasks.push(async () => {
          try {
            const data = await fetchJsonWithTimeout<{
              estimatedArrivals?: Array<{
                estimatedArrivalTime?: string;
                routeVariantName?: string;
                departed?: number;
                noGPS?: number;
              }>;
            }>(
              `https://rt.data.gov.hk/v2/transport/nlb/stop.php?action=estimatedArrivals&routeId=${meta.nlbId}&stopId=${stopId}&language=zh`
            );
            const list: EtaItem[] = (data.estimatedArrivals || [])
              .filter((e) => e.estimatedArrivalTime)
              .map((e) => ({
                eta: parseIsoOrHkTime(String(e.estimatedArrivalTime || '')),
                etaMin: null,
                remark: {
                  zh: e.noGPS === 1 || e.departed === 0 ? '預定班次' : '',
                  en: e.noGPS === 1 || e.departed === 0 ? 'Scheduled' : '',
                },
                co: 'nlb',
              }));
            completeOp(k, list);
          } catch {
            completeOp(k, null);
          }
        });
      } else if (op === 'mtr') {
        singleTasks.push(async () => {
          try {
            const data = await fetchJsonWithTimeout<{
              data?: Record<
                string,
                {
                  UP?: Array<{ time?: string; plat?: string; dest?: string }>;
                  DOWN?: Array<{ time?: string; plat?: string; dest?: string }>;
                }
              >;
            }>(
              `https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php?line=${meta.route}&sta=${stopId}`
            );
            const entry = data.data?.[`${meta.route}-${stopId}`];
            const dir = meta.bound.mtr === 'DT' ? 'DOWN' : 'UP';
            const trains = entry?.[dir] || [];
            const list: EtaItem[] = trains
              .filter((t) => t.time)
              .map((t) => ({
                eta: parseIsoOrHkTime(String(t.time || '')),
                etaMin: null,
                remark: {
                  zh: t.plat ? `${t.plat}號月台` : '',
                  en: t.plat ? `Platform ${t.plat}` : '',
                },
                co: 'mtr',
              }));
            completeOp(k, list);
          } catch {
            completeOp(k, null);
          }
        });
      } else if (op === 'lightRail') {
        singleTasks.push(async () => {
          try {
            const stationNum = stopId.replace(/^LR/i, '');
            const data = await fetchJsonWithTimeout<{
              platform_list?: Array<{
                platform_id?: number;
                route_list?: Array<{
                  route_no?: string;
                  time_en?: string;
                  time_ch?: string;
                  train_length?: number;
                  dest_ch?: string;
                  dest_en?: string;
                }>;
              }>;
            }>(`https://rt.data.gov.hk/v1/transport/mtr/lrt/getSchedule?station_id=${stationNum}`);
            const now = Date.now();
            const list: EtaItem[] = [];
            for (const plat of data.platform_list || []) {
              for (const rt of plat.route_list || []) {
                if (rt.route_no !== meta.route) continue;
                if (
                  meta.destZh &&
                  rt.dest_ch &&
                  !meta.destZh.includes(rt.dest_ch) &&
                  !rt.dest_ch.includes(meta.destZh)
                ) {
                  continue;
                }
                const m = String(rt.time_en || '').match(/(\d+)/);
                const mins =
                  /arriving|departing|-/i.test(String(rt.time_en || '')) ||
                  /即將|正在/.test(String(rt.time_ch || ''))
                    ? 0
                    : m
                      ? parseInt(m[1], 10)
                      : null;
                if (mins === null) continue;
                const cars = rt.train_length === 2 ? '▭▭' : '▭';
                list.push({
                  eta: new Date(now + mins * 60000).toISOString(),
                  etaMin: mins,
                  remark: {
                    zh: `${plat.platform_id}號月台 - ${cars}`,
                    en: `Platform ${plat.platform_id} - ${cars}`,
                  },
                  co: 'lightRail',
                });
              }
            }
            completeOp(k, list);
          } catch {
            completeOp(k, null);
          }
        });
      } else if (op === 'lrtfeeder') {
        singleTasks.push(async () => {
          try {
            const data = await fetchJsonWithTimeout<{
              busStop?: Array<{
                busStopId?: string;
                bus?: Array<{
                  arrivalTimeInSecond?: string;
                  departureTimeInSecond?: string;
                  busRemark?: string | null;
                  isScheduled?: string;
                }>;
              }>;
            }>('https://rt.data.gov.hk/v1/transport/mtr/bus/getSchedule', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ language: 'zh', routeName: meta.route }),
            });
            const now = Date.now();
            const stop = (data.busStop || []).find((s) => s.busStopId === stopId);
            const list: EtaItem[] = (stop?.bus || [])
              .map((b) => {
                const arrSec = Number(b.arrivalTimeInSecond);
                const depSec = Number(b.departureTimeInSecond);
                const sec =
                  Number.isFinite(arrSec) && arrSec < 100000
                    ? arrSec
                    : Number.isFinite(depSec) && depSec < 100000
                      ? depSec
                      : null;
                if (sec === null) return null;
                return {
                  eta: new Date(now + sec * 1000).toISOString(),
                  etaMin: Math.floor(sec / 60),
                  remark: {
                    zh: b.busRemark || (b.isScheduled === '1' ? '預定班次' : ''),
                    en: b.isScheduled === '1' ? 'Scheduled' : '',
                  },
                  co: 'lrtfeeder',
                } as EtaItem;
              })
              .filter((x): x is EtaItem => Boolean(x));
            completeOp(k, list);
          } catch {
            completeOp(k, null);
          }
        });
      } else {
        completeOp(k, null);
      }
    }
  }

  // Coalesced KMB stop-eta tasks: ONE HTTP/2 request fetches ALL KMB routes at a stop!
  for (const [stopId, groupMetas] of kmbStopGroups.entries()) {
    singleTasks.push(async () => {
      try {
        const data = await fetchJsonWithTimeout<{ data?: Array<Record<string, unknown>> }>(
          `https://data.etabus.gov.hk/v1/transport/kmb/stop-eta/${stopId}`
        );
        const rows = data.data || [];
        for (const meta of groupMetas) {
          const k = `${meta.routeKey}::${meta.seq}`;
          const bound = meta.bound.kmb;
          const matching = rows.filter(
            (e) =>
              e.eta &&
              String(e.route) === meta.route &&
              (!bound || e.dir === bound) &&
              String(e.service_type) === meta.serviceType
          );
          // Match exact sequence if multiple seqs exist at circular stops
          const exactSeq = matching.filter((e) => Number(e.seq) === meta.seq + 1);
          const picked = exactSeq.length > 0 ? exactSeq : matching;
          const list: EtaItem[] = picked.map((e) => ({
            eta: String(e.eta || ''),
            etaMin: null,
            remark: { zh: String(e.rmk_tc || ''), en: String(e.rmk_en || '') },
            co: 'kmb',
            dest: { zh: String(e.dest_tc || ''), en: String(e.dest_en || '') },
          }));
          completeOp(k, list);
        }
      } catch {
        for (const meta of groupMetas) {
          completeOp(`${meta.routeKey}::${meta.seq}`, null);
        }
      }
    });
  }

  // Fire ALL direct Hong Kong requests concurrently in parallel!
  await Promise.allSettled(singleTasks.map((fn) => fn()));

  return { fallbackItems, succeededCount };
}
