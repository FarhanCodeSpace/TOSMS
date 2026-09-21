import React, { useState, useCallback, useEffect } from "react";
import { View, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert } from "react-native";
import { Text } from "react-native-paper";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { StatusBar } from "expo-status-bar";
import { useAuth } from "@hooks/useAuth";
import { COLORS } from "@constants/theme";
import { db } from "@config/firebase";
import { COLLECTIONS } from "@config/firebaseCollections";
import { collection, query, where, onSnapshot, doc, updateDoc } from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { useFocusEffect } from "@react-navigation/native";
import { getDriverRouteQueries } from "@utils/driverRoutes";
import { EarlyRideRequest, Ride } from "../../types";
import { acceptEarlyRide, rejectEarlyRide } from "@services/earlyRideService";
import { format } from "date-fns";
import { getPakistanTodayString, getPakistanDateString } from "@utils/dateHelpers";

const formatRideTime = (value: any): string => {
  if (!value) return "";
  try {
    if (typeof value.toDate === "function") return format(value.toDate(), "h:mm a");
    if (value instanceof Date) return format(value, "h:mm a");
    const date = new Date(value);
    return isNaN(date.getTime()) ? "" : format(date, "h:mm a");
  } catch {
    return "";
  }
};

const DriverQuickRideScreen: React.FC<any> = ({ navigation }) => {
  const { currentUser } = useAuth();
  const [earlyRequests, setEarlyRequests] = useState<
    (EarlyRideRequest & { id: string })[]
  >([]);
  const [driverRoutes, setDriverRoutes] = useState<
    { routeId: string; routeName: string }[]
  >([]);
  const [acceptedRequest, setAcceptedRequest] = useState<
    (EarlyRideRequest & { id: string }) | null
  >(null);
  const [acceptedRide, setAcceptedRide] = useState<
    (Ride & { rideId: string }) | null
  >(null);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [startingRide, setStartingRide] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingAcceptedRide, setLoadingAcceptedRide] = useState(false);

  useFocusEffect(
    useCallback(() => {
      if (!currentUser?.uid) return;
      const auth = getAuth();

      // 1. This driver's assigned routes (by id and name).
      const routeQueries = getDriverRouteQueries(currentUser);
      
      if (routeQueries.length === 0) {
        setDriverRoutes([]);
      }
      
      const unsubRoutes = routeQueries.map((routeQuery) =>
        onSnapshot(
          routeQuery,
          (snap) => {
            if (!auth.currentUser) return;
            setDriverRoutes(
              snap.docs.map((d) => ({
                routeId: d.id,
                routeName: d.data().routeName || "",
              })),
            );
          },
          (error: any) => {
            if (error.code === "permission-denied") return;
            console.error("QuickRide routes listener error:", error);
          },
        ),
      );

      // 2. All waiting early ride requests. Filtering happens client-side so
      //    every driver of the route sees the request even if the request was
      //    created before the driver was added to assignedDriverIds.
      const earlyQuery = query(
        collection(db, COLLECTIONS.EARLY_RIDE_REQUESTS),
        where("status", "==", "waiting"),
      );
      const unsubEarly = onSnapshot(
        earlyQuery,
        (snap) => {
          if (!auth.currentUser) return;
          const todayStr = getPakistanTodayString();
          const all = snap.docs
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
            .filter((r) => !(r.rejectedBy || []).includes(currentUser?.uid || ""));
          setEarlyRequests(all);
          setLoading(false);
        },
        (error: any) => {
          if (error.code === "permission-denied") return;
          console.error("QuickRide early ride requests listener error:", error);
          setLoading(false);
        },
      );

      // 3. This driver's accepted early ride (if any) → Start Ride flow.
      // We deliberately avoid orderBy() here (it needs an extra composite
      // index that is still building), so sorting is done client-side. Without
      // determinism, snap.docs[0] could flip between multiple accepted
      // requests (some with completed rides), making the card appear then
      // instantly disappear.
      const acceptedQuery = query(
        collection(db, COLLECTIONS.EARLY_RIDE_REQUESTS),
        where("acceptedDriverId", "==", currentUser.uid),
        where("status", "in", ["accepted", "withdrawn", "cancelled"]),
      );
      const unsubAccepted = onSnapshot(
        acceptedQuery,
        (snap) => {
          if (!auth.currentUser) return;
          
          let alertTriggered = false;
          snap.docChanges().forEach((change) => {
            const data = change.doc.data();
            if (data.status === 'withdrawn' || data.status === 'cancelled') {
              alertTriggered = true;
            }
          });

          if (alertTriggered) {
            Alert.alert(
              "Request Withdrawn",
              "The student has withdrawn this early ride request.",
              [
                {
                  text: "OK",
                  onPress: () => {
                    setAcceptedRequest(null);
                    setAcceptedRide(null);
                    if (navigation.canGoBack()) {
                      navigation.goBack();
                    }
                  }
                }
              ]
            );
            return;
          }

          if (!snap.empty) {
            const todayStr = getPakistanTodayString();
            const validDocs = snap.docs.filter((d) => {
               const r = d.data();
               const reqDate = r.createdAt?.toDate ? r.createdAt.toDate() : new Date();
               return getPakistanDateString(reqDate) === todayStr && r.status === 'accepted';
            });

            if (validDocs.length > 0) {
              const sorted = validDocs
                .slice()
                .sort((a, b) => {
                  const aAt = a.data().updatedAt?.toMillis?.() || 0;
                  const bAt = b.data().updatedAt?.toMillis?.() || 0;
                  return bAt - aAt;
                });
              setAcceptedRequest({
                id: sorted[0].id,
                ...sorted[0].data(),
              } as EarlyRideRequest & { id: string });
            }
          }
          // Intentionally no else-branch that nulls acceptedRequest:
          // Firestore emits transient empty snapshots right after an accept
          // (and on listener re-subscribe), which made the accepted card
          // flash on screen and vanish. The request stays "accepted", so we
          // keep the last known value until a new one actually arrives.
        },
        (error: any) => {
          if (error.code === "permission-denied") return;
          console.error("QuickRide accepted request listener error:", error);
        },
      );

      return () => {
        unsubRoutes.forEach((u) => u());
        unsubEarly();
        unsubAccepted();
      };
    }, [currentUser?.uid, currentUser?.assignedRouteIds?.join(','), currentUser?.routeId]),
  );

  // Follow the ride created once this driver accepts an early request so the
  // Start Ride button shows up here immediately and stays live.
  useEffect(() => {
    if (!acceptedRequest?.rideId || acceptedRequest.status !== "accepted") {
      setAcceptedRide(null);
      setLoadingAcceptedRide(false);
      return;
    }
    
    setLoadingAcceptedRide(true);
    const auth = getAuth();
    const rideUnsub = onSnapshot(
      doc(db, COLLECTIONS.RIDES, acceptedRequest.rideId),
      (snap) => {
        if (!auth.currentUser) return;
        setLoadingAcceptedRide(false);
        
        if (!snap.exists()) {
          setAcceptedRide(null);
          return;
        }

        const rideData = snap.data();
        const isLinkedToRequest =
          rideData?.earlyRideRequestId === acceptedRequest.id;
        const isDriverOwned = rideData?.driverId === currentUser?.uid;

        if (!isLinkedToRequest || !isDriverOwned) {
          setAcceptedRide(null);
          return;
        }

        setAcceptedRide({
          rideId: snap.id,
          ...rideData,
        } as Ride & { rideId: string });
      },
      (error: any) => {
        if (error.code === "permission-denied") return;
        console.error("QuickRide accepted ride listener error:", error);
      },
    );
    return () => rideUnsub();
  }, [acceptedRequest?.rideId, acceptedRequest?.status]);

  const myRouteNames = driverRoutes.map((r) => r.routeName);
  const myRouteIds = driverRoutes.map((r) => r.routeId);

  const visibleRequests = earlyRequests.filter((r) => {
    if ((r.assignedDriverIds || []).includes(currentUser?.uid || "")) return true;
    return (
      myRouteNames.includes(r.route) || myRouteIds.includes(r.routeId || "")
    );
  });

  const handleAccept = async (request: EarlyRideRequest & { id: string }) => {
    if (!currentUser || acceptingId) return;
    setAcceptingId(request.id);
    try {
      await acceptEarlyRide(request.id, currentUser.uid, {
        name: currentUser.vehicleType || "Van",
        plateNumber: currentUser.vehiclePlate || "",
      });
    } catch (error: any) {
      if (error?.message === "ALREADY_ACCEPTED") {
        Alert.alert(
          "Request Taken",
          "This request was already accepted by another driver.",
        );
      } else {
        console.error("Accept early ride error:", error);
        Alert.alert("Error", "Something went wrong, please try again.");
      }
    } finally {
      setAcceptingId(null);
    }
  };

  const handleReject = (requestId: string) => {
    if (!currentUser || rejectingId) return;
    setRejectingId(requestId);
    
    // Delay slightly so the user can see the loader before the item is removed by Firestore listener
    setTimeout(() => {
      rejectEarlyRide(requestId, currentUser.uid).catch((error) => {
        console.error("Reject early ride error:", error);
      });
      
      setRejectingId(null);
      Alert.alert("Rejected", "You have rejected the ride request.", [
        { text: "OK" }
      ]);
    }, 500);
  };

  const isSummaryViewed = acceptedRide && (acceptedRide.status === "completed" || (acceptedRide as any).driverSummaryViewed);
  const acceptedRideId = isSummaryViewed ? "" : (acceptedRide?.rideId || acceptedRequest?.rideId || "");
  const acceptedRouteId =
    acceptedRide?.routeId || acceptedRequest?.routeId || "";
  const acceptedRideLifecycleStatus =
    acceptedRide?.status === "active"
      ? "active"
      : acceptedRide?.status === "completed"
        ? "completed"
        : "accepted";
  const acceptedRideStatusLabel =
    acceptedRideLifecycleStatus === "active"
      ? "Active"
      : acceptedRideLifecycleStatus === "completed"
        ? "Completed"
        : "Accepted";

  const handleStartAcceptedRide = async () => {
    if (!acceptedRideId || startingRide) return;
    setStartingRide(true);
    try {
      await updateDoc(doc(db, COLLECTIONS.RIDES, acceptedRideId), {
        status: "active",
      });
      (navigation as any).navigate("ActiveRideTab", {
        screen: "ActiveRide",
        params: { rideId: acceptedRideId, routeId: acceptedRouteId },
      });
    } catch (error) {
      console.error("Error starting ride:", error);
      Alert.alert("Error", "Something went wrong, please try again.");
    } finally {
      setStartingRide(false);
    }
  };

  const handleOpenActiveRide = () => {
    if (!acceptedRideId) return;
    (navigation as any).navigate("ActiveRideTab", {
      screen: "ActiveRide",
      params: { rideId: acceptedRideId, routeId: acceptedRouteId },
    });
  };

  const handleOpenRideSummary = () => {
    if (!acceptedRideId) return;
    (navigation as any).navigate("ActiveRideTab", {
      screen: "RideSummary",
      params: { rideId: acceptedRideId },
    });
  };

  // The accepted card renders from either the rides doc (live) or the early
  // ride request itself (which carries the rideId once a driver accepts), so
  // the live badge can follow the actual ride lifecycle in real time.
  const acceptedCardActive = acceptedRideLifecycleStatus === "active";
  const acceptedCardCompleted = acceptedRideLifecycleStatus === "completed";

  const totalAcceptedStudents = acceptedRide?.passengerIds?.length ?? acceptedRequest?.studentsJoined?.length ?? 0;
  const acceptedBoys = acceptedRequest?.boysCount ?? acceptedRequest?.studentsJoined?.filter((s: any) => s.gender?.toLowerCase() === 'male').length ?? 0;
  const acceptedGirls = acceptedRequest?.girlsCount ?? acceptedRequest?.studentsJoined?.filter((s: any) => s.gender?.toLowerCase() === 'female').length ?? 0;

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <MaterialCommunityIcons name="lightning-bolt" size={22} color="white" />
        <View style={styles.headerText}>
          <Text style={styles.headerTitle}>Quick Ride</Text>
          <Text style={styles.headerSub}>Early ride sharing for students</Text>
        </View>
      </View>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.introCard}>
          <MaterialCommunityIcons
            name="hand-wave"
            size={26}
            color={COLORS.primary}
          />
          <View style={styles.introTextWrap}>
            <Text style={styles.introTitle}>Early ride requests</Text>
            <Text style={styles.introSub}>
              Students on your route are asking for an early ride. Accept one to
              start an early ride sharing pickup.
            </Text>
          </View>
        </View>

        {acceptedRideId && !loadingAcceptedRide ? (
          <View style={styles.acceptedCard}>
            <View style={[styles.acceptedAccent, { backgroundColor: "#16A34A" }]} />
            <View style={styles.acceptedTopRow}>
              <Text style={styles.acceptedTitle}>
                {acceptedRide?.routeName || acceptedRequest?.route || "Early Ride"}
              </Text>
              {acceptedCardActive ? (
                <View style={styles.badgeLive}>
                  <View style={styles.liveDot} />
                  <Text style={styles.badgeLiveText}>LIVE</Text>
                </View>
              ) : acceptedCardCompleted ? (
                <View style={styles.badgeCompleted}>
                  <Text style={styles.badgeCompletedText}>Completed</Text>
                </View>
              ) : (
                <View style={[styles.badgeScheduled, { backgroundColor: "#dcfce7", borderWidth: 0 }]}>
                  <Text style={[styles.badgeScheduledText, { color: "#166534" }]}>{acceptedRideStatusLabel}</Text>
                </View>
              )}
            </View>
            <View style={styles.acceptedRow}>
              <MaterialCommunityIcons name="account" size={16} color={COLORS.textSecondary} />
              <Text style={styles.acceptedRowText}>
                {acceptedRide?.driverName || "You"}
              </Text>
            </View>
            {acceptedRide?.departureTime ? (
              <View style={styles.acceptedRow}>
                <MaterialCommunityIcons name="clock-outline" size={16} color={COLORS.textSecondary} />
                <Text style={styles.acceptedRowText}>
                  Departure {formatRideTime(acceptedRide.departureTime)}
                </Text>
              </View>
            ) : null}
            <View style={styles.acceptedRow}>
              <MaterialCommunityIcons name="account-group" size={16} color={COLORS.textSecondary} />
              <Text style={styles.acceptedRowText}>
                {totalAcceptedStudents} students (👦 {acceptedBoys} 👧 {acceptedGirls})
              </Text>
            </View>
            {acceptedCardActive ? (
              <TouchableOpacity
                style={[styles.acceptedBtn, { backgroundColor: "#16A34A" }]}
                onPress={handleOpenActiveRide}
              >
                <MaterialCommunityIcons name="play-circle" size={20} color="white" />
                <Text style={styles.acceptedBtnText}>Open Active Ride</Text>
              </TouchableOpacity>
            ) : acceptedCardCompleted ? (
              <TouchableOpacity
                style={[styles.acceptedBtn, { backgroundColor: "#6B7280" }]}
                onPress={handleOpenRideSummary}
              >
                <MaterialCommunityIcons name="check-circle" size={20} color="white" />
                <Text style={styles.acceptedBtnText}>View Ride Summary</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.acceptedBtn, { backgroundColor: COLORS.primary }]}
                onPress={handleStartAcceptedRide}
                disabled={startingRide}
              >
                {startingRide ? (
                  <ActivityIndicator size="small" color="white" />
                ) : (
                  <>
                    <MaterialCommunityIcons name="play-circle" size={20} color="white" />
                    <Text style={styles.acceptedBtnText}>Start Ride</Text>
                  </>
                )}
              </TouchableOpacity>
            )}
          </View>
        ) : null}

        {loading ? (
          <View style={styles.centered}>
            <ActivityIndicator size="large" color={COLORS.primary} />
          </View>
        ) : visibleRequests.length === 0 && (!acceptedRideId || loadingAcceptedRide) ? (
          <View style={styles.emptyCard}>
            <MaterialCommunityIcons name="hand-wave-outline" size={40} color="#D1D5DB" />
            <Text style={styles.emptyTitle}>No early ride requests</Text>
            <Text style={styles.emptySub}>
              When a student on your route raises a hand for an early ride, it
              will appear here.
            </Text>
          </View>
        ) : (
          <View style={styles.list}>
            {visibleRequests.map((request) => (
              <View key={request.id} style={styles.requestCard}>
                <View style={styles.requestTopRow}>
                  <Text style={styles.requestRoute}>{request.route}</Text>
                  <View style={styles.waitingPill}>
                    <Text style={styles.waitingPillText}>Waiting</Text>
                  </View>
                </View>
                {request.university ? (
                  <Text style={styles.requestUniversity}>{request.university}</Text>
                ) : null}
                <View style={styles.requestInfoRow}>
                  <MaterialCommunityIcons
                    name="account-group"
                    size={16}
                    color={COLORS.primary}
                  />
                  <Text style={styles.requestInfoText}>
                    Students: {request.studentsJoined?.length || 0} (👦{" "}
                    {request.boysCount || 0} 👧 {request.girlsCount || 0})
                  </Text>
                </View>
                <View style={styles.requestInfoRow}>
                  <MaterialCommunityIcons
                    name="bus"
                    size={16}
                    color={COLORS.textSecondary}
                  />
                  <Text style={styles.requestInfoText}>
                    Vehicle: {currentUser?.vehicleType || "—"}
                    {currentUser?.vehiclePlate ? ` · ${currentUser.vehiclePlate}` : ""}
                  </Text>
                </View>
                <View style={styles.actions}>
                  <TouchableOpacity
                    style={styles.acceptBtn}
                    onPress={() => handleAccept(request)}
                    disabled={acceptingId === request.id}
                  >
                    {acceptingId === request.id ? (
                      <ActivityIndicator size="small" color="white" />
                    ) : (
                      <>
                        <MaterialCommunityIcons name="check-circle" size={16} color="white" />
                        <Text style={styles.acceptBtnText}>Accept</Text>
                      </>
                    )}
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.rejectBtn}
                    onPress={() => handleReject(request.id)}
                    disabled={rejectingId === request.id}
                  >
                    {rejectingId === request.id ? (
                      <ActivityIndicator size="small" color="white" />
                    ) : (
                      <>
                        <MaterialCommunityIcons name="close-circle" size={16} color="white" />
                        <Text style={styles.rejectBtnText}>Reject</Text>
                      </>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </View>
        )}

        <View style={{ height: 40 }} />
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F8F9FA" },
  centered: {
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
  headerBadge: {
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: "#F59E0B",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  headerBadgeText: { color: "#92400E", fontSize: 12, fontWeight: "700" },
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
  emptyCard: {
    backgroundColor: "#F9FAFB",
    borderRadius: 16,
    padding: 24,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderStyle: "dashed",
    alignItems: "center",
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.text,
    marginTop: 10,
  },
  emptySub: {
    fontSize: 12,
    color: COLORS.textSecondary,
    marginTop: 4,
    textAlign: "center",
    lineHeight: 17,
  },
  list: { gap: 12 },
  requestCard: {
    backgroundColor: "white",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  requestTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  requestRoute: { fontSize: 15, fontWeight: "700", color: COLORS.text },
  waitingPill: {
    backgroundColor: "#FFF9E6",
    borderWidth: 1,
    borderColor: "#F59E0B",
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 20,
  },
  waitingPillText: { fontSize: 11, fontWeight: "600", color: "#92400E" },
  requestUniversity: {
    fontSize: 13,
    color: COLORS.textSecondary,
    marginTop: 2,
  },
  requestInfoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 10,
  },
  requestInfoText: {
    fontSize: 13,
    color: COLORS.textSecondary,
    fontWeight: "500",
  },
  actions: { flexDirection: "row", gap: 10, marginTop: 14 },
  acceptBtn: {
    flex: 1,
    backgroundColor: "#16A34A",
    borderRadius: 10,
    paddingVertical: 11,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 6,
  },
  acceptBtnText: { color: "white", fontSize: 14, fontWeight: "700" },
  rejectBtn: {
    flex: 1,
    backgroundColor: "#DC2626",
    borderRadius: 10,
    paddingVertical: 11,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 6,
  },
  rejectBtnText: { color: "white", fontSize: 14, fontWeight: "700" },
  acceptedCard: {
    backgroundColor: "white",
    borderRadius: 16,
    padding: 16,
    paddingLeft: 22,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    position: "relative",
    overflow: "hidden",
    marginBottom: 14,
  },
  acceptedAccent: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: 6,
  },
  acceptedTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  acceptedTitle: { fontSize: 16, fontWeight: "700", color: COLORS.text },
  badgeScheduled: {
    backgroundColor: "#FFF9E6",
    borderWidth: 1,
    borderColor: "#F59E0B",
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 20,
  },
  badgeScheduledText: { fontSize: 11, fontWeight: "600", color: "#92400E" },
  badgeCompleted: {
    backgroundColor: "#E5E7EB",
    borderWidth: 1,
    borderColor: "#9CA3AF",
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 20,
  },
  badgeCompletedText: { fontSize: 11, fontWeight: "700", color: "#4B5563" },
  badgeLive: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "#E8F9EE",
    borderWidth: 1,
    borderColor: "#16A34A",
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 20,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: "#16A34A",
  },
  badgeLiveText: { fontSize: 11, fontWeight: "700", color: "#15803D" },
  acceptedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 8,
  },
  acceptedRowText: {
    fontSize: 13,
    color: COLORS.textSecondary,
    fontWeight: "500",
  },
  acceptedBtn: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
    borderRadius: 10,
    paddingVertical: 12,
    marginTop: 14,
  },
  acceptedBtnText: { fontSize: 14, fontWeight: "700", color: "white" },
});

export default DriverQuickRideScreen;