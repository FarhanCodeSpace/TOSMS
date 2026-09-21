import React, { useState, useCallback } from "react";
import {
  View,
  StyleSheet,
  ActivityIndicator,
  TouchableOpacity,
  Alert,
  ScrollView,
} from "react-native";
import { Text, Button, Avatar } from "react-native-paper";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useFocusEffect } from "@react-navigation/native";
import { StackScreenProps } from "@react-navigation/stack";
import { StatusBar } from "expo-status-bar";
import { db } from "@config/firebase";
import { COLLECTIONS } from "@config/firebaseCollections";
import { doc, onSnapshot } from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { useAuth } from "@hooks/useAuth";
import { COLORS } from "@constants/theme";
import { withdrawFromEarlyRide } from "@services/earlyRideService";
import { EarlyRideRequest } from "../../types";
import { StudentHomeStackParamList } from "@navigation/types";

type EarlyRideWaitingScreenProps = StackScreenProps<
  StudentHomeStackParamList,
  "EarlyRideWaiting"
>;

const EarlyRideWaitingScreen: React.FC<EarlyRideWaitingScreenProps> = ({
  route,
  navigation,
}) => {
  const { requestId } = route.params;
  const { currentUser } = useAuth();
  const [request, setRequest] = useState<
    (EarlyRideRequest & { id: string }) | null
  >(null);
  const [loading, setLoading] = useState(true);
  const [withdrawing, setWithdrawing] = useState(false);

  useFocusEffect(
    useCallback(() => {
      const auth = getAuth();
      const unsub = onSnapshot(
        doc(db, COLLECTIONS.EARLY_RIDE_REQUESTS, requestId),
        (snap) => {
          if (!auth.currentUser) return;
          if (!snap.exists()) {
            setRequest(null);
            setLoading(false);
            return;
          }
          const data = {
            id: snap.id,
            ...snap.data(),
          } as EarlyRideRequest & { id: string };

          if (data.status === "rejected") {
            Alert.alert("Request Rejected", "The driver has rejected your early ride request.", [
              { text: "OK", onPress: () => {
                setRequest(null);
                if (navigation.canGoBack()) {
                  navigation.goBack();
                }
              } },
            ]);
          } else if (data.status === "cancelled") {
            Alert.alert("Cancelled", "The driver or admin has cancelled this ride.", [
              { text: "OK", onPress: () => {
                setRequest(null);
                if (navigation.canGoBack()) {
                  navigation.goBack();
                }
              } },
            ]);
          }

          setRequest(data);
          setLoading(false);
        },
        (error: any) => {
          if (error.code === "permission-denied") return;
          console.error("Early ride request listener error:", error);
        },
      );
      return unsub;
    }, [requestId, navigation]),
  );

  const handleWithdraw = async () => {
    if (!currentUser || withdrawing) return;
    setWithdrawing(true);
    try {
      const removed = await withdrawFromEarlyRide(
        requestId,
        currentUser.uid,
        currentUser.gender || "male",
      );
      if (removed) {
        Alert.alert(
          "Withdrawn",
          "You have successfully withdrawn your request.",
          [{ text: "OK", onPress: () => navigation.goBack() }]
        );
      }
    } catch (error) {
      console.error("Withdraw error:", error);
      Alert.alert("Error", "Failed to withdraw. Please try again.");
    } finally {
      setWithdrawing(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={COLORS.primary} />
      </View>
    );
  }

  // Expired: no driver was available in time.
  if (request?.status === "expired") {
    return (
      <View style={styles.centered}>
        <StatusBar style="dark" />
        <MaterialCommunityIcons
          name="account-clock-outline"
          size={72}
          color="#D1D5DB"
        />
        <Text style={styles.stateTitle}>No driver available right now</Text>
        <Text style={styles.stateSubtitle}>
          Please try again in a little while.
        </Text>
        <Button
          mode="contained"
          buttonColor={COLORS.primary}
          style={styles.stateButton}
          onPress={() => navigation.replace("StudentHome")}
        >
          Back to Home
        </Button>
      </View>
    );
  }


  if (!request) {
    return (
      <View style={styles.centered}>
        <MaterialCommunityIcons name="alert-circle-outline" size={72} color="#D1D5DB" />
        <Text style={styles.stateTitle}>Request not found</Text>
        <Button
          mode="contained"
          buttonColor={COLORS.primary}
          style={styles.stateButton}
          onPress={() => navigation.replace("StudentHome")}
        >
          Back to Home
        </Button>
      </View>
    );
  }

  // Accepted: the driver picked up this request and a ride has been created.
  // Show the Track Ride option here, just like the normal ride flow.
  if (request.status === "accepted") {
    return (
      <View style={styles.centered}>
        <StatusBar style="dark" />
        <MaterialCommunityIcons
          name="check-decagram"
          size={72}
          color="#16A34A"
        />
        <Text style={styles.stateTitle}>Driver accepted your request!</Text>
        <Text style={styles.stateSubtitle}>
          Your early ride is ready. Track your driver live.
        </Text>
        <Button
          mode="contained"
          buttonColor="#16A34A"
          style={styles.stateButton}
          onPress={() => {
            if (request.rideId) {
              navigation.replace("TrackRide", { rideId: request.rideId });
            } else {
              navigation.replace("StudentHome");
            }
          }}
        >
          <MaterialCommunityIcons
            name="map-marker-path"
            size={18}
            color="white"
          />{" "}
          Track Ride
        </Button>
        <Button
          mode="text"
          textColor={COLORS.textSecondary}
          style={styles.stateButton}
          onPress={() => navigation.replace("StudentHome")}
        >
          Back to Home
        </Button>
      </View>
    );
  }

  const students = request.studentsJoined || [];

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      
      {/* Full-Width Header */}
      <View style={styles.routeHeader}>
        <TouchableOpacity 
          onPress={() => navigation.goBack()} 
          style={{ position: 'absolute', left: 16, bottom: 15, zIndex: 10, padding: 5 }}
        >
          <MaterialCommunityIcons name="arrow-left" size={28} color="#ffffff" />
        </TouchableOpacity>
        
        <View style={styles.headerCenter}>
          <View style={styles.routeBadge}>
            <MaterialCommunityIcons
              name="hand-wave"
              size={24}
              color="white"
            />
          </View>
          <View style={styles.routeTitleContainer}>
            <Text style={styles.routeTitle}>{request.route}</Text>
            {request.university ? (
              <Text style={styles.routeSub}>{request.university}</Text>
            ) : null}
          </View>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content}>

        {/* Waiting banner */}
        <View style={styles.waitingBanner}>
          <ActivityIndicator size="small" color={COLORS.accent} />
          <Text style={styles.waitingText}>Waiting for a driver…</Text>
        </View>

        {/* Status card */}
        <View style={styles.statsCard}>
          <View style={styles.statCol}>
            <Text style={styles.statValue}>{students.length}</Text>
            <Text style={styles.statLabel}>Students</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statCol}>
            <Text style={styles.statValue}>👦 {request.boysCount || 0}</Text>
            <Text style={styles.statLabel}>Boys</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statCol}>
            <Text style={styles.statValue}>👧 {request.girlsCount || 0}</Text>
            <Text style={styles.statLabel}>Girls</Text>
          </View>
        </View>

        {/* Joined students list */}
        <Text style={styles.sectionTitle}>Students Joined</Text>
        <View style={styles.studentsCard}>
          {students.length === 0 ? (
            <Text style={styles.emptyText}>No students joined yet</Text>
          ) : (
            students.map((s) => (
              <View key={s.studentId} style={styles.studentRow}>
                <Avatar.Text
                  size={34}
                  label={(s.name || "?")[0]}
                  style={{ backgroundColor: COLORS.primary }}
                />
                <View style={styles.studentInfo}>
                  <Text style={styles.studentName}>{s.name}</Text>
                  <Text style={styles.studentGender}>{s.gender}</Text>
                </View>
                <MaterialCommunityIcons
                  name={
                    s.studentId === currentUser?.uid
                      ? "account-check"
                      : "account-outline"
                  }
                  size={20}
                  color={
                    s.studentId === currentUser?.uid ? "#16A34A" : "#9CA3AF"
                  }
                />
              </View>
            ))
          )}
        </View>

        {/* Withdraw */}
        <View style={styles.withdrawSection}>
          <Text style={styles.withdrawHint}>
            You can cancel your request while waiting. If you are the only
            student, the whole request will be cancelled.
          </Text>
          <TouchableOpacity
            style={styles.withdrawBtn}
            onPress={handleWithdraw}
            disabled={withdrawing}
          >
            {withdrawing ? (
              <ActivityIndicator size="small" color="#ffffff" />
            ) : (
              <>
                <MaterialCommunityIcons
                  name="close-circle-outline"
                  size={18}
                  color="white"
                />
                <Text style={styles.withdrawBtnText}>Cancel / Withdraw</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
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
    padding: 32,
  },
  content: { padding: 16, paddingBottom: 40 },
  routeHeader: {
    backgroundColor: COLORS.primary,
    paddingTop: 50,
    paddingBottom: 20,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    width: "100%",
    position: "relative",
  },
  headerCenter: {
    flexDirection: "row",
    alignItems: "center",
  },
  routeBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.18)",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 12,
  },
  routeTitleContainer: {
    alignItems: "flex-start",
  },
  routeTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "white",
  },
  routeSub: { fontSize: 13, color: "rgba(255,255,255,0.75)", marginTop: 2 },
  waitingBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#FFF9E6",
    borderWidth: 1,
    borderColor: "#F59E0B",
    borderRadius: 12,
    padding: 14,
    marginTop: 14,
  },
  waitingText: { fontSize: 14, fontWeight: "600", color: "#92400E" },
  statsCard: {
    flexDirection: "row",
    backgroundColor: "white",
    borderRadius: 16,
    paddingVertical: 18,
    marginTop: 14,
    borderWidth: 1,
    borderColor: "#F0F0F0",
    alignItems: "center",
  },
  statCol: { flex: 1, alignItems: "center" },
  statValue: { fontSize: 18, fontWeight: "700", color: COLORS.primary },
  statLabel: { fontSize: 11, color: COLORS.textSecondary, marginTop: 2 },
  statDivider: { width: 1, height: 28, backgroundColor: "#F3F4F6" },
  sectionTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.text,
    marginTop: 20,
    marginBottom: 10,
  },
  studentsCard: {
    backgroundColor: "white",
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: "#F0F0F0",
  },
  emptyText: { fontSize: 13, color: "#9CA3AF", textAlign: "center", padding: 10 },
  studentRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
  },
  studentInfo: { flex: 1, marginLeft: 12 },
  studentName: { fontSize: 14, fontWeight: "600", color: COLORS.text },
  studentGender: { fontSize: 12, color: COLORS.textSecondary, marginTop: 1 },
  withdrawSection: { marginTop: 24 },
  withdrawHint: {
    fontSize: 12,
    color: COLORS.textSecondary,
    marginBottom: 12,
    textAlign: "center",
  },
  withdrawBtn: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#DC2626",
    borderRadius: 12,
    paddingVertical: 13,
  },
  withdrawBtnText: { fontSize: 14, fontWeight: "700", color: "white" },
  stateTitle: { fontSize: 18, fontWeight: "700", color: COLORS.text, marginTop: 16 },
  stateSubtitle: {
    fontSize: 14,
    color: COLORS.textSecondary,
    marginTop: 6,
    textAlign: "center",
  },
  stateButton: { marginTop: 24, borderRadius: 12, paddingHorizontal: 24 },
});

export default EarlyRideWaitingScreen;
