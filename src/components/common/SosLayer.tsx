import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, StyleSheet, Text, TouchableOpacity, Vibration, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '@config/firebase';
import { COLLECTIONS } from '@config/firebaseCollections';
import { useAuth } from '@hooks/useAuth';
import { openInGoogleMaps } from '@constants/maps';
import { raiseSos, resolveSos, subscribeActiveSos, SosAlert } from '@services/sosService';

/** Route IDs the signed-in user belongs to (driver: assigned; student: enrolled). */
function useMyRouteIds(user: any): string[] {
  const [studentRouteIds, setStudentRouteIds] = useState<string[]>([]);
  const isStudent = user?.role === 'student';

  useEffect(() => {
    if (!isStudent || !user?.uid) return;
    const q = query(collection(db, COLLECTIONS.ROUTES), where('studentIds', 'array-contains', user.uid));
    return onSnapshot(
      q,
      (snap) => setStudentRouteIds(snap.docs.map((d) => d.id)),
      () => setStudentRouteIds([]),
    );
  }, [isStudent, user?.uid]);

  return useMemo(() => {
    const own: string[] = isStudent
      ? studentRouteIds
      : user?.assignedRouteIds?.length
        ? user.assignedRouteIds
        : [];
    return Array.from(new Set([...own, ...(user?.routeId ? [user.routeId] : [])]));
  }, [isStudent, studentRouteIds, user?.assignedRouteIds, user?.routeId]);
}

/** Pakistan police helpline, pre-filled in the dialer after an SOS. */
const POLICE_HELPLINE = '15';
const openPoliceDialer = () => Linking.openURL(`tel:${POLICE_HELPLINE}`).catch(() => {});

function timeAgo(alert: SosAlert): string {
  const ms = alert.createdAt?.toMillis?.();
  if (!ms) return 'just now';
  const min = Math.floor((Date.now() - ms) / 60000);
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : `${Math.floor(min / 60)} h ago`;
}

/**
 * Floating SOS button + banner of active SOS alerts on the user's routes.
 * Rendered once at the app root for approved students and drivers.
 */
export const SosLayer: React.FC = () => {
  const { currentUser } = useAuth() as { currentUser: any };
  const insets = useSafeAreaInsets();
  const routeIds = useMyRouteIds(currentUser);
  const routeKey = routeIds.join(',');
  const [alerts, setAlerts] = useState<SosAlert[]>([]);
  const [sending, setSending] = useState(false);
  const seenIds = useRef<Set<string>>(new Set());

  useEffect(() => {
    return subscribeActiveSos(routeIds, (next) => {
      // Buzz for alerts from other people that we haven't seen yet.
      const fresh = next.filter((a) => !seenIds.current.has(a.id) && a.raisedBy !== currentUser?.uid);
      if (fresh.length) Vibration.vibrate([0, 600, 300, 600, 300, 600]);
      next.forEach((a) => seenIds.current.add(a.id));
      setAlerts(next);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeKey, currentUser?.uid]);

  const myActive = alerts.find((a) => a.raisedBy === currentUser?.uid);

  const confirmSos = () => {
    if (routeIds.length === 0) {
      Alert.alert('No route', 'You are not assigned to a route yet, so there is no one to alert. Opening the police helpline (15).');
      openPoliceDialer();
      return;
    }
    Alert.alert(
      'Send SOS?',
      'Everyone on your route and the admin will be alerted with your location.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Send SOS',
          style: 'destructive',
          onPress: async () => {
            setSending(true);
            try {
              await raiseSos(
                {
                  uid: currentUser.uid,
                  fullName: currentUser.fullName,
                  role: currentUser.role,
                  phone: currentUser.phone,
                },
                routeIds,
              );
              Alert.alert('SOS sent', 'Your route and the admin have been alerted.');
            } catch (err: any) {
              console.warn('SOS send failed:', err?.code, err?.message);
              Alert.alert('SOS failed', 'Could not send the alert. Check your internet and try again, or call for help directly.');
            } finally {
              setSending(false);
              // Sent or not, put the police helpline in the dialer.
              openPoliceDialer();
            }
          },
        },
      ],
    );
  };

  const markSafe = (alert: SosAlert) =>
    resolveSos(alert.id, { uid: currentUser.uid, fullName: currentUser.fullName }).catch(() =>
      Alert.alert('Error', 'Could not update the alert. Try again.'),
    );

  if (!currentUser?.uid) return null;

  return (
    <>
      {alerts.length > 0 && (
        <View style={[styles.banner, { top: insets.top + 8 }]} pointerEvents="box-none">
          {alerts.map((a) => {
            const mine = a.raisedBy === currentUser.uid;
            return (
              <View key={a.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <MaterialCommunityIcons name="alarm-light" size={20} color="white" />
                  <Text style={styles.cardTitle} numberOfLines={1}>
                    {mine ? 'Your SOS is active' : `SOS: ${a.raisedByName} (${a.raisedByRole})`}
                  </Text>
                  <Text style={styles.cardTime}>{timeAgo(a)}</Text>
                </View>
                <View style={styles.actions}>
                  {a.location && (
                    <TouchableOpacity
                      style={styles.actionBtn}
                      onPress={() => openInGoogleMaps({ latitude: a.location!.latitude, longitude: a.location!.longitude })}
                    >
                      <MaterialCommunityIcons name="map-marker" size={14} color="#B00020" />
                      <Text style={styles.actionText}>Location</Text>
                    </TouchableOpacity>
                  )}
                  {!mine && !!a.raisedByPhone && (
                    <TouchableOpacity style={styles.actionBtn} onPress={() => Linking.openURL(`tel:${a.raisedByPhone}`)}>
                      <MaterialCommunityIcons name="phone" size={14} color="#B00020" />
                      <Text style={styles.actionText}>Call</Text>
                    </TouchableOpacity>
                  )}
                  {mine && (
                    <TouchableOpacity style={styles.actionBtn} onPress={() => markSafe(a)}>
                      <MaterialCommunityIcons name="check-circle" size={14} color="#1B5E20" />
                      <Text style={[styles.actionText, { color: '#1B5E20' }]}>I'm safe</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            );
          })}
        </View>
      )}

      {!myActive && (
        <TouchableOpacity
          style={[styles.sosButton, { bottom: insets.bottom + 84 }, sending && { opacity: 0.6 }]}
          onPress={confirmSos}
          disabled={sending}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel="Send SOS emergency alert"
        >
          <Text style={styles.sosText}>{sending ? '...' : 'SOS'}</Text>
        </TouchableOpacity>
      )}
    </>
  );
};

const styles = StyleSheet.create({
  banner: {
    position: 'absolute',
    left: 12,
    right: 12,
    gap: 8,
    zIndex: 10000,
    elevation: 20,
  },
  card: {
    backgroundColor: '#B00020',
    borderRadius: 12,
    padding: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.3,
    shadowRadius: 5,
    elevation: 20,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { flex: 1, color: 'white', fontWeight: '700', fontSize: 14 },
  cardTime: { color: 'rgba(255,255,255,0.85)', fontSize: 11 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'white',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
  },
  actionText: { color: '#B00020', fontWeight: '600', fontSize: 12 },
  sosButton: {
    position: 'absolute',
    right: 16,
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#D50000',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: 'white',
    zIndex: 9999,
    elevation: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 4,
  },
  sosText: { color: 'white', fontWeight: '900', fontSize: 16, letterSpacing: 1 },
});
