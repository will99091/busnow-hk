import type {
  EtaItem,
  RouteDetail,
  RouteLite,
  StopSearchResult,
  TrafficAlert,
  TransitModeFilter,
} from '../types';

let cachedRoutesLite: RouteLite[] | null = null;

export async function fetchRoutesLite(): Promise<RouteLite[]> {
  if (cachedRoutesLite) return cachedRoutesLite;
  const res = await fetch('/api/transit/routes-lite');
  if (!res.ok) throw new Error(`無法載入路線清單 (${res.status})`);
  const data = (await res.json()) as { routes: RouteLite[] };
  cachedRoutesLite = data.routes || [];
  return cachedRoutesLite;
}

export async function searchTransit(
  query: string,
  mode: TransitModeFilter,
  coords?: { lat: number; lng: number } | null,
  signal?: AbortSignal
): Promise<{ routes: RouteLite[]; stops: StopSearchResult[] }> {
  const effectiveMode = mode === 'recent' ? 'all' : mode;
  const params = new URLSearchParams({ q: query, mode: effectiveMode });
  if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lng)) {
    params.set('lat', coords.lat.toFixed(5));
    params.set('lng', coords.lng.toFixed(5));
  }
  const res = await fetch(`/api/transit/search?${params.toString()}`, { signal });
  if (!res.ok) throw new Error(`搜尋失敗 (${res.status})`);
  return (await res.json()) as { routes: RouteLite[]; stops: StopSearchResult[] };
}

export async function fetchRouteDetail(routeKey: string, seq?: number): Promise<RouteDetail> {
  const qs = seq !== undefined ? `?seq=${encodeURIComponent(String(seq))}` : '';
  const res = await fetch(`/api/transit/route/${encodeURIComponent(routeKey)}${qs}`);
  if (!res.ok) throw new Error(`無法載入路線詳情 (${res.status})`);
  return (await res.json()) as RouteDetail;
}

export async function fetchBatchEtas(items: { routeKey: string; seq: number }[]): Promise<{
  etas: Record<string, EtaItem[]>;
  fares: Record<string, string>;
  trafficAlerts: Record<string, TrafficAlert[]>;
  fetchedAt: number;
}> {
  if (items.length === 0) {
    return { etas: {}, fares: {}, trafficAlerts: {}, fetchedAt: Date.now() };
  }
  const res = await fetch('/api/transit/etas', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  });
  if (!res.ok) throw new Error(`無法更新實時到站時間 (${res.status})`);
  return (await res.json()) as {
    etas: Record<string, EtaItem[]>;
    fares: Record<string, string>;
    trafficAlerts: Record<string, TrafficAlert[]>;
    fetchedAt: number;
  };
}
