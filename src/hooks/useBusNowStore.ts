import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  getStandaloneUrl,
  handleFirestoreError,
  OperationType,
  signInWithGoogle,
  signOutUser,
} from '../lib/firebase';
import { makeAliasDocId, makeFavoriteDocId } from '../lib/grouping';
import type { FavoriteStopRoute, OperatorCode, StopAlias } from '../types';

export interface AddFavoriteInput {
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
}

const FAV_CACHE_KEY = 'busnow_fav_cache_v1';
const GUEST_DATA_KEY = 'busnow_guest_data_v1';
const LOCAL_UID = 'local';

interface CachedUserData {
  uid: string;
  favorites: FavoriteStopRoute[];
  aliases: StopAlias[];
}

interface GuestData {
  favorites: FavoriteStopRoute[];
  aliases: StopAlias[];
}

function readCachedUserData(): CachedUserData | null {
  try {
    const raw = window.localStorage.getItem(FAV_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedUserData;
    if (parsed?.uid && Array.isArray(parsed.favorites)) {
      return {
        uid: parsed.uid,
        favorites: parsed.favorites,
        aliases: Array.isArray(parsed.aliases) ? parsed.aliases : [],
      };
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function writeCachedUserData(uid: string, favorites: FavoriteStopRoute[], aliases: StopAlias[]) {
  try {
    window.localStorage.setItem(FAV_CACHE_KEY, JSON.stringify({ uid, favorites, aliases }));
  } catch {
    // Ignore storage errors
  }
}

function readGuestData(): GuestData {
  try {
    const raw = window.localStorage.getItem(GUEST_DATA_KEY);
    if (!raw) return { favorites: [], aliases: [] };
    const parsed = JSON.parse(raw) as Partial<GuestData>;
    return {
      favorites: Array.isArray(parsed?.favorites) ? parsed.favorites : [],
      aliases: Array.isArray(parsed?.aliases) ? parsed.aliases : [],
    };
  } catch {
    return { favorites: [], aliases: [] };
  }
}

function writeGuestData(favorites: FavoriteStopRoute[], aliases: StopAlias[]) {
  try {
    window.localStorage.setItem(GUEST_DATA_KEY, JSON.stringify({ favorites, aliases }));
    // Mirror into FAV_CACHE_KEY so Byte-0 HTML prefetcher accelerates guest launches too
    writeCachedUserData(LOCAL_UID, favorites, aliases);
  } catch {
    // Ignore storage errors
  }
}

function clearGuestData() {
  try {
    window.localStorage.removeItem(GUEST_DATA_KEY);
  } catch {
    // Ignore storage errors
  }
}

function clearSignedInCaches() {
  try {
    window.localStorage.removeItem(FAV_CACHE_KEY);
    window.localStorage.removeItem('busnow_eta_snapshot_v1');
    window.localStorage.removeItem('busnow_eta_meta_v1');
  } catch {
    // Ignore storage errors
  }
}

export function useBusNowStore() {
  const initialCache = readCachedUserData();
  const initialGuest = initialCache ? null : readGuestData();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(Boolean(initialCache || initialGuest));
  const [favoritesLoaded, setFavoritesLoaded] = useState<boolean>(
    Boolean(initialCache || initialGuest)
  );
  const [favorites, setFavorites] = useState<FavoriteStopRoute[]>(
    initialCache?.favorites || initialGuest?.favorites || []
  );
  const [aliases, setAliases] = useState<StopAlias[]>(
    initialCache?.aliases || initialGuest?.aliases || []
  );
  const [syncError, setSyncError] = useState<string | null>(null);
  const [authPrompt, setAuthPrompt] = useState<{
    message: string;
    needsExternalBrowser?: boolean;
    standaloneUrl?: string;
  } | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  useEffect(() => {
    let unsubFavs: Unsubscribe | null = null;
    let unsubAliases: Unsubscribe | null = null;
    let latestFavs: FavoriteStopRoute[] = initialCache?.favorites || [];
    let latestAliases: StopAlias[] = initialCache?.aliases || [];

    const unsubAuth = onAuthStateChanged(auth, (nextUser) => {
      unsubFavs?.();
      unsubFavs = null;
      unsubAliases?.();
      unsubAliases = null;

      setUser(nextUser);
      setAuthReady(true);
      setSyncError(null);

      if (!nextUser) {
        // If cache belonged to a real signed-in UID, wipe it so no signed-in data leaks after sign-out
        const existingCache = readCachedUserData();
        if (existingCache && existingCache.uid !== LOCAL_UID) {
          clearSignedInCaches();
        }
        const guest = readGuestData();
        latestFavs = guest.favorites;
        latestAliases = guest.aliases;
        setFavorites(guest.favorites);
        setAliases(guest.aliases);
        setFavoritesLoaded(true);
        if (guest.favorites.length > 0 || guest.aliases.length > 0) {
          writeCachedUserData(LOCAL_UID, guest.favorites, guest.aliases);
        }
        return;
      }

      // If guest accumulated local favorites/aliases before signing in, merge them into Firestore
      const pendingGuest = readGuestData();
      if (pendingGuest.favorites.length > 0 || pendingGuest.aliases.length > 0) {
        void (async () => {
          try {
            await Promise.all([
              ...pendingGuest.favorites.map((fav) => {
                const docId = makeFavoriteDocId(nextUser.uid, fav.routeKey, fav.seq);
                return setDoc(doc(db, 'favorites', docId), {
                  ownerId: nextUser.uid,
                  routeKey: fav.routeKey.slice(0, 240),
                  route: fav.route.slice(0, 32),
                  co: fav.co.slice(0, 6),
                  seq: Math.max(0, Math.floor(fav.seq)),
                  stopId: fav.stopId.slice(0, 64),
                  stopNameZh: fav.stopNameZh.slice(0, 160),
                  stopNameEn: fav.stopNameEn.slice(0, 200),
                  lat: Number.isFinite(fav.lat) ? fav.lat : 0,
                  lng: Number.isFinite(fav.lng) ? fav.lng : 0,
                  origZh: fav.origZh.slice(0, 160),
                  origEn: fav.origEn.slice(0, 200),
                  destZh: fav.destZh.slice(0, 160),
                  destEn: fav.destEn.slice(0, 200),
                  serviceType: String(fav.serviceType || '1').slice(0, 16),
                  createdAt: fav.createdAt || Date.now(),
                });
              }),
              ...pendingGuest.aliases.map((al) => {
                const docId = makeAliasDocId(nextUser.uid, al.groupKey);
                return setDoc(doc(db, 'stopAliases', docId), {
                  ownerId: nextUser.uid,
                  groupKey: al.groupKey.slice(0, 180),
                  alias: al.alias.trim().slice(0, 40),
                  updatedAt: al.updatedAt || Date.now(),
                });
              }),
            ]);
            clearGuestData();
          } catch {
            // Non-fatal: keep guest data for next retry if offline
          }
        })();
      }

      // If cached user matches current signed-in UID, keep cards visible immediately with 0ms flash
      const cacheMatches = initialCache && initialCache.uid === nextUser.uid;
      if (!cacheMatches && pendingGuest.favorites.length === 0) {
        setFavoritesLoaded(false);
      }

      const favQuery = query(
        collection(db, 'favorites'),
        where('ownerId', '==', nextUser.uid)
      );
      unsubFavs = onSnapshot(
        favQuery,
        (snap) => {
          const rows: FavoriteStopRoute[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ownerId: String(data.ownerId || nextUser.uid),
              routeKey: String(data.routeKey || ''),
              route: String(data.route || ''),
              co: Array.isArray(data.co) ? (data.co as OperatorCode[]) : [],
              seq: Number(data.seq ?? 0),
              stopId: String(data.stopId || ''),
              stopNameZh: String(data.stopNameZh || ''),
              stopNameEn: String(data.stopNameEn || ''),
              lat: Number(data.lat ?? 0),
              lng: Number(data.lng ?? 0),
              origZh: String(data.origZh || ''),
              origEn: String(data.origEn || ''),
              destZh: String(data.destZh || ''),
              destEn: String(data.destEn || ''),
              serviceType: String(data.serviceType || '1'),
              createdAt: Number(data.createdAt ?? 0),
            };
          });
          latestFavs = rows;
          setFavorites(rows);
          setFavoritesLoaded(true);
          writeCachedUserData(nextUser.uid, latestFavs, latestAliases);
        },
        (err) => {
          setFavoritesLoaded(true);
          setSyncError('同步最愛路線時發生權限或連線錯誤');
          try {
            handleFirestoreError(err, OperationType.LIST, 'favorites');
          } catch {
            // Logged in structured JSON format by handleFirestoreError
          }
        }
      );

      const aliasQuery = query(
        collection(db, 'stopAliases'),
        where('ownerId', '==', nextUser.uid)
      );
      unsubAliases = onSnapshot(
        aliasQuery,
        (snap) => {
          const rows: StopAlias[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ownerId: String(data.ownerId || nextUser.uid),
              groupKey: String(data.groupKey || ''),
              alias: String(data.alias || ''),
              updatedAt: Number(data.updatedAt ?? 0),
            };
          });
          latestAliases = rows;
          setAliases(rows);
          writeCachedUserData(nextUser.uid, latestFavs, latestAliases);
        },
        (err) => {
          setSyncError('同步車站別名時發生權限或連線錯誤');
          try {
            handleFirestoreError(err, OperationType.LIST, 'stopAliases');
          } catch {
            // Logged in structured JSON format by handleFirestoreError
          }
        }
      );
    });

    return () => {
      unsubFavs?.();
      unsubAliases?.();
      unsubAuth();
    };
  }, []);

  const ensureSignedIn = useCallback(async (): Promise<User | null> => {
    if (auth.currentUser) return auth.currentUser;
    setSigningIn(true);
    setAuthPrompt(null);
    const result = await signInWithGoogle();
    setSigningIn(false);
    if (!result.user) {
      if (result.errorMessage) {
        setAuthPrompt({
          message: result.errorMessage,
          needsExternalBrowser: result.needsExternalBrowser,
          standaloneUrl: getStandaloneUrl(),
        });
      }
      return null;
    }
    return result.user;
  }, []);

  const signIn = useCallback(async () => {
    return ensureSignedIn();
  }, [ensureSignedIn]);

  const signOut = useCallback(async () => {
    clearSignedInCaches();
    await signOutUser();
    setAuthPrompt(null);
  }, []);

  const isFavorited = useCallback(
    (routeKey: string, seq: number): FavoriteStopRoute | undefined => {
      return favorites.find((f) => f.routeKey === routeKey && f.seq === seq);
    },
    [favorites]
  );

  const toggleFavorite = useCallback(
    async (input: AddFavoriteInput): Promise<'added' | 'removed' | 'cancelled'> => {
      const currentUser = auth.currentUser;
      const existing = favorites.find(
        (f) => f.routeKey === input.routeKey && f.seq === input.seq
      );

      // Guest local-first mode: save/remove directly on device without forcing sign-in
      if (!currentUser) {
        if (existing) {
          const nextFavs = favorites.filter((f) => f.id !== existing.id);
          setFavorites(nextFavs);
          writeGuestData(nextFavs, aliases);
          return 'removed';
        }

        const docId = makeFavoriteDocId(LOCAL_UID, input.routeKey, input.seq);
        const nextItem: FavoriteStopRoute = {
          id: docId,
          ownerId: LOCAL_UID,
          routeKey: input.routeKey.slice(0, 240),
          route: input.route.slice(0, 32),
          co: input.co.slice(0, 6),
          seq: Math.max(0, Math.floor(input.seq)),
          stopId: input.stopId.slice(0, 64),
          stopNameZh: input.stopNameZh.slice(0, 160),
          stopNameEn: input.stopNameEn.slice(0, 200),
          lat: Number.isFinite(input.lat) ? input.lat : 0,
          lng: Number.isFinite(input.lng) ? input.lng : 0,
          origZh: input.origZh.slice(0, 160),
          origEn: input.origEn.slice(0, 200),
          destZh: input.destZh.slice(0, 160),
          destEn: input.destEn.slice(0, 200),
          serviceType: String(input.serviceType || '1').slice(0, 16),
          createdAt: Date.now(),
        };
        const nextFavs = [...favorites, nextItem];
        setFavorites(nextFavs);
        writeGuestData(nextFavs, aliases);
        return 'added';
      }

      if (existing) {
        const ref = doc(db, 'favorites', existing.id);
        try {
          await deleteDoc(ref);
          return 'removed';
        } catch (err) {
          setSyncError('移除收藏失敗，請再試一次');
          handleFirestoreError(err, OperationType.DELETE, `favorites/${existing.id}`);
        }
      }

      const docId = makeFavoriteDocId(currentUser.uid, input.routeKey, input.seq);
      const ref = doc(db, 'favorites', docId);
      const payload = {
        ownerId: currentUser.uid,
        routeKey: input.routeKey.slice(0, 240),
        route: input.route.slice(0, 32),
        co: input.co.slice(0, 6),
        seq: Math.max(0, Math.floor(input.seq)),
        stopId: input.stopId.slice(0, 64),
        stopNameZh: input.stopNameZh.slice(0, 160),
        stopNameEn: input.stopNameEn.slice(0, 200),
        lat: Number.isFinite(input.lat) ? input.lat : 0,
        lng: Number.isFinite(input.lng) ? input.lng : 0,
        origZh: input.origZh.slice(0, 160),
        origEn: input.origEn.slice(0, 200),
        destZh: input.destZh.slice(0, 160),
        destEn: input.destEn.slice(0, 200),
        serviceType: String(input.serviceType || '1').slice(0, 16),
        createdAt: Date.now(),
      };

      try {
        await setDoc(ref, payload);
        return 'added';
      } catch (err) {
        setSyncError('儲存收藏失敗，請再試一次');
        handleFirestoreError(err, OperationType.WRITE, `favorites/${docId}`);
      }
    },
    [favorites, aliases]
  );

  const removeFavorite = useCallback(
    async (favId: string) => {
      if (!auth.currentUser) {
        const nextFavs = favorites.filter((f) => f.id !== favId);
        setFavorites(nextFavs);
        writeGuestData(nextFavs, aliases);
        return;
      }
      const ref = doc(db, 'favorites', favId);
      try {
        await deleteDoc(ref);
      } catch (err) {
        setSyncError('移除收藏失敗，請再試一次');
        handleFirestoreError(err, OperationType.DELETE, `favorites/${favId}`);
      }
    },
    [favorites, aliases]
  );

  const saveStopAlias = useCallback(
    async (groupKey: string, aliasText: string, existingAliasDocId?: string) => {
      const currentUser = auth.currentUser;
      const trimmed = aliasText.trim().slice(0, 40);

      // Guest local-first mode
      if (!currentUser) {
        const docId = existingAliasDocId || makeAliasDocId(LOCAL_UID, groupKey);
        const nextAliases = trimmed
          ? [
              ...aliases.filter((a) => a.groupKey !== groupKey && a.id !== docId),
              {
                id: docId,
                ownerId: LOCAL_UID,
                groupKey: groupKey.slice(0, 180),
                alias: trimmed,
                updatedAt: Date.now(),
              },
            ]
          : aliases.filter((a) => a.groupKey !== groupKey && a.id !== docId);
        setAliases(nextAliases);
        writeGuestData(favorites, nextAliases);
        return true;
      }

      const docId = existingAliasDocId || makeAliasDocId(currentUser.uid, groupKey);
      const ref = doc(db, 'stopAliases', docId);

      if (!trimmed) {
        try {
          await deleteDoc(ref);
          return true;
        } catch (err) {
          setSyncError('重設車站別名失敗');
          handleFirestoreError(err, OperationType.DELETE, `stopAliases/${docId}`);
        }
      }

      try {
        await setDoc(ref, {
          ownerId: currentUser.uid,
          groupKey: groupKey.slice(0, 180),
          alias: trimmed,
          updatedAt: Date.now(),
        });
        return true;
      } catch (err) {
        setSyncError('儲存車站別名失敗');
        handleFirestoreError(err, OperationType.WRITE, `stopAliases/${docId}`);
      }
    },
    [favorites, aliases]
  );

  return {
    user,
    authReady,
    favoritesLoaded,
    signingIn,
    favorites,
    aliases,
    syncError,
    authPrompt,
    clearAuthPrompt: () => setAuthPrompt(null),
    signIn,
    signOut,
    isFavorited,
    toggleFavorite,
    removeFavorite,
    saveStopAlias,
  };
}
