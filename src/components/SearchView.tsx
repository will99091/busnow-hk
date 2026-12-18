import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Clock, Grid3X3, Keyboard, MapPin, Search, Trash2, X } from 'lucide-react';
import { searchTransit } from '../lib/api';
import { matchesModeFilter, MTR_LINE_META } from '../lib/transitMeta';
import type { RouteLite, StopSearchResult, TransitModeFilter } from '../types';
import { RouteBadge } from './RouteBadge';
import { SmartKeypad } from './SmartKeypad';

interface SearchViewProps {
  routesLite: RouteLite[];
  catalogLoading: boolean;
  recentRoutes: RouteLite[];
  onClearRecent: () => void;
  onOpenRoute: (routeKey: string, highlightSeq?: number, routeMeta?: RouteLite) => void;
}

const MODE_TABS: { id: TransitModeFilter; label: string }[] = [
  { id: 'recent', label: '最近搜尋' },
  { id: 'all', label: '全部' },
  { id: 'bus', label: '巴士' },
  { id: 'minibus', label: '小巴' },
  { id: 'mtr', label: '港鐵' },
  { id: 'lrt', label: '輕鐵' },
  { id: 'ferry', label: '渡輪' },
];

export function SearchView({
  routesLite,
  catalogLoading,
  recentRoutes,
  onClearRecent,
  onOpenRoute,
}: SearchViewProps) {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<TransitModeFilter>('all');
  const [inputMode, setInputMode] = useState<'keypad' | 'native'>('keypad');
  const [stopResults, setStopResults] = useState<StopSearchResult[]>([]);
  const [remoteRoutes, setRemoteRoutes] = useState<RouteLite[] | null>(null);
  const [searchingStops, setSearchingStops] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const modeFilteredRoutes = useMemo(() => {
    if (mode === 'recent') return recentRoutes;
    return routesLite.filter((r) => matchesModeFilter(r.co, mode));
  }, [routesLite, recentRoutes, mode]);

  const { keypadMatches, validNextChars } = useMemo(() => {
    const q = query.trim().toUpperCase();
    const nextChars = new Set<string>();

    const source = mode === 'recent' && q ? routesLite : modeFilteredRoutes;

    if (!q) {
      for (const r of source) {
        const ch = r.route[0]?.toUpperCase();
        if (ch) nextChars.add(ch);
      }
      return {
        keypadMatches: source.slice(0, 60),
        validNextChars: nextChars,
      };
    }

    const exact: RouteLite[] = [];
    const prefix: RouteLite[] = [];

    for (const r of source) {
      const code = r.route.toUpperCase();
      if (code === q) {
        exact.push(r);
      } else if (code.startsWith(q)) {
        prefix.push(r);
        const nextCh = code[q.length];
        if (nextCh) nextChars.add(nextCh);
      }
    }

    return {
      keypadMatches: [...exact, ...prefix].slice(0, 80),
      validNextChars: nextChars,
    };
  }, [modeFilteredRoutes, routesLite, mode, query]);

  useEffect(() => {
    const trimmed = query.trim();
    if (inputMode !== 'native' || !trimmed) {
      setStopResults([]);
      setRemoteRoutes(null);
      setSearchingStops(false);
      return;
    }

    const controller = new AbortController();
    setSearchingStops(true);
    const timer = setTimeout(async () => {
      try {
        const res = await searchTransit(trimmed, mode, controller.signal);
        setRemoteRoutes(res.routes);
        setStopResults(res.stops);
      } catch (err) {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setStopResults([]);
          setRemoteRoutes(null);
        }
      } finally {
        setSearchingStops(false);
      }
    }, 180);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, mode, inputMode]);

  const switchToNative = () => {
    setInputMode('native');
    setTimeout(() => {
      inputRef.current?.focus();
    }, 40);
  };

  const switchToKeypad = () => {
    setInputMode('keypad');
    inputRef.current?.blur();
    setQuery((prev) => prev.replace(/[^A-Za-z0-9]/g, '').toUpperCase());
  };

  const displayedRoutes =
    inputMode === 'native' && query.trim() && remoteRoutes !== null
      ? remoteRoutes
      : keypadMatches;

  const isShowingRecentEmpty = mode === 'recent' && !query.trim() && recentRoutes.length === 0;
  const showKeypad = inputMode === 'keypad' && mode !== 'recent' && mode !== 'ferry';

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* Top Search Header */}
      <header className="shrink-0 border-b border-zinc-300/70 bg-[#EBEBF0]/92 px-3.5 pt-safe backdrop-blur-xl dark:border-zinc-800/90 dark:bg-black/92">
        <div className="mx-auto max-w-xl pt-2 pb-1.5">
          <div className="flex items-stretch gap-2">
            <div className="relative flex min-w-0 flex-1 items-center">
              <Search className="pointer-events-none absolute left-3 h-4 w-4 shrink-0 text-zinc-400" />
              <input
                ref={inputRef}
                type="text"
                inputMode={showKeypad ? 'none' : 'search'}
                readOnly={showKeypad}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (mode === 'recent' && e.target.value.trim()) setMode('all');
                }}
                placeholder={
                  showKeypad
                    ? '輸入路線（如 101、68M）'
                    : '路線、碼頭、目的地或站名（如 紅磡、長洲）'
                }
                className="min-h-[2.65rem] w-full rounded-2xl border border-zinc-300/80 bg-white py-2 pl-9 pr-8 text-base font-semibold text-zinc-950 placeholder:text-sm placeholder:font-normal placeholder:text-zinc-400 shadow-xs focus:border-amber-500 focus:outline-none dark:border-zinc-700/80 dark:bg-[#1C1C1E] dark:text-white dark:focus:border-amber-400"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="清除搜尋"
                  className="absolute right-2 rounded-full p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={inputMode === 'keypad' ? switchToNative : switchToKeypad}
              className="flex min-h-[2.65rem] shrink-0 items-center gap-1.5 rounded-2xl border border-zinc-300/80 bg-white px-3 py-2 text-xs font-bold text-zinc-800 transition-colors active:scale-95 hover:bg-zinc-100 dark:border-zinc-700/80 dark:bg-[#1C1C1E] dark:text-zinc-100"
            >
              {inputMode === 'keypad' ? (
                <>
                  <Keyboard className="h-4 w-4 shrink-0" />
                  <span className="whitespace-nowrap">站名</span>
                </>
              ) : (
                <>
                  <Grid3X3 className="h-4 w-4 shrink-0" />
                  <span className="whitespace-nowrap">鍵盤</span>
                </>
              )}
            </button>
          </div>

          {/* Transit Mode Chips including 最近搜尋 & 渡輪 */}
          <div className="mt-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1 px-0.5">
            {MODE_TABS.map((tab) => {
              const active = mode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setMode(tab.id);
                    if (tab.id === 'recent') setQuery('');
                  }}
                  className={`shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1 text-xs font-bold transition-colors ${
                    active
                      ? 'border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950'
                      : 'border-zinc-300/80 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700/80 dark:bg-[#1C1C1E] dark:text-zinc-300'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Scrollable Results Area */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-2.5">
        <div className="mx-auto max-w-xl space-y-3.5 pb-2">
          {catalogLoading && routesLite.length === 0 ? (
            <div className="space-y-2.5">
              {[1, 2, 3, 4, 5].map((i) => (
                <div
                  key={i}
                  className="h-16 animate-pulse rounded-2xl bg-white dark:bg-[#1C1C1E]"
                />
              ))}
            </div>
          ) : isShowingRecentEmpty ? (
            <div className="mt-6 flex flex-col items-center rounded-3xl border border-zinc-300/80 bg-white px-6 py-10 text-center shadow-sm dark:border-zinc-700/80 dark:bg-[#1C1C1E]">
              <Clock className="h-8 w-8 text-zinc-400" />
              <p className="mt-3 text-sm font-bold text-zinc-800 dark:text-zinc-200">
                暫無最近搜尋紀錄
              </p>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                點開任何巴士、小巴、港鐵、輕鐵或渡輪路線後會自動記錄在這裡
              </p>
            </div>
          ) : (
            <>
              {/* Recent Search Header with Clear Button */}
              {mode === 'recent' && !query.trim() && recentRoutes.length > 0 && (
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-bold text-zinc-500 dark:text-zinc-400">
                    最近瀏覽（{recentRoutes.length}）
                  </span>
                  <button
                    type="button"
                    onClick={onClearRecent}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    清除紀錄
                  </button>
                </div>
              )}

              {/* Matching Stops */}
              {inputMode === 'native' && stopResults.length > 0 && (
                <section>
                  <h2 className="mb-2 px-1 text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    符合的車站（{stopResults.length}）
                  </h2>
                  <div className="space-y-2">
                    {stopResults.map((stop) => (
                      <div
                        key={stop.stopId}
                        className="rounded-2xl border border-zinc-300/80 bg-white p-3.5 shadow-sm dark:border-zinc-700/80 dark:bg-[#1C1C1E]"
                      >
                        <div className="flex items-start gap-2">
                          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-bold text-zinc-950 dark:text-white">
                              {stop.name.zh}
                            </p>
                            <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                              {stop.name.en}
                            </p>
                          </div>
                        </div>
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {stop.routes.map((rt) => (
                            <button
                              key={`${rt.key}-${rt.seq}`}
                              type="button"
                              onClick={() =>
                                onOpenRoute(rt.key, rt.seq, {
                                  key: rt.key,
                                  route: rt.route,
                                  co: rt.co,
                                  orig: rt.orig,
                                  dest: rt.dest,
                                  serviceType: rt.serviceType,
                                  stopCount: 0,
                                })
                              }
                              className="inline-flex max-w-full items-center gap-1 rounded-xl border border-zinc-300/80 bg-zinc-100 px-2.5 py-1.5 text-xs font-bold text-zinc-800 transition-colors active:scale-95 hover:bg-zinc-200 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                            >
                              <span className="shrink-0">
                                {rt.co.includes('mtr')
                                  ? MTR_LINE_META[rt.route.toUpperCase()]?.zh || rt.route
                                  : rt.route}
                              </span>
                              <span className="max-w-[7rem] truncate text-[10px] font-normal text-zinc-500 dark:text-zinc-400">
                                往{rt.dest.zh}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Matching Routes */}
              <section>
                {inputMode === 'native' && query.trim() && (
                  <h2 className="mb-2 px-1 text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    符合的路線（{displayedRoutes.length}）
                  </h2>
                )}

                {displayedRoutes.length === 0 ? (
                  <div className="mt-6 rounded-3xl border border-zinc-300/80 bg-white px-6 py-9 text-center shadow-sm dark:border-zinc-700/80 dark:bg-[#1C1C1E]">
                    <p className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                      {searchingStops ? '正在搜尋全港路線與車站…' : '找不到符合的路線或車站'}
                    </p>
                    <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                      試試切換篩選分類，或點按右上角切換搜尋方式
                    </p>
                  </div>
                ) : (
                  <div className="overflow-hidden rounded-3xl border border-zinc-300/80 bg-white shadow-sm divide-y divide-zinc-200/75 dark:border-zinc-700/80 dark:bg-[#1C1C1E] dark:divide-zinc-700/60">
                    {displayedRoutes.map((rt) => (
                      <button
                        key={rt.key}
                        type="button"
                        onClick={() => onOpenRoute(rt.key, undefined, rt)}
                        className="flex w-full items-center justify-between gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-zinc-50 active:bg-zinc-100 dark:hover:bg-white/[0.04] dark:active:bg-white/[0.07]"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <RouteBadge route={rt.route} co={rt.co} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline gap-1 text-[0.94rem] font-semibold text-zinc-950 dark:text-white">
                              <span className="shrink-0 text-xs font-normal text-zinc-400">往</span>
                              <span className="truncate">{rt.dest.zh}</span>
                            </div>
                            <p className="mt-0.5 truncate text-[0.72rem] text-zinc-500 dark:text-zinc-400">
                              由 {rt.orig.zh}
                              {rt.dest.en ? ` · To ${rt.dest.en}` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {rt.fare && rt.fare !== '0' && rt.fare !== '0.0' && (
                            <span className="text-xs font-semibold text-zinc-500 tabular-nums dark:text-zinc-400">
                              ${rt.fare}
                            </span>
                          )}
                          <ChevronRight className="h-4 w-4 text-zinc-300 dark:text-zinc-600" />
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>

      {/* Smart HK Bus Keypad */}
      {showKeypad && (
        <SmartKeypad
          value={query}
          validNextChars={validNextChars}
          onAppend={(ch) => setQuery((prev) => (prev + ch).slice(0, 12))}
          onBackspace={() => setQuery((prev) => prev.slice(0, -1))}
          onClear={() => setQuery('')}
        />
      )}
    </div>
  );
}
