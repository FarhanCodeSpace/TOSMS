import * as Location from 'expo-location';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '@config/firebase';
import { COLLECTIONS } from '@config/firebaseCollections';

/**
 * SOS alerts: `sosAlerts/{id}`. One alert covers every route the sender is
 * on (`routeIds`), so route members and the web admin all see it live.
 */
export interface SosAlert {
  id: string;
  routeIds: string[];
  raisedBy: string;
  raisedByName: string;
  raisedByRole: 'student' | 'driver';
  raisedByPhone?: string;
  location: { latitude: number; longitude: number } | null;
  status: 'active' | 'resolved';
  createdAt?: Timestamp;
  resolvedAt?: Timestamp;
  resolvedBy?: string;
  resolvedByName?: string;
}

interface SosSender {
  uid: string;
  fullName?: string;
  role: 'student' | 'driver';
  phone?: string;
}

/** Best-effort GPS fix: never blocks the SOS for more than ~5 s. */
async function getQuickLocation(): Promise<SosAlert['location']> {
  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') return null;
    const fix = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
    ]);
    const pos = fix ?? (await Location.getLastKnownPositionAsync());
    return pos ? { latitude: pos.coords.latitude, longitude: pos.coords.longitude } : null;
  } catch {
    return null;
  }
}

export async function raiseSos(sender: SosSender, routeIds: string[]): Promise<string> {
  const location = await getQuickLocation();
  const ref = await addDoc(collection(db, COLLECTIONS.SOS_ALERTS), {
    routeIds,
    raisedBy: sender.uid,
    raisedByName: sender.fullName || 'Unknown',
    raisedByRole: sender.role,
    raisedByPhone: sender.phone || '',
    location,
    status: 'active',
    createdAt: serverTimestamp(),
  });
  return ref.id;
}

export async function resolveSos(alertId: string, resolver: { uid: string; fullName?: string }) {
  await updateDoc(doc(db, COLLECTIONS.SOS_ALERTS, alertId), {
    status: 'resolved',
    resolvedAt: serverTimestamp(),
    resolvedBy: resolver.uid,
    resolvedByName: resolver.fullName || '',
  });
}

/** Live list of active alerts on any of `routeIds` (max 30 — Firestore limit). */
export function subscribeActiveSos(
  routeIds: string[],
  onChange: (alerts: SosAlert[]) => void,
): () => void {
  if (routeIds.length === 0) {
    onChange([]);
    return () => {};
  }
  const q = query(
    collection(db, COLLECTIONS.SOS_ALERTS),
    where('routeIds', 'array-contains-any', routeIds.slice(0, 30)),
    where('status', '==', 'active'),
  );
  return onSnapshot(
    q,
    (snap) => onChange(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SosAlert, 'id'>) }))),
    (err) => {
      console.warn('SOS subscribe failed:', err.code, err.message);
      onChange([]);
    },
  );
}
