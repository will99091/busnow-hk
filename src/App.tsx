import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, ExternalLink, Search, Star, X } from 'lucide-react';
import { SettingsView } from './components/SettingsView';
import { AliasModal } from './components/AliasModal';
import { HomeView } from './components/HomeView';
import { RouteDetailView } from './components/RouteDetailView';
import { SearchView } from './components/SearchView';
import { TrafficAlertModal } from './components/TrafficAlertModal';
import { useAppSettings } from './hooks/useAppSettings';
import { useBusNowStore, type AddFavoriteInput } from './hooks/useBusNowStore';
import { useGeolocation } from './hooks/useGeolocation';
import { trackAppLaunch, trackEvent } from './lib/analytics';
import { fetchBatchEtas, fetchRoutesLite } from './lib/api';
import {
  ensureEtaMeta,
  fetchDirectHkEtas,
  recalculateEtaMapMinutes,
} from './lib/directEta';
import type { EtaItem, MergedStopGroup, OperatorCode, RouteLite, TrafficAlert } from './types';

type ActiveTab = 'home' | 'search';
type ToastKind = 'info' | 'success' | 'error';

const RECENT_STORAGE_KEY = 'busnow_recent_routes_v1';
const ETA_SNAPSHOT_KEY = 'busnow_eta_snapshot_v1';
const MAX_RECENT_ROUTES = 20;
const SNAPSHOT_MAX_AGE_MS = 4 * 60 * 1000; // Recalculate cached ISO countdowns up to 4 min old

interface EtaSnapshot {
  uid: string;
  etas: Record<string, EtaItem[]>;
  fares: Record<string, string>;
  savedAt: number;
}

function loadRecentRoutes(): RouteLite[] {
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RouteLite[]).slice(0, MAX_RECENT_ROUTES) : [];
  } catch {
    return [];
  }
}

