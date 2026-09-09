import React, { useState, useEffect } from "react";
import {
  View,
  StyleSheet,
  ScrollView,
  Alert,
  TouchableOpacity,
  Image,
} from "react-native";
import { Text, Button, Card } from "react-native-paper";
import { MaterialCommunityIcons as Icon } from "@expo/vector-icons";
import { db } from "@config/firebase";
import { COLLECTIONS } from "@config/firebaseCollections";
import { collection, query, where, onSnapshot, getDoc, doc, limit } from "firebase/firestore";
import { useAuth } from "@hooks/useAuth";
import { COLORS, SPACING, FONTS } from "@constants/theme";
import { formatDistanceToNow, format } from "date-fns";
import { StackScreenProps } from "@react-navigation/stack";
import { StudentProfileStackParamList } from "@navigation/types";
import { formatPKR } from "@utils/formatters";

const getInitials = (name: string): string => {
  const parts = name.trim().split(" ");
  const first = parts[0]?.[0] || "";
  const last = parts[parts.length - 1]?.[0] || "";
  return (first + last).toUpperCase();
};

type StudentProfileScreenProps = StackScreenProps<
  StudentProfileStackParamList,
  "StudentProfile"
>;

export const StudentProfileScreen: React.FC<StudentProfileScreenProps> = ({
  navigation,
}) => {
  const { currentUser, logout } = useAuth();
  const [totalRides, setTotalRides] = useState(0);
  const [monthlyFee, setMonthlyFee] = useState(0);
  const [paymentStatus, setPaymentStatus] = useState<"Paid" | "Unpaid">("Unpaid");

  useEffect(() => {
    if (!currentUser?.uid) return;

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const todayEnd = new Date();
    todayEnd.setHours(23, 59, 59, 999);

    const isToday = (timestamp: any) => {
      if (!timestamp) return false;
      const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
      if (isNaN(date.getTime())) return false;
      return date >= todayStart && date <= todayEnd;
    };

    // Query for Early Rides (which use passengerIds)
    const earlyRidesQuery = query(
      collection(db, COLLECTIONS.RIDES),
      where("passengerIds", "array-contains", currentUser.uid),
      where("status", "==", "completed")
    );

    let earlyRidesCount = 0;
    let standardRidesCount = 0;
    let totalSpentAmount = 0;

    const unsubEarlyRides = onSnapshot(
      earlyRidesQuery,
      (snap) => {
        const todayEarlyRides = snap.docs.filter((d) =>
          isToday(d.data().createdAt || d.data().date)
        );
        earlyRidesCount = todayEarlyRides.length;
        setTotalRides(standardRidesCount + earlyRidesCount);
      },
      (error) => {
        console.error("Error fetching early rides:", error);
      }
    );

    // Query for Standard Rides and Total Spent
    const bookingsQuery = query(
      collection(db, COLLECTIONS.BOOKINGS),
      where("studentId", "==", currentUser.uid)
    );

    const unsubBookings = onSnapshot(
      bookingsQuery,
      (snap) => {
        const completedBookings = snap.docs.filter(
          (d) => d.data().status === "completed" || d.data().status === "boarded"
        );
        
        const todayStandardRides = completedBookings.filter((d) => 
          isToday(d.data().bookedAt || d.data().createdAt)
        );

        standardRidesCount = todayStandardRides.length;
        setTotalRides(standardRidesCount + earlyRidesCount);
      },
      (error) => {
        console.error("Error fetching bookings:", error);
      }
    );

    // Fetch global fee
    const fetchGlobalFee = async () => {
      try {
        const companyInfoDoc = await getDoc(doc(db, "settings", "companyInfo"));
        if (companyInfoDoc.exists()) {
          setMonthlyFee(companyInfoDoc.data().monthlyFee || 0);
        }
      } catch (error) {
        console.error("Error fetching global fee:", error);
      }
    };
    fetchGlobalFee();

    // Query for current month payment status
    const currentMonth = format(new Date(), 'yyyy-MM');
    const feeQuery = query(
      collection(db, COLLECTIONS.FEE_PAYMENTS),
      where('studentId', '==', currentUser.uid),
      where('month', '==', currentMonth),
      limit(1)
    );

    const unsubFee = onSnapshot(feeQuery, (snapshot) => {
      if (!snapshot.empty) {
        const status = snapshot.docs[0].data().paymentStatus;
        if (status === 'verified') {
          setPaymentStatus("Paid");
        } else {
          setPaymentStatus("Unpaid");
        }
      } else {
        setPaymentStatus("Unpaid");
      }
    });

    return () => {
      unsubEarlyRides();
      unsubBookings();
      unsubFee();
    };
  }, [currentUser?.uid]);

  const handleLogout = () => {
    Alert.alert("Logout", "Are you sure you want to logout?", [
      { text: "Cancel", style: "cancel" },
      { text: "Logout", style: "destructive", onPress: logout },
    ]);
  };

  const memberSince = currentUser?.createdAt
    ? formatDistanceToNow(
        typeof currentUser.createdAt === "object" &&
          "toDate" in currentUser.createdAt
          ? (currentUser.createdAt as any).toDate()
          : new Date(currentUser.createdAt),
        { addSuffix: true },
      )
    : "N/A";

  return (
    <ScrollView style={styles.container}>
      {/* Profile Header */}
      <View style={styles.header}>
        {currentUser?.profileImageUrl ? (
          <Image
            source={{ uri: currentUser.profileImageUrl }}
            style={styles.avatar}
          />
        ) : (
          <View style={styles.avatarFallback}>
            <Text style={styles.avatarInitials}>
              {getInitials(currentUser?.fullName || "")}
            </Text>
          </View>
        )}
        <Text style={styles.fullName}>{currentUser?.fullName}</Text>
        <Text style={styles.email}>{currentUser?.email}</Text>
        <Text style={styles.phone}>{currentUser?.phone}</Text>
        <Text style={styles.memberSince}>Member since {memberSince}</Text>
      </View>

      {/* Stats Row */}
      <View style={styles.statsRow}>
        <View style={styles.statBox}>
          <Text style={styles.statValue}>{totalRides}</Text>
          <Text style={styles.statLabel}>Total Rides</Text>
        </View>
        <View
          style={[
            styles.statBox,
            { borderLeftWidth: 1, borderLeftColor: "#E0E0E0" },
          ]}
        >
          <Text style={styles.statValue}>{formatPKR(monthlyFee)}</Text>
          <View style={[styles.statusBadge, paymentStatus === "Paid" ? styles.bgSuccess : styles.bgError]}>
            <Text style={[styles.statusBadgeText, paymentStatus === "Paid" ? styles.textSuccess : styles.textError]}>{paymentStatus}</Text>
          </View>
        </View>
      </View>

      {/* Menu Options */}
      <View style={styles.menuSection}>
        <TouchableOpacity
          style={styles.menuItem}
          onPress={() => navigation.navigate("PaymentHistory")}
        >
          <View style={styles.menuItemLeft}>
            <View style={styles.menuIconBox}>
              <Icon name="history" size={24} color={COLORS.primary} />
            </View>
            <Text style={styles.menuItemText}>Payment History</Text>
          </View>
          <Icon name="chevron-right" size={24} color="#D1D5DB" />
        </TouchableOpacity>
      </View>

      {/* Action Buttons */}
      <View style={styles.actions}>
        <Button
          mode="contained"
          buttonColor={COLORS.primary}
          style={styles.actionBtn}
          onPress={() => navigation.navigate("EditProfile")}
        >
          Edit Profile
        </Button>
        <Button
          mode="outlined"
          textColor={COLORS.error}
          style={[styles.actionBtn, { borderColor: COLORS.error }]}
          onPress={handleLogout}
        >
          Logout
        </Button>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: {
    alignItems: "center",
    backgroundColor: COLORS.primary,
    paddingTop: 60,
    paddingBottom: SPACING.xl,
    paddingHorizontal: SPACING.md,
  },
  avatar: {
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: 3,
    borderColor: "white",
    marginBottom: SPACING.md,
  },
  avatarFallback: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: COLORS.accent,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: SPACING.md,
    borderWidth: 3,
    borderColor: "white",
  },
  avatarInitials: { color: "white", fontSize: 32, fontWeight: "bold" },
  fullName: {
    fontSize: FONTS.xxl,
    fontWeight: "bold",
    color: "white",
    marginBottom: 4,
  },
  email: {
    color: "rgba(255,255,255,0.75)",
    fontSize: FONTS.md,
    marginBottom: 2,
  },
  phone: {
    color: "rgba(255,255,255,0.75)",
    fontSize: FONTS.md,
    marginBottom: 2,
  },
  memberSince: {
    color: "rgba(255,255,255,0.6)",
    fontSize: FONTS.sm,
    marginTop: 4,
  },
  statsRow: {
    flexDirection: "row",
    backgroundColor: COLORS.surface,
    marginHorizontal: SPACING.md,
    marginTop: SPACING.md,
    borderRadius: 12,
    elevation: 2,
    overflow: "hidden",
  },
  statBox: { flex: 1, padding: SPACING.md, alignItems: "center" },
  statValue: { fontSize: FONTS.xxl, fontWeight: "bold", color: COLORS.primary },
  statLabel: { color: COLORS.textSecondary, fontSize: FONTS.sm, marginTop: 4 },
  statusBadge: {
    marginTop: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
  },
  bgSuccess: { backgroundColor: "#F0FFF4" },
  textSuccess: { color: "#16A34A" },
  bgError: { backgroundColor: "#FFF5F5" },
  textError: { color: "#DC2626" },
  menuSection: {
    marginTop: SPACING.lg,
    marginHorizontal: SPACING.md,
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    elevation: 1,
  },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: SPACING.md,
  },
  menuItemLeft: { flexDirection: "row", alignItems: "center", gap: 12 },
  menuIconBox: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.background,
    alignItems: "center",
    justifyContent: "center",
  },
  menuItemText: { fontSize: FONTS.md, fontWeight: "600", color: COLORS.text },
  actions: { padding: SPACING.md, gap: SPACING.md, marginTop: SPACING.sm },
  actionBtn: { borderRadius: 8 },
});

export default StudentProfileScreen;
