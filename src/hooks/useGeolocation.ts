import { useCallback, useEffect, useRef, useState } from 'react';
import type { UserCoords } from '../types';

export type LocationStatus = 'idle' | 'locating' | 'ready' | 'denied' | 'unavailable';

const LAST_COORDS_KEY = 'busnow_last_coords_v1';

function readCachedCoords(): UserCoords | null {
  try {
    const raw = window.localStorage.getItem(LAST_COORDS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserCoords;
    if (typeof parsed?.lat === 'number' && typeof parsed?.lng === 'number') {
      return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

export function useGeolocation() {
  const initialCoords = readCachedCoords();
  const [coords, setCoords] = useState<UserCoords | null>(initialCoords);
  const [status, setStatus] = useState<LocationStatus>(initialCoords ? 'ready' : 'idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const requestingRef = useRef(false);

  const requestLocation = useCallback((silent = false) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setStatus('unavailable');
      setErrorMessage('此裝置或瀏覽器不支援定位功能');
      return;
    }
    if (requestingRef.current) return;
    requestingRef.current = true;
    if (!silent) {
      setStatus((prev) => (prev === 'ready' ? 'ready' : 'locating'));
    }

    const onSuccess = (pos: GeolocationPosition) => {
      requestingRef.current = false;
      const next: UserCoords = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        updatedAt: Date.now(),
      };
      setCoords(next);
      setStatus('ready');
      setErrorMessage(null);
      try {
        window.localStorage.setItem(LAST_COORDS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
    };

    const onFallbackError = (err: GeolocationPositionError) => {
      requestingRef.current = false;
      if (err.code === err.PERMISSION_DENIED) {
        setStatus('denied');
        setErrorMessage('未開啟定位權限，暫按名稱排序');
      } else {
        setStatus((prev) => (prev === 'ready' ? 'ready' : 'unavailable'));
        setErrorMessage('暫時無法取得位置，請按此重試');
      }
    };

    navigator.geolocation.getCurrentPosition(
      onSuccess,
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          onFallbackError(err);
          return;
        }
        navigator.geolocation.getCurrentPosition(onSuccess, onFallbackError, {
          enableHighAccuracy: false,
          timeout: 8000,
          maximumAge: 60000,
        });
      },
      {
        enableHighAccuracy: true,
        timeout: 6000,
        maximumAge: 20000,
      }
    );
  }, []);

  useEffect(() => {
    requestLocation(Boolean(initialCoords));
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        requestLocation(true);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [requestLocation]);

  return { coords, status, errorMessage, requestLocation };
}
