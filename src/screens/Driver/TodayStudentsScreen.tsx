import React, { useState, useEffect } from 'react';
import { View, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, ScrollView } from 'react-native';
import { Text, Avatar, ProgressBar } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { db } from '@config/firebase';
import { COLLECTIONS } from '@config/firebaseCollections';
import { collection, query, where, getDocs, doc, getDoc, onSnapshot } from 'firebase/firestore';
import { getAuth } from "firebase/auth";
import { COLORS, SPACING } from '@constants/theme';
import { getDriverRouteQueries } from "@utils/driverRoutes";
import { getRouteStops } from "@utils/routeStops";
import { Route, User } from '../../types';
import { format } from 'date-fns';
import { getPakistanTodayString } from '@utils/dateHelpers';
import { useAuth } from '@hooks/useAuth';

const TodayStudentsScreen: React.FC<any> = ({ navigation, route }) => {
  const { routeId: paramRouteId, date: paramDate } = (route.params || {}) as { routeId?: string; date?: string };
  const { currentUser } = useAuth();
  
  const date = paramDate || getPakistanTodayString();
  const [routeId, setRouteId] = useState(paramRouteId || '');
  const [routes, setRoutes] = useState<(Route & { routeId: string })[]>([]);

  const [students, setStudents] = useState<any[]>([]);
  const [availabilityMap, setAvailabilityMap] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(true);
  const [routeName, setRouteName] = useState('');
  const [selectedTab, setSelectedTab] = useState<'available' | 'unavailable' | 'noResponse'>('available');

  // 1. Reactive listener for the route(s)
  useEffect(() => {
    if (!currentUser?.uid) return;

    const queries = getDriverRouteQueries(currentUser);
    const routesMap = new Map<string, Route & { routeId: string }>();
    const cleanups: (() => void)[] = [];
    
    let currentSelectedId = routeId;

    if (queries.length === 0) {
      setRoutes([]);
      setRouteId('');
      setLoading(false);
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
        
        if (routesArray.length > 0 && !currentSelectedId) {
          setRouteId(routesArray[0].routeId);
          currentSelectedId = routesArray[0].routeId;
        } else if (routesArray.length === 0) {
          setRouteId('');
          currentSelectedId = '';
        }
        
        // Find selected route to set its name
        if (currentSelectedId) {
          const selectedRoute = routesArray.find(r => r.routeId === currentSelectedId);
          if (selectedRoute) {
            setRouteName(selectedRoute.routeName || '');
          }
        }
        
        setLoading(false);
      });
      cleanups.push(unsub);
    });

    return () => cleanups.forEach(fn => fn());
  }, [currentUser?.uid, currentUser?.assignedRouteIds?.join(','), currentUser?.routeId]);

  // 2. Fetch students when route or its studentIds change
  useEffect(() => {
    if (!routeId) {
      setStudents([]);
      setAvailabilityMap({});
      return;
    }

    const activeRoute = routes.find(r => r.routeId === routeId);
    if (!activeRoute) return;
    
    setRouteName(activeRoute.routeName || '');

    const studentIds: string[] = activeRoute.studentIds || [];
    if (studentIds.length === 0) {
      setStudents([]);
      setAvailabilityMap({});
      return;
    }

    const fetchStudents = async () => {
      try {
        setLoading(true);
        const studentDocs = await Promise.all(
          studentIds.map(uid => getDoc(doc(db, COLLECTIONS.USERS, uid)))
        );
        const studentList = studentDocs
          .filter((d: any) => d.exists())
          .map((d: any) => ({ uid: d.id, ...d.data() }));
        setStudents(studentList);
      } catch (error) {
        console.error('Error fetching students:', error);
      } finally {
        setLoading(false);
      }
    };
    fetchStudents();
  }, [routeId, routes.find(r => r.routeId === routeId)?.studentIds?.join(',')]);

  // 3. Reactive listener for student availability
  useEffect(() => {
    if (students.length === 0) {
      setAvailabilityMap({});
      return;
    }

    const auth = getAuth();
    const unsubscribers: (() => void)[] = [];

    students.forEach(student => {
      const q = query(
        collection(db, COLLECTIONS.AVAILABILITY),
        where("userId", "==", student.uid),
        where("date", "==", date)
      );
      const unsub = onSnapshot(
        q,
        (querySnapshot) => {
          if (!auth.currentUser) return;
          setAvailabilityMap(prev => ({
            ...prev,
            [student.uid]: !querySnapshot.empty ? querySnapshot.docs[0].data() : null
          }));
        },
        (error: any) => {
          if (error.code === 'permission-denied') return;
          console.error("Student availability listener error:", error);
        }
      );
      unsubscribers.push(unsub);
    });

    return () => unsubscribers.forEach(fn => fn());
  }, [students.map(s => s.uid).join(','), date]);

  const availableStudents = students.filter(s =>
    availabilityMap[s.uid] !== undefined &&
    availabilityMap[s.uid] !== null &&
    availabilityMap[s.uid]?.isAvailable === true
  );
  
  const unavailableStudents = students.filter(s =>
    availabilityMap[s.uid] !== undefined &&
    availabilityMap[s.uid] !== null &&
    availabilityMap[s.uid]?.isAvailable === false
  );
  
  const noResponseStudents = students.filter(s =>
    availabilityMap[s.uid] === undefined ||
    availabilityMap[s.uid] === null
  );

  const currentList = selectedTab === 'available' ? availableStudents
    : selectedTab === 'unavailable' ? unavailableStudents
    : noResponseStudents;

  const totalCount = students.length;
  const availableCount = availableStudents.length;
  const progress = totalCount > 0 ? availableCount / totalCount : 0;
  
  const renderStudentCard = ({ item }: { item: any }) => {
    const status = availabilityMap[item.uid];
    const initials = item.fullName?.split(' ').map((n: string) => n[0]).join('').toUpperCase().slice(0, 2) || 'U';
    
    let accentColor = '#D1D5DB';
    let avatarBg = '#F3F4F6';
    let statusText = 'No Response';
    let statusBg = '#F3F4F6';
    let statusTextColor = '#6B7280';

    if (status?.isAvailable) {
      accentColor = '#16A34A';
      avatarBg = '#DCFCE7';
      statusText = 'Available';
      statusBg = '#F0FFF4';
      statusTextColor = '#16A34A';
      if (status.boarded) {
        statusText = 'Boarded';
        statusBg = '#EFF6FF';
        statusTextColor = '#1A3C5E';
      }
    } else if (status?.isAvailable === false) {
      accentColor = '#DC2626';
      avatarBg = '#FEE2E2';
      statusText = 'Not Available';
      statusBg = '#FFF0F0';
      statusTextColor = '#DC2626';
    }

    const stops = getRouteStops(item, routeId);

    return (
      <View style={styles.card}>
        <View style={[styles.cardAccent, { backgroundColor: accentColor }]} />
        <View style={styles.cardContent}>
          {item.profileImageUrl ? (
            <Avatar.Image size={42} source={{ uri: item.profileImageUrl }} />
          ) : (
            <Avatar.Text size={42} label={initials} style={{ backgroundColor: avatarBg }} labelStyle={{ color: statusTextColor }} />
          )}
          <View style={styles.studentInfo}>
            <Text style={styles.studentName}>{item.fullName}</Text>
            <View style={styles.stopsContainer}>
              <View style={styles.stopRow}>
                <MaterialCommunityIcons name="map-marker" size={13} color={COLORS.textSecondary} />
                <Text style={styles.stopText} numberOfLines={1}>Pick: {stops.pickupStop || 'Not assigned'}</Text>
              </View>
              <View style={styles.stopRow}>
                <MaterialCommunityIcons name="map-marker-check" size={13} color={COLORS.textSecondary} />
                <Text style={styles.stopText} numberOfLines={1}>Drop: {stops.dropStop || 'Not assigned'}</Text>
              </View>
            </View>
          </View>
          <View style={[styles.statusPill, { backgroundColor: statusBg }]}>
            <Text style={[styles.statusPillText, { color: statusTextColor }]}>{statusText}</Text>
          </View>
        </View>
      </View>
    );
  };

  const formattedDate = format(new Date(date), 'EEEE, MMMM d');

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <TouchableOpacity style={styles.backButton} onPress={() => navigation.goBack()}>
            <MaterialCommunityIcons name="arrow-left" size={24} color="white" />
          </TouchableOpacity>
          <View style={styles.headerTitleContainer}>
            <Text style={styles.headerTitle}>{routeId && routeName ? routeName : 'Students'}</Text>
            <Text style={styles.headerSubtitle}>{routeId && routeName ? 'Today\'s Students' : formattedDate}</Text>
          </View>
        </View>

        {routes.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 16 }}>
            {routes.map(r => (
              <TouchableOpacity
                key={r.routeId}
                style={[
                  styles.routeSelectorChip,
                  routeId === r.routeId && styles.routeSelectorChipActive
                ]}
                onPress={() => setRouteId(r.routeId)}
              >
                <Text style={[
                  styles.routeSelectorChipText,
                  routeId === r.routeId && styles.routeSelectorChipTextActive
                ]}>
                  {r.routeName}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}
      </View>

      {/* Progress Card */}
      <View style={styles.progressCard}>
        <Text style={styles.progressText}>{availableCount} of {totalCount} available today</Text>
        <ProgressBar progress={progress} color="#16A34A" style={styles.progressBar} />
      </View>

      {/* Tab Row */}
      <View style={styles.tabRow}>
        <TouchableOpacity 
          style={[styles.tabPill, selectedTab === 'available' ? styles.tabPillAvailable : styles.tabPillInactive]}
          onPress={() => setSelectedTab('available')}
        >
          <Text style={[styles.tabPillText, selectedTab === 'available' ? styles.tabPillTextActive : styles.tabPillTextInactive]}>
            Available ({availableStudents.length})
          </Text>
        </TouchableOpacity>
        
        <TouchableOpacity 
          style={[styles.tabPill, selectedTab === 'unavailable' ? styles.tabPillUnavailable : styles.tabPillInactive]}
          onPress={() => setSelectedTab('unavailable')}
        >
          <Text style={[styles.tabPillText, selectedTab === 'unavailable' ? styles.tabPillTextActive : styles.tabPillTextInactive]}>
            Not Available ({unavailableStudents.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity 
          style={[styles.tabPill, selectedTab === 'noResponse' ? styles.tabPillNoResponse : styles.tabPillInactive]}
          onPress={() => setSelectedTab('noResponse')}
        >
          <Text style={[styles.tabPillText, selectedTab === 'noResponse' ? styles.tabPillTextActive : styles.tabPillTextInactive]}>
            No Response ({noResponseStudents.length})
          </Text>
        </TouchableOpacity>
      </View>

      {/* List */}
      {loading ? (
        <View style={styles.loaderContainer}>
          <ActivityIndicator size="large" color={COLORS.primary} style={styles.loader} />
        </View>
      ) : !routeId ? (
        <View style={styles.emptyState}>
          <MaterialCommunityIcons name="map-marker-off" size={48} color="#D1D5DB" />
          <Text style={styles.emptyText}>No route assigned</Text>
        </View>
      ) : (
        <FlatList
          data={currentList}
          keyExtractor={(item) => item.uid}
          renderItem={renderStudentCard}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <MaterialCommunityIcons name="account-group" size={48} color="#D1D5DB" />
              <Text style={styles.emptyText}>No students in this category</Text>
            </View>
          }
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8F9FA' },
  header: {
    backgroundColor: COLORS.primary,
    paddingTop: 48,
    paddingBottom: 20,
    paddingHorizontal: 20,
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  backButton: { padding: 4, marginRight: 16 },
  headerTitleContainer: { flex: 1 },
  headerTitle: { fontSize: 20, fontWeight: '700', color: 'white' },
  headerSubtitle: { fontSize: 13, color: 'white', opacity: 0.7 },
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
  progressCard: {
    backgroundColor: 'white',
    marginHorizontal: 16,
    marginTop: -10,
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#F0F0F0',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
  },
  progressText: { fontSize: 14, fontWeight: '500', color: COLORS.text },
  progressBar: { height: 8, borderRadius: 4, marginTop: 10 },
  tabRow: {
    marginHorizontal: 16,
    marginTop: 14,
    flexDirection: 'row',
    gap: 8,
  },
  tabPill: {
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderWidth: 1,
  },
  tabPillInactive: { backgroundColor: 'white', borderColor: '#E5E7EB' },
  tabPillAvailable: { backgroundColor: '#16A34A', borderColor: '#16A34A' },
  tabPillUnavailable: { backgroundColor: '#DC2626', borderColor: '#DC2626' },
  tabPillNoResponse: { backgroundColor: '#6B7280', borderColor: '#6B7280' },
  tabPillText: { fontSize: 11, fontWeight: '600' },
  tabPillTextActive: { color: 'white' },
  tabPillTextInactive: { color: COLORS.textSecondary },
  listContent: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 30 },
  card: {
    backgroundColor: 'white',
    borderRadius: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#F0F0F0',
    overflow: 'hidden',
    position: 'relative',
  },
  cardAccent: {
    width: 3,
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 3,
  },
  cardContent: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    paddingLeft: 17,
  },
  studentInfo: { flex: 1, marginLeft: 12, marginRight: 8 },
  studentName: { fontSize: 14, fontWeight: '600', color: COLORS.text },
  stopsContainer: { marginTop: 4 },
  stopRow: { flexDirection: 'row', alignItems: 'center', marginTop: 2, gap: 4 },
  stopText: { fontSize: 11, color: COLORS.textSecondary, flex: 1 },
  statusPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  statusPillText: { fontSize: 11, fontWeight: '700' },
  loaderContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  loader: { marginTop: 40 },
  emptyState: { alignItems: 'center', paddingVertical: 60 },
  emptyText: { fontSize: 14, color: COLORS.textSecondary, marginTop: 12 },
});

export default TodayStudentsScreen;
