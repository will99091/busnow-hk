import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Star,
} from 'lucide-react';
import { fetchBatchEtas, fetchRouteDetail } from '../lib/api';
import { ensureEtaMeta, fetchDirectHkEtas } from '../lib/directEta';
import { getOperatorStyle } from '../lib/transitMeta';
import type { EtaDisplayMode, TimeFormat } from '../hooks/useAppSettings';
import type { AddFavoriteInput } from '../hooks/useBusNowStore';
import type { EtaItem, FavoriteStopRoute, OperatorCode, RouteDetail, TrafficAlert } from '../types';
import { EtaDisplay } from './EtaDisplay';
import { RouteBadge } from './RouteBadge';

interface RouteDetailViewProps {
  routeKey: string;
  initialHighlightSeq?: number;
  timeFormat: TimeFormat;
  etaMode: EtaDisplayMode;
  isFavorited: (routeKey: string, seq: number) => FavoriteStopRoute | undefined;
  onToggleFavorite: (input: AddFavoriteInput) => Promise<'added' | 'removed' | 'cancelled'>;
  onSelectRouteKey: (nextKey: string) => void;
  onOpenTrafficAlert: (payload: {
    route: string;
    co: OperatorCode[];
    destZh: string;
    alerts: TrafficAlert[];
  }) => void;
  onRefreshResult?: (ok: boolean) => void;
  onClose: () => void;
}

const EDGE_ZONE_PX = 32;
const SWIPE_BACK_THRESHOLD_PX = 68;

