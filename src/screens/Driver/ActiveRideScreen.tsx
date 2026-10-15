import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { View, StyleSheet, ScrollView, Alert, TouchableOpacity } from 'react-native';
import { Text } from 'react-native-paper';
import MapView, { Marker, Polyline, PROVIDER_GOOGLE } from 'react-native-maps';
import { MAP_PROVIDER, SHOULD_USE_DEV_WEB_MAP } from '@constants/maps';
import { InteractiveWebMap } from '@components/common';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { db } from '@config/firebase';
import { COLLECTIONS } from '@config/firebaseCollections';
import { doc, getDoc, updateDoc, setDoc, deleteDoc, serverTimestamp, collection, query, where, getDocs, onSnapshot, arrayUnion } from 'firebase/firestore';
import { getAuth } from "firebase/auth";
import { useAuth } from '@hooks/useAuth';
import { COLORS, SPACING } from '@constants/theme';
import { Route, Ride } from '@types';
import { getPakistanTodayString } from '@utils/dateHelpers';

TaskManager.defineTask('BACKGROUND_LOCATION_TASK', async ({ data, error }: any) => {
  if (error) {
    // Suppress permission errors silently (e.g., Expo Go limitation)
    if ((error as any)?.code !== 'permission-denied') {
      console.error('Background location task error:', error);
    }
    return;
  }
  if (data) {
    try {
      const rideId = await AsyncStorage.getItem('active_ride_id');
      const driverId = await AsyncStorage.getItem('active_driver_id');
      
      if (rideId && driverId) {
        const { locations } = data;
        const coords = locations[0].coords;
        
        await setDoc(doc(db, COLLECTIONS.LIVE_LOCATIONS, rideId), {
          driverId,
          rideId,
          latitude: coords.latitude,
          longitude: coords.longitude,
          heading: coords.heading,
          speed: coords.speed,
          updatedAt: serverTimestamp()
        }, { merge: true });
      }
    } catch (err: any) {
      // Suppress Firebase auth/permission errors (background context has no auth session)
      if (err?.code !== 'permission-denied') {
        console.error('Background location task error:', err);
      }
    }
  }
});

