import type {
  EtaItem,
  FavoriteStopRoute,
  MergedStopGroup,
  StopAlias,
  UserCoords,
} from '../types';
import { compareRouteNumbers } from './transitMeta';

const EARTH_RADIUS_M = 6371000;

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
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

export function formatDistance(meters: number | null): string {
  if (meters === null || !Number.isFinite(meters)) return '';
  if (meters < 1000) {
    return `${Math.max(1, Math.round(meters))}m`;
  }
  const km = meters / 1000;
  return km < 10 ? `${km.toFixed(1)}km` : `${Math.round(km)}km`;
}

/**
 * Normalizes HK bus/rail stop names so identical physical stops operated by
 * different companies (e.g. KMB "紅磡海底隧道 (A1)" vs Citybus "紅磡海底隧道")
 * merge cleanly into a single stop card.
 */
export function normalizeStopName(zh: string): string {
  return zh
    .trim()
    .replace(/[(（][A-Za-z0-9\-/\s]{1,10}[)）]\s*$/g, '')
    .replace(/\s*[,，]\s*.*$/g, '') // Strip secondary street suffix like "旺角街市, 亞皆老街" -> "旺角街市"
    .replace(/[\s\-_,，.。・·]+/g, '')
    .replace(/站$/g, '')
    .toLowerCase();
}

export function makeStopGroupKey(primaryNameZh: string, lat: number, lng: number): string {
  const norm = normalizeStopName(primaryNameZh) || 'stop';
  // ~110m spatial bucket keeps group keys stable when additional routes join the same stop
  const latBucket = Math.round(lat * 1000);
  const lngBucket = Math.round(lng * 1000);
  return `${norm}@${latBucket}_${lngBucket}`;
}

export function groupFavoritesByStop(
  favorites: FavoriteStopRoute[],
  aliases: StopAlias[],
  userCoords: UserCoords | null
): MergedStopGroup[] {
  if (favorites.length === 0) return [];

  const n = favorites.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const normNames = favorites.map((f) => normalizeStopName(f.stopNameZh));

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = favorites[i];
      const b = favorites[j];
      const dist = haversineMeters(a.lat, a.lng, b.lat, b.lng);
      const sameStopId = a.stopId && b.stopId && a.stopId === b.stopId;
      const within30m = dist <= 30;
      const sameNameNearby =
        normNames[i].length > 0 && normNames[i] === normNames[j] && dist <= 250;

      if (sameStopId || within30m || sameNameNearby) {
        union(i, j);
      }
    }
  }

  const buckets = new Map<number, FavoriteStopRoute[]>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    const list = buckets.get(root);
    if (list) list.push(favorites[i]);
    else buckets.set(root, [favorites[i]]);
  }

  const aliasByGroupKey = new Map<string, StopAlias>();
  for (const al of aliases) {
    aliasByGroupKey.set(al.groupKey, al);
  }

  const groups: MergedStopGroup[] = [];

  for (const items of buckets.values()) {
    // Pick cleanest/shortest stop name as representative
    const sortedByCleanName = [...items].sort(
      (a, b) => a.stopNameZh.length - b.stopNameZh.length || a.createdAt - b.createdAt
    );
    const rep = sortedByCleanName[0];
    const cleanZh = rep.stopNameZh.replace(/[(（][A-Za-z0-9\-/\s]{1,10}[)）]\s*$/g, '').trim();
    const cleanEn = rep.stopNameEn.replace(/\([A-Za-z0-9\-/\s]{1,10}\)\s*$/g, '').trim();

    const avgLat = items.reduce((acc, it) => acc + it.lat, 0) / items.length;
    const avgLng = items.reduce((acc, it) => acc + it.lng, 0) / items.length;

    // Try matching any item's groupKey to an existing alias so aliases stay resilient
    let groupKey = makeStopGroupKey(cleanZh, avgLat, avgLng);
    let matchedAlias = aliasByGroupKey.get(groupKey);
    if (!matchedAlias) {
      for (const it of items) {
        const candidateKey = makeStopGroupKey(it.stopNameZh, it.lat, it.lng);
        const found = aliasByGroupKey.get(candidateKey);
        if (found) {
          groupKey = candidateKey;
          matchedAlias = found;
          break;
        }
      }
    }

    const distanceMeters = userCoords
      ? haversineMeters(userCoords.lat, userCoords.lng, avgLat, avgLng)
      : null;

    groups.push({
      groupKey,
      primaryNameZh: cleanZh || rep.stopNameZh,
      primaryNameEn: cleanEn || rep.stopNameEn,
      alias: matchedAlias?.alias,
      aliasDocId: matchedAlias?.id,
      lat: avgLat,
      lng: avgLng,
      distanceMeters,
      items,
    });
  }

  groups.sort((a, b) => {
    if (a.distanceMeters !== null && b.distanceMeters !== null) {
      return a.distanceMeters - b.distanceMeters;
    }
    if (a.distanceMeters !== null) return -1;
    if (b.distanceMeters !== null) return 1;
    return (a.alias || a.primaryNameZh).localeCompare(b.alias || b.primaryNameZh, 'zh-Hant');
  });

  return groups;
}

export function getSoonestEtaMinutes(etas?: EtaItem[]): number {
  if (!etas || etas.length === 0) return Number.POSITIVE_INFINITY;
  for (const item of etas) {
    if (typeof item.etaMin === 'number' && Number.isFinite(item.etaMin)) {
      return Math.max(0, item.etaMin);
    }
  }
  return Number.POSITIVE_INFINITY;
}

export function sortFavoritesBySoonestEta(
  items: FavoriteStopRoute[],
  etaMap: Record<string, EtaItem[]>
): FavoriteStopRoute[] {
  return [...items].sort((a, b) => {
    const keyA = `${a.routeKey}::${a.seq}`;
    const keyB = `${b.routeKey}::${b.seq}`;
    const etaA = getSoonestEtaMinutes(etaMap[keyA]);
    const etaB = getSoonestEtaMinutes(etaMap[keyB]);
    if (etaA !== etaB) return etaA - etaB;
    return compareRouteNumbers(a.route, b.route);
  });
}

export function makeFavoriteDocId(ownerId: string, routeKey: string, seq: number): string {
  // Deterministic safe Firestore document ID (prevents duplicate saves of same route+stop)
  const raw = `${ownerId}_${routeKey}_${seq}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0');
  const safePrefix = raw.slice(0, 12).replace(/[^a-zA-Z0-9]/g, '');
  return `fav_${safePrefix}_${seq}_${hex}`;
}

export function makeAliasDocId(ownerId: string, groupKey: string): string {
  const raw = `${ownerId}_${groupKey}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0');
  return `alias_${ownerId.slice(0, 10)}_${hex}`;
}
