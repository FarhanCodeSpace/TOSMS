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
import { formatPKR, formatPhoneNumber } from "@utils/formatters";
import { getPakistanTodayString, getPakistanDateString } from "@utils/dateHelpers";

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
  const [paymentStatus, setPaymentStatus] = useState("Loading...");
  const [feeDocExempt, setFeeDocExempt] = useState(false);
  const [collDocExempt, setCollDocExempt] = useState(false);
  const [feeStatusFromDoc, setFeeStatusFromDoc] = useState("Loading...");
  const [cancelledToday, setCancelledToday] = useState(0);

  useEffect(() => {
    if (feeDocExempt || collDocExempt) {
      setPaymentStatus("Exempt");
    } else {
      setPaymentStatus(feeStatusFromDoc);
    }
  }, [feeDocExempt, collDocExempt, feeStatusFromDoc]);

  useEffect(() => {
    if (!currentUser?.uid) return;

    const todayStr = getPakistanTodayString();

    // Query for Early Rides (which use passengerIds)
    const earlyRidesQuery = query(
      collection(db, COLLECTIONS.RIDES),
      where("passengerIds", "array-contains", currentUser.uid),
      where("status", "==", "completed"),
      where("date", "==", todayStr)
    );

    let earlyRidesCount = 0;
    let standardRidesCount = 0;
    let totalSpentAmount = 0;

    const unsubEarlyRides = onSnapshot(
      earlyRidesQuery,
      (snap) => {
        earlyRidesCount = snap.docs.length;
        setTotalRides(standardRidesCount + earlyRidesCount);
      },
      (error) => {
        console.error("Error fetching early rides:", error);
      }
    );


    // Query for Cancelled Rides Today
    const routeQuery = query(
      collection(db, COLLECTIONS.ROUTES),
      where("studentIds", "array-contains", currentUser.uid)
    );
    let unsubRidesList: (() => void)[] = [];
    const unsubRoutes = onSnapshot(routeQuery, (routeSnap) => {
      const routeIds = routeSnap.docs.map(d => d.id);
      
      unsubRidesList.forEach(unsub => unsub());
      unsubRidesList = [];
      let cancelledCountMap = new Map<string, boolean>();
      let standardCountMap = new Map<string, boolean>();

      const chunkArray = (arr: any[], size: number) => {
        const result = [];
        for (let i = 0; i < arr.length; i += size) {
          result.push(arr.slice(i, i + size));
        }
        return result;
      };

      if (routeIds.length > 0) {
        const chunks = chunkArray(routeIds, 10);
        chunks.forEach(chunk => {
          const normalQuery = query(
            collection(db, COLLECTIONS.RIDES),
            where("routeId", "in", chunk),
            where("status", "in", ["cancelled", "withdrawn", "rejected"]),
            where("date", "==", todayStr)
          );
          const unsubNormal = onSnapshot(normalQuery, (snap) => {
            snap.docs.forEach(d => cancelledCountMap.set(d.id, true));
            setCancelledToday(cancelledCountMap.size);
          });
          unsubRidesList.push(unsubNormal);

          const completedQuery = query(
            collection(db, COLLECTIONS.RIDES),
            where("routeId", "in", chunk),
            where("status", "==", "completed"),
            where("date", "==", todayStr)
          );
          const unsubCompleted = onSnapshot(completedQuery, (snap) => {
            snap.docs.forEach(d => {
              const data = d.data();
              if (!data.earlyRideRequestId && data.source !== "earlyRideSharing") {
                standardCountMap.set(d.id, true);
              }
            });
            standardRidesCount = standardCountMap.size;
            setTotalRides(standardRidesCount + earlyRidesCount);
          });
          unsubRidesList.push(unsubCompleted);
        });
      }

      const earlyQuery = query(
        collection(db, COLLECTIONS.RIDES),
        where("passengerIds", "array-contains", currentUser.uid),
        where("status", "in", ["cancelled", "withdrawn", "rejected"]),
        where("date", "==", todayStr)
      );
      const unsubEarly = onSnapshot(earlyQuery, (snap) => {
        snap.docs.forEach(d => cancelledCountMap.set(d.id, true));
        setCancelledToday(cancelledCountMap.size);
      });
      unsubRidesList.push(unsubEarly);
    });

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
      where('month', '==', currentMonth)
    );

    const unsubFee = onSnapshot(feeQuery, (snapshot) => {
      if (!snapshot.empty) {
        const docs = snapshot.docs.map(d => d.data());
        const exemptDoc = docs.find(d => d.feeExempt === true || d.paymentStatus === 'exempt');
        const paymentData = exemptDoc || docs[0];
        
        setFeeDocExempt(!!exemptDoc);
        if (paymentData.paymentStatus === 'verified') {
          setFeeStatusFromDoc("Paid");
        } else {
          setFeeStatusFromDoc("Unpaid");
        }
      } else {
        setFeeDocExempt(false);
        setFeeStatusFromDoc("Unpaid");
      }
    });

    const exemptionsQuery = query(
      collection(db, COLLECTIONS.EXEMPTIONS),
      where('studentId', '==', currentUser.uid)
    );

    const unsubExemption = onSnapshot(exemptionsQuery, (snapshot) => {
      const docs = snapshot.docs.map(d => d.data());
      const isExemptMatch = docs.some(docData => {
        const isUserMatch = docData.studentId === currentUser.uid || docData.userId === currentUser.uid;
        const isMonthMatch = docData.month === currentMonth || !docData.month;
        return isUserMatch && isMonthMatch;
      });
      setCollDocExempt(isExemptMatch);
    });

    return () => {
      unsubEarlyRides();
      unsubFee();
      unsubExemption();
      unsubRoutes();
      unsubRidesList.forEach(unsub => unsub());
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
        <Text style={styles.phone}>{formatPhoneNumber(currentUser?.phone)}</Text>
        <Text style={styles.memberSince}>Member since {memberSince}</Text>
      </View>

      {/* Stats Row */}
      <View style={[styles.statsRow, { marginTop: -20 }]}>
        <View style={styles.statBox}>
          <Icon name="check-circle" size={24} color="#16A34A" style={{ marginBottom: 4 }} />
          <Text style={styles.statValue}>{totalRides}</Text>
          <Text style={styles.statLabel}>Rides Done</Text>
        </View>
        <View
          style={[
            styles.statBox,
            { borderLeftWidth: 1, borderLeftColor: "#E0E0E0" },
          ]}
        >
          <Icon name="cancel" size={24} color="#DC2626" style={{ marginBottom: 4 }} />
          <Text style={[styles.statValue, { color: "#DC2626" }]}>{cancelledToday}</Text>
          <Text style={styles.statLabel}>Rides Cancelled</Text>
        </View>
        <View
          style={[
            styles.statBox,
            { borderLeftWidth: 1, borderLeftColor: "#E0E0E0" },
          ]}
        >
          <Icon 
            name={paymentStatus === "Paid" ? "check-circle" : paymentStatus === "Exempt" ? "shield" : "close-circle"} 
            size={24} 
            color={paymentStatus === "Paid" ? "#16A34A" : paymentStatus === "Exempt" ? "#6366F1" : "#DC2626"}
            style={{ marginBottom: 4 }}
          />
          <Text style={[
            styles.statValue,
            { color: paymentStatus === "Paid" ? "#16A34A" : paymentStatus === "Exempt" ? "#6366F1" : "#DC2626" }
          ]}>
            {formatPKR(monthlyFee)}
          </Text>
          <Text style={styles.statLabel}>
            Fee ({paymentStatus})
          </Text>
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
        <TouchableOpacity
          style={styles.editBtn}
          onPress={() => navigation.navigate("EditProfile")}
          activeOpacity={0.7}
        >
          <Icon name="account-edit" size={18} color="white" />
          <Text style={styles.editBtnText}>Edit Profile</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.logoutBtn}
          onPress={handleLogout}
          activeOpacity={0.7}
        >
          <Icon name="logout" size={18} color="white" />
          <Text style={styles.logoutText}>Logout</Text>
        </TouchableOpacity>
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
    backgroundColor: "white",
    marginHorizontal: 16,
    borderRadius: 16,
    paddingVertical: 16,
    elevation: 4,
    shadowColor: "#000",
    shadowOpacity: 0.08,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 8,
    justifyContent: "space-between",
    alignItems: "center",
  },
  statBox: { flex: 1, alignItems: "center" },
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
  bgExempt: { backgroundColor: "#EEF2FF" },
  textExempt: { color: "#6366F1" },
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
  actions: { marginTop: 12 },
  editBtn: {
    marginHorizontal: 16,
    marginTop: 12,
    backgroundColor: COLORS.primary,
    borderRadius: 12,
    paddingVertical: 14,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    elevation: 2,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
  },
  editBtnText: {
    fontSize: 15,
    fontWeight: "600",
    color: "white",
    marginLeft: 8,
  },
  logoutBtn: {
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 32,
    backgroundColor: "#DC2626",
    borderRadius: 12,
    paddingVertical: 14,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
  },
  logoutText: {
    fontSize: 15,
    fontWeight: "600",
    color: "white",
    marginLeft: 8,
  },
});

export default StudentProfileScreen;
