import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
} from 'react-native';
import { Text, Card } from 'react-native-paper';
import { db } from '@config/firebase';
import { COLLECTIONS } from '@config/firebaseCollections';
import { doc, getDoc, collection, query, where, getDocs, onSnapshot } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '@hooks/useAuth';
import { COLORS, SPACING } from '@constants/theme';
import MapView, { Marker, Polyline, PROVIDER_GOOGLE } from 'react-native-maps';
import { MAP_PROVIDER, SHOULD_USE_DEV_WEB_MAP } from '@constants/maps';
import { InteractiveWebMap } from '@components/common';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { getDriverRouteQueries } from "@utils/driverRoutes";
import { getRouteStops } from '@utils/routeStops';
import { getPakistanTodayString } from '@utils/dateHelpers';
import { Route, User, RideStop } from '../../types';
import { StackNavigationProp } from '@react-navigation/stack';
import { DriverHomeStackParamList } from '@navigation/types';
import LoadingSpinner from '@components/common/LoadingSpinner';
import AvatarComponent from '@components/common/Avatar';

type DriverMyRouteScreenProps = {
  navigation: StackNavigationProp<DriverHomeStackParamList, 'DriverHome'>;
};

type StudentWithAvailability = User & {
  availabilityStatus: 'available' | 'unavailable' | 'no-response';
};

const EmptyState = () => (
  <View style={styles.emptyContainer}>
    <MaterialCommunityIcons name="map-marker-off" size={64} color={COLORS.textSecondary} />
    <Text style={styles.emptyTitle}>No Route Assigned</Text>
    <Text style={styles.emptySub}>Admin will assign you a route shortly.</Text>
  </View>
);

