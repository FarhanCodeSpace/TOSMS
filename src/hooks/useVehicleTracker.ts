import { useEffect, useRef, useState, useCallback } from 'react';
import * as Location from 'expo-location';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '@config/firebase';
import { COLLECTIONS } from '@config/firebaseCollections';
import { isExpoGo } from '@constants/maps';
import { startBackgroundTracking, stopBackgroundTracking } from '@services/backgroundLocation';

// ─── Interfaces ──────────────────────────────────────────────────────────────

/** Raw GPS coordinates streamed to Firestore. */
export interface VehicleLocation {
  latitude: number;
  longitude: number;
}

/** Full payload written to Firestore on every location update. */
export interface VehicleTrackerFirestorePayload {
  driverId: string;
  rideId: string;
  location: VehicleLocation;
  latitude: number;
  longitude: number;
  heading: number;
  speed: number; // km/h
  updatedAt: ReturnType<typeof serverTimestamp>;
}

/** Values returned by the hook to the consuming component. */
export interface UseVehicleTrackerReturn {
  /** Latest device coordinates (null until first fix). */
  currentLocation: Location.LocationObjectCoords | null;
  /** Current speed in km/h (derived from GPS, 0 when stationary). */
  speedKmh: number;
  /** Compass heading in degrees (0–360). */
  heading: number;
  /** Whether the location watcher is actively running. */
  isTracking: boolean;
  /** Human-readable error message, if any. */
  error: string | null;
}

/** Options accepted by the hook. */
export interface UseVehicleTrackerOptions {
  /** The Firestore document ID inside `liveLocations`. */
  rideId: string;
  /** Driver UID – written alongside the location for server-side queries. */
  driverId: string;
  /**
   * Master switch.
   * - `true`  → start the GPS watcher & begin Firestore writes.
   * - `false` → immediately stop the watcher & cease all writes.
   */
  isActive: boolean;
}

// ─── Constants ───────────────────────────────────────────────────────────────

/** Minimum interval (ms) between location callbacks. */
const LOCATION_TIME_INTERVAL = 2_000;

/** Minimum distance (m) between location callbacks — avoids redundant writes in traffic. */
const LOCATION_DISTANCE_INTERVAL = 5;

/** Metres-per-second → kilometres-per-hour */
const MPS_TO_KMH = 3.6;

// ─── Hook ────────────────────────────────────────────────────────────────────

/**
 * `useVehicleTracker` — live GPS tracking hook for the TOSMS driver app.
 *
 * Responsibilities:
 * 1. Request **foreground** location permissions (Expo Go compatible).
 * 2. Start continuous tracking via `Location.watchPositionAsync`.
 * 3. Stream every valid fix to Firestore (`liveLocations/{rideId}`).
 * 4. Gracefully handle network drops (catch & log, never crash).
 * 5. Clean up the watcher subscription on `isActive → false` or unmount.
 *
 * @example
 * ```tsx
 * const { currentLocation, speedKmh, isTracking, error } =
 *   useVehicleTracker({ rideId, driverId: user.uid, isActive: rideStatus === 'active' });
 * ```
 */