function loadEtaSnapshot(uid: string): EtaSnapshot | null {
  try {
    const raw = window.localStorage.getItem(ETA_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as EtaSnapshot;
    if (parsed?.uid !== uid) return null;
    if (Date.now() - parsed.savedAt > SNAPSHOT_MAX_AGE_MS) {
      // Keep fares even if ETAs are older than 4 minutes
      return { uid, etas: {}, fares: parsed.fares || {}, savedAt: parsed.savedAt };
    }
    return {
      uid,
      etas: recalculateEtaMapMinutes(parsed.etas || {}),
      fares: parsed.fares || {},
      savedAt: parsed.savedAt,
    };
  } catch {
    return null;
  }
}

function saveEtaSnapshot(uid: string, etas: Record<string, EtaItem[]>, fares: Record<string, string>) {
  try {
    const payload: EtaSnapshot = { uid, etas, fares, savedAt: Date.now() };
    window.localStorage.setItem(ETA_SNAPSHOT_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [routesLite, setRoutesLite] = useState<RouteLite[]>([]);
  const [recentRoutes, setRecentRoutes] = useState<RouteLite[]>(() => loadRecentRoutes());
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [openRoute, setOpenRoute] = useState<{
    routeKey: string;
    highlightSeq?: number;
  } | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<MergedStopGroup | null>(null);
  const [activeTrafficPayload, setActiveTrafficPayload] = useState<{
    route: string;
    co: OperatorCode[];
    destZh: string;
    alerts: TrafficAlert[];
  } | null>(null);
  const [etaMap, setEtaMap] = useState<Record<string, EtaItem[]>>({});
  const [fareMap, setFareMap] = useState<Record<string, string>>({});
  const [trafficMap, setTrafficMap] = useState<Record<string, TrafficAlert[]>>({});
  const [etaLoading, setEtaLoading] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [scrollToTopSignal, setScrollToTopSignal] = useState(0);
  const [toast, setToast] = useState<{ message: string; kind: ToastKind; id: number } | null>(
    null
  );

  const etaMapRef = useRef(etaMap);
  etaMapRef.current = etaMap;
  const fareMapRef = useRef(fareMap);
  fareMapRef.current = fareMap;

  const {
    user,
    authReady,
    favoritesLoaded,
    signingIn,
    favorites,
    aliases,
    syncError,
    authPrompt,
    clearAuthPrompt,
    signIn,
    signOut,
    isFavorited,
    toggleFavorite,
    removeFavorite,
    saveStopAlias,
  } = useBusNowStore();

  const { settings, updateSettings } = useAppSettings();

  const { coords, status: locationStatus, errorMessage: locationError, requestLocation } =
    useGeolocation();

  const showToast = useCallback((message: string, kind: ToastKind = 'info') => {
    setToast({ message, kind, id: Date.now() });
  }, []);

  useEffect(() => {
    trackAppLaunch();
  }, []);

  // Hydrate instant ETA countdown snapshot & fares at ~10ms for returning signed-in or guest user
  useEffect(() => {
    const uidToHydrate = user?.uid || favorites[0]?.ownerId || 'local';
    if (!favorites.length) {
      setEtaMap({});
      setFareMap({});
      setTrafficMap({});
      return;
    }
    const snap = loadEtaSnapshot(uidToHydrate);
    if (snap) {
      if (Object.keys(snap.etas).length > 0) {
        setEtaMap((prev) => (Object.keys(prev).length > 0 ? prev : snap.etas));
      }
      if (Object.keys(snap.fares).length > 0) {
        setFareMap((prev) => ({ ...snap.fares, ...prev }));
      }
    }
  }, [authReady, user, favorites]);

  useEffect(() => {
    if (!toast) return;
    const duration = toast.kind === 'error' ? 2400 : 1800;
    const t = setTimeout(() => setToast(null), duration);
    return () => clearTimeout(t);
  }, [toast]);

  const routesLoadedRef = useRef(false);
  const ensureCatalogLoaded = useCallback(() => {
    if (routesLoadedRef.current) return;
    routesLoadedRef.current = true;
    fetchRoutesLite()
      .then((list) => {
        setRoutesLite(list);
        setCatalogLoading(false);
      })
      .catch(() => {
        routesLoadedRef.current = false;
        setCatalogLoading(false);
      });
  }, []);

  // On 4G/5G mobile data, never let the 3,752-route search catalog compete with Home ETAs on launch:
  // load immediately if user opens Search tab, otherwise silently warm cache after 2.5s idle.
  useEffect(() => {
    if (activeTab === 'search') {
      ensureCatalogLoaded();
      return;
    }
    const timer = setTimeout(() => {
      ensureCatalogLoaded();
    }, 2500);
    return () => clearTimeout(timer);
  }, [activeTab, ensureCatalogLoaded]);

  // Keep live countdown minutes ticking locally every 15s between network polls
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') {
        setEtaMap((prev) =>
          Object.keys(prev).length > 0 ? recalculateEtaMapMinutes(prev) : prev
        );
      }
    }, 15000);
    return () => clearInterval(id);
  }, []);

  const recordRecentRoute = useCallback(
    (routeKey: string, explicitMeta?: RouteLite) => {
      const found = explicitMeta || routesLite.find((r) => r.key === routeKey);
      if (!found) return;
      setRecentRoutes((prev) => {
        const next = [found, ...prev.filter((r) => r.key !== found.key)].slice(
          0,
          MAX_RECENT_ROUTES
        );
        try {
          window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
        return next;
      });
    },
    [routesLite]
  );

  const clearRecentRoutes = useCallback(() => {
    setRecentRoutes([]);
    try {
      window.localStorage.removeItem(RECENT_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    showToast('已清除最近搜尋紀錄', 'info');
  }, [showToast]);

  // Ultra-fast HK Direct HTTP/2 ETA Refresh with progressive painting + non-blocking TD traffic merge
  const refreshFavoriteEtas = useCallback(
    async (notifyUser = false) => {
      if (favorites.length === 0) {
        setEtaMap({});
        setFareMap({});
        setTrafficMap({});
        if (notifyUser) {
          setEtaLoading(true);
          try {
            const res = await fetch('/api/health', { cache: 'no-store' });
            if (!res.ok) throw new Error('Health check failed');
            setLastUpdatedAt(Date.now());
            showToast('已刷新最新狀態', 'success');
          } catch {
            showToast('刷新失敗，請檢查網絡後再試', 'error');
          } finally {
            setEtaLoading(false);
          }
        }
        return;
      }

      setEtaLoading(true);
      const items = favorites.map((f) => ({ routeKey: f.routeKey, seq: f.seq }));

      try {
        // 1. Resolve compact direct-fetch meta (0ms localStorage cache hit after first save!)
        const metas = await ensureEtaMeta(items);

        // Immediately paint boarding fares from local meta at 0ms!
        const metaFares: Record<string, string> = {};
        for (const [k, m] of Object.entries(metas)) {
          if (m.fare) metaFares[k] = m.fare;
        }
        if (Object.keys(metaFares).length > 0) {
          setFareMap((prev) => ({ ...prev, ...metaFares }));
        }

        const directEtasAccumulator: Record<string, EtaItem[]> = {};
        const directAlertsAccumulator: Record<string, TrafficAlert[]> = {};

        // 2. Non-blocking background fetch for multi-source HK traffic news & live detector congestion
        const tdTrafficPromise = fetch('/api/transit/traffic', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((json: { trafficAlerts?: Record<string, TrafficAlert[]> } | null) => {
            if (!json?.trafficAlerts) return;
            setTrafficMap((prev) => {
              const merged = { ...prev };
              for (const it of items) {
                const k = `${it.routeKey}::${it.seq}`;
                const existingRemarks = (merged[k] || []).filter(
                  (a) => a.id.startsWith('eta_') || a.id.startsWith('rmk-')
                );
                const serverAlerts = json.trafficAlerts?.[k] || [];
                const seen = new Set(existingRemarks.map((a) => a.id));
                merged[k] = [
                  ...existingRemarks,
                  ...serverAlerts.filter((a) => !seen.has(a.id)),
                ];
              }
              return merged;
            });
          })
          .catch(() => {
            // Non-fatal; direct ETAs already painted
          });

        // 3. Fire direct HTTP/2 requests from iPhone straight to HK gov APIs (~50-180ms in HK!)
        const { fallbackItems, succeededCount } = await fetchDirectHkEtas(metas, {
          onItemResult: (k, etas, remarkAlerts) => {
            directEtasAccumulator[k] = etas;
            directAlertsAccumulator[k] = remarkAlerts;
            // Progressive update: paint each stop the instant its HK server responds!
            setEtaMap((prev) => ({ ...prev, [k]: etas }));
            setTrafficMap((prev) => {
              const existingServer = (prev[k] || []).filter(
                (a) => !a.id.startsWith('eta_') && !a.id.startsWith('rmk-')
              );
              const seen = new Set(remarkAlerts.map((a) => a.id));
              return {
                ...prev,
                [k]: [...remarkAlerts, ...existingServer.filter((a) => !seen.has(a.id))],
              };
            });
          },
        });

        // 4. Fallback ONLY for ferries or any item whose direct request failed
        const missingMetaItems = items.filter((it) => !metas[`${it.routeKey}::${it.seq}`]);
        const allFallbacks = [...fallbackItems, ...missingMetaItems];
        let fallbackSucceeded = false;

        if (allFallbacks.length > 0) {
          try {
            const res = await fetchBatchEtas(allFallbacks);
            fallbackSucceeded = true;
            Object.assign(directEtasAccumulator, res.etas);
            setEtaMap((prev) => ({ ...prev, ...res.etas }));
            if (res.fares) setFareMap((prev) => ({ ...prev, ...res.fares }));
            if (res.trafficAlerts) {
              setTrafficMap((prev) => ({ ...prev, ...res.trafficAlerts }));
            }
          } catch {
            // Handled below if nothing succeeded
          }
        }

        const totalSuccess = succeededCount > 0 || fallbackSucceeded;
        if (!totalSuccess) {
          throw new Error('All ETA fetches failed');
        }

        const now = Date.now();
        setLastUpdatedAt(now);
        saveEtaSnapshot(
          user?.uid || 'local',
          { ...etaMapRef.current, ...directEtasAccumulator },
          { ...fareMapRef.current, ...metaFares }
        );
        if (notifyUser) {
          showToast('已刷新最新班次', 'success');
        }
        void tdTrafficPromise;
      } catch {
        if (notifyUser) {
          showToast('刷新失敗，請檢查網絡後再試', 'error');
        }
      } finally {
        setEtaLoading(false);
      }
    },
    [favorites, user, showToast]
  );

  useEffect(() => {
    refreshFavoriteEtas(false);
    if (favorites.length === 0) return;

    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshFavoriteEtas(false);
      }
    }, 30000);

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        refreshFavoriteEtas(false);
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [favorites, refreshFavoriteEtas]);

  const handleRefreshAll = useCallback(() => {
    requestLocation(false);
    refreshFavoriteEtas(true);
  }, [requestLocation, refreshFavoriteEtas]);

  const handleToggleFavorite = useCallback(
    async (input: AddFavoriteInput) => {
      const result = await toggleFavorite(input);
      if (result === 'added') {
        trackEvent('favorite_add', { route: input.route });
        showToast(`已收藏 ${input.route} · ${input.stopNameZh}`, 'success');
      } else if (result === 'removed') {
        trackEvent('favorite_remove', { route: input.route });
        showToast(`已取消收藏 ${input.route}`, 'info');
      }
      return result;
    },
    [toggleFavorite, showToast]
  );

  const handleTapHomeTab = () => {
    if (openRoute || accountOpen) {
      setOpenRoute(null);
      setAccountOpen(false);
      setActiveTab('home');
      return;
    }
    if (activeTab === 'home') {
      setScrollToTopSignal((n) => n + 1);
      handleRefreshAll();
    } else {
      setActiveTab('home');
    }
  };

  const handleTapSearchTab = () => {
    if (openRoute) setOpenRoute(null);
    if (accountOpen) setAccountOpen(false);
    setActiveTab('search');
  };

  const handleRouteDetailRefreshResult = useCallback(
    (ok: boolean) => {
      if (ok) showToast('已刷新最新班次', 'success');
      else showToast('刷新失敗，請檢查網絡後再試', 'error');
    },
    [showToast]
  );

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#EBEBF0] text-[#111114] dark:bg-black dark:text-[#F4F4F6]">
      {/* Auth popup fallback or sync alert banner */}
      {(authPrompt || syncError) && (
        <div className="fixed inset-x-3 top-[calc(12px+env(safe-area-inset-top,0px))] z-50 mx-auto max-w-md rounded-2xl border border-white/10 bg-zinc-900 px-4 py-3 text-xs text-white shadow-xl">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-2">
              <p className="leading-relaxed">{authPrompt?.message || syncError}</p>
              {authPrompt?.needsExternalBrowser && authPrompt.standaloneUrl && (
                <a
                  href={authPrompt.standaloneUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-1.5 font-bold text-zinc-950"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open in Browser to Sign In
                </a>
              )}
            </div>
            {authPrompt && (
              <button
                type="button"
                onClick={clearAuthPrompt}
                className="rounded-full p-1 text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Content Area — RouteDetailView & SettingsView render full-page inside here so Bottom Nav is ALWAYS visible */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {activeTab === 'home' ? (
          <HomeView
            user={user}
            authReady={authReady}
            favoritesLoaded={favoritesLoaded}
            favorites={favorites}
            aliases={aliases}
            etaMap={etaMap}
            fareMap={fareMap}
            trafficMap={trafficMap}
            etaLoading={etaLoading}
            lastUpdatedAt={lastUpdatedAt}
            timeFormat={settings.timeFormat}
            etaMode={settings.etaMode}
            scrollToTopSignal={scrollToTopSignal}
            coords={coords}
            locationStatus={locationStatus}
            locationError={locationError}
            onRefreshAll={handleRefreshAll}
            onRequestLocation={handleRefreshAll}
            onOpenRoute={(routeKey, highlightSeq) => {
              trackEvent('open_route', { source: 'home' });
              setOpenRoute({ routeKey, highlightSeq });
            }}
            onOpenSearch={() => setActiveTab('search')}
            onOpenAccount={() => setAccountOpen(true)}
            onSignIn={() => {
              signIn();
            }}
            onEditAlias={(group) => setEditingGroup(group)}
            onRemoveFavorite={(favId) => {
              removeFavorite(favId);
              showToast('已移除收藏', 'info');
            }}
            onOpenTrafficAlert={(payload) => {
              trackEvent('open_traffic_alert', { route: payload.route });
              setActiveTrafficPayload(payload);
            }}
          />
        ) : (
          <SearchView
            routesLite={routesLite}
            catalogLoading={catalogLoading}
            recentRoutes={recentRoutes}
            routeVariantMode={settings.routeVariantMode}
            coords={coords}
            locationStatus={locationStatus}
            locationError={locationError}
            onRequestLocation={() => requestLocation(false)}
            onClearRecent={clearRecentRoutes}
            onOpenRoute={(routeKey, highlightSeq, meta) => {
              trackEvent('open_route', { source: 'search' });
              recordRecentRoute(routeKey, meta);
              setOpenRoute({ routeKey, highlightSeq });
            }}
          />
        )}

        {/* Route Detail sits full-page above active tab */}
        {openRoute && (
          <RouteDetailView
            routeKey={openRoute.routeKey}
            initialHighlightSeq={openRoute.highlightSeq}
            timeFormat={settings.timeFormat}
            etaMode={settings.etaMode}
            isFavorited={isFavorited}
            onToggleFavorite={handleToggleFavorite}
            onSelectRouteKey={(nextKey) => setOpenRoute({ routeKey: nextKey })}
            onOpenTrafficAlert={(payload) => setActiveTrafficPayload(payload)}
            onRefreshResult={handleRouteDetailRefreshResult}
            onClose={() => setOpenRoute(null)}
          />
        )}

        {/* Full-Page Settings View */}
        {accountOpen && (
          <SettingsView
            user={user}
            signingIn={signingIn}
            favoriteCount={favorites.length}
            settings={settings}
            onUpdateSettings={updateSettings}
            onNotify={showToast}
            onClose={() => setAccountOpen(false)}
            onSignIn={() => {
              signIn();
            }}
            onSignOut={signOut}
          />
        )}
      </div>

      {/* Bottom 2-Tab Navigation Bar — ALWAYS visible */}
      <nav
        aria-label="主導覽"
        className="z-30 shrink-0 border-t border-zinc-300/80 bg-[#EBEBF0]/95 pb-nav-safe backdrop-blur-xl dark:border-zinc-800/90 dark:bg-black/95"
      >
        <div className="mx-auto grid max-w-md grid-cols-2 pt-1.5">
          <button
            type="button"
            onClick={handleTapHomeTab}
            className={`flex flex-col items-center justify-center gap-0.5 py-1 transition-colors ${
              activeTab === 'home' && !openRoute && !accountOpen
                ? 'text-zinc-950 dark:text-white'
                : 'text-zinc-400 hover:text-zinc-600 dark:text-zinc-500 dark:hover:text-zinc-300'
            }`}
          >
            <Star
              className={`h-5 w-5 ${
                activeTab === 'home' && !openRoute && !accountOpen
                  ? 'fill-amber-400 text-amber-500'
                  : ''
              }`}
            />
            <span className="text-[11px] font-bold leading-tight">最愛</span>
          </button>

          <button
            type="button"
            onClick={handleTapSearchTab}
            className={`flex flex-col items-center justify-center gap-0.5 py-1 transition-colors ${
              activeTab === 'search' && !openRoute && !accountOpen
                ? 'text-zinc-950 dark:text-white'
                : 'text-zinc-400 hover:text-zinc-600 dark:text-zinc-500 dark:hover:text-zinc-300'
            }`}
          >
            <Search className="h-5 w-5" />
            <span className="text-[11px] font-bold leading-tight">搜尋</span>
          </button>
        </div>
      </nav>

      {/* Modals */}
      <TrafficAlertModal
        payload={activeTrafficPayload}
        onClose={() => setActiveTrafficPayload(null)}
      />

      <AliasModal
        group={editingGroup}
        onClose={() => setEditingGroup(null)}
        onSave={async (groupKey, alias, aliasDocId) => {
          const ok = await saveStopAlias(groupKey, alias, aliasDocId);
          if (ok) {
            showToast(alias.trim() ? `已更新別名「${alias.trim()}」` : '已回復原站名', 'success');
          }
          return ok;
        }}
      />

      {/* Non-intrusive Top Header Toast (centered neatly inside top header bar below Dynamic Island) */}
      {toast && (
        <div
          key={toast.id}
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top,0px)+0.55rem)] z-50 flex justify-center px-4"
        >
          <div
            className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold shadow-lg backdrop-blur-xl ${
              toast.kind === 'success'
                ? 'border-emerald-500/40 bg-zinc-950/95 text-emerald-300 dark:border-emerald-500/35 dark:bg-[#1C1C1E]/95 dark:text-emerald-300'
                : toast.kind === 'error'
                  ? 'border-red-500/45 bg-red-950/95 text-red-200 dark:border-red-500/45 dark:bg-red-950/95 dark:text-red-200'
                  : 'border-white/15 bg-zinc-900/95 text-white dark:border-zinc-700 dark:bg-zinc-100/95 dark:text-zinc-950'
            }`}
          >
            {toast.kind === 'success' && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
            {toast.kind === 'error' && <AlertCircle className="h-3.5 w-3.5 shrink-0" />}
            <span>{toast.message}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
