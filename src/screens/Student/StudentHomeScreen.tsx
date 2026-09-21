import React, { useState, useEffect, useCallback } from "react";
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Animated,
  Easing,
} from "react-native";
import { Text, Avatar, Card, Button } from "react-native-paper";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useAuth } from "@hooks/useAuth";
import { COLORS } from "@constants/theme";
import { db } from "@config/firebase";
import { COLLECTIONS } from "@config/firebaseCollections";
import {
  collection,
  query,
  where,
  getDocs,
  onSnapshot,
  doc,
  limit,
} from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { useFocusEffect } from "@react-navigation/native";
import { format, addDays } from "date-fns";
import {
  getPakistanTodayString,
  getPakistanTomorrowString,
  getPakistanDateString,
} from "@utils/dateHelpers";
import { StackNavigationProp } from "@react-navigation/stack";
import { StudentHomeStackParamList } from "@navigation/types";
import { StatusBar } from "expo-status-bar";
import { isRideVisibleToStudent } from "@utils/rideVisibility";
import { getRouteStops } from "@utils/routeStops";

import { useStudentReviews } from "@hooks/useStudentReviews";

const StudentHomeScreen: React.FC<{
  navigation: StackNavigationProp<StudentHomeStackParamList, "StudentHome">;
}> = ({ navigation }) => {
  const { currentUser } = useAuth();
  const { hasReviewedRide, isLoadingReviews } = useStudentReviews(currentUser?.uid);

  const formatRideTime = (value: any): string => {
    if (!value) return "";
    try {
      if (typeof value === "string") {
        if (/^\d{1,2}:\d{2}/.test(value)) {
          const [hoursStr, minutesStr] = value.split(':');
          let hours = parseInt(hoursStr, 10);
          const ampm = hours >= 12 ? 'PM' : 'AM';
          hours = hours % 12;
          hours = hours ? hours : 12;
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

  const getRideTimeDisplay = (ride: any) => {
    const dep = ride.departureTime ? formatRideTime(ride.departureTime) : "";
    const ret = ride.returnTime ? formatRideTime(ride.returnTime) : "";
    
    if (dep && ret) return `Dep: ${dep} • Ret: ${ret}`;
    if (dep) return `Dep: ${dep}`;
    if (ret) return `Ret: ${ret}`;
    return "Time TBD";
  };
  const [myRoutes, setMyRoutes] = useState<any[]>([]);
  const [todayRides, setTodayRides] = useState<any[]>([]);
  const [waitingEarlyCount, setWaitingEarlyCount] = useState(0);
  const [acceptedEarlyRidesCount, setAcceptedEarlyRidesCount] = useState(0);
  const [feeStatus, setFeeStatus] = useState<
    "pending" | "submitted" | "verified" | "exempt"
  >("pending");
  const [feePayment, setFeePayment] = useState<any>(null);
  const [isExempt, setIsExempt] = useState(false);
  const [feeDocExempt, setFeeDocExempt] = useState(false);
  const [collDocExempt, setCollDocExempt] = useState(false);

  // Combine exemption states
  useEffect(() => {
    setIsExempt(feeDocExempt || collDocExempt);
  }, [feeDocExempt, collDocExempt]);
  const [availabilityDoc, setAvailabilityDoc] = useState<any>(null);
  const [weekAvailability, setWeekAvailability] = useState<Record<string, any>>(
    {},
  );
  const [isLoading, setIsLoading] = useState(true);
  const [pulseAnim] = useState(new Animated.Value(1));
  const [spinAnim] = useState(new Animated.Value(0));

  const tomorrowStr = getPakistanTomorrowString();

  const [currentTime, setCurrentTime] = useState(new Date());
  useEffect(() => {
    const timerId = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(timerId);
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!currentUser?.uid) return;
      const auth = getAuth();

      // 1. Route Listener
      const routeQuery = query(
        collection(db, COLLECTIONS.ROUTES),
        where("studentIds", "array-contains", currentUser.uid)
      );
      const unsubscribeRoute = onSnapshot(
        routeQuery,
        (snapshot) => {
          if (!auth.currentUser) return;
          if (!snapshot.empty) {
            const routesData = snapshot.docs.map((doc) => ({
              id: doc.id,
              ...doc.data(),
            }));
            setMyRoutes(routesData);
          } else {
            setMyRoutes([]);
          }
        },
        (error: any) => {
          if (error.code === "permission-denied") return;
          console.error("Route listener error:", error);
        },
      );

      // 2. Today's Rides Listener
      let unsubscribeRideFns: (() => void)[] = [];
      if (myRoutes.length > 0) {
        const routeIds = myRoutes.map(r => r.id);
        const chunkArray = (arr: string[], size: number) =>
          Array.from({ length: Math.ceil(arr.length / size) }, (v, i) =>
            arr.slice(i * size, i * size + size)
          );
        
        const routeIdChunks = chunkArray(routeIds, 10);
        let allRidesMap = new Map();
        let allEarlyRidesMap = new Map();

        routeIdChunks.forEach(chunk => {
          const rideQuery = query(
            collection(db, COLLECTIONS.RIDES),
            where("routeId", "in", chunk),
            where("status", "in", ["scheduled", "active", "completed", "cancelled"]),
          );

          const unsub = onSnapshot(
            rideQuery,
            (snapshot) => {
              if (!auth.currentUser) return;
              const todayStr = getPakistanTodayString();

              snapshot.docChanges().forEach((change) => {
                const rData = change.doc.data();
                if (change.type === "removed") {
                  allRidesMap.delete(change.doc.id);
                  allEarlyRidesMap.delete(change.doc.id);
                } else if (
                  rData.date === todayStr &&
                  isRideVisibleToStudent(rData, currentUser.uid)
                ) {
                  if (rData.source === "earlyRideSharing") {
                    allEarlyRidesMap.set(change.doc.id, rData);
                  } else {
                    allRidesMap.set(change.doc.id, { rideId: change.doc.id, ...rData });
                  }
                } else {
                  allRidesMap.delete(change.doc.id);
                  allEarlyRidesMap.delete(change.doc.id);
                }
              });

              let rides = Array.from(allRidesMap.values());
              rides.sort((a, b) => {
                const priority: any = { active: 3, scheduled: 2, completed: 1 };
                const pA = priority[a.status] || 0;
                const pB = priority[b.status] || 0;
                if (pA !== pB) return pB - pA;
                const timeA = a.departureTime || "23:59";
                const timeB = b.departureTime || "23:59";
                return timeA.localeCompare(timeB);
              });
              setTodayRides(rides);
              setAcceptedEarlyRidesCount(allEarlyRidesMap.size);
            },
            (error: any) => {
              if (error.code === "permission-denied") return;
              console.error("Ride listener error:", error);
            }
          );
          unsubscribeRideFns.push(unsub);
        });

        // 2b. Explicitly fetch early rides for the student
        const earlyRideQuery = query(
          collection(db, COLLECTIONS.RIDES),
          where("passengerIds", "array-contains", currentUser.uid),
          where("status", "in", ["scheduled", "active", "completed", "cancelled"])
        );
        const unsubEarly = onSnapshot(
          earlyRideQuery,
          (snapshot) => {
            if (!auth.currentUser) return;
            const todayStr = getPakistanTodayString();

            snapshot.docChanges().forEach((change) => {
              const rData = change.doc.data();
                if (change.type === "removed") {
                  allRidesMap.delete(change.doc.id);
                  allEarlyRidesMap.delete(change.doc.id);
                } else if (
                  rData.date === todayStr &&
                  isRideVisibleToStudent(rData, currentUser.uid)
                ) {
                  if (rData.source === "earlyRideSharing") {
                    allEarlyRidesMap.set(change.doc.id, rData);
                  } else {
                    allRidesMap.set(change.doc.id, { rideId: change.doc.id, ...rData });
                  }
                } else {
                  allRidesMap.delete(change.doc.id);
                  allEarlyRidesMap.delete(change.doc.id);
                }
            });

            let rides = Array.from(allRidesMap.values());
            rides.sort((a, b) => {
              const priority: any = { active: 3, scheduled: 2, completed: 1 };
              const pA = priority[a.status] || 0;
              const pB = priority[b.status] || 0;
              if (pA !== pB) return pB - pA;
              const timeA = a.departureTime || "23:59";
              const timeB = b.departureTime || "23:59";
              return timeA.localeCompare(timeB);
            });
            setTodayRides(rides);
            setAcceptedEarlyRidesCount(allEarlyRidesMap.size);
          },
          (error: any) => {
            if (error.code === "permission-denied") return;
            console.error("Early ride listener error:", error);
          }
        );
        unsubscribeRideFns.push(unsubEarly);
        
        // 2c. Fetch Waiting Early Ride Requests for the student
        const waitingReqQuery = query(
          collection(db, COLLECTIONS.EARLY_RIDE_REQUESTS),
          where("status", "==", "waiting")
        );
        const unsubWaitingReq = onSnapshot(waitingReqQuery, (snapshot) => {
          if (!auth.currentUser) return;
          const todayStr = getPakistanTodayString();
          let count = 0;
          snapshot.forEach((d) => {
            const req = d.data();
            const reqDate = req.createdAt?.toDate ? req.createdAt.toDate() : new Date();
            if (getPakistanDateString(reqDate) !== todayStr) return;
            
            if ((req.studentsJoined || []).some((s: any) => s.studentId === currentUser.uid)) {
              count++;
            }
          });
          setWaitingEarlyCount(count);
        });
        unsubscribeRideFns.push(unsubWaitingReq);
      } else {
        setTodayRides([]);
        setWaitingEarlyCount(0);
        setAcceptedEarlyRidesCount(0);
      }

      // 3. Fee Status Listener
      const currentMonth = getPakistanTodayString().substring(0, 7); // 'yyyy-MM'
      const feeQuery = query(
        collection(db, COLLECTIONS.FEE_PAYMENTS),
        where("studentId", "==", currentUser.uid),
        where("month", "==", currentMonth)
      );

      const unsubscribeFee = onSnapshot(
        feeQuery,
        (snapshot) => {
          if (!auth.currentUser) return;
          if (!snapshot.empty) {
            const docs = snapshot.docs.map(d => d.data());
            const exemptDoc = docs.find(d => d.feeExempt === true || d.paymentStatus === 'exempt');
            const paymentData = exemptDoc || docs[0]; // Prefer exempt doc, else take first
            
            setFeeDocExempt(!!exemptDoc);
            setFeeStatus(exemptDoc ? "exempt" : paymentData.paymentStatus);
            setFeePayment(paymentData);
          } else {
            setFeeDocExempt(false);
            setFeeStatus("pending");
            setFeePayment(null);
          }
        },
        (error: any) => {
          if (error.code === "permission-denied") return;
          console.error("Fee listener error:", error);
        },
      );

      // Exemption Listener
      const exemptionsQuery = query(
        collection(db, COLLECTIONS.EXEMPTIONS),
        where('studentId', '==', currentUser.uid)
      );

      const unsubscribeExemption = onSnapshot(exemptionsQuery, (snapshot) => {
        if (!auth.currentUser) return;
        const docs = snapshot.docs.map(d => d.data());
        const isExemptMatch = docs.some(docData => {
          const isUserMatch = docData.studentId === currentUser.uid || docData.userId === currentUser.uid;
          const isMonthMatch = docData.month === currentMonth || !docData.month;
          return isUserMatch && isMonthMatch;
        });
        setCollDocExempt(isExemptMatch);
      }, (error: { code?: string }) => {
        if (error.code === 'permission-denied') return;
      });

      // 4. Availability Listener for Tomorrow
      const availDocId = `${currentUser.uid}_${tomorrowStr}`;
      const unsubscribeAvail = onSnapshot(
        doc(db, COLLECTIONS.AVAILABILITY, availDocId),
        (snapshot) => {
          if (!auth.currentUser) return;
          setAvailabilityDoc(snapshot.exists() ? snapshot.data() : null);
        },
        (error: any) => {
          if (error.code === "permission-denied") return;
          console.error("Availability listener error:", error);
        },
      );

      // 5. Week Availability Listener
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
      const unsubscribeWeek = onSnapshot(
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

      setIsLoading(false);
      return () => {
        unsubscribeRoute();
        unsubscribeRideFns.forEach(unsub => unsub());
        unsubscribeFee();
        unsubscribeExemption();
        unsubscribeAvail();
        unsubscribeWeek();
      };
    }, [currentUser?.uid, myRoutes.map(r => r.id).join(","), tomorrowStr]),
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

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return "Good Morning";
    if (hour < 18) return "Good Afternoon";
    return "Good Evening";
  };

  const getDayStatusColor = (dateStr: string) => {
    const avail = weekAvailability[dateStr];
    if (avail?.isAvailable === true) return "#16A34A";
    if (avail?.isAvailable === false) return "#DC2626";
    
    const todayStr = getPakistanTodayString();
    const tomorrowStr = format(addDays(new Date(), 1), "yyyy-MM-dd");
    
    if (dateStr === tomorrowStr) return COLORS.primary;
    if (dateStr === todayStr) return "#9CA3AF";

    return "black";
  };

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      {isLoading ? (
        <View style={styles.centered}>
          <ActivityIndicator color={COLORS.primary} />
        </View>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false}>
          {/* ── Header ── */}
          <View style={styles.header}>
            <View style={styles.headerTop}>
              <View>
                <Text style={styles.greeting}>{getGreeting()},</Text>
                <Text style={styles.userName}>
                  {currentUser?.fullName}
                </Text>
                <Text style={{ fontSize: 13, color: "rgba(255, 255, 255, 0.8)", marginTop: 2 }}>
                  {format(new Date(), "EEEE, MMMM d")}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => navigation.navigate("ProfileTab" as any)}
              >
                {currentUser?.profileImageUrl ? (
                  <Avatar.Image
                    size={44}
                    source={{ uri: currentUser.profileImageUrl }}
                  />
                ) : (
                  <Avatar.Text
                    size={44}
                    label={currentUser?.fullName?.[0] || "U"}
                    style={{ backgroundColor: COLORS.accent }}
                  />
                )}
              </TouchableOpacity>
            </View>
          </View>

          {/* ── Summary Card ── */}
          <View style={styles.summaryCard}>
            <View style={styles.summaryItem}>
              <MaterialCommunityIcons
                name="map-marker-path"
                size={20}
                color={COLORS.primary}
              />
              <Text
                style={[
                  styles.summaryNumber,
                  { color: COLORS.primary, fontSize: myRoutes.length > 1 ? 16 : 24, marginTop: myRoutes.length > 1 ? 8 : 0 },
                ]}
                numberOfLines={1}
              >
                {myRoutes.length > 1
                  ? "Multiple"
                  : myRoutes.length}
              </Text>
              <Text style={styles.summaryLabel}>Routes</Text>
            </View>

            <View style={styles.summaryDivider} />

            <View style={styles.summaryItem}>
              <MaterialCommunityIcons
                name="credit-card-outline"
                size={20}
                color={
                  isExempt
                    ? "#6366F1"
                    : feeStatus === "verified"
                    ? "#16A34A"
                    : feeStatus === "submitted"
                    ? "#F59E0B"
                    : "#DC2626"
                }
              />
              <Text
                style={[
                  styles.summaryNumber,
                  {
                    fontSize: 16,
                    marginTop: 8,
                    color:
                      isExempt
                        ? "#6366F1"
                        : feeStatus === "verified"
                        ? "#16A34A"
                        : feeStatus === "submitted"
                        ? "#F59E0B"
                        : "#DC2626",
                  },
                ]}
              >
                {isExempt
                  ? "Exempt"
                  : feeStatus === "verified"
                  ? "Paid"
                  : feeStatus === "submitted"
                  ? "Review"
                  : "Unpaid"}
              </Text>
              <Text style={styles.summaryLabel}>Fee</Text>
            </View>

            <View style={styles.summaryDivider} />

            <View style={styles.summaryItem}>
              <MaterialCommunityIcons
                name="bus"
                size={20}
                color={COLORS.accent}
              />
              <Text style={[styles.summaryNumber, { color: COLORS.accent }]}>
                {todayRides.length + waitingEarlyCount + acceptedEarlyRidesCount}
              </Text>
              <Text style={styles.summaryLabel}>Rides Today</Text>
            </View>
          </View>

          {/* ── Quick Status Cards ── */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.quickCardsScroll}
          >
            {/* Availability Mini Card */}
            {availabilityDoc === null ? (
              <TouchableOpacity
                style={[styles.miniCard, styles.notMarkedCard]}
                onPress={() => navigation.navigate("StudentAvailability")}
              >
                <View style={styles.miniCardHeader}>
                  <MaterialCommunityIcons
                    name="calendar-today"
                    size={16}
                    color="#F59E0B"
                  />
                  <Text style={[styles.miniCardTitle, { color: "#92400E" }]}>
                    Availability
                  </Text>
                </View>
                <Text style={styles.notMarkedText}>Tap to mark</Text>
                <View style={styles.miniDot} />
              </TouchableOpacity>
            ) : availabilityDoc.isAvailable ? (
              <TouchableOpacity
                style={[styles.miniCard, styles.availableCard]}
                onPress={() => navigation.navigate("StudentAvailability")}
              >
                <View style={styles.miniCardHeader}>
                  <MaterialCommunityIcons
                    name="calendar-check"
                    size={16}
                    color="#16A34A"
                  />
                  <Text style={[styles.miniCardTitle, { color: "#16A34A" }]}>
                    Availability
                  </Text>
                </View>
                <View style={styles.miniCardStatusRow}>
                  <MaterialCommunityIcons
                    name="check-circle"
                    size={18}
                    color="#16A34A"
                  />
                  <Text style={[styles.miniCardStatus, { color: "#16A34A" }]}>
                    Available
                  </Text>
                </View>
                <Text style={styles.miniCardSub}>Transport confirmed</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.miniCard, styles.unavailableCard]}
                onPress={() => navigation.navigate("StudentAvailability")}
              >
                <View style={styles.miniCardHeader}>
                  <MaterialCommunityIcons
                    name="close-circle"
                    size={16}
                    color="#DC2626"
                  />
                  <Text style={[styles.miniCardTitle, { color: "#DC2626" }]}>
                    Availability
                  </Text>
                </View>
                <Text
                  style={[
                    styles.miniCardStatus,
                    { color: "#DC2626", marginTop: 6 },
                  ]}
                >
                  Not Available
                </Text>
                <Text style={styles.miniCardSub}>Driver notified</Text>
              </TouchableOpacity>
            )}

            {/* Fee Mini Card */}
            <TouchableOpacity
              style={[
                styles.miniCard,
                isExempt 
                  ? { backgroundColor: '#EEF2FF', borderColor: '#C7D2FE' }
                  : feeStatus === "verified"
                  ? styles.availableCard
                  : feeStatus === "submitted"
                    ? styles.notMarkedCard
                    : styles.unavailableCard,
              ]}
              onPress={() => navigation.navigate("FeePayment" as any)}
            >
              <View style={styles.miniCardHeader}>
                <MaterialCommunityIcons
                  name={
                    isExempt
                      ? "check-decagram"
                      : feeStatus === "verified"
                      ? "credit-card-check"
                      : feeStatus === "submitted"
                        ? "clock-outline"
                        : "credit-card-remove"
                  }
                  size={16}
                  color={
                    isExempt
                      ? "#6366F1"
                      : feeStatus === "verified"
                      ? "#16A34A"
                      : feeStatus === "submitted"
                        ? "#F59E0B"
                        : "#DC2626"
                  }
                />
                <Text
                  style={[
                    styles.miniCardTitle,
                    {
                      color:
                        isExempt
                          ? "#6366F1"
                          : feeStatus === "verified"
                          ? "#16A34A"
                          : feeStatus === "submitted"
                            ? "#92400E"
                            : "#DC2626",
                    },
                  ]}
                >
                  Monthly Fee
                </Text>
              </View>
              <Text
                style={[
                  styles.miniCardStatus,
                  {
                    color:
                      isExempt
                        ? "#6366F1"
                        : feeStatus === "verified"
                        ? "#16A34A"
                        : feeStatus === "submitted"
                          ? "#92400E"
                          : "#DC2626",
                    marginTop: 6,
                  },
                ]}
              >
                {isExempt
                  ? "Exempt"
                  : feeStatus === "verified"
                  ? "Paid ✓"
                  : feeStatus === "submitted"
                    ? "Under Review"
                    : "Fee Due"}
              </Text>
              {!isExempt && (
                <Text style={styles.miniCardSub}>
                  {feeStatus === "verified"
                    ? format(new Date(), "MMMM")
                    : feeStatus === "submitted"
                      ? "Admin verifying"
                      : "Tap to pay"}
                </Text>
              )}
            </TouchableOpacity>
          </ScrollView>

          {/* ── Upcoming Availability Section ── */}
          <View style={styles.sectionPadding}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, marginTop: 10 }}>
              <Text style={[styles.sectionTitle, { fontWeight: 'bold', marginBottom: 0, marginTop: 0 }]}>This Week</Text>
              <Text style={{ color: '#6B7280', fontSize: 14 }}>{format(currentTime, "h:mm a")}</Text>
            </View>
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
                const statusColor = getDayStatusColor(dateStr);
                const isToday = getPakistanTodayString() === dateStr;
                
                let cardBackgroundColor = '#ffffff';
                if (statusColor === "#16A34A") cardBackgroundColor = 'rgba(22, 163, 74, 0.1)';
                else if (statusColor === "#DC2626") cardBackgroundColor = 'rgba(220, 38, 38, 0.1)';
                else if (statusColor === COLORS.primary) cardBackgroundColor = '#eff6ff'; // Light blue for tomorrow pending
                else if (statusColor === "#9CA3AF") cardBackgroundColor = '#f3f4f6'; // Light grey for no response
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
            <View style={styles.sectionPadding}>
              <Text style={[styles.sectionTitle, { fontWeight: 'bold' }]}>
                {myRoutes.length > 1 ? "My Routes" : "My Route"}
              </Text>
              {myRoutes.map((route, index) => {
                const stops = getRouteStops(currentUser, route.id);
                return (
                  <View key={route.id} style={[styles.routeCard, { marginBottom: 16 }]}>
                    <View style={styles.routeCardHeader}>
                      <MaterialCommunityIcons name="bus-side" size={20} color={COLORS.primary} />
                      <Text style={styles.routeCardTitle}>{route.routeName || route.name || "Route"}</Text>
                    </View>
                    <View style={styles.routeStopsContainer}>
                      <View style={styles.routeStopRow}>
                        <View style={styles.stopIconContainer}>
                          <MaterialCommunityIcons name="map-marker" size={16} color="#16A34A" />
                        </View>
                        <View style={styles.stopTextContainer}>
                          <Text style={styles.stopLabel}>Pickup</Text>
                          <Text style={styles.stopValue}>{stops.pickupStop || "Not assigned"}</Text>
                        </View>
                      </View>
                      <View style={styles.stopConnector} />
                      <View style={styles.routeStopRow}>
                        <View style={styles.stopIconContainer}>
                          <MaterialCommunityIcons name="map-marker-check" size={16} color="#DC2626" />
                        </View>
                        <View style={styles.stopTextContainer}>
                          <Text style={styles.stopLabel}>Drop</Text>
                          <Text style={styles.stopValue}>{stops.dropStop || "Not assigned"}</Text>
                        </View>
                      </View>
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          {/* ── Today's Rides Section (Moved to Bottom) ── */}
          <View style={styles.sectionPadding}>
            <Text style={[styles.sectionTitle, { fontWeight: 'bold' }]}>Today's Rides</Text>
            {todayRides.length === 0 ? (
              <View style={styles.noRideCard}>
                <MaterialCommunityIcons
                  name="bus-clock"
                  size={36}
                  color="#D1D5DB"
                />
                <Text style={styles.noRideTitle}>No rides today</Text>
                <Text style={styles.noRideSub}>
                  Your driver hasn't scheduled any rides yet
                </Text>
              </View>
            ) : (
              todayRides.map((ride) => {
                  const stops = getRouteStops(currentUser, ride.routeId);
                  if (ride.status === "scheduled") {
                    return (
                      <View key={ride.rideId} style={[styles.rideStateCard, { marginBottom: 16 }]}>
                        <View
                          style={[
                            styles.rideAccentBar,
                            { backgroundColor: "#2196F3" },
                          ]}
                        />
                        <View style={styles.rideTopRow}>
                          <Text style={styles.rideCardTitle}>
                            {ride.routeName}
                          </Text>
                          <View
                            style={[
                              styles.rideStatusPill,
                              ride.source === "earlyRideSharing" 
                                ? { backgroundColor: "#dcfce7" } 
                                : { backgroundColor: "rgba(33, 150, 243, 0.1)" },
                            ]}
                          >
                            <Text
                              style={[
                                styles.rideStatusText, 
                                ride.source === "earlyRideSharing" 
                                  ? { color: "#166534" } 
                                  : { color: "#2196F3" }
                              ]}
                            >
                              {ride.source === "earlyRideSharing" ? "Accepted" : "Scheduled"}
                            </Text>
                          </View>
                        </View>
                        <View style={styles.rideMiddleRow}>
                          <View style={styles.rideInfoItem}>
                            <MaterialCommunityIcons
                              name="account-tie"
                              size={14}
                              color={COLORS.textSecondary}
                            />
                            <Text style={styles.rideInfoText}>
                              {ride.driverName || "Driver"}
                            </Text>
                          </View>
                          <View style={styles.rideInfoItem}>
                            <MaterialCommunityIcons
                              name="clock-outline"
                              size={14}
                              color={COLORS.textSecondary}
                            />
                            <Text style={styles.rideInfoText}>
                              {getRideTimeDisplay(ride)}
                            </Text>
                          </View>
                        </View>

                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 15, marginBottom: 15 }}>
                          <View style={{ alignItems: 'center', flex: 1 }}>
                            <MaterialCommunityIcons name="map-marker" size={20} color="#16A34A" />
                            <Text style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase', marginTop: 4 }}>Pickup</Text>
                            <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#1F2937', marginTop: 2, textAlign: 'center' }} numberOfLines={1}>
                              {stops.pickupStop || "Not assigned"}
                            </Text>
                          </View>
                          <View style={{ flex: 1, height: 2, backgroundColor: '#CBD5E1', marginHorizontal: 10, marginTop: -15 }} />
                          <View style={{ alignItems: 'center', flex: 1 }}>
                            <MaterialCommunityIcons name="map-marker-check" size={20} color="#DC2626" />
                            <Text style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase', marginTop: 4 }}>Drop</Text>
                            <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#1F2937', marginTop: 2, textAlign: 'center' }} numberOfLines={1}>
                              {stops.dropStop || "Not assigned"}
                            </Text>
                          </View>
                        </View>

                        <TouchableOpacity
                          style={[
                            styles.rideActionBtn,
                            { backgroundColor: COLORS.primary },
                          ]}
                          onPress={() =>
                            navigation.navigate("TrackRide", {
                              rideId: ride.rideId,
                            })
                          }
                        >
                          <MaterialCommunityIcons
                            name="map-marker-path"
                            size={16}
                            color="white"
                          />
                          <Text style={styles.rideActionBtnText}>Track Ride</Text>
                        </TouchableOpacity>
                      </View>
                    );
                  } else if (ride.status === "active") {
                    return (
                      <View key={ride.rideId} style={[styles.rideStateCard, { marginBottom: 16 }]}>
                        <View
                          style={[
                            styles.rideAccentBar,
                            { backgroundColor: "#16A34A" },
                          ]}
                        />
                        <View style={styles.rideTopRow}>
                          <Text style={styles.rideCardTitle}>
                            {ride.routeName}
                          </Text>
                          <View
                            style={[
                              styles.rideStatusPill,
                              {
                                backgroundColor: "#16A34A",
                                flexDirection: "row",
                                gap: 6,
                              },
                            ]}
                          >
                            <Animated.View
                              style={[styles.liveDot, { opacity: pulseAnim }]}
                            />
                            <Text
                              style={[
                                styles.rideStatusText,
                                { color: "white", letterSpacing: 0.5 },
                              ]}
                            >
                              LIVE
                            </Text>
                          </View>
                        </View>
                        <View style={styles.rideMiddleRow}>
                          <View style={styles.rideInfoItem}>
                            <MaterialCommunityIcons
                              name="account-tie"
                              size={14}
                              color={COLORS.textSecondary}
                            />
                            <Text style={styles.rideInfoText}>
                              {ride.driverName || "Driver"}
                            </Text>
                          </View>
                          <View style={styles.rideInfoItem}>
                            <MaterialCommunityIcons
                              name="clock-outline"
                              size={14}
                              color={COLORS.textSecondary}
                            />
                            <Text style={styles.rideInfoText}>
                              {getRideTimeDisplay(ride)}
                            </Text>
                          </View>
                        </View>

                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 15, marginBottom: 15 }}>
                          <View style={{ alignItems: 'center', flex: 1 }}>
                            <MaterialCommunityIcons name="map-marker" size={20} color="#16A34A" />
                            <Text style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase', marginTop: 4 }}>Pickup</Text>
                            <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#1F2937', marginTop: 2, textAlign: 'center' }} numberOfLines={1}>
                              {stops.pickupStop || "Not assigned"}
                            </Text>
                          </View>
                          <View style={{ flex: 1, height: 2, backgroundColor: '#CBD5E1', marginHorizontal: 10, marginTop: -15 }} />
                          <View style={{ alignItems: 'center', flex: 1 }}>
                            <MaterialCommunityIcons name="map-marker-check" size={20} color="#DC2626" />
                            <Text style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase', marginTop: 4 }}>Drop</Text>
                            <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#1F2937', marginTop: 2, textAlign: 'center' }} numberOfLines={1}>
                              {stops.dropStop || "Not assigned"}
                            </Text>
                          </View>
                        </View>

                        <TouchableOpacity
                          style={[
                            styles.rideActionBtn,
                            { backgroundColor: "#16A34A" },
                          ]}
                          onPress={() =>
                            navigation.navigate("TrackRide", {
                              rideId: ride.rideId,
                            })
                          }
                        >
                          <Animated.View style={{ transform: [{ rotate: spin }] }}>
                            <MaterialCommunityIcons
                              name="navigation"
                              size={16}
                              color="white"
                            />
                          </Animated.View>
                          <Text style={styles.rideActionBtnText}>Track Now</Text>
                        </TouchableOpacity>
                      </View>
                    );
                  } else if (ride.status === "completed") {
                    return (
                      <View key={ride.rideId} style={[styles.rideStateCard, { marginBottom: 16 }]}>
                        <View
                          style={[
                            styles.rideAccentBar,
                            { backgroundColor: "#4CAF50" },
                          ]}
                        />
                        <View style={styles.rideTopRow}>
                          <Text style={[styles.rideCardTitle, { color: "#6B7280" }]}>
                            {ride.routeName}
                          </Text>
                          <View
                            style={[
                              styles.rideStatusPill,
                              {
                                backgroundColor: "rgba(76, 175, 80, 0.1)",
                              },
                            ]}
                          >
                            <Text
                              style={[styles.rideStatusText, { color: "#4CAF50" }]}
                            >
                              Completed
                            </Text>
                          </View>
                        </View>
                        <View style={styles.rideMiddleRow}>
                          <View style={styles.rideInfoItem}>
                            <MaterialCommunityIcons
                              name="account-tie"
                              size={14}
                              color={COLORS.textSecondary}
                            />
                            <Text style={styles.rideInfoText}>
                              {ride.driverName || "Driver"}
                            </Text>
                          </View>
                          <View style={styles.rideInfoItem}>
                            <MaterialCommunityIcons
                              name="check-circle"
                              size={14}
                              color="#16A34A"
                            />
                            <Text
                              style={[
                                styles.rideInfoText,
                                { color: "#16A34A", fontWeight: "600" },
                              ]}
                            >
                              Completed
                            </Text>
                          </View>
                        </View>

                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 15, marginBottom: 15 }}>
                          <View style={{ alignItems: 'center', flex: 1 }}>
                            <MaterialCommunityIcons name="map-marker" size={20} color="#16A34A" />
                            <Text style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase', marginTop: 4 }}>Pickup</Text>
                            <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#1F2937', marginTop: 2, textAlign: 'center' }} numberOfLines={1}>
                              {stops.pickupStop || "Not assigned"}
                            </Text>
                          </View>
                          <View style={{ flex: 1, height: 2, backgroundColor: '#CBD5E1', marginHorizontal: 10, marginTop: -15 }} />
                          <View style={{ alignItems: 'center', flex: 1 }}>
                            <MaterialCommunityIcons name="map-marker-check" size={20} color="#DC2626" />
                            <Text style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase', marginTop: 4 }}>Drop</Text>
                            <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#1F2937', marginTop: 2, textAlign: 'center' }} numberOfLines={1}>
                              {stops.dropStop || "Not assigned"}
                            </Text>
                          </View>
                        </View>

                        {!hasReviewedRide(ride.rideId) && !isLoadingReviews ? (
                          <TouchableOpacity
                            style={[
                              styles.rideActionBtn,
                              { backgroundColor: COLORS.primary, marginTop: 16 },
                            ]}
                            onPress={() => {
                              const effectiveDriverId = ride.driverId || (ride as any).assignedDriverId;
                              navigation.navigate("Review", {
                                rideId: ride.rideId,
                                driverId: effectiveDriverId,
                                driverName: ride.driverName || "Driver",
                              });
                            }}
                          >
                            <MaterialCommunityIcons
                              name="star-outline"
                              size={16}
                              color="white"
                            />
                            <Text style={styles.rideActionBtnText}>
                              Leave a Review
                            </Text>
                          </TouchableOpacity>
                        ) : hasReviewedRide(ride.rideId) ? (
                          <TouchableOpacity
                            style={[
                              styles.rideActionBtn,
                              { backgroundColor: "#9CA3AF", marginTop: 16 },
                            ]}
                            disabled={true}
                          >
                            <MaterialCommunityIcons
                              name="bus-stop"
                              size={16}
                              color="white"
                            />
                            <Text style={styles.rideActionBtnText}>
                              Arrived at Destination
                            </Text>
                          </TouchableOpacity>
                        ) : (
                          <View style={{ marginTop: 16, alignItems: "center" }}>
                            <ActivityIndicator size="small" color={COLORS.primary} />
                          </View>
                        )}
                      </View>
                    );
                  }
                  return null;
                })
            )}
          </View>

          <View style={{ height: 40 }} />
        </ScrollView>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F8F9FA" },
  centered: { flex: 1, justifyContent: "center", alignItems: "center" },
  header: {
    backgroundColor: "#1A3C5E",
    paddingTop: 50,
    paddingBottom: 40,
    paddingHorizontal: 20,
  },
  headerTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  greeting: { fontSize: 13, color: "white", opacity: 0.8 },
  userName: { fontSize: 20, fontWeight: "700", color: "white", marginTop: 2 },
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
  summaryItem: { flex: 1, alignItems: "center" },
  summaryNumber: { fontSize: 24, fontWeight: "700", marginBottom: 2 },
  summaryLabel: { fontSize: 12, color: "#6B7280", fontWeight: "500" },
  summaryDivider: { width: 1, height: 32, backgroundColor: "#E5E7EB" },
  quickCardsScroll: { paddingHorizontal: 16, paddingVertical: 12, gap: 10 },
  miniCard: {
    width: 150,
    borderRadius: 12,
    padding: 14,
    justifyContent: "center",
    borderWidth: 1.5,
  },
  whiteMiniCard: { backgroundColor: "white", borderColor: "#E5E7EB" },
  notMarkedCard: { backgroundColor: "#FFF9E6", borderColor: "#F59E0B" },
  availableCard: { backgroundColor: "#F0FFF4", borderColor: "#16A34A" },
  unavailableCard: { backgroundColor: "#FFF0F0", borderColor: "#DC2626" },
  miniCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 6,
  },
  miniCardTitle: { fontSize: 12, fontWeight: "600", marginLeft: 6 },
  miniCardStatusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 6,
  },
  miniCardStatus: { fontSize: 13, fontWeight: "600" },
  notMarkedText: { fontSize: 13, color: "#92400E", marginTop: 6 },
  miniDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#F59E0B",
    marginTop: 4,
  },
  miniCardSub: { fontSize: 11, color: COLORS.textSecondary, marginTop: 2 },
  routeText: {
    fontSize: 13,
    fontWeight: "500",
    color: COLORS.text,
    marginTop: 6,
  },
  sectionPadding: { paddingHorizontal: 16, paddingTop: 8 },
  routeCard: {
    backgroundColor: "white",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#F0F0F0",
    overflow: "hidden",
    elevation: 2,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
  },
  routeCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F8FAFC",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#F0F0F0",
  },
  routeCardTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.primary,
    marginLeft: 8,
  },
  routeStopsContainer: {
    padding: 16,
  },
  routeStopRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  stopIconContainer: {
    width: 24,
    alignItems: "center",
  },
  stopConnector: {
    width: 2,
    height: 16,
    backgroundColor: "#E5E7EB",
    marginLeft: 11,
    marginVertical: 4,
  },
  stopTextContainer: {
    marginLeft: 12,
    flex: 1,
  },
  stopLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.textSecondary,
    textTransform: "uppercase",
  },
  stopValue: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.text,
    marginTop: 2,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.text,
    marginBottom: 10,
    marginTop: 10,
  },
  rideCard: { backgroundColor: "white", borderRadius: 12, overflow: "hidden" },
  todayCardWrapper: {
    marginBottom: 24,
  },
  rideStateCard: {
    backgroundColor: "white",
    borderRadius: 16,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#F0F0F0",
    elevation: 2,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    padding: 16,
    position: "relative",
  },
  rideAccentBar: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: 4,
    borderRadius: 4,
  },
  rideTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  rideCardTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.text,
  },
  rideStatusPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  rideStatusText: {
    fontSize: 11,
    fontWeight: "700",
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: "white",
  },
  rideMiddleRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 8,
    gap: 16,
  },
  rideInfoItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  rideInfoText: {
    fontSize: 13,
    color: COLORS.textSecondary,
  },
  rideActionBtn: {
    marginTop: 14,
    borderRadius: 10,
    paddingVertical: 12,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
  },
  rideActionBtnText: {
    fontSize: 14,
    fontWeight: "700",
    color: "white",
  },
  noRideCard: {
    backgroundColor: "#F9FAFB",
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderStyle: "dashed",
    alignItems: "center",
  },
  raiseHandBtn: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.primary,
    borderRadius: 12,
    paddingVertical: 14,
    marginTop: 12,
  },
  raiseHandBtnText: { fontSize: 14, fontWeight: "700", color: "white" },
  earlyWaitingCard: {
    backgroundColor: "#FFF9E6",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#F59E0B",
  },
  earlyWaitingHeader: { flexDirection: "row", alignItems: "center" },
  earlyWaitingBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.primary,
    justifyContent: "center",
    alignItems: "center",
  },
  earlyWaitingInfo: { flex: 1, marginLeft: 12 },
  earlyWaitingTitle: { fontSize: 14, fontWeight: "700", color: COLORS.text },
  earlyWaitingRoute: {
    fontSize: 12,
    color: COLORS.textSecondary,
    marginTop: 2,
  },
  earlyWaitingRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 12,
  },
  earlyWaitingCount: { fontSize: 13, fontWeight: "600", color: "#92400E" },
  earlyWaitingBtn: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.primary,
    borderRadius: 10,
    paddingVertical: 11,
    marginTop: 12,
  },
  earlyWaitingBtnText: { fontSize: 13, fontWeight: "700", color: "white" },
  noRideTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: "#9CA3AF",
    marginTop: 8,
  },
  noRideSub: {
    fontSize: 12,
    color: "#D1D5DB",
    marginTop: 4,
    textAlign: "center",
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
});

export default StudentHomeScreen;