export const ActiveRideScreen: React.FC<any> = ({ route, navigation }) => {
  const { rideId, routeId } = (route.params || {}) as { rideId: string; routeId: string };
  const { currentUser } = useAuth();
  const availCleanupRef = useRef<(() => void) | null>(null);

  const [rideData, setRideData] = useState<Ride | null>(((route.params || {}) as any).ride || null);
  const [routeData, setRouteData] = useState<Route | null>(null);
  const [earlyRideData, setEarlyRideData] = useState<any>(null);
  const [driverLocation, setDriverLocation] = useState<Location.LocationObjectCoords | null>(null);
  const [reachedStops, setReachedStops] = useState<string[]>([]);
  const [todayAvailableCount, setTodayAvailableCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);

  const locationSubscriber = useRef<Location.LocationSubscription | null>(null);
  const mapRef = useRef<MapView | null>(null);
  const [useDevWebMap, setUseDevWebMap] = useState(SHOULD_USE_DEV_WEB_MAP);

  useFocusEffect(
    useCallback(() => {
      let isMounted = true;

      const fetchActiveRide = async () => {
        setIsLoading(true);
        const params = route.params as any;
        if (params?.ride) {
          if (isMounted) {
            setRideData(params.ride);
            if (params.ride.reachedStops) {
              setReachedStops(params.ride.reachedStops);
            }
            setIsLoading(false);
          }
          return;
        }

        if (!currentUser?.uid) {
          if (isMounted) setIsLoading(false);
          return;
        }
        
        if (params?.rideId && rideData) {
          if (isMounted) setIsLoading(false);
          return;
        }

        try {
          const q = query(
            collection(db, COLLECTIONS.RIDES),
            where('driverId', '==', currentUser.uid),
            where('status', 'in', ['scheduled', 'active'])
          );
          const snap = await getDocs(q);

          if (!snap.empty && isMounted) {
            const docSnap = snap.docs[0];
            const fetchedRide = { ...docSnap.data(), rideId: docSnap.id } as Ride;
            
            setRideData(fetchedRide);
            if (fetchedRide.reachedStops) {
              setReachedStops(fetchedRide.reachedStops);
            }

            if (params?.rideId !== docSnap.id) {
              navigation.setParams({
                rideId: docSnap.id,
                routeId: fetchedRide.routeId
              });
            }
          }
        } catch (err) {
          console.error("Error fetching active ride for tab focus:", err);
        } finally {
          if (isMounted) setIsLoading(false);
        }
      };

      fetchActiveRide();

      return () => {
        isMounted = false;
      };
    }, [currentUser?.uid, route.params?.rideId])
  );

  useEffect(() => {
    let isMounted = true;
    if (rideData?.earlyRideRequestId) {
      getDoc(doc(db, COLLECTIONS.EARLY_RIDE_REQUESTS, rideData.earlyRideRequestId))
        .then(snap => {
          if (snap.exists() && isMounted) {
            setEarlyRideData(snap.data());
          }
        })
        .catch(err => console.log('Error fetching early ride request:', err));
    }
    return () => { isMounted = false; };
  }, [rideData?.earlyRideRequestId]);

  useEffect(() => {
    let isMounted = true;

    if (!rideId || !routeId) return;

    const initializeRide = async () => {
      const auth = getAuth();
      try {
        // 1. Fetch Route document for stops and coordinates
        const routeRef = doc(db, COLLECTIONS.ROUTES, routeId);
        const routeSnap = await getDoc(routeRef);
        if (routeSnap.exists() && isMounted) {
          setRouteData(routeSnap.data() as Route);
        }

        // 2. Fetch Ride document
        const rideRef = doc(db, COLLECTIONS.RIDES, rideId);
        const rideSnap = await getDoc(rideRef);

        if (!rideSnap.exists() && isMounted) {
          Alert.alert('Error', 'Ride not found');
          navigation.goBack();
          return;
        }

        const fetchedRideDoc = rideSnap.data() as Ride;
        const fullRideData = { ...fetchedRideDoc, rideId: rideSnap.id } as Ride;
        if (isMounted) {
          setRideData(fullRideData);
          if (fullRideData.reachedStops) {
            setReachedStops(fullRideData.reachedStops);
          }
        }

        // Removed auto-activation of ride upon visiting the screen.
        // Ride will only become 'active' if explicitly started from DriverHomeScreen.

        // 4. Real-time aboard count listener
        const rdSnap = routeSnap.exists() ? routeSnap.data() : null;
        if (rdSnap) {
          const studentIds = rdSnap.studentIds || [];
          const todayStr = getPakistanTodayString();
          const availableMap: Record<string, boolean> = {};

          const availUnsubscribers: (() => void)[] = [];
          studentIds.forEach((sid: string) => {
            const availDocId = sid + '_' + todayStr;
            const unsub = onSnapshot(
              doc(db, COLLECTIONS.AVAILABILITY, availDocId),
              (snap) => {
                if (!auth.currentUser) return;
                if (snap.exists()) {
                  const data = snap.data();
                  availableMap[sid] = data.isAvailable === true;
                } else {
                  availableMap[sid] = false;
                }
                const count = Object.values(availableMap).filter(Boolean).length;
                if (isMounted) setTodayAvailableCount(count);
              },
              (error: any) => {
                if (error.code === 'permission-denied') return;
              }
            );
            availUnsubscribers.push(unsub);
          });

          // Store cleanup in a ref to call on unmount
          availCleanupRef.current = () => availUnsubscribers.forEach(fn => fn());
        }

        // 5. Request Location Permissions
        let isLocationEnabled = await Location.hasServicesEnabledAsync();
        
        if (!isLocationEnabled) {
          try {
            // Trigger native dialog to enable GPS
            await Location.enableNetworkProviderAsync();
            isLocationEnabled = await Location.hasServicesEnabledAsync();
          } catch (error) {
            console.log("User denied enabling location services", error);
          }
        }

        if (!isLocationEnabled) {
          Alert.alert('Location Required', 'Please turn on your device\'s location to track the ride.');
          navigation.goBack();
          return;
        }

        let { status: foregroundStatus } = await Location.getForegroundPermissionsAsync();
        if (foregroundStatus !== 'granted') {
          const { status } = await Location.requestForegroundPermissionsAsync();
          foregroundStatus = status;
        }

        if (foregroundStatus !== 'granted') {
          Alert.alert('Permission Denied', 'Location permission is required to track the ride. Please enable it in your phone settings.');
          navigation.goBack();
          return;
        }

        // 6. Store ride/driver IDs for background task
        if (currentUser?.uid && rideId) {
          await AsyncStorage.setItem('active_ride_id', rideId);
          await AsyncStorage.setItem('active_driver_id', currentUser.uid);
        }

        // 7. Start background location task ONLY if supported (not in Expo Go on Android)
        const isBackgroundAvailable = await Location.isBackgroundLocationAvailableAsync().catch(() => false);
        if (isBackgroundAvailable) {
          const { status: backgroundStatus } = await Location.getBackgroundPermissionsAsync();
          if (backgroundStatus !== 'granted') {
            await Location.requestBackgroundPermissionsAsync();
          }
          try {
            await Location.startLocationUpdatesAsync('BACKGROUND_LOCATION_TASK', {
              accuracy: Location.Accuracy.High,
              timeInterval: 3000,
              distanceInterval: 5,
              showsBackgroundLocationIndicator: true,
              foregroundService: {
                notificationTitle: "Tracking Active",
                notificationBody: "Broadcasting location to students"
              }
            });
          } catch {
            // Failed to start background task — foreground watcher will handle location updates
          }
        }

        // 8. Foreground watcher — always runs, updates map UI AND pushes live location
        //    (acts as fallback when background task is unavailable, e.g. Expo Go)
        locationSubscriber.current = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.High,
            timeInterval: 3000,
            distanceInterval: 5,
          },
          async (location) => {
            if (!isMounted) return;
            setDriverLocation(location.coords);

            // Push live location directly from foreground as a fallback
            const storedRideId = await AsyncStorage.getItem('active_ride_id');
            const storedDriverId = await AsyncStorage.getItem('active_driver_id');
            if (storedRideId && storedDriverId) {
              try {
                await setDoc(doc(db, COLLECTIONS.LIVE_LOCATIONS, storedRideId), {
                  driverId: storedDriverId,
                  rideId: storedRideId,
                  latitude: location.coords.latitude,
                  longitude: location.coords.longitude,
                  heading: location.coords.heading,
                  speed: location.coords.speed,
                  updatedAt: serverTimestamp()
                }, { merge: true });
              } catch {
                // Ignore individual write failures (network, auth)
              }
            }
          }
        );
      } catch {
        // silently handle initialization error
      }
    };

    initializeRide();

    return () => {
      isMounted = false;
      if (locationSubscriber.current) {
        locationSubscriber.current.remove();
        locationSubscriber.current = null;
      }
      // Stop background location task on unmount (in case driver navigates away without ending the ride)
      Location.hasStartedLocationUpdatesAsync('BACKGROUND_LOCATION_TASK')
        .then((started) => {
          if (started) {
            Location.stopLocationUpdatesAsync('BACKGROUND_LOCATION_TASK').catch(() => {});
          }
        })
        .catch(() => {});
      if (availCleanupRef.current) {
        availCleanupRef.current();
      }
    };
  }, [rideId, routeId, navigation, currentUser?.uid]);

  if (isLoading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#F8F9FA' }}>
         <MaterialCommunityIcons name="bus-clock" size={60} color="#888" />
         <Text style={{ marginTop: 10, color: '#888', fontSize: 16 }}>Loading active ride...</Text>
      </View>
    );
  }

  if (!rideData && !route.params?.rideId) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#F8F9FA' }}>
        <MaterialCommunityIcons name="bus-clock" size={64} color="#D1D5DB" />
        <Text style={{ fontSize: 18, fontWeight: '600', color: '#374151', marginTop: 16 }}>
          No Active Ride
        </Text>
        <Text style={{ fontSize: 14, color: '#6B7280', marginTop: 8, textAlign: 'center', paddingHorizontal: 32 }}>
          Start a ride from the Home screen to begin tracking
        </Text>
      </View>
    );
  }

  const handleMarkReached = async (stopName: string) => {
    if (!reachedStops.includes(stopName)) {
      setReachedStops([...reachedStops, stopName]);

      try {
        const targetRideId = rideId || rideData?.rideId;
        if (targetRideId) {
          const rideRef = doc(db, COLLECTIONS.RIDES, targetRideId);
          await updateDoc(rideRef, {
            reachedStops: arrayUnion(stopName)
          });
        }
      } catch (error) {
        console.error("Error updating reached stops:", error);
      }
    }
  };

  const handleEndRide = () => {
    Alert.alert(
      'End Ride',
      'Are you sure you want to end this ride?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm',
          style: 'destructive',
          onPress: async () => {
            try {
              // 1. Stop location watcher
              if (locationSubscriber.current) {
                locationSubscriber.current.remove();
                locationSubscriber.current = null;
              }
              await Location.hasStartedLocationUpdatesAsync('BACKGROUND_LOCATION_TASK')
                .then((started) => {
                  if (started) return Location.stopLocationUpdatesAsync('BACKGROUND_LOCATION_TASK');
                })
                .catch(() => {});
              await AsyncStorage.removeItem('active_ride_id');
              await AsyncStorage.removeItem('active_driver_id');

              // Calculate final boarded count
              let finalBoardedCount = 0;
              if (routeData?.studentIds && rideData?.date) {
                const availPromises = routeData.studentIds.map((sid: string) => 
                  getDoc(doc(db, COLLECTIONS.AVAILABILITY, `${sid}_${rideData.date}`))
                );
                const availDocs = await Promise.all(availPromises);
                finalBoardedCount = availDocs.filter((d: any) => d.exists() && d.data().boarded === true).length;
              }

              // 2. Update ride status and save boardedCount
              const currentRideId = rideId || rideData?.rideId;
              if (currentRideId) {
                await updateDoc(doc(db, COLLECTIONS.RIDES, currentRideId), { 
                  status: 'completed',
                  boardedCount: finalBoardedCount 
                });

                // 3. Delete live location
                await deleteDoc(doc(db, COLLECTIONS.LIVE_LOCATIONS, currentRideId));

                // 4. Navigate to summary
                navigation.replace('RideSummary', { rideId: currentRideId });
              }
            } catch {
              Alert.alert('Error', 'Failed to end ride. Please check network connection.');
            }
          }
        }
      ]
    );
  };

  if (!rideData) {
    return (
      <View style={styles.loadingContainer}>
        <MaterialCommunityIcons name="bus-clock" size={48} color={COLORS.textSecondary} />
        <Text style={styles.loadingText}>Loading ride...</Text>
      </View>
    );
  }

  const stops = routeData?.stops || rideData.stops || [];
  const stopCoordinates = stops
    .filter((s: any) => s.coordinates)
    .sort((a: any, b: any) => a.order - b.order)
    .map((s: any) => ({
      latitude: s.coordinates.latitude,
      longitude: s.coordinates.longitude,
    }));

  const getMapRegion = () => {
    if (driverLocation) {
      return {
        latitude: driverLocation.latitude,
        longitude: driverLocation.longitude,
        latitudeDelta: 0.05,
        longitudeDelta: 0.05,
      };
    }
    if (stopCoordinates.length > 0) {
      return {
        latitude: stopCoordinates[0].latitude,
        longitude: stopCoordinates[0].longitude,
        latitudeDelta: 0.05,
        longitudeDelta: 0.05,
      };
    }
    return {
      latitude: 33.6844,
      longitude: 73.0479,
      latitudeDelta: 0.1,
      longitudeDelta: 0.1,
    };
  };

  const isEarlyRide = rideData?.isEarlyRide === true || 
                      rideData?.source === 'earlyRideSharing' || 
                      (rideData as any)?.rideType === 'early';

  let displayTotal = rideData?.totalStudents || 0;
  let displayMales = rideData?.maleCount || 0;
  let displayFemales = rideData?.femaleCount || 0;

  // Smart Fallback Calculation strictly for Early Rides
  if (isEarlyRide) {
     if (earlyRideData) {
        displayTotal = earlyRideData.studentsJoined?.length || earlyRideData.boysCount + earlyRideData.girlsCount || 1;
        displayMales = earlyRideData.boysCount || 0;
        displayFemales = earlyRideData.girlsCount || 0;
     } else if (displayTotal === 0) {
        const studentsList = Array.isArray((rideData as any)?.studentsJoined) ? (rideData as any).studentsJoined : [];

        if (studentsList.length > 0) {
           displayTotal = studentsList.length;
           studentsList.forEach((student: any) => {
              const gender = (student?.gender || '').toLowerCase();
              if (gender === 'male') displayMales++;
              if (gender === 'female') displayFemales++;
           });
        } else if ((rideData as any)?.requestedBy) {
           displayTotal = 1;
           const gender = ((rideData as any).requestedBy.gender || '').toLowerCase();
           if (gender === 'male') displayMales = 1;
           if (gender === 'female') displayFemales = 1;
        }
     }
  }

  return (
    <View style={styles.mapContainer}>
      {useDevWebMap ? (
        <InteractiveWebMap
          initialRegion={getMapRegion()}
          driverLocation={
            driverLocation
              ? { latitude: driverLocation.latitude, longitude: driverLocation.longitude }
              : null
          }
          stops={stops
            .filter((s: any) => s.coordinates)
            .sort((a: any, b: any) => a.order - b.order)
            .map((stop: any, i: number) => ({
              latitude: stop.coordinates.latitude,
              longitude: stop.coordinates.longitude,
              stopName: stop.stopName,
              order: i + 1,
            }))}
          polylineCoordinates={stopCoordinates}
          style={styles.map}
          onToggleNative={() => setUseDevWebMap(false)}
        />
      ) : (
        <MapView
          ref={mapRef}
          provider={MAP_PROVIDER}
          mapType="standard"
          style={styles.map}
          initialRegion={getMapRegion()}
          loadingEnabled={true}
          loadingIndicatorColor={COLORS.primary}
          loadingBackgroundColor="#FFFFFF"
          showsCompass={true}
        >
          {/* Driver Marker — Custom bus icon */}
          {driverLocation && (
            <Marker
              coordinate={{ latitude: driverLocation.latitude, longitude: driverLocation.longitude }}
              title="Driver"
            >
              <View style={styles.driverMarkerContainer}>
                <MaterialCommunityIcons name="bus" size={20} color="white" />
              </View>
            </Marker>
          )}

          {/* Stop Markers — Numbered circles */}
          {stops
            .filter((s: any) => s.coordinates)
            .sort((a: any, b: any) => a.order - b.order)
            .map((stop: any, i: number) => (
              <Marker
                key={i}
                coordinate={{ latitude: stop.coordinates.latitude, longitude: stop.coordinates.longitude }}
                title={stop.stopName}
              >
                <View style={styles.stopMarker}>
                  <Text style={styles.stopMarkerText}>{i + 1}</Text>
                </View>
              </Marker>
            ))
          }

          {/* Polyline through stops */}
          {stopCoordinates.length > 1 && (
            <Polyline
              coordinates={stopCoordinates}
              strokeColor={COLORS.primary}
              strokeWidth={4}
            />
          )}
        </MapView>
      )}

      {/* Floating dev switch back button when viewing native map in dev mode */}
      {!useDevWebMap && __DEV__ && (
        <TouchableOpacity
          style={styles.devFloatingBtn}
          onPress={() => setUseDevWebMap(true)}
          activeOpacity={0.8}
        >
          <MaterialCommunityIcons name="web" size={14} color="#1A3C5E" />
          <Text style={styles.devFloatingBtnText}>Switch to Web Map (Dev)</Text>
        </TouchableOpacity>
      )}

      {/* Bottom Panel */}
      <View style={styles.bottomPanel}>
        {/* Handle bar */}
        <View style={styles.handleBar} />

        {/* Header row */}
        <View style={styles.panelHeader}>
          <View style={styles.headerLeft}>
            <MaterialCommunityIcons name="bus" size={18} color={COLORS.primary} />
            <Text style={styles.routeNameText}>{routeData?.routeName || rideData.routeName}</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View style={styles.passengerBadge}>
              <Text style={styles.passengerCountText}>{todayAvailableCount} Available</Text>
            </View>
            {isEarlyRide && (
              <View style={[styles.passengerBadge, { marginLeft: 8, backgroundColor: '#e0f2fe' }]}>
                <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#0369a1' }}>
                  👥 {displayTotal} (👦 {displayMales} 👧 {displayFemales})
                </Text>
              </View>
            )}
          </View>
        </View>

        <View style={styles.divider} />

        {/* Stops section */}
        <View style={styles.stopsSection}>
          <Text style={styles.sectionHeader}>Route Stops</Text>
          <ScrollView 
            style={styles.stopsScrollView}
            showsVerticalScrollIndicator={false}
          >
            {stops
              .sort((a: any, b: any) => a.order - b.order)
              .map((stop: any, i: number) => {
                const isReached = reachedStops.includes(stop.stopName);
                const isLast = i === stops.length - 1;
                return (
                  <View key={i} style={styles.stopRow}>
                    {/* Left side: Indicator */}
                    <View style={styles.indicatorContainer}>
                      <View style={[
                        styles.stopIndicator,
                        isReached ? styles.stopIndicatorReached : styles.stopIndicatorPending
                      ]}>
                        <Text style={[
                          styles.stopOrder,
                          { color: isReached ? 'white' : '#6B7280' }
                        ]}>
                          {i + 1}
                        </Text>
                      </View>
                      {!isLast && <View style={styles.verticalLine} />}
                    </View>

                    {/* Middle: Stop Name */}
                    <Text style={styles.stopNameText}>{stop.stopName}</Text>

                    {/* Right: Action */}
                    <View>
                      {isReached ? (
                        <View style={styles.reachedBadge}>
                          <MaterialCommunityIcons name="check-circle" size={16} color="#16A34A" />
                          <Text style={styles.reachedText}>Reached</Text>
                        </View>
                      ) : (
                        <TouchableOpacity 
                          style={styles.markButton}
                          onPress={() => handleMarkReached(stop.stopName)}
                        >
                          <Text style={styles.markButtonText}>Mark</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                );
              })}
          </ScrollView>
        </View>

        <View style={[styles.divider, { marginHorizontal: 16 }]} />

        {/* Bottom buttons row */}
        <View style={styles.buttonRow}>
          <TouchableOpacity
            style={styles.passengersBtn}
            onPress={() => navigation.navigate('Passengers', {
              rideId: rideId || rideData.rideId,
              routeId: routeId || rideData.routeId
            })}
          >
            <MaterialCommunityIcons name="account-group" size={16} color={COLORS.primary} />
            <Text style={styles.passengersBtnText}>Passengers</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.endBtn} onPress={handleEndRide}>
            <MaterialCommunityIcons name="stop-circle" size={16} color="white" />
            <Text style={styles.endBtnText}>End Ride</Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  mapContainer: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: '#FFFFFF',
  },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: COLORS.background },
  loadingText: { fontSize: 16, color: COLORS.textSecondary, marginTop: 12 },
  map: {
    ...StyleSheet.absoluteFillObject,
  },
  driverMarkerContainer: {
    backgroundColor: COLORS.primary,
    borderRadius: 20,
    width: 40,
    height: 40,
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  stopMarker: {
    backgroundColor: COLORS.primary,
    borderRadius: 14,
    width: 28,
    height: 28,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 2,
    borderColor: 'white',
    elevation: 3,
  },
  stopMarkerText: {
    color: 'white',
    fontWeight: 'bold',
    fontSize: 12,
  },
  bottomPanel: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'white',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    elevation: 20,
    maxHeight: '62%',
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: -5 },
  },
  handleBar: {
    width: 40,
    height: 4,
    backgroundColor: '#E5E7EB',
    borderRadius: 2,
    alignSelf: 'center',
    marginTop: 12,
    marginBottom: 4,
  },
  panelHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  routeNameText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#111827',
    marginLeft: 8,
  },
  passengerBadge: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
  },
  passengerCountText: {
    fontSize: 12,
    color: COLORS.primary,
    fontWeight: '600',
  },
  divider: {
    height: 1,
    backgroundColor: '#F3F4F6',
  },
  stopsSection: {
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  sectionHeader: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textSecondary,
    marginBottom: 10,
  },
  stopsScrollView: {
    maxHeight: 160,
  },
  stopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  indicatorContainer: {
    alignItems: 'center',
    width: 28,
  },
  stopIndicator: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopIndicatorReached: {
    backgroundColor: '#16A34A',
  },
  stopIndicatorPending: {
    backgroundColor: 'white',
    borderWidth: 1.5,
    borderColor: '#D1D5DB',
  },
  stopOrder: {
    fontSize: 12,
    fontWeight: '700',
  },
  verticalLine: {
    position: 'absolute',
    left: 13,
    top: 28,
    width: 2,
    height: 12,
    backgroundColor: '#E5E7EB',
  },
  stopNameText: {
    fontSize: 14,
    color: COLORS.text,
    marginLeft: 10,
    flex: 1,
  },
  markButton: {
    borderWidth: 1,
    borderColor: COLORS.primary,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  markButtonText: {
    fontSize: 12,
    color: COLORS.primary,
  },
  reachedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  reachedText: {
    fontSize: 12,
    color: '#16A34A',
  },
  buttonRow: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    gap: 10,
  },
  passengersBtn: {
    flex: 1,
    backgroundColor: 'white',
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
  },
  passengersBtnText: {
    color: COLORS.primary,
    fontSize: 14,
    fontWeight: '600',
  },
  endBtn: {
    flex: 1,
    backgroundColor: '#DC2626',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
  },
  endBtnText: {
    color: 'white',
    fontSize: 14,
    fontWeight: '600',
  },
  devFloatingBtn: {
    position: 'absolute',
    top: 14,
    right: 14,
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#1A3C5E',
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
    zIndex: 999,
  },
  devFloatingBtnText: {
    color: '#1A3C5E',
    fontSize: 11,
    fontWeight: 'bold',
  },
});

export default ActiveRideScreen;
