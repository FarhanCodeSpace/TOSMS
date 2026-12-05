import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '@config/firebase';
import { COLLECTIONS } from '@config/firebaseCollections';

/**
 * Background GPS tracking for drivers. Keeps streaming to
 * `liveLocations/{rideId}` while the phone is locked or the app is in the
 * background (Android foreground service / iOS background location mode).
 *
 * Must be imported from index.ts so the task is defined at startup — the OS
 * can relaunch the JS context headless and needs the task to exist.
 * Not available in Expo Go: needs a dev build.
 */
export const BACKGROUND_LOCATION_TASK = 'tosms-background-location';
const SESSION_KEY = 'tosms.backgroundTracking.session';
const MPS_TO_KMH = 3.6;

interface TrackingSession {
  rideId: string;
  driverId: string;
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(
  BACKGROUND_LOCATION_TASK,
  async ({ data, error }) => {
    if (error || !data?.locations?.length) return;

    const raw = await AsyncStorage.getItem(SESSION_KEY);
    if (!raw) {
      // No ride session — nothing to report, stop the service.
      await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK).catch(() => {});
      return;
    }
    const { rideId, driverId } = JSON.parse(raw) as TrackingSession;

    // The service outlives screens and sign-outs. If the driver who started
    // it is no longer the signed-in user (logged out, or switched to another
    // account on this phone), every write would be denied — stop instead.
    // authStateReady: in a headless relaunch, auth restores asynchronously.
    await auth.authStateReady();
    if (auth.currentUser?.uid !== driverId) {
      await stopBackgroundTracking().catch(() => {});
      return;
    }

    // Batched updates arrive oldest → newest; only the latest matters.
    const { coords } = data.locations[data.locations.length - 1];
    try {
      await setDoc(
        doc(db, COLLECTIONS.LIVE_LOCATIONS, rideId),
        {
          driverId,
          rideId,
          location: { latitude: coords.latitude, longitude: coords.longitude },
          // Flat copies: student app reads these, admin reads `location`.
          latitude: coords.latitude,
          longitude: coords.longitude,
          heading: coords.heading ?? 0,
          speed: Math.round(Math.max(0, (coords.speed ?? 0) * MPS_TO_KMH) * 10) / 10,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    } catch (e) {
      // Not allowed (e.g. role changed, ride belongs to another driver):
      // retrying every few seconds can't succeed, so stop the service.
      if ((e as { code?: string })?.code === 'permission-denied') {
        if (__DEV__) console.warn('[backgroundLocation] permission denied — stopping tracking');
        await stopBackgroundTracking().catch(() => {});
        return;
      }
      // Network drops are normal on the road; next fix catches up.
      if (__DEV__) console.warn('[backgroundLocation] write failed (non-fatal):', e);
    }
  },
);

/** Starts background tracking. Returns false if background permission was denied. */
export async function startBackgroundTracking(session: TrackingSession): Promise<boolean> {
  const { status } = await Location.requestBackgroundPermissionsAsync();
  if (status !== 'granted') return false;

  await AsyncStorage.setItem(SESSION_KEY, JSON.stringify(session));

  if (await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK)) {
    return true; // already running (e.g. screen re-mounted) — session key updated above
  }

  await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, {
    accuracy: Location.Accuracy.BestForNavigation,
    timeInterval: 3_000,
    distanceInterval: 10,
    pausesUpdatesAutomatically: false,
    activityType: Location.ActivityType.AutomotiveNavigation,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: 'TOSMS ride in progress',
      notificationBody: 'Sharing your live location with students.',
      notificationColor: '#1A3C5E',
      killServiceOnDestroy: false,
    },
  });
  return true;
}

export async function stopBackgroundTracking(): Promise<void> {
  await AsyncStorage.removeItem(SESSION_KEY);
  if (await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK)) {
    await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
  }
}
