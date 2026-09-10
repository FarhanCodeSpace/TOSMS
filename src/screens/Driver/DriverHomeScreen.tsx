import React, { useState, useEffect, useCallback } from "react";
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Animated,
  Easing,
  Modal,
} from "react-native";
import { Text, Avatar } from "react-native-paper";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { StatusBar } from "expo-status-bar";
import { useAuth } from "@hooks/useAuth";
import { COLORS } from "@constants/theme";
import { db } from "@config/firebase";
import { COLLECTIONS } from "@config/firebaseCollections";
import {
  collection,
  query,
  where,
  onSnapshot,
  doc,
  getDoc,
  updateDoc,
} from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { useFocusEffect } from "@react-navigation/native";
import {
  getPakistanTodayString,
  getPakistanTomorrowString,
  getPakistanDateString,
} from "@utils/dateHelpers";
import { getDriverRouteQueries } from "@utils/driverRoutes";
import { format, addDays } from "date-fns";
import { Route, Ride, RideStop, User } from "@types";
import { StackNavigationProp } from "@react-navigation/stack";
import { DriverHomeStackParamList } from "@navigation/types";

type DriverHomeScreenProps = {
  navigation: StackNavigationProp<DriverHomeStackParamList, "DriverHome">;
};

const renderStopsTimeline = (stops?: RideStop[]) => {
  if (!stops || stops.length === 0) return null;
  
  return (
    <View style={styles.horizontalTimelineContainer}>
      {stops.map((stop, index) => {
        const isFirst = index === 0;
        const isLast = index === stops.length - 1;
        
        let dotColor = '#cbd5e1'; // grey
        if (isFirst) dotColor = '#3b82f6'; // blue
        else if (isLast) dotColor = '#22c55e'; // green

        return (
          <View key={index} style={styles.timelineNodeWrapper}>
            <View style={styles.timelineDotRow}>
              <View style={[styles.timelineHalfLine, { backgroundColor: isFirst ? 'transparent' : '#cbd5e1' }]} />
              <View style={[styles.timelineDot, { backgroundColor: dotColor }]} />
              <View style={[styles.timelineHalfLine, { backgroundColor: isLast ? 'transparent' : '#cbd5e1' }]} />
            </View>
            <Text style={styles.timelineStopText} numberOfLines={2}>
              {stop.stopName || "Stop"}
            </Text>
          </View>
        );
      })}
    </View>
  );
};