export const DriverMyRouteScreen: React.FC<DriverMyRouteScreenProps> = ({ navigation }) => {
  const { currentUser } = useAuth();
  const mapRef = useRef<MapView>(null);
  
  const [routes, setRoutes] = useState<(Route & { routeId: string })[]>([]);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const route = useMemo(() => {
    return routes.find(r => r.routeId === selectedRouteId) || null;
  }, [routes, selectedRouteId]);
  const [baseStudents, setBaseStudents] = useState<User[]>([]);
  const [students, setStudents] = useState<StudentWithAvailability[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [useDevWebMap, setUseDevWebMap] = useState(SHOULD_USE_DEV_WEB_MAP);

  useEffect(() => {
    if (!currentUser?.uid) return;

    const queries = getDriverRouteQueries(currentUser);
    const routesMap = new Map<string, Route & { routeId: string }>();
    const cleanups: (() => void)[] = [];
    
    // We use a ref to hold the current selected route ID so the snapshot
    // closure can read the latest value without dependency issues.
    let currentSelectedId = selectedRouteId;

    if (queries.length === 0) {
      setRoutes([]);
      setSelectedRouteId(null);
      setIsLoading(false);
      return;
    }

    queries.forEach(q => {
      const unsub = onSnapshot(q, (snapshot) => {
        snapshot.docChanges().forEach(change => {
          if (change.type === 'removed') {
            routesMap.delete(change.doc.id);
          } else {
            routesMap.set(change.doc.id, { routeId: change.doc.id, ...change.doc.data() } as Route & { routeId: string });
          }
        });
        
        const routesArray = Array.from(routesMap.values());
        setRoutes(routesArray);
        
        if (routesArray.length > 0) {
           if (!currentSelectedId || !routesMap.has(currentSelectedId)) {
              currentSelectedId = routesArray[0].routeId;
              setSelectedRouteId(currentSelectedId);
           }
        } else {
           currentSelectedId = null;
           setSelectedRouteId(null);
        }
        setIsLoading(false);
      }, (error: any) => {
        if (error.code === "permission-denied") return;
        console.error("Driver route listener error:", error);
        setIsLoading(false);
      });
      cleanups.push(unsub);
    });

    return () => {
      cleanups.forEach(fn => fn());
    };
  }, [currentUser?.uid, currentUser?.assignedRouteIds?.join(','), currentUser?.routeId]);

  // Fetch students for the selected route
  useEffect(() => {
    setBaseStudents([]);
    setStudents([]);
    
    if (!route) {
      return;
    }

    if (route.studentIds && route.studentIds.length > 0) {
      const studentPromises = route.studentIds.map((id: string) => getDoc(doc(db, COLLECTIONS.USERS, id)));
      Promise.all(studentPromises).then(studentDocs => {
        const studentsData: User[] = studentDocs
          .filter((d: any) => d.exists())
          .map((d: any) => d.data() as User);
        setBaseStudents(studentsData);
      }).catch(err => {
        console.error("Error fetching students in DriverMyRouteScreen:", err);
      });
    }
  }, [route?.routeId, route?.studentIds]);

  useFocusEffect(
    useCallback(() => {
      if (baseStudents.length === 0) {
        setStudents([]);
        return;
      }
      const auth = getAuth();
      
      const todayStr = getPakistanTodayString();
      
      const unsubscribes: (() => void)[] = [];
      const statusMap = new Map<string, 'available' | 'unavailable' | 'no-response'>();

      const updateStudents = () => {
        if (!auth.currentUser) return;
        setStudents(baseStudents.map(student => ({
          ...student,
          availabilityStatus: statusMap.get(student.uid) || 'no-response'
        })));
      };

      baseStudents.forEach(student => {
        const q = query(
          collection(db, COLLECTIONS.AVAILABILITY),
          where("userId", "==", student.uid),
          where("date", "==", todayStr)
        );

        const unsub = onSnapshot(
          q, 
          (querySnapshot) => {
            if (!auth.currentUser) return;
            if (!querySnapshot.empty) {
              const docSnap = querySnapshot.docs[0];
              const isAvail = docSnap.data().isAvailable;
              statusMap.set(student.uid, isAvail ? 'available' : 'unavailable');
            } else {
              statusMap.set(student.uid, 'no-response');
            }
            updateStudents();
          },
          (error: any) => {
            if (error.code === 'permission-denied') return;
          }
        );

        unsubscribes.push(unsub);
      });

      return () => {
        unsubscribes.forEach(unsub => unsub());
      };
    }, [baseStudents])
  );

  const fitMapToMarkers = () => {
    if (mapRef.current && route?.stops && route.stops.length > 0) {
      const coords = route.stops.map(s => s.coordinates);
      mapRef.current.fitToCoordinates(coords, {
        edgePadding: { top: 60, right: 60, bottom: 60, left: 60 },
        animated: true,
      });
    }
  };

  if (isLoading) {
    return <LoadingSpinner />;
  }

  if (!route) {
    return <EmptyState />;
  }

  const counts = {
    available: students.filter(s => s.availabilityStatus === 'available').length,
    unavailable: students.filter(s => s.availabilityStatus === 'unavailable').length,
    notResponded: students.filter(s => s.availabilityStatus === 'no-response').length,
  };

  return (
    <View style={styles.container}>
      {/* ── Header ── */}
      <View style={styles.header}>
        <Text style={styles.headerLabel}>Active Route</Text>
        <Text style={styles.headerTitle}>{route.routeName}</Text>
        {!!route.description && (
          <Text style={styles.headerDescription} numberOfLines={2}>
            {route.description}
          </Text>
        )}
        
        {routes.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 16 }}>
            {routes.map(r => (
              <TouchableOpacity
                key={r.routeId}
                style={[
                  styles.routeSelectorChip,
                  selectedRouteId === r.routeId && styles.routeSelectorChipActive
                ]}
                onPress={() => setSelectedRouteId(r.routeId)}
              >
                <Text style={[
                  styles.routeSelectorChipText,
                  selectedRouteId === r.routeId && styles.routeSelectorChipTextActive
                ]}>
                  {r.routeName}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}
      </View>

      <ScrollView showsVerticalScrollIndicator={false}>
        {/* ── Map Section ── */}
        {route.stops && route.stops.length > 0 && (
          <View style={styles.mapCard}>
            {useDevWebMap ? (
              <InteractiveWebMap
                compact={true}
                stops={route.stops.map((s: RideStop) => ({
                  coordinates: s.coordinates,
                  stopName: s.stopName,
                  order: s.order,
                }))}
                polylineCoordinates={route.stops
                  .map((s: RideStop) => s.coordinates)
                  .filter((c): c is { latitude: number; longitude: number } => Boolean(c))}
                style={styles.map}
                onToggleNative={() => setUseDevWebMap(false)}
              />
            ) : (
              <MapView
                ref={mapRef}
                provider={MAP_PROVIDER}
                mapType="standard"
                style={styles.map}
                initialRegion={{
                  latitude: 33.6844,
                  longitude: 73.0479,
                  latitudeDelta: 0.05,
                  longitudeDelta: 0.05,
                }}
                loadingEnabled={true}
                loadingIndicatorColor={COLORS.primary}
                loadingBackgroundColor="#FFFFFF"
                onLayout={fitMapToMarkers}
                scrollEnabled={false}
                zoomEnabled={false}
              >
                {route.stops.map((stop: RideStop, index: number) => (
                  <Marker
                    key={`stop-${index}`}
                    coordinate={stop.coordinates as import('react-native-maps').LatLng}
                  >
                    <View style={styles.customMarker}>
                      <Text style={styles.markerIndex}>{stop.order}</Text>
                    </View>
                  </Marker>
                ))}
                
                <Polyline
                  coordinates={route.stops.map((s: RideStop) => s.coordinates as import('react-native-maps').LatLng)}
                  strokeColor={COLORS.primary}
                  strokeWidth={3}
                />
              </MapView>
            )}

            {!useDevWebMap && __DEV__ && (
              <TouchableOpacity
                style={styles.devCardToggleBtn}
                onPress={() => setUseDevWebMap(true)}
                activeOpacity={0.8}
              >
                <Text style={styles.devCardToggleBtnText}>🌐 Web Map</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* ── Timeline Section ── */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <MaterialCommunityIcons name="map-clock-outline" size={20} color={COLORS.primary} />
            <Text style={styles.sectionTitle}>Route Timeline</Text>
          </View>
          
          <View style={styles.timelineContainer}>
            {route.stops.sort((a,b) => a.order - b.order).map((stop: RideStop, index: number) => (
              <View key={index} style={styles.timelineItem}>
                <View style={styles.timelineLabel}>
                  <View style={[styles.timelineDot, index === 0 && styles.firstDot]} />
                  {index < route.stops.length - 1 && <View style={styles.timelineLine} />}
                </View>
                <View style={styles.timelineContent}>
                  <Text style={styles.stopText}>{stop.stopName}</Text>
                  <Text style={styles.stopMeta}>Stop {stop.order}</Text>
                </View>
              </View>
            ))}
          </View>
        </View>

        {/* ── Students Section ── */}
        <View style={[styles.section, styles.lastSection]}>
          <View style={styles.sectionHeader}>
            <MaterialCommunityIcons name="account-group-outline" size={20} color={COLORS.primary} />
            <Text style={styles.sectionTitle}>Passengers</Text>
          </View>

          <View style={styles.summaryRow}>
            <View style={[styles.summaryItem, { borderColor: '#E8F5E9' }]}>
              <Text style={[styles.summaryCount, { color: '#16A34A' }]}>{counts.available}</Text>
              <Text style={styles.summaryLabel}>Available</Text>
            </View>
            <View style={[styles.summaryItem, { borderColor: '#FFEBEE' }]}>
              <Text style={[styles.summaryCount, { color: '#DC2626' }]}>{counts.unavailable}</Text>
              <Text style={styles.summaryLabel}>Absent</Text>
            </View>
            <View style={[styles.summaryItem, { borderColor: '#F5F5F5' }]}>
              <Text style={[styles.summaryCount, { color: COLORS.textSecondary }]}>{counts.notResponded}</Text>
              <Text style={[styles.summaryLabel, { textAlign: 'center' }]} numberOfLines={1} adjustsFontSizeToFit>No Response</Text>
            </View>
          </View>

          {students.map((student) => {
            const stops = getRouteStops(student, selectedRouteId);
            return (
              <Card key={student.uid} style={styles.passengerCard} elevation={0}>
                <View style={styles.passengerRow}>
                  <View style={styles.avatarContainer}>
                    <AvatarComponent
                      imageUrl={student.profileImageUrl || undefined}
                      name={student.fullName}
                      size={48}
                    />
                    <View style={[styles.statusIndicator, { backgroundColor: student.availabilityStatus === 'available' ? '#16A34A' : (student.availabilityStatus === 'unavailable' ? '#DC2626' : '#9CA3AF') }]} />
                  </View>
                  
                  <View style={styles.passengerInfo}>
                    <Text style={styles.passengerName}>{student.fullName}</Text>
                    <View style={styles.stopsContainer}>
                      <View style={styles.stopInfo}>
                        <MaterialCommunityIcons name="map-marker" size={12} color={COLORS.textSecondary} />
                        <Text style={styles.passengerStop} numberOfLines={1}>Pick: {stops.pickupStop || "Not assigned"}</Text>
                      </View>
                      <View style={styles.stopInfo}>
                        <MaterialCommunityIcons name="map-marker-check" size={12} color={COLORS.textSecondary} />
                        <Text style={styles.passengerStop} numberOfLines={1}>Drop: {stops.dropStop || "Not assigned"}</Text>
                      </View>
                    </View>
                  </View>
                  
                  <View style={[
                    styles.statusBadge, 
                    student.availabilityStatus === 'available' ? styles.bgSuccess : (student.availabilityStatus === 'unavailable' ? styles.bgError : styles.bgPending)
                  ]}>
                    <MaterialCommunityIcons 
                      name={student.availabilityStatus === 'available' ? "check" : (student.availabilityStatus === 'unavailable' ? "close" : "clock-outline")} 
                      size={14} 
                      color={student.availabilityStatus === 'available' ? '#16A34A' : (student.availabilityStatus === 'unavailable' ? '#DC2626' : COLORS.textSecondary)} 
                    />
                  </View>
                </View>
              </Card>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F9FAFB' },
  header: { backgroundColor: COLORS.primary, padding: 24, paddingTop: 60 },
  headerLabel: { color: 'white', opacity: 0.7, fontSize: 13, textTransform: 'uppercase', letterSpacing: 1 },
  headerTitle: { color: 'white', fontSize: 24, fontWeight: '700', marginTop: 4 },
  headerDescription: { fontSize: 14, color: '#E2E8F0', marginTop: 4 },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 40 },
  emptyTitle: { fontSize: 20, fontWeight: '700', color: COLORS.text, marginTop: 16 },
  emptySub: { fontSize: 14, color: COLORS.textSecondary, textAlign: 'center', marginTop: 8 },
  mapCard: { height: 200, margin: 16, borderRadius: 16, overflow: 'hidden', backgroundColor: '#FFFFFF', elevation: 2, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 4 },
  map: { ...StyleSheet.absoluteFillObject },
  customMarker: { backgroundColor: COLORS.primary, width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: 'white', justifyContent: 'center', alignItems: 'center' },
  markerIndex: { color: 'white', fontSize: 10, fontWeight: 'bold' },
  section: { paddingHorizontal: 20, marginTop: 12 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 16, gap: 8 },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#374151' },
  timelineContainer: { backgroundColor: 'white', borderRadius: 16, padding: 20, borderWidth: 1, borderColor: '#F3F4F6' },
  timelineItem: { flexDirection: 'row', minHeight: 60 },
  timelineLabel: { width: 30, alignItems: 'center' },
  timelineDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#D1D5DB', marginTop: 6, zIndex: 2 },
  firstDot: { backgroundColor: COLORS.primary, width: 12, height: 12, borderRadius: 6 },
  timelineLine: { position: 'absolute', top: 16, width: 2, height: '100%', backgroundColor: '#F3F4F6', zIndex: 1 },
  timelineContent: { flex: 1, paddingLeft: 12, paddingBottom: 20 },
  stopText: { fontSize: 15, fontWeight: '600', color: COLORS.text },
  stopMeta: { fontSize: 12, color: COLORS.textSecondary, marginTop: 2 },
  summaryRow: { flexDirection: 'row', gap: 12, marginBottom: 16 },
  summaryItem: { flex: 1, backgroundColor: 'white', padding: 12, borderRadius: 12, alignItems: 'center', borderWidth: 1 },
  summaryCount: { fontSize: 18, fontWeight: '700' },
  summaryLabel: { fontSize: 10, color: COLORS.textSecondary, marginTop: 2, textTransform: 'uppercase' },
  passengerCard: { marginBottom: 10, backgroundColor: 'white', borderRadius: 16, borderWidth: 1, borderColor: '#F3F4F6' },
  passengerRow: { flexDirection: 'row', alignItems: 'center', padding: 12 },
  avatarContainer: { position: 'relative' },
  statusIndicator: { position: 'absolute', bottom: 0, right: 0, width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: 'white' },
  passengerInfo: { flex: 1, marginLeft: 16, marginRight: 8 },
  passengerName: { fontSize: 16, fontWeight: '600', color: COLORS.text },
  stopsContainer: { marginTop: 4 },
  stopInfo: { flexDirection: 'row', alignItems: 'center', marginTop: 2, gap: 4 },
  passengerStop: { fontSize: 12, color: COLORS.textSecondary, flex: 1 },
  statusBadge: { width: 32, height: 32, borderRadius: 16, justifyContent: 'center', alignItems: 'center' },
  bgSuccess: { backgroundColor: '#F0FFF4' },
  bgError: { backgroundColor: '#FFF5F5' },
  bgPending: { backgroundColor: '#F9FAFB' },
  lastSection: { paddingBottom: 40 },
  routeSelectorChip: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.15)',
    marginRight: 8,
  },
  routeSelectorChipActive: {
    backgroundColor: '#fff',
  },
  routeSelectorChipText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  routeSelectorChipTextActive: {
    color: COLORS.primary,
  },
  devCardToggleBtn: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#1A3C5E',
    elevation: 3,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
    zIndex: 999,
  },
  devCardToggleBtnText: {
    color: '#1A3C5E',
    fontSize: 10,
    fontWeight: '600',
  },
});

export default DriverMyRouteScreen;
