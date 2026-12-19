export type OperatorCode =
  | 'kmb'
  | 'ctb'
  | 'nlb'
  | 'gmb'
  | 'mtr'
  | 'lightRail'
  | 'lrtfeeder'
  | 'sunferry'
  | 'fortuneferry'
  | 'hkkf';

export type TransitModeFilter =
  | 'recent'
  | 'all'
  | 'bus'
  | 'kmb'
  | 'ctb'
  | 'nlb'
  | 'minibus'
  | 'mtr'
  | 'lrt'
  | 'ferry';

export interface BilingualText {
  zh: string;
  en: string;
}

export interface TrafficAlert {
  id: string;
  severity: 'congestion' | 'incident' | 'delay';
  summaryZh: string;
  detailZh: string;
  detailEn: string;
  matchedReason: string;
  updatedAt: string;
  source: string;
}

export interface RouteLite {
  key: string;
  route: string;
  co: OperatorCode[];
  orig: BilingualText;
  dest: BilingualText;
  serviceType: string;
  fare?: string;
  stopCount: number;
  viaSummary?: string;
  freqSummary?: string;
  variantGroupKey?: string;
  variantCount?: number;
}

export interface RouteStopDetail {
  seq: number;
  stopId: string;
  name: BilingualText;
  lat: number;
  lng: number;
  fare?: string;
}

export interface RouteReverseVariant {
  key: string;
  orig: BilingualText;
  dest: BilingualText;
  serviceType: string;
  co: OperatorCode[];
  stopCount?: number;
  viaSummary?: string;
  freqSummary?: string;
}

export interface RouteVariantOption {
  key: string;
  serviceType: string;
  stopCount: number;
  viaSummary?: string;
  freqSummary?: string;
}

export interface RouteDetail {
  key: string;
  route: string;
  co: OperatorCode[];
  orig: BilingualText;
  dest: BilingualText;
  serviceType: string;
  viaSummary?: string;
  freqSummary?: string;
  stops: RouteStopDetail[];
  sameDirVariants?: RouteVariantOption[];
  reverseKeys: RouteReverseVariant[];
  trafficAlerts?: TrafficAlert[];
}

export interface StopSearchResult {
  stopId: string;
  name: BilingualText;
  lat: number;
  lng: number;
  distanceMeters?: number;
  routes: {
    key: string;
    route: string;
    co: OperatorCode[];
    dest: BilingualText;
    orig: BilingualText;
    serviceType: string;
    seq: number;
  }[];
}

export interface EtaItem {
  eta: string;
  etaMin: number | null;
  remark: BilingualText;
  co: string;
  dest?: BilingualText;
}

export interface FavoriteStopRoute {
  id: string;
  ownerId: string;
  routeKey: string;
  route: string;
  co: OperatorCode[];
  seq: number;
  stopId: string;
  stopNameZh: string;
  stopNameEn: string;
  lat: number;
  lng: number;
  origZh: string;
  origEn: string;
  destZh: string;
  destEn: string;
  serviceType: string;
  createdAt: number;
}

export interface StopAlias {
  id: string;
  ownerId: string;
  groupKey: string;
  alias: string;
  updatedAt: number;
}

export interface MergedStopGroup {
  groupKey: string;
  primaryNameZh: string;
  primaryNameEn: string;
  alias?: string;
  aliasDocId?: string;
  lat: number;
  lng: number;
  distanceMeters: number | null;
  items: FavoriteStopRoute[];
}

export interface UserCoords {
  lat: number;
  lng: number;
  accuracy?: number;
  updatedAt: number;
}