const DriverHomeScreen: React.FC<DriverHomeScreenProps> = ({ navigation }) => {
  const { currentUser } = useAuth();

  const formatRideTime = (value: any): string => {
    if (!value) return "";
    try {
      if (typeof value === "string") {
        // Handle HH:mm format strings
        if (/^\d{1,2}:\d{2}/.test(value)) {
          const [hoursStr, minutesStr] = value.split(':');
          let hours = parseInt(hoursStr, 10);
          const ampm = hours >= 12 ? 'PM' : 'AM';
          hours = hours % 12;
          hours = hours ? hours : 12; // the hour '0' should be '12'
          return `${hours}:${minutesStr} ${ampm}`;
        }
      }
      if (typeof value.toDate === "function") {
        return format(value.toDate(), "h:mm a");
      }
      const date = value instanceof Date ? value : new Date(value);
      return isNaN(date.getTime()) ? String(value) : format(date, "h:mm a");
    } catch {
      return String(value);
    }
  };

  const [myRoutes, setMyRoutes] = useState<(Route & { routeId: string })[]>([]);
  const [driverAvailabilityDoc, setDriverAvailabilityDoc] = useState<any>(null);
  const [weekAvailability, setWeekAvailability] = useState<Record<string, any>>({});
  const [todayRides, setTodayRides] = useState<
    (Ride & { rideId: string })[]
  >([]);
  const [waitingEarlyRequests, setWaitingEarlyRequests] = useState<any[]>([]);
  const [totalEarlyRequestsSize, setTotalEarlyRequestsSize] = useState(0);
  const [todayAvailableCount, setTodayAvailableCount] = useState(0);
  const [todayBoardedCount, setTodayBoardedCount] = useState(0);
  const [routeAvailableCounts, setRouteAvailableCounts] = useState<Record<string, number>>({});
  const [rideLoading, setRideLoading] = useState(true);
  const [routeLoading, setRouteLoading] = useState(true);
  const [loadingAction, setLoadingAction] = useState<'start' | 'resume' | null>(null);

  const [currentTime, setCurrentTime] = useState(new Date());
  useEffect(() => {
    const timerId = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(timerId);
  }, []);

  const [pulseAnim] = useState(new Animated.Value(1));
  const [spinAnim] = useState(new Animated.Value(0));

  // FIX 1: Greeting based on Pakistan Time
  const getGreeting = () => {
    const now = new Date();
    const pakistanTime = new Date(now.getTime() + 5 * 60 * 60 * 1000);
    const hour = pakistanTime.getUTCHours();
    if (hour >= 5 && hour < 12) return "Good Morning";
    if (hour >= 12 && hour < 17) return "Good Afternoon";
    if (hour >= 17 && hour < 21) return "Good Evening";
    return "Good Night";
  };

  useFocusEffect(
    useCallback(() => {
      if (!currentUser?.uid) return;
      const auth = getAuth();

      const cleanups: (() => void)[] = [];
      let currentRouteRelatedCleanups: (() => void)[] = [];

      const clearRouteRelatedCleanups = () => {
        currentRouteRelatedCleanups.forEach((fn) => fn());
        currentRouteRelatedCleanups = [];
      };

      // Availability Listener
      const tomorrowStr = getPakistanTomorrowString();
      const availDocId = currentUser.uid + "_" + tomorrowStr;
      const unsubAvail = onSnapshot(
        doc(db, COLLECTIONS.AVAILABILITY, availDocId),
        (snap) => {
          if (!auth.currentUser) return;
          if (snap.exists()) {
            setDriverAvailabilityDoc({ ...snap.data() });
          } else {
            setDriverAvailabilityDoc(null);
          }
        },
        (error: any) => {
          if (error.code === "permission-denied") return;
          console.error("Availability listener error:", error);
          setDriverAvailabilityDoc(null);
        },
      );
      cleanups.push(unsubAvail);

      // Week Availability Listener
      const next7Days = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(
          new Date(getPakistanTodayString() + "T00:00:00").getTime() +
          i * 24 * 60 * 60 * 1000,
        );
        return d.toISOString().split("T")[0];
      });
      const weekQuery = query(
        collection(db, COLLECTIONS.AVAILABILITY),
        where("userId", "==", currentUser.uid),
        where("date", "in", next7Days),
      );
      const unsubWeek = onSnapshot(
        weekQuery,
        (snapshot) => {
          if (!auth.currentUser) return;
          const availMap: Record<string, any> = {};
          snapshot.forEach((d) => {
            availMap[d.data().date] = d.data();
          });
          setWeekAvailability(availMap);
        },
        (error: any) => {
          if (error.code === "permission-denied") return;
          console.error("Week availability listener error:", error);
        },
      );
      cleanups.push(unsubWeek);

      const fetchRouteAndRides = async () => {
        try {
          if (!auth.currentUser) return;
          setRouteLoading(true);

          const routeSubscriptions = new Map<string, () => void>();
          const studentSubscriptions = new Map<string, () => void>();
          const ridesSubscriptions = new Map<string, () => void>();

          const activeStudentIds = new Set<string>();
          const activeRouteIds = new Set<string>();
          const studentAvailabilityMap = new Map<string, { isAvailable: boolean; boarded: boolean }>();
          const ridesMap = new Map<string, Ride & { rideId: string }>();
          const routesMap = new Map<string, Route & { routeId: string }>();

          // Function to cleanup map resources
          const cleanupMaps = () => {
            routeSubscriptions.forEach(fn => fn());
            studentSubscriptions.forEach(fn => fn());
            ridesSubscriptions.forEach(fn => fn());
          };
          currentRouteRelatedCleanups.push(cleanupMaps);

          const updateStudentCounters = () => {
            let available = 0;
            let boarded = 0;
            const countsPerRoute: Record<string, number> = {};

            routesMap.forEach((r, routeId) => {
              let routeAvail = 0;
              r.studentIds?.forEach(sid => {
                if (activeStudentIds.has(sid)) {
                  const data = studentAvailabilityMap.get(sid);
                  if (data?.isAvailable) routeAvail++;
                }
              });
              countsPerRoute[routeId] = routeAvail;
            });

            studentAvailabilityMap.forEach((data, sid) => {
              if (activeStudentIds.has(sid)) {
                if (data.isAvailable) available++;
                if (data.boarded) boarded++;
              }
            });

            setRouteAvailableCounts(countsPerRoute);
            setTodayAvailableCount(available);
            setTodayBoardedCount(boarded);
          };

          const updateRidesArray = () => {
            let rides = Array.from(ridesMap.values()).filter(r => 
              activeRouteIds.has(r.routeId || "") || 
              (r as any).source === "earlyRideSharing" || 
              !!(r as any).earlyRideRequestId
            );
            rides.sort((a, b) => {
              const priority: any = { active: 3, scheduled: 2, completed: 1 };
              const pA = priority[a.status] || 0;
              const pB = priority[b.status] || 0;
              if (pA !== pB) return pB - pA;
              const timeA = String(a.departureTime || "23:59");
              const timeB = String(b.departureTime || "23:59");
              return timeA.localeCompare(timeB);
            });
            setTodayRides(rides);
            setRideLoading(false);
          };

          const syncStudentListeners = (allRouteStudentIds: string[]) => {
            const newStudentIds = new Set(allRouteStudentIds);
            activeStudentIds.forEach(sid => {
              if (!newStudentIds.has(sid)) {
                activeStudentIds.delete(sid);
                if (studentSubscriptions.has(sid)) {
                  studentSubscriptions.get(sid)!();
                  studentSubscriptions.delete(sid);
                }
              }
            });

            const todayStr = getPakistanTodayString();
            newStudentIds.forEach(sid => {
              if (!activeStudentIds.has(sid)) {
                activeStudentIds.add(sid);
                const q = query(
                  collection(db, COLLECTIONS.AVAILABILITY),
                  where("userId", "==", sid),
                  where("date", "==", todayStr)
                );
                const unsub = onSnapshot(q, (querySnapshot) => {
                  if (!auth.currentUser) return;
                  const data = !querySnapshot.empty ? querySnapshot.docs[0].data() : null;
                  studentAvailabilityMap.set(sid, {
                    isAvailable: data?.isAvailable === true,
                    boarded: data?.boarded === true
                  });
                  updateStudentCounters();
                }, (error: any) => {
                  if (error.code === "permission-denied") return;
                });
                studentSubscriptions.set(sid, unsub);
              }
            });
            updateStudentCounters();
          };

          const syncRidesListeners = () => {
            const currentIds = Array.from(routesMap.keys());
            const todayStr = getPakistanTodayString();

            currentIds.forEach(routeId => {
              if (!ridesSubscriptions.has(routeId)) {
                activeRouteIds.add(routeId);
                const ridesQuery = query(
                  collection(db, COLLECTIONS.RIDES),
                  where("routeId", "==", routeId),
                  where("status", "in", ["scheduled", "active", "completed"])
                );
                const unsubRides = onSnapshot(ridesQuery, (snapshot) => {
                  if (!auth.currentUser) return;

                  Array.from(ridesMap.values()).forEach(r => {
                    if (r.routeId === routeId) {
                      ridesMap.delete(r.rideId);
                    }
                  });

                  snapshot.forEach((d) => {
                    const rData = d.data() as Ride & { date?: string; source?: string; earlyRideRequestId?: string };
                    const rDateKey = rData.date || rData.departureTime?.split('T')[0] || (rData as any).createdAt?.split('T')[0];
                    if (rDateKey && rDateKey !== todayStr) return;

                    if (
                      rData.driverId !== auth.currentUser?.uid &&
                      (rData as any).assignedDriverId !== auth.currentUser?.uid
                    ) {
                      return;
                    }

                    if (rData.status === "completed" && rData.driverSummaryViewed) {
                      return;
                    }

                    ridesMap.set(d.id, { ...rData, rideId: d.id } as Ride & { rideId: string });
                  });
                  updateRidesArray();
                }, (err: any) => {
                  if (err.code === "permission-denied") return;
                  console.error("Ride listener error:", err);
                });
                ridesSubscriptions.set(routeId, unsubRides);
              }
            });

            // Explicitly fetch early rides for the driver
            if (!ridesSubscriptions.has("earlyRides")) {
              const earlyRidesQuery = query(
                collection(db, COLLECTIONS.RIDES),
                where("driverId", "==", auth.currentUser?.uid),
                where("status", "in", ["scheduled", "active", "completed"])
              );
              const unsubEarly = onSnapshot(earlyRidesQuery, (snapshot) => {
                if (!auth.currentUser) return;
                
                snapshot.docChanges().forEach((change) => {
                  const d = change.doc;
                  const rData = d.data() as Ride & { date?: string; source?: string; earlyRideRequestId?: string };
                  if (rData.source !== "earlyRideSharing" && !rData.earlyRideRequestId) return;
                  
                  if (change.type === 'removed') {
                    ridesMap.delete(d.id);
                  } else {
                    const rDateKey = rData.date || rData.departureTime?.split('T')[0] || (rData as any).createdAt?.split('T')[0];
                    if (rDateKey && rDateKey !== todayStr) return;
                    
                    if (rData.status === "completed" && rData.driverSummaryViewed) {
                      ridesMap.delete(d.id);
                      return;
                    }
                    
                    ridesMap.set(d.id, { ...rData, rideId: d.id } as Ride & { rideId: string });
                  }
                });
                updateRidesArray();
              }, (err: any) => {
                if (err.code === "permission-denied") return;
                console.error("Early Ride listener error:", err);
              });
              ridesSubscriptions.set("earlyRides", unsubEarly);
            }

            // Fetch Waiting Early Ride Requests assigned to this driver
            if (!ridesSubscriptions.has("waitingReqs")) {
              const waitingReqQuery = query(
                collection(db, COLLECTIONS.EARLY_RIDE_REQUESTS)
              );
              const unsubWaiting = onSnapshot(waitingReqQuery, (snapshot) => {
                if (!auth.currentUser) return;
                setTotalEarlyRequestsSize(snapshot.docs.length);

                const todayString = getPakistanTodayString();
                const driver = currentUser as User & { assignedRouteIds?: string[], routeId?: string };
                const currentDriverId = driver?.uid;
                const driverRouteIds = driver?.assignedRouteIds || (driver?.routeId ? [driver.routeId] : []);
                const validEarlyRides: any[] = [];

                snapshot.docs.forEach((doc) => {
                  const ride = doc.data();
                  const rideId = doc.id;

                  // A. Date Check (CRITICAL: Adjust ride.date to match your DB schema property name)
                  const rideDate = ride.createdAt?.toDate ? ride.createdAt.toDate() : new Date();
                  const isToday = getPakistanDateString(rideDate) === todayString; 

                  // B. Status Check
                  const isWaitingState = ride.status === 'waiting' || ride.status === 'requested';
                  const isAcceptedByMe = (ride.status !== 'waiting' && ride.status !== 'requested') && ride.acceptedDriverId === currentDriverId;
                  const isNotCancelled = ride.status !== 'cancelled' && ride.status !== 'rejected';

                  // C. Route Check
                  const routeId = ride.routeId || ride.route;
                  const belongsToMyRoute = driverRouteIds && driverRouteIds.includes(routeId);

                  if (isNotCancelled) {
                    if ((isWaitingState && belongsToMyRoute) || isAcceptedByMe) {
                       // If date checking is tricky due to timestamps, log it out, but try to enforce isToday
                       if (isToday) {
                         validEarlyRides.push({ id: rideId, ...ride });
                       }
                    }
                  }
                });

                setWaitingEarlyRequests(validEarlyRides);
              }, (err: any) => {
                console.error("Waiting reqs listener error:", err);
              });
              ridesSubscriptions.set("waitingReqs", unsubWaiting);
            }

            ridesSubscriptions.forEach((unsub, routeId) => {
              if (routeId !== "earlyRides" && routeId !== "waitingReqs" && !routesMap.has(routeId)) {
                unsub();
                ridesSubscriptions.delete(routeId);
                activeRouteIds.delete(routeId);
                Array.from(ridesMap.values()).forEach(r => {
                  if (r.routeId === routeId) ridesMap.delete(r.rideId);
                });
              }
            });

            updateRidesArray();
          };

          const queries = getDriverRouteQueries(currentUser);

          if (queries.length === 0) {
            setMyRoutes([]);
            setTodayAvailableCount(0);
            setTodayBoardedCount(0);
            setRouteLoading(false);
            setRideLoading(false);
            setTodayRides([]);
            return;
          }

          queries.forEach((q, index) => {
            const unsub = onSnapshot(q, (snapshot) => {
              if (!auth.currentUser) return;

              snapshot.docChanges().forEach(change => {
                if (change.type === 'removed') {
                  routesMap.delete(change.doc.id);
                } else {
                  routesMap.set(change.doc.id, { routeId: change.doc.id, ...change.doc.data() } as Route & { routeId: string });
                }
              });

              const routesArray = Array.from(routesMap.values());
              setMyRoutes(routesArray);
              setRouteLoading(false);

              if (routesArray.length === 0) {
                setRideLoading(false);
              }

              const allRouteStudentIds: string[] = [];
              routesArray.forEach(r => {
                if (r.studentIds) allRouteStudentIds.push(...r.studentIds);
              });

              syncStudentListeners(allRouteStudentIds);
              syncRidesListeners();
            }, (error: any) => {
              if (error.code === "permission-denied") return;
              console.error("Route listener error:", error);
              setRouteLoading(false);
            });
            routeSubscriptions.set(`query_${index}`, unsub);
          });

        } catch (error) {
          console.error("Error in fetchRouteAndRides:", error);
          setRouteLoading(false);
          setRideLoading(false);
        }
      };

      fetchRouteAndRides();

      return () => {
        clearRouteRelatedCleanups();
        cleanups.forEach((fn) => fn());
      };
    }, [currentUser?.uid, currentUser?.assignedRouteIds?.join(','), currentUser?.routeId]),
  );

  useEffect(() => {
    const hasActive = todayRides.some(r => r.status === "active");
    if (hasActive) {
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
        ]),
      ).start();

      Animated.loop(
        Animated.timing(spinAnim, {
          toValue: 1,
          duration: 2000,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
      ).start();
    } else {
      pulseAnim.setValue(1);
      spinAnim.setValue(0);
    }
  }, [todayRides]);

  const spin = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "360deg"],
  });

  const getInitials = (name: string) => {
    return (
      name
        ?.split(" ")
        .map((n) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2) || "U"
    );
  };

  const goToActiveRideTab = (rideId: string, routeId: string, ride?: any) => {
    (navigation as any).navigate("ActiveRideTab", {
      screen: "ActiveRide",
      params: { rideId, routeId, ride },
    });
  };

  const handleStartRide = async (rideId: string, routeId: string, ride: any) => {
    try {
      setLoadingAction('start');
      await updateDoc(doc(db, COLLECTIONS.RIDES, rideId), {
        status: "active",
      });
      setTimeout(() => {
        setLoadingAction(null);
        goToActiveRideTab(rideId, routeId, ride);
      }, 600);
    } catch (error) {
      console.error("Error starting ride:", error);
      setLoadingAction(null);
    }
  };

  const handleResumeRide = (rideId: string, routeId: string, ride: any) => {
    setLoadingAction('resume');
    setTimeout(() => {
      setLoadingAction(null);
      goToActiveRideTab(rideId, routeId, ride);
    }, 600);
  };

  const uniqueStudents = new Set<string>();
  myRoutes.forEach(r => {
    r.studentIds?.forEach(id => uniqueStudents.add(id));
  });
  const totalStudents = uniqueStudents.size;
  const currentTimeStr = format(currentTime, "h:mm a");
  const todayDateFormatted = format(new Date(), "EEEE, MMMM d");

  if (routeLoading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={COLORS.primary} />
      </View>
    );
  }

  if (loadingAction) {
    return (
      <View style={{ flex: 1, backgroundColor: '#ffffff', justifyContent: 'center', alignItems: 'center' }}>
        <MaterialCommunityIcons name="bus-clock" size={64} color="#9ca3af" />
        <Text style={{ marginTop: 20, fontSize: 16, color: '#6b7280' }}>
          {loadingAction === 'resume' ? 'Connecting to ride...' : 'Loading a ride...'}
        </Text>
      </View>
    );
  }

  // 1. Count Normal Rides for this driver
  const normalRides = todayRides.filter(r => r.source !== "earlyRideSharing" && !r.earlyRideRequestId);
  const currentDriverId = currentUser?.uid;
  const normalRidesCount = normalRides?.filter(ride => ride.driverId === currentDriverId).length || 0;

  // Build driverRouteIds and earlyRides array to match the requested calculation
  const driverRouteIds = currentUser?.assignedRouteIds || (currentUser?.routeId ? [currentUser.routeId] : []);
  const earlyRides = [
    ...waitingEarlyRequests.map(req => ({
      status: req.status,
      routeId: req.routeId || req.route,
      driverId: req.acceptedDriverId,
    })),
    ...todayRides.filter(r => r.source === "earlyRideSharing" || r.earlyRideRequestId).map(r => ({
      status: r.status,
      routeId: r.routeId,
      driverId: r.driverId,
    }))
  ];

  // 2. Count Early Rides based on strict business logic
  const earlyRidesCount = earlyRides?.filter(ride => {
    // Ignore if cancelled or rejected completely
    if (ride.status === 'cancelled' || ride.status === 'rejected') return false;

    // Rule A: If waiting, count it for ALL drivers assigned to this route
    const isWaiting = (ride.status === 'waiting' || ride.status === 'requested');
    const belongsToMyRoute = driverRouteIds && driverRouteIds.includes(ride.routeId);

    // Rule B: If accepted/active/completed, count it ONLY for the driver who accepted it
    const isAcceptedByMe = (ride.status !== 'waiting' && ride.status !== 'requested') && ride.driverId === currentDriverId;

    return (isWaiting && belongsToMyRoute) || isAcceptedByMe;
  }).length || 0;

  // 3. Final Total
  const finalRidesTodayCount = normalRidesCount + earlyRidesCount;

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <ScrollView showsVerticalScrollIndicator={false}>
        {/* ── Header ── */}
        <View style={styles.header}>
          <View style={styles.headerTopRow}>
            <View>
              <Text style={styles.greetingText}>{getGreeting()}</Text>
              <Text style={styles.driverNameText}>{currentUser?.fullName}</Text>
              <Text style={styles.dateText}>{todayDateFormatted}</Text>
            </View>
            {/* FIX 3: Header Avatar navigates to Profile */}
            <TouchableOpacity
              onPress={() => navigation.navigate("DriverProfile")}
            >
              {currentUser?.profileImageUrl ? (
                <Avatar.Image
                  size={44}
                  source={{ uri: currentUser.profileImageUrl }}
                />
              ) : (
                <Avatar.Text
                  size={44}
                  label={getInitials(currentUser?.fullName || "U")}
                  style={{ backgroundColor: COLORS.accent }}
                />
              )}
            </TouchableOpacity>
          </View>
        </View>

        {/* ── Today Summary Card ── */}
        <View style={styles.summaryCard}>
          <View style={styles.summaryItem}>
            <MaterialCommunityIcons
              name="account-group"
              size={20}
              color={COLORS.primary}
            />
            <Text style={[styles.summaryNumber, { color: COLORS.primary }]}>
              {todayAvailableCount}
            </Text>
            <Text style={styles.summaryLabel}>Available</Text>
          </View>

          <View style={styles.summaryDivider} />

          <View style={styles.summaryItem}>
            <MaterialCommunityIcons
              name="map-marker-path"
              size={20}
              color="#16A34A"
            />
            <Text style={[styles.summaryNumber, { color: "#16A34A" }]}>
              {totalStudents}
            </Text>
            <Text style={styles.summaryLabel}>Total</Text>
          </View>

          <View style={styles.summaryDivider} />

          <View style={styles.summaryItem}>
            <MaterialCommunityIcons
              name="bus"
              size={20}
              color={COLORS.accent}
            />
            <Text style={[styles.summaryNumber, { color: COLORS.accent }]}>
              {finalRidesTodayCount}
            </Text>
            <Text style={styles.summaryLabel}>Rides Today</Text>
          </View>
        </View>

        {/* ── Mini Cards Row (Availability + My Route) ── */}
        <View style={styles.miniCardsRow}>
          {/* LEFT CARD: Availability */}
          <TouchableOpacity
            style={[
              styles.splitCard,
              driverAvailabilityDoc === null
                ? styles.notMarkedCard
                : driverAvailabilityDoc.isAvailable
                  ? styles.availableCard
                  : styles.unavailableCard,
            ]}
            onPress={() => navigation.navigate("DriverAvailability")}
          >
            <View style={styles.splitCardHeader}>
              <MaterialCommunityIcons
                name={
                  driverAvailabilityDoc === null
                    ? "calendar-today"
                    : driverAvailabilityDoc.isAvailable
                      ? "calendar-check"
                      : "close-circle"
                }
                size={16}
                color={
                  driverAvailabilityDoc === null
                    ? "#F59E0B"
                    : driverAvailabilityDoc.isAvailable
                      ? "#16A34A"
                      : "#DC2626"
                }
              />
              <Text
                style={[
                  styles.splitCardTitle,
                  {
                    color:
                      driverAvailabilityDoc === null
                        ? "#92400E"
                        : driverAvailabilityDoc.isAvailable
                          ? "#16A34A"
                          : "#DC2626",
                  },
                ]}
              >
                Availability
              </Text>
            </View>
            <Text
              style={[
                styles.splitCardMiddle,
                {
                  color:
                    driverAvailabilityDoc === null
                      ? "#92400E"
                      : driverAvailabilityDoc.isAvailable
                        ? "#16A34A"
                        : "#DC2626",
                },
              ]}
            >
              {driverAvailabilityDoc === null
                ? "Tap to mark"
                : driverAvailabilityDoc.isAvailable
                  ? "Available"
                  : "Not Available"}
            </Text>
            <Text style={styles.splitCardBottom}>
              {driverAvailabilityDoc === null
                ? "Setup today's status"
                : driverAvailabilityDoc.isAvailable &&
                  driverAvailabilityDoc.vehicleAvailable
                  ? "Vehicle Ready"
                  : driverAvailabilityDoc.isAvailable
                    ? "Vehicle Issue"
                    : "Backup Arranged"}
            </Text>
          </TouchableOpacity>

          {/* RIGHT CARD: My Route */}
          <TouchableOpacity
            style={[styles.splitCard, styles.myRouteCard]}
            onPress={() => (navigation as any).navigate("MyRouteTab")}
          >
            <View style={styles.splitCardHeader}>
              <MaterialCommunityIcons
                name="map-marker-path"
                size={16}
                color={COLORS.primary}
              />
              <Text style={[styles.splitCardTitle, { color: COLORS.primary }]}>
                {myRoutes.length > 1 ? "My Routes" : "My Route"}
              </Text>
            </View>
            <Text style={styles.splitCardRouteName} numberOfLines={1}>
              {myRoutes.length === 0
                ? "No Route Assigned"
                : myRoutes.length === 1
                  ? myRoutes[0].routeName
                  : `${myRoutes.length} Assigned Routes`}
            </Text>
            <Text style={styles.splitCardBottom}>{totalStudents} students</Text>
          </TouchableOpacity>
        </View>

        {/* ── Upcoming Availability Section ── */}
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { fontWeight: 'bold' }]}>This Week</Text>
          <Text style={styles.currentTimeText}>{currentTimeStr}</Text>
        </View>
        <View style={styles.sectionContent}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipsRow}
          >
            {Array.from({ length: 7 }, (_, i) => {
              const date = addDays(new Date(), i);
              const dateStr = format(date, "yyyy-MM-dd");
              const dayName = format(date, "EEE");
              const dayNum = format(date, "d");
              
              const avail = weekAvailability[dateStr];
              const isToday = getPakistanTodayString() === dateStr;
              let statusColor = "#9CA3AF";
              if (avail?.isAvailable === true) statusColor = "#16A34A";
              else if (avail?.isAvailable === false) statusColor = "#DC2626";
              else {
                const tomorrowStr = format(addDays(new Date(), 1), "yyyy-MM-dd");
                if (dateStr === tomorrowStr) statusColor = COLORS.primary;
                else if (isToday) statusColor = "#9CA3AF";
                else statusColor = "black";
              }

              let cardBackgroundColor = '#ffffff';
              if (statusColor === "#16A34A") cardBackgroundColor = 'rgba(22, 163, 74, 0.1)';
              else if (statusColor === "#DC2626") cardBackgroundColor = 'rgba(220, 38, 38, 0.1)';
              else if (statusColor === COLORS.primary) cardBackgroundColor = '#eff6ff';
              else if (statusColor === "#9CA3AF") cardBackgroundColor = '#f3f4f6';
              else if (statusColor === "black") cardBackgroundColor = '#ffffff';
              
              const cardBorderWidth = 1.5;

              return (
                <View
                  key={i}
                  style={[
                    styles.dayChip,
                    {
                      borderColor: statusColor,
                      backgroundColor: cardBackgroundColor,
                      borderWidth: cardBorderWidth,
                    },
                  ]}
                >
                  <Text style={[styles.dayLabel, { color: 'black' }]}>{dayName}</Text>
                  <Text
                    style={[
                      styles.dayNum,
                      { color: 'black' }
                    ]}
                  >
                    {dayNum}
                  </Text>
                </View>
              );
            })}
          </ScrollView>
        </View>

        {/* ── My Routes Section ── */}
        {myRoutes.length > 0 && (
          <>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>
                {myRoutes.length > 1 ? "My Routes" : "My Route"}
              </Text>
            </View>
            <View style={styles.sectionContent}>
              {myRoutes.map((route, index) => (
                <View key={route.routeId} style={[styles.routeCard, { marginBottom: 16 }]}>
                  <View style={styles.routeCardHeader}>
                    <MaterialCommunityIcons name="bus-side" size={20} color={COLORS.primary} />
                    <Text style={styles.routeCardTitle}>{route.routeName || "Route"}</Text>
                  </View>
                  <View style={styles.routeCardDivider} />
                  {renderStopsTimeline(route.stops)}
                </View>
              ))}
            </View>
          </>
        )}

        {/* ── Today's Rides Section ── */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Today's Rides</Text>
        </View>
        <View style={styles.sectionContent}>
          {rideLoading ? (
            <ActivityIndicator
              color={COLORS.primary}
              size="large"
              style={{ marginVertical: 20 }}
            />
          ) : todayRides.length > 0 ? (
            todayRides.map((ride) => {
              if (ride.status === "scheduled") {
                return (
                  <View key={ride.rideId} style={[styles.rideScheduledCard, { marginBottom: 16 }]}>
                    <View
                      style={[styles.rideAccentBar, { backgroundColor: "#2196F3" }]}
                    />
                    <View style={styles.rideTopRow}>
                      <Text style={styles.rideRouteTitle}>{ride.routeName}</Text>
                      <View style={styles.badgeScheduled}>
                        <Text style={styles.badgeTextScheduled}>Scheduled</Text>
                      </View>
                    </View>
                    <View style={styles.rideInfoRow}>
                      <MaterialCommunityIcons
                        name="clock-outline"
                        size={16}
                        color={COLORS.textSecondary}
                      />
                      <Text style={styles.rideInfoText}>
                        {ride.departureTime && ride.returnTime
                          ? `Dep: ${formatRideTime(ride.departureTime)} • Ret: ${formatRideTime(ride.returnTime)}`
                          : ride.departureTime
                            ? `Departure: ${formatRideTime(ride.departureTime)}`
                            : ride.returnTime
                              ? `Return: ${formatRideTime(ride.returnTime)}`
                              : "Time TBD"}
                      </Text>
                      <View style={styles.flexSpacer} />
                      <MaterialCommunityIcons
                        name="account-group"
                        size={16}
                        color={COLORS.textSecondary}
                      />
                      <Text style={styles.rideInfoText}>
                        {routeAvailableCounts[ride.routeId || ""] || 0} Available
                      </Text>
                    </View>
                    
                    {renderStopsTimeline(ride.stops?.length ? ride.stops : myRoutes.find(r => r.routeId === ride.routeId)?.stops)}

                    <TouchableOpacity
                      style={styles.actionBtnPrimary}
                      onPress={() => handleStartRide(ride.rideId, ride.routeId || "", ride)}
                    >
                      <MaterialCommunityIcons
                        name="play-circle"
                        size={20}
                        color="white"
                      />
                      <Text style={styles.actionBtnText}>Start Ride</Text>
                    </TouchableOpacity>
                  </View>
                );
              } else if (ride.status === "active") {
                return (
                  <View key={ride.rideId} style={[styles.rideActiveCard, { marginBottom: 16 }]}>
                    <View
                      style={[styles.rideAccentBar, { backgroundColor: "#16A34A" }]}
                    />
                    <View style={styles.rideTopRow}>
                      <Text style={styles.rideRouteTitle}>{ride.routeName}</Text>
                      <View style={styles.badgeGreen}>
                        <Animated.View
                          style={[styles.liveDot, { opacity: pulseAnim }]}
                        />
                        <Text style={styles.badgeTextGreen}>LIVE</Text>
                      </View>
                    </View>
                    <Text style={styles.rideInProgressText}>
                      Ride in progress since {formatRideTime(ride.departureTime)}
                    </Text>

                    {renderStopsTimeline(ride.stops?.length ? ride.stops : myRoutes.find(r => r.routeId === ride.routeId)?.stops)}

                    <TouchableOpacity
                      style={styles.actionBtnGreen}
                      onPress={() => handleResumeRide(ride.rideId, ride.routeId || "", ride)}
                    >
                      <Animated.View style={{ transform: [{ rotate: spin }] }}>
                        <MaterialCommunityIcons
                          name="navigation"
                          size={16}
                          color="white"
                        />
                      </Animated.View>
                      <Text style={styles.actionBtnText}>Track Now</Text>
                    </TouchableOpacity>
                  </View>
                );
              } else if (ride.status === "completed") {
                return (
                  <View key={ride.rideId} style={[styles.rideScheduledCard, { marginBottom: 16 }]}>
                    <View
                      style={[styles.rideAccentBar, { backgroundColor: "#4CAF50" }]}
                    />
                    <View style={styles.rideTopRow}>
                      <Text style={[styles.rideRouteTitle, { color: "#6B7280" }]}>{ride.routeName}</Text>
                      <View style={[styles.badgeScheduled, { backgroundColor: "rgba(76, 175, 80, 0.1)" }]}>
                        <Text style={[styles.badgeTextScheduled, { color: "#4CAF50" }]}>Completed</Text>
                      </View>
                    </View>
                    <View style={styles.rideInfoRow}>
                      <MaterialCommunityIcons
                        name="check-circle"
                        size={16}
                        color="#4CAF50"
                      />
                      <Text style={[styles.rideInfoText, { color: "#4CAF50", fontWeight: "600" }]}>
                        Ride completed
                      </Text>
                    </View>

                    {renderStopsTimeline(ride.stops?.length ? ride.stops : myRoutes.find(r => r.routeId === ride.routeId)?.stops)}
                    
                    <View style={{ height: 8 }} />
                  </View>
                );
              }
              return null;
            })
          ) : (
            <View style={styles.noRideCentered}>
              <MaterialCommunityIcons
                name="calendar-remove"
                size={40}
                color="#D1D5DB"
              />
              <Text style={styles.noRideText}>No rides scheduled</Text>
            </View>
          )}
        </View>

        <View style={{ height: 40 }} />
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F8F9FA" },
  centered: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#F8F9FA",
  },
  header: {
    backgroundColor: "#1A3C5E",
    paddingTop: 50,
    paddingBottom: 40,
    paddingHorizontal: 20,
  },
  headerTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  greetingText: {
    fontSize: 13,
    color: "white",
    opacity: 0.75,
  },
  driverNameText: {
    fontSize: 22,
    fontWeight: "800",
    color: "white",
  },
  dateText: {
    fontSize: 13,
    color: "white",
    opacity: 0.6,
    marginTop: 2,
  },
  summaryCard: {
    backgroundColor: "white",
    marginHorizontal: 16,
    marginTop: -20,
    borderRadius: 16,
    padding: 16,
    shadowColor: "#1A3C5E",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.1,
    shadowRadius: 16,
    elevation: 5,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  summaryItem: {
    alignItems: "center",
    flex: 1,
  },
  summaryNumber: {
    fontSize: 20,
    fontWeight: "bold",
    marginTop: 4,
  },
  summaryLabel: {
    fontSize: 11,
    color: COLORS.textSecondary,
    marginTop: 2,
  },
  summaryDivider: {
    width: 1,
    height: 36,
    backgroundColor: "#F3F4F6",
  },
  miniCardsRow: {
    flexDirection: "row",
    paddingHorizontal: 16,
    marginTop: 16,
    gap: 12,
  },
  splitCard: {
    flex: 1,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1.5,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  availableCard: { backgroundColor: "#F0FFF4", borderColor: "#16A34A" },
  unavailableCard: { backgroundColor: "#FFF0F0", borderColor: "#DC2626" },
  notMarkedCard: { backgroundColor: "#FFF9E6", borderColor: "#F59E0B" },
  myRouteCard: { backgroundColor: "white", borderColor: "#E5E7EB" },
  splitCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 8,
    gap: 6,
  },
  splitCardTitle: {
    fontSize: 12,
    fontWeight: "600",
  },
  splitCardMiddle: {
    fontSize: 16,
    fontWeight: "bold",
  },
  splitCardRouteName: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.text,
  },
  splitCardBottom: {
    fontSize: 11,
    color: COLORS.textSecondary,
    marginTop: 6,
  },
  sectionHeader: {
    paddingHorizontal: 16,
    marginTop: 20,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.text,
  },
  currentTimeText: {
    fontSize: 13,
    color: COLORS.textSecondary,
  },
  sectionContent: {
    paddingHorizontal: 16,
    marginTop: 12,
  },
  rideScheduledCard: {
    backgroundColor: "white",
    borderRadius: 16,
    padding: 16,
    paddingLeft: 22,
    marginBottom: 16,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
    elevation: 3,
    overflow: "hidden",
    position: "relative",
  },
  rideActiveCard: {
    backgroundColor: "white",
    borderRadius: 16,
    padding: 16,
    paddingLeft: 22,
    marginBottom: 16,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
    elevation: 3,
    overflow: "hidden",
    position: "relative",
  },
  rideCompletedCard: {
    backgroundColor: "white",
    borderRadius: 16,
    padding: 16,
    paddingLeft: 22,
    marginBottom: 16,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
    elevation: 3,
    overflow: "hidden",
    position: "relative",
  },
  rideAccentBar: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: 6,
  },
  rideTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  rideRouteTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.text,
  },
  badgeScheduled: {
    backgroundColor: "rgba(33, 150, 243, 0.1)",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
  },
  badgeTextScheduled: {
    color: "#2196F3",
    fontSize: 11,
    fontWeight: "600",
  },
  badgeGreen: {
    backgroundColor: "#16A34A",
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
    gap: 4,
  },
  badgeTextGreen: {
    color: "white",
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  badgeGrey: {
    backgroundColor: "#F3F4F6",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "#9CA3AF",
  },
  badgeTextGrey: {
    color: "#6B7280",
    fontSize: 11,
    fontWeight: "600",
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: "white",
  },
  rideInfoRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 12,
    gap: 6,
  },
  rideInfoText: {
    fontSize: 13,
    color: COLORS.textSecondary,
  },
  flexSpacer: { width: 12 },
  rideDivider: {
    height: 1,
    backgroundColor: "#F3F4F6",
    marginVertical: 12,
  },
  rideInProgressText: {
    fontSize: 13,
    color: COLORS.textSecondary,
    marginTop: 10,
    marginBottom: 4,
  },
  actionBtnPrimary: {
    backgroundColor: COLORS.primary,
    borderRadius: 10,
    paddingVertical: 13,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
    marginTop: 16,
  },
  actionBtnGreen: {
    backgroundColor: "#16A34A",
    borderRadius: 10,
    paddingVertical: 13,
    justifyContent: "center",
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    marginTop: 16,
  },
  actionBtnText: {
    color: "white",
    fontSize: 15,
    fontWeight: "700",
  },
  noRideCentered: {
    alignItems: "center",
    paddingVertical: 28,
    backgroundColor: "white",
    borderRadius: 16,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  noRideText: {
    fontSize: 14,
    color: "#9CA3AF",
    marginTop: 8,
  },
  earlyBadge: {
    backgroundColor: COLORS.primary,
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  earlyBadgeText: { color: "white", fontSize: 12, fontWeight: "700" },
  earlyRequestsList: { paddingHorizontal: 16, marginTop: 12, gap: 12 },
  earlyRequestCard: {
    backgroundColor: "white",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  earlyRequestTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  earlyRequestRoute: { fontSize: 15, fontWeight: "700", color: COLORS.text },
  earlyRequestWaitingPill: {
    backgroundColor: "#FFF9E6",
    borderWidth: 1,
    borderColor: "#F59E0B",
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 20,
  },
  earlyRequestWaitingText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#92400E",
  },
  earlyRequestUniversity: {
    fontSize: 13,
    color: COLORS.textSecondary,
    marginTop: 2,
  },
  earlyRequestInfoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 10,
  },
  earlyRequestInfoText: {
    fontSize: 13,
    color: COLORS.textSecondary,
    fontWeight: "500",
  },
  earlyRequestActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 14,
  },
  earlyAcceptBtn: {
    flex: 1,
    backgroundColor: "#16A34A",
    borderRadius: 10,
    paddingVertical: 11,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 6,
  },
  earlyAcceptBtnText: { color: "white", fontSize: 14, fontWeight: "700" },
  earlyRejectBtn: {
    flex: 1,
    backgroundColor: "white",
    borderWidth: 1.5,
    borderColor: "#D1D5DB",
    borderRadius: 10,
    paddingVertical: 11,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 6,
  },
  earlyRejectBtnText: {
    color: "#6B7280",
    fontSize: 14,
    fontWeight: "700",
  },
  horizontalTimelineContainer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: 16,
    marginBottom: 12,
  },
  timelineNodeWrapper: {
    flex: 1,
    alignItems: 'center',
  },
  timelineDotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    marginBottom: 6,
  },
  timelineHalfLine: {
    flex: 1,
    height: 2,
  },
  timelineDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    zIndex: 2,
  },
  timelineStopText: {
    fontSize: 12,
    color: '#334155',
    textAlign: 'center',
    fontWeight: '500',
    paddingHorizontal: 2,
  },
  routeCard: {
    backgroundColor: "white",
    borderRadius: 16,
    padding: 16,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 2,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: "#F3F4F6",
  },
  routeCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
  },
  routeCardTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.text,
    marginLeft: 8,
  },
  routeCardDivider: {
    height: 1,
    backgroundColor: "#F3F4F6",
    marginBottom: 0,
  },
  chipsRow: { gap: 10, paddingBottom: 10 },
  dayChip: {
    width: 40,
    height: 56,
    borderRadius: 10,
    backgroundColor: "white",
    alignItems: "center",
    justifyContent: "center",
  },
  dayLabel: {
    fontSize: 10,
    color: COLORS.textSecondary,
    textTransform: "uppercase",
  },
  dayNum: { fontSize: 14, fontWeight: "600", marginTop: 2 },
  loaderOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  loaderCard: {
    backgroundColor: 'white',
    padding: 24,
    borderRadius: 16,
    alignItems: 'center',
    elevation: 5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3.84,
  },
  loaderText: {
    marginTop: 16,
    fontSize: 16,
    color: '#1e3a5f',
    fontWeight: '600',
  },
});

export default DriverHomeScreen;
