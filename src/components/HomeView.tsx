import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Compass,
  MapPin,
  Pencil,
  RefreshCw,
  Search,
  Share,
  Trash2,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { formatDistance, groupFavoritesByStop, sortFavoritesBySoonestEta } from '../lib/grouping';
import type { EtaDisplayMode, TimeFormat } from '../hooks/useAppSettings';
import type { LocationStatus } from '../hooks/useGeolocation';
import type {
  EtaItem,
  FavoriteStopRoute,
  MergedStopGroup,
  OperatorCode,
  StopAlias,
  TrafficAlert,
  UserCoords,
} from '../types';
import { EtaDisplay } from './EtaDisplay';
import { RouteBadge } from './RouteBadge';

interface HomeViewProps {
  user: User | null;
  authReady: boolean;
  favoritesLoaded: boolean;
  favorites: FavoriteStopRoute[];
  aliases: StopAlias[];
  etaMap: Record<string, EtaItem[]>;
  fareMap: Record<string, string>;
  trafficMap: Record<string, TrafficAlert[]>;
  etaLoading: boolean;
  lastUpdatedAt: number | null;
  timeFormat: TimeFormat;
  etaMode: EtaDisplayMode;
  scrollToTopSignal: number;
  coords: UserCoords | null;
  locationStatus: LocationStatus;
  locationError: string | null;
  onRefreshAll: () => void;
  onRequestLocation: () => void;
  onOpenRoute: (routeKey: string, highlightSeq: number) => void;
  onOpenSearch: () => void;
  onOpenAccount: () => void;
  onSignIn: () => void;
  onEditAlias: (group: MergedStopGroup) => void;
  onRemoveFavorite: (favId: string) => void;
  onOpenTrafficAlert: (payload: {
    route: string;
    co: OperatorCode[];
    destZh: string;
    alerts: TrafficAlert[];
  }) => void;
}

function isIosSafariNotStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent;
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  return isIos && !isStandalone;
}

function formatUpdatedTime(ts: number | null, timeFormat: TimeFormat): string {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleTimeString('zh-HK', {
    hour: timeFormat === '24h' ? '2-digit' : 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: timeFormat === '12h',
  });
}

