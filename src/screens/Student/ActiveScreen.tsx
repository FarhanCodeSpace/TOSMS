import React, { useState, useEffect, useCallback, useRef } from "react";
import { View, StyleSheet, TouchableOpacity, Linking, Animated, Easing } from "react-native";
import { Text, Avatar } from "react-native-paper";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import MapView, { Marker, Polyline, PROVIDER_GOOGLE } from "react-native-maps";
import { MAP_PROVIDER, SHOULD_USE_DEV_WEB_MAP } from '@constants/maps';
import { InteractiveWebMap } from '@components/common';
import * as Location from "expo-location";
import { db } from "@config/firebase";
import { COLLECTIONS } from "@config/firebaseCollections";
import { collection, query, where, onSnapshot, doc, getDoc } from "firebase/firestore";
import { useAuth } from "@hooks/useAuth";
import { COLORS } from "@constants/theme";
import { useFocusEffect } from "@react-navigation/native";

interface ActiveRideData {
  id: string;
  rideId: string;
  driverId?: string;
  driverName?: string;
  driverPhone?: string;
  vehiclePlate?: string;
  vehicleType?: string;
  routeName?: string;
  routeId?: string;
  reachedStops?: string[];
  [key: string]: any;
}

const ActiveScreen: React.FC = () => {
  const { currentUser } = useAuth();
  const [activeRide, setActiveRide] = useState<ActiveRideData | null>(null);
  const [driverUser, setDriverUser] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  
  const [driverLocation, setDriverLocation] = useState<any>(null);
  const [routeData, setRouteData] = useState<any>(null);
  const [studentLocation, setStudentLocation] = useState<Location.LocationObject | null>(null);
  const [useDevWebMap, setUseDevWebMap] = useState(SHOULD_USE_DEV_WEB_MAP);

  const pulseAnim = useRef(new Animated.Value(1)).current;
  const driverMarkerLat = useRef(new Animated.Value(0)).current;
  const driverMarkerLng = useRef(new Animated.Value(0)).current;
  const prevCoord = useRef<{ latitude: number; longitude: number } | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (activeRide) {
        Animated.loop(
          Animated.sequence([
            Animated.timing(pulseAnim, {
              toValue: 0.3,
              duration: 800,
              easing: Easing.inOut(Easing.ease),
              useNativeDriver: true,
            }),
            Animated.timing(pulseAnim, {
              toValue: 1,
              duration: 800,
              easing: Easing.inOut(Easing.ease),
              useNativeDriver: true,
            }),
          ])
        ).start();
      } else {
        pulseAnim.setValue(1);
      }
    }, [activeRide])
  );

  useEffect(() => {
    if (!currentUser?.uid) return;

    let unsubscribeRides: (() => void) | null = null;
    
    // Listen for routes where student belongs
    const routeQuery = query(
      collection(db, COLLECTIONS.ROUTES),
      where("studentIds", "array-contains", currentUser.uid)
    );
    
    const unsubscribeRoutes = onSnapshot(routeQuery, (routeSnap) => {
      if (routeSnap.empty) {
        setActiveRide(null);
        setIsLoading(false);
        return;
      }
      
      const routeIds = routeSnap.docs.map(d => d.id);
      
      const chunkArray = (arr: string[], size: number) =>
        Array.from({ length: Math.ceil(arr.length / size) }, (v, i) =>
          arr.slice(i * size, i * size + size)
        );

      const routeIdChunks = chunkArray(routeIds, 10);
      
      const rideQuery = query(
        collection(db, COLLECTIONS.RIDES),
        where("routeId", "in", routeIdChunks[0]),
        where("status", "==", "active")
      );
      
      if (unsubscribeRides) unsubscribeRides();
      
      unsubscribeRides = onSnapshot(rideQuery, async (rideSnap) => {
        if (rideSnap.empty) {
          setActiveRide(null);
          setIsLoading(false);
          return;
        }
        
        // Take the first active ride
        const rDoc = rideSnap.docs[0];
        const rData = { id: rDoc.id, rideId: rDoc.id, ...rDoc.data() } as ActiveRideData;
        setActiveRide(rData);
        
        // Fetch Driver Details (driver's user doc)
        if (rData.driverId) {
          try {
             const dSnap = await getDoc(doc(db, COLLECTIONS.USERS, rData.driverId));
             if (dSnap.exists()) {
               setDriverUser(dSnap.data());
             }
          } catch(e) {}
        }
        
        setIsLoading(false);
      });
    });

    return () => {
      unsubscribeRoutes();
      if (unsubscribeRides) unsubscribeRides();
    };
  }, [currentUser?.uid]);

  // Handle Route and Live Location logic when activeRide is present
  useEffect(() => {
    let locationUnsub: (() => void) | null = null;

    if (activeRide) {
      // Fetch routeData
      const fetchRoute = async () => {
        if (activeRide.routeId) {
          const routeSnap = await getDoc(doc(db, COLLECTIONS.ROUTES, activeRide.routeId));
          if (routeSnap.exists()) {
            setRouteData(routeSnap.data());
          }
        }
      };
      fetchRoute();

      // Listen to driver location
      locationUnsub = onSnapshot(
        doc(db, COLLECTIONS.LIVE_LOCATIONS, activeRide.rideId),
        (snapshot) => {
          if (snapshot.exists()) {
            const data = snapshot.data();
            setDriverLocation(data);
            
            if (prevCoord.current && data.latitude && data.longitude) {
              driverMarkerLat.setValue(prevCoord.current.latitude);
              driverMarkerLng.setValue(prevCoord.current.longitude);

              Animated.timing(driverMarkerLat, {
                toValue: data.latitude,
                duration: 1000,
                useNativeDriver: false,
              }).start();

              Animated.timing(driverMarkerLng, {
                toValue: data.longitude,
                duration: 1000,
                useNativeDriver: false,
              }).start();
            } else if (data.latitude && data.longitude) {
              driverMarkerLat.setValue(data.latitude);
              driverMarkerLng.setValue(data.longitude);
            }
            prevCoord.current = {
              latitude: data.latitude,
              longitude: data.longitude,
            };
          } else {
            setDriverLocation(null);
          }
        }
      );
    } else {
      setDriverLocation(null);
      setRouteData(null);
    }

    return () => {
      if (locationUnsub) locationUnsub();
    };
  }, [activeRide?.rideId, activeRide?.routeId]);

  // Request Student Location
  useEffect(() => {
    const getStudentLoc = async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status === "granted") {
          const loc = await Location.getCurrentPositionAsync({});
          setStudentLocation(loc);
        }
      } catch(e) {}
    };
    getStudentLoc();
  }, []);

  if (isLoading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#F8F9FA' }}>
         <MaterialCommunityIcons name="bus-clock" size={60} color="#888" />
         <Text style={{ marginTop: 10, color: '#888', fontSize: 16 }}>Loading active ride...</Text>
      </View>
    );
  }

  if (!activeRide) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#F8F9FA' }}>
        <MaterialCommunityIcons name="bus-clock" size={64} color="#D1D5DB" />
        <Text style={{ fontSize: 18, fontWeight: '600', color: '#374151', marginTop: 16 }}>
          No Active Ride
        </Text>
        <Text style={{ fontSize: 14, color: '#6B7280', marginTop: 8, textAlign: 'center', paddingHorizontal: 32 }}>
          Your driver hasn't started the ride yet
        </Text>
      </View>
    );
  }

  const stops = routeData?.stops || [];
  const reachedStops = activeRide.reachedStops || [];
  const nextStopIndex = stops.findIndex((s: any) => !reachedStops.includes(s.stopName));
  const nextStopName = nextStopIndex === -1 ? "Final Destination" : stops[nextStopIndex].stopName;

  const getInitialRegion = () => {
    if (driverLocation?.latitude && driverLocation?.longitude) {
      return {
        latitude: driverLocation.latitude,
        longitude: driverLocation.longitude,
        latitudeDelta: 0.015,
        longitudeDelta: 0.015,
      };
    }
    if (stops.length > 0 && stops[0].coordinates) {
      return {
        latitude: stops[0].coordinates.latitude,
        longitude: stops[0].coordinates.longitude,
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

  const effectiveDriverName = driverUser?.fullName || activeRide?.driverName || "Driver";
  const effectiveVehicleType = driverUser?.vehicleType || activeRide?.vehicleType || "Vehicle";
  const effectiveVehiclePlate = driverUser?.vehiclePlate || activeRide?.vehiclePlate || "Plate N/A";
  const effectiveDriverPhone = driverUser?.phoneNumber || activeRide?.driverPhone || "";
  const driverInitials = effectiveDriverName.split(" ").map((n: string) => n[0]).join("").substring(0, 2).toUpperCase();

  return (
    <View style={styles.mapContainer}>
      {useDevWebMap ? (
        <InteractiveWebMap
          initialRegion={getInitialRegion()}
          driverLocation={
            driverLocation?.latitude && driverLocation?.longitude
              ? { latitude: driverLocation.latitude, longitude: driverLocation.longitude }
              : null
          }
          studentLocation={
            studentLocation?.coords
              ? {
                  latitude: studentLocation.coords.latitude,
                  longitude: studentLocation.coords.longitude,
                }
              : null
          }
          stops={stops.map((stop: any, index: number) => ({
            coordinates: stop.coordinates,
            stopName: stop.stopName,
            order: index + 1,
          }))}
          polylineCoordinates={stops.map((s: any) => s.coordinates).filter(Boolean)}
          style={styles.map}
          onToggleNative={() => setUseDevWebMap(false)}
        />
      ) : (
        <MapView
          provider={MAP_PROVIDER}
          mapType="standard"
          style={styles.map}
          initialRegion={getInitialRegion()}
          loadingEnabled={true}
          loadingIndicatorColor={COLORS.primary}
          loadingBackgroundColor="#FFFFFF"
          showsCompass={true}
        >
          {/* Route Polyline */}
          {stops.length > 0 && (
            <Polyline
              coordinates={stops.map((s: any) => s.coordinates).filter(Boolean)}
              strokeColor={COLORS.primary}
              strokeWidth={4}
            />
          )}

          {/* Route Stops */}
          {stops.map((stop: any, index: number) => {
            if (!stop.coordinates) return null;
            return (
              <Marker
                key={`stop-${index}`}
                coordinate={stop.coordinates}
                title={stop.stopName}
              >
                <View style={styles.stopMarker}>
                  <Text style={styles.stopText}>{index + 1}</Text>
                </View>
              </Marker>
            );
          })}

          {/* Driver Marker */}
          {driverLocation?.latitude && driverLocation?.longitude && (
            <Marker.Animated
              coordinate={{
                latitude: driverMarkerLat as any,
                longitude: driverMarkerLng as any,
              }}
            >
              <View style={styles.driverMarker}>
                <MaterialCommunityIcons name="bus" size={20} color="white" />
              </View>
            </Marker.Animated>
          )}

          {/* Student Location Marker */}
          {studentLocation?.coords && (
            <Marker
              coordinate={{
                latitude: studentLocation.coords.latitude,
                longitude: studentLocation.coords.longitude,
              }}
            >
              <MaterialCommunityIcons name="circle" size={12} color="blue" />
            </Marker>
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

      {/* Info Card Redesign (Bottom Sheet) */}
      <View style={styles.infoCard}>
        <View style={styles.handleBar} />

        <View style={styles.driverRow}>
          {driverUser?.profileImageUrl ? (
            <Avatar.Image size={48} source={{ uri: driverUser.profileImageUrl }} />
          ) : (
            <Avatar.Text
              size={48}
              label={driverInitials}
              style={{ backgroundColor: COLORS.primary }}
            />
          )}
          <View style={styles.driverDetails}>
            <Text style={styles.driverName}>{effectiveDriverName}</Text>
            <View style={styles.plateRow}>
              <MaterialCommunityIcons
                name="bus-side"
                size={14}
                color={COLORS.textSecondary}
              />
              <Text style={styles.plateNumber}>{effectiveVehicleType} • {effectiveVehiclePlate}</Text>
            </View>
          </View>
          
          {effectiveDriverPhone ? (
            <TouchableOpacity
              onPress={() => Linking.openURL(`tel:${effectiveDriverPhone}`)}
              style={styles.phoneIcon}
            >
              <MaterialCommunityIcons
                name="phone"
                size={20}
                color={COLORS.primary}
              />
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={styles.divider} />

        <View style={styles.nextStopRow}>
          <MaterialCommunityIcons
            name="map-marker-right"
            size={20}
            color={COLORS.primary}
          />
          <Text style={styles.nextStopLabel}>Next Stop:</Text>
          <Text style={styles.nextStopValue} numberOfLines={1}>
            {nextStopName}
          </Text>

          <View style={styles.liveBadge}>
            <Animated.View
              style={[styles.liveDot, { opacity: pulseAnim }]}
            />
            <Text style={styles.liveBadgeText}>Live</Text>
          </View>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  mapContainer: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: '#FFFFFF',
  },
  map: {
    ...StyleSheet.absoluteFillObject,
  },
  infoCard: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "white",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: 32,
    elevation: 15,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
  },
  handleBar: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#E5E7EB",
    alignSelf: "center",
    marginBottom: 16,
  },
  driverRow: { flexDirection: "row", alignItems: "center" },
  driverDetails: { flex: 1, marginLeft: 16 },
  driverName: { fontSize: 17, fontWeight: "700", color: COLORS.text },
  plateRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 2,
  },
  plateNumber: { fontSize: 13, color: COLORS.textSecondary },
  phoneIcon: {
    backgroundColor: "#F0F4FF",
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: "center",
    alignItems: "center",
  },
  divider: {
    height: 1,
    backgroundColor: "#F3F4F6",
    marginBottom: 16,
    marginTop: 16,
  },
  nextStopRow: { flexDirection: "row", alignItems: "center" },
  nextStopLabel: { fontSize: 13, color: COLORS.textSecondary, marginLeft: 8 },
  nextStopValue: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.text,
    marginLeft: 4,
    flex: 1,
  },
  liveBadge: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#DCFCE7",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: "#16A34A",
    marginRight: 6,
  },
  liveBadgeText: { fontSize: 11, fontWeight: "600", color: "#16A34A" },

  driverMarker: {
    backgroundColor: COLORS.primary,
    borderRadius: 20,
    padding: 8,
    borderWidth: 2,
    borderColor: "white",
    elevation: 5,
  },
  stopMarker: {
    backgroundColor: "white",
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: COLORS.primary,
    justifyContent: "center",
    alignItems: "center",
  },
  stopText: { fontSize: 12, fontWeight: "bold", color: COLORS.primary },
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

export default ActiveScreen;