export function RouteDetailView({
  routeKey,
  initialHighlightSeq,
  timeFormat,
  etaMode,
  isFavorited,
  onToggleFavorite,
  onSelectRouteKey,
  onOpenTrafficAlert,
  onRefreshResult,
  onClose,
}: RouteDetailViewProps) {
  const [detail, setDetail] = useState<RouteDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedSeq, setSelectedSeq] = useState<number>(initialHighlightSeq ?? 0);
  const [etaMap, setEtaMap] = useState<Record<string, EtaItem[]>>({});
  const [trafficAlertsByStop, setTrafficAlertsByStop] = useState<Record<string, TrafficAlert[]>>(
    {}
  );
  const [etaLoading, setEtaLoading] = useState(false);
  const [savingSeq, setSavingSeq] = useState<number | null>(null);
  const stopRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const scrolledRef = useRef(false);

  // Edge swipe-back gesture state (both left edge -> inward and right edge -> inward)
  const touchStartRef = useRef<{
    x: number;
    y: number;
    edge: 'left' | 'right' | null;
    lockedHorizontal: boolean;
  } | null>(null);
  const [swipeProgress, setSwipeProgress] = useState<{
    edge: 'left' | 'right';
    distance: number;
  } | null>(null);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    const vw = window.innerWidth;
    let edge: 'left' | 'right' | null = null;
    if (t.clientX <= EDGE_ZONE_PX) edge = 'left';
    else if (t.clientX >= vw - EDGE_ZONE_PX) edge = 'right';

    touchStartRef.current = { x: t.clientX, y: t.clientY, edge, lockedHorizontal: false };
    setSwipeProgress(null);
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    if (!start || !start.edge || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;

    const inwardDist = start.edge === 'left' ? dx : -dx;
    if (!start.lockedHorizontal) {
      if (Math.abs(dy) > 18 && Math.abs(dy) > Math.abs(dx)) {
        touchStartRef.current = null;
        setSwipeProgress(null);
        return;
      }
      if (inwardDist > 12 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        start.lockedHorizontal = true;
      }
    }

    if (start.lockedHorizontal && inwardDist > 0) {
      setSwipeProgress({ edge: start.edge, distance: Math.min(inwardDist, 140) });
    }
  };

  const handleTouchEnd = () => {
    const prog = swipeProgress;
    touchStartRef.current = null;
    setSwipeProgress(null);
    if (prog && prog.distance >= SWIPE_BACK_THRESHOLD_PX) {
      onClose();
    }
  };

  useEffect(() => {
    let active = true;
    scrolledRef.current = false;
    setLoading(true);
    setError(null);
    setEtaMap({});
    setTrafficAlertsByStop({});
    const startSeq = initialHighlightSeq ?? 0;
    setSelectedSeq(startSeq);

    fetchRouteDetail(routeKey, startSeq)
      .then((data) => {
        if (!active) return;
        setDetail(data);
        if (data.trafficAlerts && data.trafficAlerts.length > 0) {
          setTrafficAlertsByStop({ [`${data.key}::${startSeq}`]: data.trafficAlerts });
        }
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : '無法載入路線資料');
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [routeKey, initialHighlightSeq]);

  useEffect(() => {
    if (!detail || scrolledRef.current || initialHighlightSeq === undefined) return;
    const node = stopRefs.current[initialHighlightSeq];
    if (node) {
      scrolledRef.current = true;
      setTimeout(() => {
        node.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 80);
    }
  }, [detail, initialHighlightSeq]);

  const loadEtasForStops = useCallback(
    async (seqs: number[], notifyUser = false) => {
      if (!detail || seqs.length === 0) return;
      setEtaLoading(true);
      try {
        const reqItems = seqs.map((seq) => ({ routeKey: detail.key, seq }));
        const metas = await ensureEtaMeta(reqItems);
        const { fallbackItems, succeededCount } = await fetchDirectHkEtas(metas, {
          onItemResult: (k, etas, remarkAlerts) => {
            setEtaMap((prev) => ({ ...prev, [k]: etas }));
            setTrafficAlertsByStop((prev) => {
              const existingTd = (prev[k] || []).filter((a) => !a.id.startsWith('eta_'));
              return { ...prev, [k]: [...remarkAlerts, ...existingTd] };
            });
          },
        });

        const missingMeta = reqItems.filter((it) => !metas[`${it.routeKey}::${it.seq}`]);
        const fallbacks = [...fallbackItems, ...missingMeta];
        let fallbackOk = false;

        if (fallbacks.length > 0) {
          const res = await fetchBatchEtas(fallbacks);
          fallbackOk = true;
          setEtaMap((prev) => ({ ...prev, ...res.etas }));
          setTrafficAlertsByStop((prev) => {
            const next = { ...prev };
            for (const fb of fallbacks) {
              const k = `${fb.routeKey}::${fb.seq}`;
              next[k] = res.trafficAlerts[k] || [];
            }
            return next;
          });
        }

        if (succeededCount === 0 && !fallbackOk) {
          throw new Error('ETA fetch failed');
        }
        if (notifyUser) onRefreshResult?.(true);
      } catch {
        if (notifyUser) onRefreshResult?.(false);
      } finally {
        setEtaLoading(false);
      }
    },
    [detail, onRefreshResult]
  );

  const liveTrafficAlerts = detail ? trafficAlertsByStop[`${detail.key}::${selectedSeq}`] || [] : [];

  const focusSeqs = useMemo(() => {
    if (!detail) return [];
    const total = detail.stops.length;
    const set = new Set<number>();
    if (selectedSeq >= 0 && selectedSeq < total) set.add(selectedSeq);
    if (selectedSeq - 1 >= 0) set.add(selectedSeq - 1);
    if (selectedSeq + 1 < total) set.add(selectedSeq + 1);
    for (const s of detail.stops) {
      if (isFavorited(detail.key, s.seq)) set.add(s.seq);
    }
    return Array.from(set).slice(0, 12);
  }, [detail, selectedSeq, isFavorited]);

  useEffect(() => {
    if (!detail || focusSeqs.length === 0) return;
    loadEtasForStops(focusSeqs);
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadEtasForStops(focusSeqs);
      }
    }, 30000);
    return () => clearInterval(id);
  }, [detail, focusSeqs, loadEtasForStops]);

  useEffect(() => {
    if (!detail) return;
    const controller = new AbortController();
    const key = `${detail.key}::${selectedSeq}`;
    fetch('/api/transit/traffic', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ routeKey: detail.key, seq: selectedSeq }] }),
      signal: controller.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { trafficAlerts?: Record<string, TrafficAlert[]> } | null) => {
        if (!json?.trafficAlerts) return;
        const serverAlerts = json.trafficAlerts[key] || [];
        setTrafficAlertsByStop((prev) => {
          const existingRemarks = (prev[key] || []).filter(
            (a) => a.id.startsWith('eta_') || a.id.startsWith('rmk-')
          );
          const seen = new Set(existingRemarks.map((a) => a.id));
          return {
            ...prev,
            [key]: [...existingRemarks, ...serverAlerts.filter((a) => !seen.has(a.id))],
          };
        });
      })
      .catch(() => {
        // Ignore abort / transient traffic fetch errors
      });
    return () => controller.abort();
  }, [detail, selectedSeq]);

  const handleToggleStar = async (stopIdx: number) => {
    if (!detail) return;
    const stop = detail.stops[stopIdx];
    if (!stop) return;
    setSavingSeq(stop.seq);
    try {
      await onToggleFavorite({
        routeKey: detail.key,
        route: detail.route,
        co: detail.co,
        seq: stop.seq,
        stopId: stop.stopId,
        stopNameZh: stop.name.zh,
        stopNameEn: stop.name.en,
        lat: stop.lat,
        lng: stop.lng,
        origZh: detail.orig.zh,
        origEn: detail.orig.en,
        destZh: detail.dest.zh,
        destEn: detail.dest.en,
        serviceType: detail.serviceType,
      });
    } finally {
      setSavingSeq(null);
    }
  };

  const accentColor = detail ? getOperatorStyle(detail.co, detail.route).dotColor : '#F59E0B';
  const primaryReverse = detail?.reverseKeys[0];
  const dragOffsetX = swipeProgress
    ? (swipeProgress.edge === 'left' ? 1 : -1) * Math.round(swipeProgress.distance * 0.25)
    : 0;

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      style={{
        transform: dragOffsetX ? `translateX(${dragOffsetX}px)` : undefined,
        transition: swipeProgress ? 'none' : 'transform 180ms ease-out',
      }}
      className="absolute inset-0 z-20 flex flex-col bg-[#EBEBF0] dark:bg-black"
    >
      {/* Visual Edge Swipe-Back Indicator */}
      {swipeProgress && (
        <div
          className={`pointer-events-none fixed top-1/2 z-50 -translate-y-1/2 flex items-center gap-1 rounded-full px-3 py-2 text-xs font-bold shadow-lg transition-colors ${
            swipeProgress.edge === 'left' ? 'left-3' : 'right-3'
          } ${
            swipeProgress.distance >= SWIPE_BACK_THRESHOLD_PX
              ? 'bg-amber-500 text-zinc-950'
              : 'bg-zinc-900/90 text-white dark:bg-zinc-100 dark:text-zinc-950'
          }`}
        >
          {swipeProgress.edge === 'left' ? (
            <>
              <ChevronLeft className="h-4 w-4" />
              <span>返回</span>
            </>
          ) : (
            <>
              <span>返回</span>
              <ChevronRight className="h-4 w-4" />
            </>
          )}
        </div>
      )}

      {/* Sticky Route Header */}
      <header className="shrink-0 border-b border-zinc-300/70 bg-[#EBEBF0]/92 px-3 pt-safe backdrop-blur-xl dark:border-zinc-800/90 dark:bg-black/92">
        <div className="mx-auto max-w-xl py-2.5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 rounded-full border border-zinc-300/80 bg-white px-3 py-1.5 text-xs font-bold text-zinc-800 transition-transform active:scale-95 dark:border-zinc-700 dark:bg-[#1C1C1E] dark:text-zinc-100"
            >
              <ArrowLeft className="h-4 w-4" />
              返回
            </button>

            <div className="flex items-center gap-1.5">
              {primaryReverse && (
                <button
                  type="button"
                  onClick={() => onSelectRouteKey(primaryReverse.key)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-zinc-300/80 bg-white px-3 py-1.5 text-xs font-bold text-zinc-800 transition-transform active:scale-95 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-[#1C1C1E] dark:text-zinc-100"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  對頭方向
                </button>
              )}

              <button
                type="button"
                onClick={() => loadEtasForStops(focusSeqs, true)}
                aria-label="更新到站時間"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-zinc-300/80 bg-white text-zinc-700 transition-transform active:scale-95 dark:border-zinc-700 dark:bg-[#1C1C1E] dark:text-zinc-200"
              >
                <RefreshCw className={`h-4 w-4 ${etaLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {detail && (
            <div className="mt-3 flex items-center gap-3 px-1">
              <RouteBadge route={detail.route} co={detail.co} size="lg" />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-1 text-[1.05rem] font-bold text-zinc-950 dark:text-white">
                  <span className="shrink-0 text-xs font-medium text-zinc-400">往</span>
                  <span className="truncate">{detail.dest.zh}</span>
                </div>
                <p className="truncate text-xs text-zinc-500 dark:text-zinc-400">
                  由 {detail.orig.zh} · {detail.stops.length} 個車站
                </p>
                {(detail.viaSummary || detail.freqSummary) ? (
                  <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1">
                    {detail.viaSummary && (
                      <span className="inline-flex max-w-full items-center truncate rounded-md bg-amber-500/14 px-1.5 py-[1px] text-[11px] font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                        {detail.viaSummary}
                      </span>
                    )}
                    {detail.freqSummary && (
                      <span className="text-[11px] font-medium tabular-nums text-zinc-500 dark:text-zinc-400">
                        {detail.freqSummary}
                      </span>
                    )}
                  </div>
                ) : (
                  <p className="truncate text-[11px] text-zinc-400 dark:text-zinc-500">
                    {detail.dest.en}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Traffic Congestion Alert Banner in Route Detail */}
          {detail && liveTrafficAlerts.length > 0 && (
            <button
              type="button"
              onClick={() =>
                onOpenTrafficAlert({
                  route: detail.route,
                  co: detail.co,
                  destZh: detail.dest.zh,
                  alerts: liveTrafficAlerts,
                })
              }
              className="mt-2.5 flex w-full items-center justify-between gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/12 px-3 py-2 text-left text-xs font-bold text-amber-900 transition-colors active:scale-[0.99] dark:border-amber-400/35 dark:bg-amber-500/18 dark:text-amber-300"
            >
              <div className="flex min-w-0 items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span className="truncate">
                  塞車：{liveTrafficAlerts[0].matchedReason}
                  {liveTrafficAlerts.length > 1 ? ` +${liveTrafficAlerts.length - 1}` : ''}
                </span>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 opacity-75" />
            </button>
          )}

          {/* Same-direction service/via variants selector */}
          {detail && detail.sameDirVariants && detail.sameDirVariants.length > 1 && (
            <div className="mt-2.5">
              <p className="mb-1 px-1 text-[10.5px] font-bold text-zinc-500 dark:text-zinc-400">
                同方向經途／特別班次（{detail.sameDirVariants.length}）
              </p>
              <div className="flex gap-1.5 overflow-x-auto no-scrollbar py-0.5 px-0.5">
                {detail.sameDirVariants.map((variant) => {
                  const active = variant.key === detail.key;
                  const title =
                    variant.viaSummary ||
                    (variant.serviceType === '1' ? '常規路線' : `特別班 ${variant.serviceType}`);
                  const subtitle = [variant.freqSummary, `${variant.stopCount}站`]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <button
                      key={variant.key}
                      type="button"
                      onClick={() => {
                        if (!active) onSelectRouteKey(variant.key);
                      }}
                      className={`shrink-0 rounded-2xl border px-3 py-1.5 text-left transition-colors ${
                        active
                          ? 'border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950'
                          : 'border-zinc-300/80 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700/80 dark:bg-[#1C1C1E] dark:text-zinc-200'
                      }`}
                    >
                      <div className="whitespace-nowrap text-[11.5px] font-bold leading-snug">
                        {title}
                      </div>
                      {subtitle && (
                        <div
                          className={`whitespace-nowrap text-[10px] font-medium tabular-nums leading-tight mt-0.5 ${
                            active
                              ? 'text-zinc-300 dark:text-zinc-600'
                              : 'text-zinc-500 dark:text-zinc-400'
                          }`}
                        >
                          {subtitle}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Other destinations / short-turn branches */}
          {detail && detail.reverseKeys.length > 1 && (
            <div className="mt-2 flex gap-1.5 overflow-x-auto no-scrollbar py-1 px-0.5">
              {detail.reverseKeys.slice(0, 6).map((variant) => (
                <button
                  key={variant.key}
                  type="button"
                  onClick={() => onSelectRouteKey(variant.key)}
                  className="shrink-0 whitespace-nowrap rounded-full border border-zinc-300/80 bg-white px-3 py-1 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700/80 dark:bg-[#1C1C1E] dark:text-zinc-300"
                >
                  由 {variant.orig.zh} 往 {variant.dest.zh}
                </button>
              ))}
            </div>
          )}
        </div>
      </header>

      {/* Stop Timeline List */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 pt-3 pb-4">
        <div className="mx-auto max-w-xl pb-4">
          {loading ? (
            <div className="space-y-2.5">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div
                  key={i}
                  className="h-16 animate-pulse rounded-2xl bg-white dark:bg-[#1C1C1E]"
                />
              ))}
            </div>
          ) : error ? (
            <div className="mt-8 rounded-3xl border border-zinc-300/80 bg-white p-6 text-center dark:border-zinc-700/80 dark:bg-[#1C1C1E]">
              <p className="text-sm font-semibold text-red-600 dark:text-red-400">{error}</p>
            </div>
          ) : (
            detail && (
              <div className="overflow-hidden rounded-3xl border border-zinc-300/80 bg-white shadow-sm dark:border-zinc-700/80 dark:bg-[#1C1C1E]">
                {detail.stops.map((stop, idx) => {
                  const isSelected = selectedSeq === stop.seq;
                  const saved = Boolean(isFavorited(detail.key, stop.seq));
                  const etaKey = `${detail.key}::${stop.seq}`;
                  const etas = etaMap[etaKey];
                  const isFirst = idx === 0;
                  const isLast = idx === detail.stops.length - 1;

                  return (
                    <div
                      key={`${stop.stopId}-${stop.seq}`}
                      ref={(el) => {
                        stopRefs.current[stop.seq] = el;
                      }}
                      className={`relative border-b border-zinc-200/75 last:border-b-0 transition-colors dark:border-zinc-700/60 ${
                        isSelected ? 'bg-amber-500/[0.09] dark:bg-amber-500/[0.12]' : ''
                      }`}
                    >
                      <div className="flex items-stretch gap-2 pr-3 pl-3.5">
                        {/* Vertical route line + dot */}
                        <div className="flex w-5 shrink-0 flex-col items-center">
                          <div
                            className="w-0.5 flex-1"
                            style={{
                              backgroundColor: isFirst ? 'transparent' : `${accentColor}55`,
                            }}
                          />
                          <div
                            className={`flex shrink-0 items-center justify-center rounded-full border-2 transition-transform ${
                              isSelected ? 'h-4 w-4 scale-110' : 'h-3 w-3'
                            }`}
                            style={{
                              borderColor: accentColor,
                              backgroundColor: isSelected || saved ? accentColor : 'transparent',
                            }}
                          />
                          <div
                            className="w-0.5 flex-1"
                            style={{
                              backgroundColor: isLast ? 'transparent' : `${accentColor}55`,
                            }}
                          />
                        </div>

                        {/* Stop Content */}
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSeq(stop.seq);
                            loadEtasForStops([stop.seq]);
                          }}
                          className="min-w-0 flex-1 py-3.5 text-left"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-baseline gap-1.5">
                                <span className="text-[11px] font-bold text-zinc-400 tabular-nums">
                                  {stop.seq + 1}
                                </span>
                                <span className="truncate text-[0.95rem] font-bold text-zinc-950 dark:text-white">
                                  {stop.name.zh}
                                </span>
                              </div>
                              <p className="mt-0.5 truncate pl-4 text-[0.72rem] text-zinc-500 dark:text-zinc-400">
                                {stop.name.en}
                              </p>
                            </div>

                            {stop.fare && stop.fare !== '0' && stop.fare !== '0.0' && (
                              <span className="shrink-0 text-xs font-semibold text-zinc-500 tabular-nums dark:text-zinc-400">
                                ${stop.fare}
                              </span>
                            )}
                          </div>

                          {(isSelected || (etas && etas.length > 0)) && (
                            <div className="mt-2.5 pl-4">
                              <EtaDisplay
                                etas={etas}
                                loading={etaLoading && isSelected}
                                isJointRoute={detail.co.length > 1}
                                compact
                                maxItems={3}
                                etaMode={etaMode}
                                timeFormat={timeFormat}
                              />
                            </div>
                          )}
                        </button>

                        {/* One-tap Star Favorite Button */}
                        <div className="flex items-center">
                          <button
                            type="button"
                            disabled={savingSeq === stop.seq}
                            onClick={() => handleToggleStar(idx)}
                            aria-label={saved ? '取消收藏此站' : '收藏此站路線'}
                            className={`flex h-10 w-10 items-center justify-center rounded-full transition-all active:scale-90 ${
                              saved
                                ? 'bg-amber-500/18 text-amber-500'
                                : 'text-zinc-300 hover:bg-zinc-100 hover:text-zinc-600 dark:text-zinc-600 dark:hover:bg-zinc-800 dark:hover:text-zinc-300'
                            }`}
                          >
                            <Star
                              className={`h-5 w-5 ${saved ? 'fill-amber-400 text-amber-500' : ''}`}
                            />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