export function useVehicleTracker({
  rideId,
  driverId,
  isActive,
}: UseVehicleTrackerOptions): UseVehicleTrackerReturn {
  // ── State ────────────────────────────────────────────────────────────────
  const [currentLocation, setCurrentLocation] = useState<Location.LocationObjectCoords | null>(null);
  const [speedKmh, setSpeedKmh] = useState<number>(0);
  const [heading, setHeading] = useState<number>(0);
  const [isTracking, setIsTracking] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Strict ref to the watcher so we can .remove() at any time.
  const watcherRef = useRef<Location.LocationSubscription | null>(null);

  // Guard: keep the latest isActive value accessible inside the watcher callback
  // without re-creating the watcher on every toggle.
  const isActiveRef = useRef<boolean>(isActive);
  isActiveRef.current = isActive;

  // True when the background task is streaming to Firestore, so the
  // foreground watcher only feeds the UI (avoids double writes).
  const backgroundActiveRef = useRef<boolean>(false);

  // ── Firestore Writer ─────────────────────────────────────────────────────
  const writeLocationToFirestore = useCallback(
    async (coords: Location.LocationObjectCoords) => {
      // Don't write if tracking was turned off between the callback scheduling
      // and execution (race-condition guard).
      if (!isActiveRef.current || backgroundActiveRef.current) return;

      const speedMs = coords.speed ?? 0;
      const speedInKmh = Math.max(0, speedMs * MPS_TO_KMH);
      const headingDeg = coords.heading ?? 0;

      const payload: VehicleTrackerFirestorePayload = {
        driverId,
        rideId,
        location: {
          latitude: coords.latitude,
          longitude: coords.longitude,
        },
        // Flat copies: student app reads these, admin reads `location`.
        latitude: coords.latitude,
        longitude: coords.longitude,
        heading: headingDeg,
        speed: Math.round(speedInKmh * 10) / 10, // 1 decimal place
        updatedAt: serverTimestamp(),
      };

      try {
        await setDoc(
          doc(db, COLLECTIONS.LIVE_LOCATIONS, rideId),
          payload,
          { merge: true },
        );
      } catch (firestoreError: unknown) {
        // ⚠️  Network drops are common on the road (WebChannel timeout, offline).
        // We intentionally swallow this error to keep the location watcher alive.
        // The next successful write will bring Firestore back up to date.
        if (__DEV__) {
          console.warn(
            '[useVehicleTracker] Firestore write failed (non-fatal):',
            firestoreError,
          );
        }
      }
    },
    [driverId, rideId],
  );

  // ── Stop Helper ──────────────────────────────────────────────────────────
  const stopTracking = useCallback(() => {
    if (watcherRef.current) {
      watcherRef.current.remove();
      watcherRef.current = null;
    }
    setIsTracking(false);
  }, []);

  // ── Start Helper ─────────────────────────────────────────────────────────
  const startTracking = useCallback(async () => {
    try {
      setError(null);

      // 1. Ensure device location services are enabled.
      const servicesEnabled = await Location.hasServicesEnabledAsync();
      if (!servicesEnabled) {
        setError('Device location services are turned off. Please enable GPS.');
        return;
      }

      // 2. Request foreground permissions (Expo Go safe).
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setError('Location permission was denied. Tracking cannot start.');
        return;
      }

      // 3. Background tracking (dev/production builds only). If the user
      //    denies "Allow all the time", fall back to foreground-only writes.
      if (!isExpoGo) {
        try {
          backgroundActiveRef.current = await startBackgroundTracking({ rideId, driverId });
          if (!backgroundActiveRef.current) {
            setError('Background location denied — tracking stops when the app is closed. Allow "all the time" in settings.');
          }
        } catch (bgError) {
          backgroundActiveRef.current = false;
          if (__DEV__) console.warn('[useVehicleTracker] background start failed:', bgError);
        }
      }

      // 4. Tear down any previous watcher (defensive).
      if (watcherRef.current) {
        watcherRef.current.remove();
        watcherRef.current = null;
      }

      // 5. Start continuous watcher (UI updates; Firestore writes only if no background task).
      const subscription = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.BestForNavigation,
          timeInterval: LOCATION_TIME_INTERVAL,
          distanceInterval: LOCATION_DISTANCE_INTERVAL,
        },
        (locationUpdate: Location.LocationObject) => {
          const { coords } = locationUpdate;

          // Update local state for the map UI.
          setCurrentLocation(coords);
          setSpeedKmh(Math.max(0, (coords.speed ?? 0) * MPS_TO_KMH));
          setHeading(coords.heading ?? 0);

          // Stream to Firestore (fire-and-forget; errors handled internally).
          writeLocationToFirestore(coords);
        },
      );

      watcherRef.current = subscription;
      setIsTracking(true);
    } catch (startError: unknown) {
      const message =
        startError instanceof Error
          ? startError.message
          : 'An unknown error occurred while starting location tracking.';
      setError(message);
      setIsTracking(false);

      if (__DEV__) {
        console.error('[useVehicleTracker] startTracking error:', startError);
      }
    }
  }, [writeLocationToFirestore, rideId, driverId]);

  // ── Effect: react to isActive changes ────────────────────────────────────
  useEffect(() => {
    if (isActive && rideId && driverId) {
      startTracking();
    } else {
      stopTracking();
      // Ride no longer active → stop the background service too.
      backgroundActiveRef.current = false;
      if (!isExpoGo) stopBackgroundTracking().catch(() => {});
    }

    // Unmount only removes the UI watcher; the background task keeps
    // running until the ride ends (isActive → false).
    return () => {
      stopTracking();
    };
  }, [isActive, rideId, driverId, startTracking, stopTracking]);

  // ── Return ───────────────────────────────────────────────────────────────
  return {
    currentLocation,
    speedKmh,
    heading,
    isTracking,
    error,
  };
}
