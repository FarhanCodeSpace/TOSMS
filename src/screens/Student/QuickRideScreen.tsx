import React, { useState, useEffect, useCallback } from "react";
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
} from "react-native";
import { Text } from "react-native-paper";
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
  limit,
  updateDoc,
} from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { useFocusEffect } from "@react-navigation/native";
import { getPakistanTodayString, getPakistanDateString } from "@utils/dateHelpers";
import { StackNavigationProp } from "@react-navigation/stack";
import { StudentHomeStackParamList } from "@navigation/types";
import { EarlyRideRequest, Ride } from "../../types";
import { raiseHand } from "@services/earlyRideService";
import { isRideVisibleToStudent } from "@utils/rideVisibility";

import { useStudentReviews } from "@hooks/useStudentReviews";

type QuickRideScreenProps = {
  navigation: StackNavigationProp<StudentHomeStackParamList, "QuickRide">;
};

const alertedRejects = new Set<string>();

const QuickRideScreen: React.FC<QuickRideScreenProps> = ({ navigation }) => {
  const { currentUser, updateUser } = useAuth();
  const { hasReviewedRide, isLoadingReviews } = useStudentReviews(currentUser?.uid);
  const [myRoutes, setMyRoutes] = useState<any[]>([]);
  const [todayRide, setTodayRide] = useState<any>(null);
  const [activeEarlyRequest, setActiveEarlyRequest] = useState<
    (EarlyRideRequest & { id: string }) | null
  >(null);
  const [earlyRide, setEarlyRide] = useState<
    (Ride & { rideId: string }) | null
  >(null);
  const [raisingHand, setRaisingHand] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const spinValue = React.useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.loop(
      Animated.timing(spinValue, {
        toValue: 1,
        duration: 2000,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    ).start();
  }, [spinValue]);

  const spin = spinValue.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "360deg"],
  });

  useFocusEffect(
    useCallback(() => {
      if (!currentUser?.uid) return;
      const auth = getAuth();

      // 1. Route Listener
      const routeQuery = query(
        collection(db, COLLECTIONS.ROUTES),
        where("studentIds", "array-contains", currentUser.uid)
      );
      const unsubRoute = onSnapshot(
        routeQuery,
        (snapshot) => {
          if (!auth.currentUser) return;
          if (!snapshot.empty) {
            setMyRoutes(snapshot.docs.map(d => ({ id: d.id, ...d.data() })));
          } else {
            setMyRoutes([]);
          }
        },
        (error: any) => {
          if (error.code === "permission-denied") return;
          console.error("QuickRide route listener error:", error);
        },
      );

      // 2. Today's Ride Listener (to know if a scheduled ride is active)
      let unsubscribeRideFns: (() => void)[] = [];
      if (myRoutes.length > 0) {
        const routeIds = myRoutes.map(r => r.id);
        const chunkArray = (arr: string[], size: number) =>
          Array.from({ length: Math.ceil(arr.length / size) }, (v, i) =>
            arr.slice(i * size, i * size + size)
          );
        
        const routeIdChunks = chunkArray(routeIds, 10);
        let allActiveRidesMap = new Map();

        routeIdChunks.forEach(chunk => {
          const rideQuery = query(
            collection(db, COLLECTIONS.RIDES),
            where("routeId", "in", chunk),
            where("status", "in", ["scheduled", "active", "completed"]),
          );
          const unsub = onSnapshot(
            rideQuery,
            (snapshot) => {
              if (!auth.currentUser) return;
              const todayStr = getPakistanTodayString();
              
              snapshot.docChanges().forEach((change) => {
                const rData = change.doc.data();
                if (change.type === "removed") {
                  allActiveRidesMap.delete(change.doc.id);
                } else if (
                  rData.date === todayStr &&
                  isRideVisibleToStudent(rData, currentUser.uid) &&
                  rData.source !== "earlyRideSharing"
                ) {
                  allActiveRidesMap.set(change.doc.id, { rideId: change.doc.id, ...rData });
                } else {
                  allActiveRidesMap.delete(change.doc.id);
                }
              });

              const activeRide = Array.from(allActiveRidesMap.values()).find(
                (r) => r.status === "scheduled" || r.status === "active"
              );
              setTodayRide(activeRide || null);
            },
            (error: any) => {
              if (error.code === "permission-denied") return;
              console.error("QuickRide ride listener error:", error);
            }
          );
          unsubscribeRideFns.push(unsub);
        });
      } else {
        setTodayRide(null);
      }

      // 3. Early Ride Request Listener
      const earlyQuery = query(
        collection(db, COLLECTIONS.EARLY_RIDE_REQUESTS),
        where("status", "in", ["waiting", "accepted", "rejected"]),
      );
      const unsubEarly = onSnapshot(
        earlyQuery,
        (snapshot) => {
          if (!auth.currentUser) return;
          const todayStr = getPakistanTodayString();
          const mine = snapshot.docs
            .map(
              (d) =>
                ({ id: d.id, ...d.data() }) as EarlyRideRequest & {
                  id: string;
                },
            )
            .filter((r) => {
              const reqDate = r.createdAt?.toDate ? r.createdAt.toDate() : new Date();
              return getPakistanDateString(reqDate) === todayStr;
            })
            .find((r) =>
              (r.studentsJoined || []).some(
                (s) => s.studentId === currentUser?.uid,
              ),
            );
          if (mine?.status === "rejected") {
            if (!alertedRejects.has(mine.id)) {
              alertedRejects.add(mine.id);
              Alert.alert(
                "Request Rejected",
                "The driver has rejected your early ride request.",
                [{ 
                   text: "OK", 
                   onPress: () => {
                     setActiveEarlyRequest(null);
                   } 
                }]
              );
            }
            setActiveEarlyRequest(null);
          } else {
            setActiveEarlyRequest(mine || null);
          }
        },
        (error: any) => {
          if (error.code === "permission-denied") return;
          console.error("QuickRide early listener error:", error);
        },
      );

      setIsLoading(false);
      return () => {
        unsubRoute();
        unsubscribeRideFns.forEach(unsub => unsub());
        unsubEarly();
      };
    }, [currentUser?.uid, myRoutes.map(r => r.id).join(",")]),
  );

  // Follow the ride created once a driver accepts this student's early request.
  useEffect(() => {
    if (
      !activeEarlyRequest?.rideId ||
      activeEarlyRequest.status !== "accepted"
    ) {
      setEarlyRide(null);
      return;
    }
    const auth = getAuth();
    const rideUnsub = onSnapshot(
      doc(db, COLLECTIONS.RIDES, activeEarlyRequest.rideId),
      (snap) => {
        if (!auth.currentUser) return;
        if (!snap.exists()) {
          setEarlyRide(null);
          return;
        }

        const rideData = snap.data();
        const isLinkedToRequest =
          rideData?.earlyRideRequestId === activeEarlyRequest.id;

        if (!isLinkedToRequest) {
          setEarlyRide(null);
          return;
        }

        setEarlyRide({
          rideId: snap.id,
          ...rideData,
        } as Ride & { rideId: string });
      },
      (error: any) => {
        if (error.code === "permission-denied") return;
        console.error("QuickRide early ride listener error:", error);
      },
    );
    return () => rideUnsub();
  }, [activeEarlyRequest?.rideId, activeEarlyRequest?.status]);

  const hasActiveScheduledRide =
    !!todayRide &&
    (todayRide.status === "scheduled" || todayRide.status === "active");

  const hasReviewed = earlyRide && hasReviewedRide(earlyRide.rideId);

  const isCompletedAndReviewed = earlyRide && earlyRide.status === "completed" && hasReviewed;

  const canRaiseHand =
    myRoutes.length > 0 && !hasActiveScheduledRide && (!activeEarlyRequest || isCompletedAndReviewed);

  const handleRaiseHand = async () => {
    if (!currentUser || myRoutes.length === 0 || raisingHand) return;
    
    let gender = currentUser.gender;
    if (!gender) {
      const picked = await new Promise<"male" | "female" | null>(
        (resolve) => {
          Alert.alert(
            "Select Gender",
            "Please select your gender so the driver can plan seating. This will be saved to your profile.",
            [
              { text: "Cancel", style: "cancel", onPress: () => resolve(null) },
              { text: "Male", onPress: () => resolve("male") },
              { text: "Female", onPress: () => resolve("female") },
            ],
          );
        },
      );
      if (!picked) return;
      gender = picked;
      try {
        await updateDoc(doc(db, COLLECTIONS.USERS, currentUser.uid), {
          gender,
        });
        updateUser({ gender });
      } catch (error) {
        console.error("Error saving gender:", error);
      }
    }

    const performRaiseHand = async (selectedRouteId: string) => {
      setRaisingHand(true);
      try {
        const result = await raiseHand({
          studentId: currentUser.uid,
          name: currentUser.fullName || "Student",
          gender: gender as "male" | "female",
          routeId: selectedRouteId,
        });
        if (result.status === "expired") {
          Alert.alert(
            "No Driver Available",
            "No driver is available on this route right now, please try again later.",
          );
        } else {
          navigation.navigate("EarlyRideWaiting", {
            requestId: result.requestId,
          });
        }
      } catch (error) {
        console.error("Raise hand error:", error);
        Alert.alert("Error", "Something went wrong. Please try again.");
      } finally {
        setRaisingHand(false);
      }
    };

    if (myRoutes.length === 1) {
      performRaiseHand(myRoutes[0].id);
    } else {
      Alert.alert(
        "Select Route for Early Ride",
        "Which route do you need an early ride for?",
        [
          { text: "Cancel", style: "cancel" },
          ...myRoutes.map(r => ({
            text: r.routeName.split(" —")[0] || r.routeName,
            onPress: () => performRaiseHand(r.id)
          }))
        ]
      );
    }
  };

  const students = activeEarlyRequest?.studentsJoined || [];

  const renderBody = () => {
    if (isLoading) {
      return (
        <View style={styles.centered}>
          <ActivityIndicator color={COLORS.primary} />
        </View>
      );
    }

    if (!isCompletedAndReviewed && activeEarlyRequest) {
      if (activeEarlyRequest.status === "waiting") {
        return (
          <View style={styles.waitingCard}>
            <View style={styles.waitingHeader}>
              <View style={styles.waitingBadge}>
                <MaterialCommunityIcons name="hand-wave" size={22} color="white" />
              </View>
              <View style={styles.waitingInfo}>
                <Text style={styles.waitingTitle}>Early ride requested</Text>
                <Text style={styles.waitingRoute}>
                  {activeEarlyRequest.route}
                </Text>
              </View>
            </View>
            <View style={styles.waitingRow}>
              <Text style={styles.waitingCount}>
                Students: {students.length}
              </Text>
              <Text style={styles.waitingCount}>
                👦 {activeEarlyRequest.boysCount || 0} 👧{" "}
                {activeEarlyRequest.girlsCount || 0}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.waitingBtn}
              onPress={() =>
                navigation.navigate("EarlyRideWaiting", {
                  requestId: activeEarlyRequest.id,
                })
              }
            >
              <MaterialCommunityIcons name="clock-outline" size={16} color="white" />
              <Text style={styles.waitingBtnText}>
                Waiting for driver — View
              </Text>
            </TouchableOpacity>
          </View>
        );
      }

      // If status is accepted/active, wait for the earlyRide document to fetch
      if (!earlyRide) {
        return (
          <View style={styles.centered}>
            <ActivityIndicator color={COLORS.primary} />
          </View>
        );
      }

      const isJustCompleted = earlyRide.status === "completed";

      const ride = activeEarlyRequest;
      const maleStudents = ride.boysCount ?? ride.studentsJoined?.filter((s: any) => s.gender?.toLowerCase() === 'male').length ?? 0;
      const femaleStudents = ride.girlsCount ?? ride.studentsJoined?.filter((s: any) => s.gender?.toLowerCase() === 'female').length ?? 0;
      const totalStudents = ride.studentsJoined?.length ?? (maleStudents + femaleStudents);
      
      return (
        <View style={styles.rideCard}>
          <View style={[styles.rideAccentBar, styles.accentGreen]} />
          <View style={styles.rideTopRow}>
            <Text style={styles.rideTitle}>{earlyRide.routeName}</Text>
            {earlyRide.status === 'active' ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#E8F9EE', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 20 }}>
                <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: '#16A34A' }} />
                <Text style={{ fontSize: 11, fontWeight: '700', color: '#15803D' }}>LIVE</Text>
              </View>
            ) : earlyRide.status === 'completed' ? (
              <View style={{ backgroundColor: '#dcfce7', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 20 }}>
                <Text style={{ fontSize: 11, fontWeight: '700', color: '#166534' }}>Completed</Text>
              </View>
            ) : (
              <View style={{ backgroundColor: '#dcfce7', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12, overflow: 'hidden' }}>
                <Text style={{ color: '#166534', fontSize: 11, fontWeight: '700' }}>Accepted</Text>
              </View>
            )}
          </View>
          <View style={styles.rideInfoRow}>
            <MaterialCommunityIcons
              name="account"
              size={16}
              color={COLORS.textSecondary}
            />
            <Text style={styles.rideInfoText}>{earlyRide.driverName}</Text>
          </View>
          <View style={styles.rideInfoRow}>
            <MaterialCommunityIcons name="bus" size={16} color={COLORS.textSecondary} />
            <Text style={styles.rideInfoText}>
              Vehicle: {earlyRide.vehicleType || 'Coaster'} - {earlyRide.vehiclePlate || 'TBD'}
            </Text>
          </View>
          <View style={styles.rideInfoRow}>
            <MaterialCommunityIcons name="account-group" size={16} color={COLORS.textSecondary} />
            <Text style={styles.rideInfoText}>
              {totalStudents} students (👦 {maleStudents} 👧 {femaleStudents})
            </Text>
          </View>
          
          {isJustCompleted && !hasReviewed && !isLoadingReviews ? (
            <TouchableOpacity
              style={[styles.rideBtn, { backgroundColor: COLORS.primary }]}
              onPress={() =>
                navigation.navigate("Review", { 
                  rideId: earlyRide.rideId, 
                  driverId: earlyRide.driverId,
                  driverName: earlyRide.driverName
                })
              }
            >
              <MaterialCommunityIcons name="star-outline" size={16} color="white" />
              <Text style={styles.rideBtnText}>Leave a Review</Text>
            </TouchableOpacity>
          ) : isJustCompleted && hasReviewed ? (
            <View style={[styles.rideBtn, { backgroundColor: "#9CA3AF" }]}>
              <MaterialCommunityIcons name="check-circle" size={16} color="white" />
              <Text style={styles.rideBtnText}>Arrived at Destination</Text>
            </View>
          ) : !isJustCompleted ? (
            <TouchableOpacity
              style={[styles.rideBtn, { backgroundColor: "#16A34A" }]}
              onPress={() => {
                (navigation as any).navigate("ActiveTab");
              }}
            >
              <Animated.View style={{ transform: [{ rotate: spin }] }}>
                <MaterialCommunityIcons name="navigation-variant" size={18} color="white" />
              </Animated.View>
              <Text style={styles.rideBtnText}>Track Ride</Text>
            </TouchableOpacity>
          ) : (
            <View style={[styles.rideBtn, { backgroundColor: "#F3F4F6" }]}>
              <ActivityIndicator size="small" color={COLORS.primary} />
            </View>
          )}
        </View>
      );
    }

    if (myRoutes.length === 0) {
      return (
        <View style={styles.noRideCard}>
          <MaterialCommunityIcons name="map-marker-off" size={40} color="#D1D5DB" />
          <Text style={styles.noRideTitle}>No route assigned</Text>
          <Text style={styles.noRideSub}>
            A route must be assigned to request a quick ride.
          </Text>
        </View>
      );
    }

    if (hasActiveScheduledRide) {
      return (
        <View style={styles.noRideCard}>
          <MaterialCommunityIcons name="bus-school" size={40} color="#16A34A" />
          <Text style={styles.noRideTitle}>Scheduled ride today</Text>
          <Text style={styles.noRideSub}>
            Quick ride is only needed when no scheduled ride is available.
          </Text>
        </View>
      );
    }

    return (
      <View style={styles.noRideCard}>
        <MaterialCommunityIcons name="hand-wave" size={40} color={COLORS.primary} />
        <Text style={styles.noRideTitle}>Need an early ride?</Text>
        <Text style={styles.noRideSub}>
          Ask your driver for an early ride before the scheduled departure.
        </Text>
        <TouchableOpacity
          style={styles.raiseBtn}
          onPress={handleRaiseHand}
          disabled={raisingHand}
        >
          {raisingHand ? (
            <ActivityIndicator size="small" color="white" />
          ) : (
            <>
              <MaterialCommunityIcons name="hand-wave" size={20} color="white" />
              <Text style={styles.raiseBtnText}>Raise Hand for Early Ride</Text>
            </>
          )}
        </TouchableOpacity>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <MaterialCommunityIcons name="lightning-bolt" size={22} color="white" />
        <View style={styles.headerText}>
          <Text style={styles.headerTitle}>Quick Ride</Text>
          <Text style={styles.headerSub}>Early ride sharing</Text>
        </View>
      </View>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.introCard}>
          <MaterialCommunityIcons
            name="rocket-launch"
            size={26}
            color={COLORS.primary}
          />
          <View style={styles.introTextWrap}>
            <Text style={styles.introTitle}>Get picked up earlier</Text>
            <Text style={styles.introSub}>
              Join an early ride sharing request on your route when the usual
              ride isn't available yet.
            </Text>
          </View>
        </View>
        {renderBody()}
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
    paddingVertical: 60,
  },
  header: {
    backgroundColor: "#1A3C5E",
    paddingHorizontal: 20,
    paddingTop: 50,
    paddingBottom: 20,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  headerText: { flex: 1 },
  headerTitle: { fontSize: 22, fontWeight: "800", color: "white" },
  headerSub: { fontSize: 13, color: "white", opacity: 0.7, marginTop: 2 },
  content: { padding: 16 },
  introCard: {
    backgroundColor: "white",
    borderRadius: 16,
    padding: 16,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#F0F0F0",
    marginBottom: 14,
  },
  introTextWrap: { flex: 1, marginLeft: 12 },
  introTitle: { fontSize: 15, fontWeight: "700", color: COLORS.text },
  introSub: {
    fontSize: 12,
    color: COLORS.textSecondary,
    marginTop: 3,
    lineHeight: 17,
  },
  waitingCard: {
    backgroundColor: "#FFF9E6",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#F59E0B",
  },
  waitingHeader: { flexDirection: "row", alignItems: "center" },
  waitingBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.primary,
    justifyContent: "center",
    alignItems: "center",
  },
  waitingInfo: { flex: 1, marginLeft: 12 },
  waitingTitle: { fontSize: 14, fontWeight: "700", color: COLORS.text },
  waitingRoute: { fontSize: 12, color: COLORS.textSecondary, marginTop: 2 },
  waitingRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 12,
  },
  waitingCount: { fontSize: 13, fontWeight: "600", color: "#92400E" },
  waitingBtn: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.primary,
    borderRadius: 10,
    paddingVertical: 11,
    marginTop: 12,
  },
  waitingBtnText: { fontSize: 13, fontWeight: "700", color: "white" },
  rideCard: {
    backgroundColor: "white",
    borderRadius: 16,
    padding: 16,
    paddingLeft: 22,
    borderWidth: 1,
    borderColor: "#F0F0F0",
    position: "relative",
    overflow: "hidden",
  },
  rideAccentBar: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: 6,
  },
  accentGreen: { backgroundColor: "#16A34A" },
  rideTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  rideTitle: { fontSize: 16, fontWeight: "700", color: COLORS.text },
  rideInfoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 10,
  },
  rideInfoText: { fontSize: 13, color: COLORS.textSecondary },
  rideBtn: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
    borderRadius: 10,
    paddingVertical: 12,
    marginTop: 14,
  },
  rideBtnText: { fontSize: 14, fontWeight: "700", color: "white" },
  noRideCard: {
    backgroundColor: "#F9FAFB",
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderStyle: "dashed",
    alignItems: "center",
  },
  noRideTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.text,
    marginTop: 10,
  },
  noRideSub: {
    fontSize: 12,
    color: COLORS.textSecondary,
    marginTop: 4,
    textAlign: "center",
    lineHeight: 17,
  },
  raiseBtn: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.primary,
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 20,
    marginTop: 14,
    alignSelf: "stretch",
  },
  raiseBtnText: { fontSize: 14, fontWeight: "700", color: "white" },
});

export default QuickRideScreen;