export function HomeView({
  user,
  authReady,
  favoritesLoaded,
  favorites,
  aliases,
  etaMap,
  fareMap,
  trafficMap,
  etaLoading,
  lastUpdatedAt,
  timeFormat,
  etaMode,
  scrollToTopSignal,
  coords,
  locationStatus,
  locationError,
  onRefreshAll,
  onRequestLocation,
  onOpenRoute,
  onOpenSearch,
  onOpenAccount,
  onSignIn,
  onEditAlias,
  onRemoveFavorite,
  onOpenTrafficAlert,
}: HomeViewProps) {
  const [editMode, setEditMode] = useState(false);
  const [showPwaTip, setShowPwaTip] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);
  const scrollRef = useRef<HTMLElement | null>(null);
  const pullStartRef = useRef<{ x: number; y: number; active: boolean } | null>(null);

  const PULL_THRESHOLD = 56;

  useEffect(() => {
    setShowPwaTip(isIosSafariNotStandalone());
  }, []);

  useEffect(() => {
    if (scrollToTopSignal > 0 && scrollRef.current) {
      scrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [scrollToTopSignal]);

  const handlePullTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (e.touches.length !== 1) return;
    const el = scrollRef.current;
    if (!el || el.scrollTop > 1) {
      pullStartRef.current = null;
      return;
    }
    const t = e.touches[0];
    pullStartRef.current = { x: t.clientX, y: t.clientY, active: false };
  };

  const handlePullTouchMove = (e: React.TouchEvent<HTMLElement>) => {
    const start = pullStartRef.current;
    const el = scrollRef.current;
    if (!start || !el || e.touches.length !== 1) return;
    if (el.scrollTop > 1) {
      pullStartRef.current = null;
      if (pullDistance > 0) setPullDistance(0);
      return;
    }

    const t = e.touches[0];
    const dy = t.clientY - start.y;
    const dx = Math.abs(t.clientX - start.x);

    if (!start.active) {
      if (dy > 8 && dy > dx * 1.2) {
        start.active = true;
      } else if (dy < -4 || dx > 14) {
        pullStartRef.current = null;
        return;
      }
    }

    if (start.active && dy > 0) {
      // Smooth rubber-band damping curve
      const damped = Math.min(86, Math.round(dy * 0.48));
      setPullDistance(damped);
    }
  };

  const handlePullTouchEnd = () => {
    const shouldRefresh = pullDistance >= PULL_THRESHOLD;
    pullStartRef.current = null;
    setPullDistance(0);
    if (shouldRefresh) {
      onRefreshAll();
    }
  };

  const stopGroups = useMemo(
    () => groupFavoritesByStop(favorites, aliases, coords),
    [favorites, aliases, coords]
  );

  useEffect(() => {
    if (favorites.length === 0 && editMode) setEditMode(false);
  }, [favorites.length, editMode]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* Single-row compact translucent header */}
      <header className="shrink-0 border-b border-zinc-300/70 bg-[#EBEBF0]/92 px-4 pt-safe backdrop-blur-xl dark:border-zinc-800/90 dark:bg-black/92">
        <div className="mx-auto flex min-h-[3.1rem] max-w-xl items-center justify-between gap-2 py-1">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={onOpenAccount}
              aria-label="開啟設定與帳號"
              className="-ml-1.5 inline-flex shrink-0 items-center gap-1.5 rounded-full px-1.5 py-1 text-left transition-colors hover:bg-black/[0.04] active:bg-black/[0.08] dark:hover:bg-white/[0.07] dark:active:bg-white/[0.12]"
            >
              <h1 className="text-xl font-extrabold leading-none tracking-tight text-zinc-950 dark:text-white">
                BusNow
              </h1>
              <span
                aria-hidden="true"
                className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-zinc-300/80 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
              >
                <ChevronDown className="h-3 w-3 stroke-[2.6]" />
              </span>
            </button>

            {favorites.length > 0 && lastUpdatedAt && (
              <span className="truncate text-[0.72rem] font-medium tabular-nums text-zinc-500 dark:text-zinc-400">
                更新時間：{formatUpdatedTime(lastUpdatedAt, timeFormat)}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {favorites.length > 0 && (
              <button
                type="button"
                onClick={() => setEditMode((v) => !v)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  editMode
                    ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                    : 'border border-zinc-300/80 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-[#1C1C1E] dark:text-zinc-200'
                }`}
              >
                {editMode ? '完成' : '編輯'}
              </button>
            )}
          </div>
        </div>

        {/* Only show compact GPS retry strip if location permission is denied/unavailable */}
        {favorites.length > 0 && (locationStatus === 'denied' || locationStatus === 'unavailable') && (
          <div className="mx-auto flex max-w-xl items-center pb-1.5 text-[0.72rem] font-medium">
            <button
              type="button"
              onClick={onRequestLocation}
              className="inline-flex min-w-0 items-center gap-1.5 text-amber-600 dark:text-amber-400"
            >
              <Compass className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{locationError || '點此啟用定位排序'}</span>
            </button>
          </div>
        )}
      </header>

      {/* Internally scrollable Main Content with Pull-to-Refresh at top */}
      <main
        ref={scrollRef}
        onTouchStart={handlePullTouchStart}
        onTouchMove={handlePullTouchMove}
        onTouchEnd={handlePullTouchEnd}
        onTouchCancel={handlePullTouchEnd}
        className="min-h-0 flex-1 overflow-y-auto px-3.5 pt-3 pb-4"
      >
        {/* Pull-to-Refresh Indicator */}
        <div
          style={{
            height: pullDistance > 0 ? `${pullDistance}px` : '0px',
            transition: pullDistance > 0 ? 'none' : 'height 200ms ease-out',
          }}
          className="mx-auto flex max-w-xl items-center justify-center overflow-hidden"
        >
          <div
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold transition-colors ${
              pullDistance >= PULL_THRESHOLD
                ? 'bg-emerald-500/15 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <RefreshCw
              style={{ transform: `rotate(${Math.min(360, pullDistance * 4)}deg)` }}
              className="h-3.5 w-3.5 shrink-0"
            />
            <span>{pullDistance >= PULL_THRESHOLD ? '放開立即刷新' : '下拉刷新班次'}</span>
          </div>
        </div>

        <div className="mx-auto w-full max-w-xl">
          {showPwaTip && (
            <div className="mb-3.5 flex items-start justify-between gap-3 rounded-2xl border border-zinc-700 bg-zinc-900 px-3.5 py-3 text-xs text-zinc-100 shadow-sm">
              <div className="flex items-start gap-2.5">
                <Share className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <p className="leading-relaxed">
                  在 Safari 點按底部 <span className="font-bold text-white">分享</span> →{' '}
                  <span className="font-bold text-white">加入主畫面</span>，即可像原生 App
                  一樣全螢幕使用 BusNow。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPwaTip(false)}
                aria-label="關閉提示"
                className="rounded-full p-1 text-zinc-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Loading State while Auth or initial Firestore favorites load */}
          {!authReady || !favoritesLoaded ? (
            <div className="space-y-3.5 pt-1">
              <div className="flex items-center justify-center gap-2 py-2 text-xs font-semibold text-zinc-500 dark:text-zinc-400">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-amber-500" />
                <span>正在載入最愛車站…</span>
              </div>
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="overflow-hidden rounded-3xl border border-zinc-300/70 bg-white shadow-sm dark:border-zinc-700/70 dark:bg-[#1C1C1E]"
                >
                  <div className="border-b border-zinc-200/70 bg-zinc-50/70 px-4 py-3 dark:border-zinc-700/60 dark:bg-[#242426]">
                    <div className="h-4 w-32 animate-pulse rounded-md bg-zinc-200 dark:bg-zinc-700" />
                    <div className="mt-1.5 h-3 w-44 animate-pulse rounded bg-zinc-200/70 dark:bg-zinc-800" />
                  </div>
                  <div className="flex items-center justify-between px-4 py-3.5">
                    <div className="flex items-center gap-3">
                      <div className="h-9 w-14 animate-pulse rounded-lg bg-zinc-200 dark:bg-zinc-800" />
                      <div className="space-y-1.5">
                        <div className="h-4 w-28 animate-pulse rounded bg-zinc-200 dark:bg-zinc-700" />
                        <div className="h-3 w-20 animate-pulse rounded bg-zinc-200/70 dark:bg-zinc-800" />
                      </div>
                    </div>
                    <div className="h-7 w-14 animate-pulse rounded-lg bg-zinc-200 dark:bg-zinc-700" />
                  </div>
                </div>
              ))}
            </div>
          ) : stopGroups.length === 0 ? (
            <div className="mt-6 flex flex-col items-center rounded-3xl border border-zinc-300/80 bg-white px-6 py-9 text-center shadow-sm dark:border-zinc-700/80 dark:bg-[#1C1C1E]">
              <div className="flex h-15 w-15 items-center justify-center rounded-2xl bg-zinc-950 text-white shadow-md dark:bg-zinc-800">
                <MapPin className="h-7 w-7 text-amber-400" />
              </div>
              <h2 className="mt-4 text-lg font-bold text-zinc-950 dark:text-white">
                尚未收藏常用車站
              </h2>
              <p className="mt-2 max-w-xs text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
                無需登入即可直接搜尋並收藏常用巴士、小巴、港鐵、輕鐵或渡輪。系統會自動合併同站路線，並按手機位置將最近車站排到最前。
              </p>

              <button
                type="button"
                onClick={onOpenSearch}
                className="mt-5 inline-flex w-full max-w-xs items-center justify-center gap-2 rounded-2xl bg-zinc-950 px-5 py-3.5 text-sm font-bold text-white shadow-sm transition-transform active:scale-[0.98] hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                <Search className="h-4 w-4 shrink-0" />
                搜尋並加入最愛路線
              </button>

              {!user && (
                <button
                  type="button"
                  onClick={onSignIn}
                  className="mt-3 inline-flex w-full max-w-xs items-center justify-center gap-2 rounded-2xl border border-zinc-300/80 bg-zinc-100 px-5 py-3 text-sm font-semibold text-zinc-700 transition-colors hover:bg-zinc-200/80 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  選用：登入 Google 帳號跨裝置同步
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3.5">
              {stopGroups.map((group) => {
                const sortedRoutes = sortFavoritesBySoonestEta(group.items, etaMap);
                const isVeryClose = group.distanceMeters !== null && group.distanceMeters <= 250;

                return (
                  <section
                    key={group.groupKey}
                    className="overflow-hidden rounded-3xl border border-zinc-300/80 bg-white shadow-sm dark:border-zinc-700/80 dark:bg-[#1C1C1E]"
                  >
                    {/* Stop Group Header — Pencil icon ONLY shown in editMode */}
                    <div className="flex items-center justify-between gap-2 border-b border-zinc-200/80 bg-zinc-50/70 px-4 py-2.5 dark:border-zinc-700/70 dark:bg-[#242426]">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <h2 className="truncate text-[1rem] font-bold tracking-tight text-zinc-950 dark:text-white">
                            {group.alias || group.primaryNameZh}
                          </h2>
                          {editMode && (
                            <button
                              type="button"
                              onClick={() => onEditAlias(group)}
                              aria-label="設定車站別名"
                              className="shrink-0 rounded-full bg-amber-500/15 p-1 text-amber-600 transition-colors hover:bg-amber-500/25 dark:text-amber-400"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        <p className="truncate text-[0.72rem] font-medium text-zinc-500 dark:text-zinc-400">
                          {group.alias
                            ? `${group.primaryNameZh}${group.primaryNameEn ? ` · ${group.primaryNameEn}` : ''}`
                            : group.primaryNameEn}
                        </p>
                      </div>

                      {group.distanceMeters !== null && (
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold tabular-nums ${
                            isVeryClose
                              ? 'bg-emerald-500/15 text-emerald-700 dark:bg-emerald-500/25 dark:text-emerald-300'
                              : 'bg-zinc-200/80 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200'
                          }`}
                        >
                          <MapPin className="h-3 w-3 shrink-0" />
                          {formatDistance(group.distanceMeters)}
                        </span>
                      )}
                    </div>

                    {/* Routes inside this merged stop, sorted by soonest ETA */}
                    <div className="divide-y divide-zinc-200/75 dark:divide-zinc-700/60">
                      {sortedRoutes.map((fav) => {
                        const etaKey = `${fav.routeKey}::${fav.seq}`;
                        const etas = etaMap[etaKey];
                        const boardingFare = fareMap[etaKey];
                        const alerts = trafficMap[etaKey] || [];
                        const isJoint = fav.co.length > 1;

                        return (
                          <div
                            key={fav.id}
                            className="px-3.5 py-2.5 transition-colors hover:bg-zinc-50 active:bg-zinc-100/80 dark:hover:bg-white/[0.04] dark:active:bg-white/[0.07]"
                          >
                            <div className="flex items-center gap-2">
                              {editMode && (
                                <button
                                  type="button"
                                  onClick={() => onRemoveFavorite(fav.id)}
                                  aria-label={`移除 ${fav.route}`}
                                  className="mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-500/15 text-red-600 transition-transform active:scale-90 dark:bg-red-500/20 dark:text-red-400"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )}

                              <div
                                role="button"
                                tabIndex={0}
                                onClick={() => onOpenRoute(fav.routeKey, fav.seq)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    onOpenRoute(fav.routeKey, fav.seq);
                                  }
                                }}
                                className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 text-left"
                              >
                                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                  <RouteBadge route={fav.route} co={fav.co} />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[0.94rem] font-semibold text-zinc-950 dark:text-white">
                                      <div className="flex min-w-0 items-baseline gap-1">
                                        <span className="shrink-0 text-xs font-normal text-zinc-400 dark:text-zinc-500">
                                          往
                                        </span>
                                        <span className="truncate">{fav.destZh}</span>
                                      </div>

                                      {alerts.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            onOpenTrafficAlert({
                                              route: fav.route,
                                              co: fav.co,
                                              destZh: fav.destZh,
                                              alerts,
                                            });
                                          }}
                                          className="inline-flex max-w-full items-center gap-1 rounded-full border border-amber-500/45 bg-amber-500/14 px-2 py-0.5 text-[10.5px] font-bold leading-tight text-amber-800 transition-colors active:scale-95 hover:bg-amber-500/22 dark:border-amber-400/40 dark:bg-amber-500/20 dark:text-amber-300"
                                        >
                                          <AlertTriangle className="h-3 w-3 shrink-0" />
                                          <span className="truncate">
                                            塞車：{alerts[0].matchedReason}
                                            {alerts.length > 1 ? ` +${alerts.length - 1}` : ''}
                                          </span>
                                        </button>
                                      )}
                                    </div>
                                    <div className="mt-0.5 flex items-center gap-1.5 text-[0.72rem] text-zinc-500 dark:text-zinc-400">
                                      {boardingFare && (
                                        <span className="shrink-0 rounded bg-zinc-100 px-1.5 py-[1px] font-bold text-zinc-700 tabular-nums dark:bg-zinc-800 dark:text-zinc-200">
                                          ${boardingFare}
                                        </span>
                                      )}
                                      <span className="truncate">{fav.destEn}</span>
                                    </div>
                                  </div>
                                </div>

                                <div className="flex shrink-0 items-center gap-1">
                                  {/* Home only displays next + 2nd arrival (maxItems=2) */}
                                  <EtaDisplay
                                    etas={etas}
                                    loading={etaLoading}
                                    isJointRoute={isJoint}
                                    maxItems={2}
                                    etaMode={etaMode}
                                    timeFormat={timeFormat}
                                  />
                                  <ChevronRight className="h-4 w-4 shrink-0 text-zinc-300 dark:text-zinc-600" />
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
