import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

export interface LatLng {
  latitude: number;
  longitude: number;
}

// ponytail: public OSRM demo server — free, no key, fair-use only. For heavier
// use switch to OpenRouteService (free key) or a self-hosted OSRM.
const OSRM_URL = 'https://router.project-osrm.org/route/v1/driving/';
const CACHE_PREFIX = 'tosms.roadRoute.';
const memoryCache = new Map<string, LatLng[]>();

const keyFor = (points: LatLng[]) =>
  points.map((p) => `${p.latitude.toFixed(5)},${p.longitude.toFixed(5)}`).join(';');

/**
 * Road-following geometry through `points` (in order), via OSRM.
 * Cached in memory + AsyncStorage, so each route is fetched once per device.
 * Falls back to the straight-line points if routing fails.
 */
export async function fetchRoadRoute(points: LatLng[]): Promise<LatLng[]> {
  if (points.length < 2) return points;
  const key = keyFor(points);

  const mem = memoryCache.get(key);
  if (mem) return mem;

  const stored = await AsyncStorage.getItem(CACHE_PREFIX + key).catch(() => null);
  if (stored) {
    const parsed = JSON.parse(stored) as LatLng[];
    memoryCache.set(key, parsed);
    return parsed;
  }

  try {
    const coords = points.map((p) => `${p.longitude},${p.latitude}`).join(';');
    const res = await fetch(`${OSRM_URL}${coords}?overview=full&geometries=geojson`);
    const json = await res.json();
    const line: [number, number][] | undefined = json?.routes?.[0]?.geometry?.coordinates;
    if (!res.ok || !line?.length) return points;

    const route = line.map(([lng, lat]) => ({ latitude: lat, longitude: lng }));
    memoryCache.set(key, route);
    AsyncStorage.setItem(CACHE_PREFIX + key, JSON.stringify(route)).catch(() => {});
    return route;
  } catch {
    return points;
  }
}

/** Hook form: returns straight line immediately, then the road geometry once fetched. */
export function useRoadRoute(points: LatLng[]): LatLng[] {
  const key = keyFor(points);
  const [route, setRoute] = useState<LatLng[]>(points);

  useEffect(() => {
    let cancelled = false;
    setRoute(points);
    fetchRoadRoute(points).then((r) => {
      if (!cancelled) setRoute(r);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return route;
}
