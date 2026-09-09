import React, { useEffect, useMemo, useState } from "react";
import { View, StyleSheet, FlatList, TouchableOpacity, Alert } from "react-native";
import { Text, Card } from "react-native-paper";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { db } from "@config/firebase";
import { COLLECTIONS } from "@config/firebaseCollections";
import {
  collection,
  query,
  where,
  onSnapshot,
  getDocs,
  limit,
  doc,
  updateDoc,
  arrayUnion,
  writeBatch
} from "firebase/firestore";
import { useAuth } from "@hooks/useAuth";
import { COLORS, SPACING, FONTS } from "@constants/theme";
import { formatPKR } from "@utils/formatters";
import { getPakistanTodayString } from "@utils/dateHelpers";
import { format } from "date-fns";
import { getAuth } from "firebase/auth";
import LoadingSpinner from "@components/common/LoadingSpinner";
import EmptyState from "@components/common/EmptyState";
import StatusBadge from "@components/common/StatusBadge";
import { Timestamp } from "firebase/firestore";
import { Ride } from "../../types";
import { isRideVisibleToStudent } from "@utils/rideVisibility";

interface RideRecord extends Ride {
  rideId: string;
  source?: string;
}

type RideFilter = "all" | "today" | "past";

const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;

const toSafeDate = (value: unknown): Date | null => {
  if (!value) return null;

  if (typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  if (typeof value === "object" && value !== null && "toDate" in value) {
    try {
      const converted = (value as Timestamp).toDate();
      return Number.isNaN(converted.getTime()) ? null : converted;
    } catch {
      return null;
    }
  }

  return null;
};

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

const getPakistanDateKey = (value: unknown): string | null => {
  const date = toSafeDate(value);
  if (!date) return null;

  const pakistanTime = new Date(date.getTime() + PKT_OFFSET_MS);
  return pakistanTime.toISOString().split("T")[0];
};

const getRideTimestamp = (ride: RideRecord): number => {
  const sources = [ride.departureTime, ride.createdAt, ride.date];
  for (const source of sources) {
    const date = toSafeDate(source);
    if (date) return date.getTime();
  }
  return 0;
};

const getRideDateLabel = (ride: RideRecord): string => {
  const dateSource = ride.date || ride.departureTime || ride.createdAt;

  if (typeof ride.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(ride.date)) {
    const directDate = toSafeDate(ride.date);
    if (directDate) {
      const dateKey = getPakistanDateKey(directDate);
      if (dateKey === getPakistanTodayString()) return "Today";

      return directDate.toLocaleDateString("en-PK", {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
      });
    }
  }

  const date = toSafeDate(dateSource);
  if (!date) return "Date not set";

  const dateKey = getPakistanDateKey(date);
  const todayKey = getPakistanTodayString();

  if (dateKey === todayKey) return "Today";

  return date.toLocaleDateString("en-PK", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
};

const RidePassengerStats = ({ routeId, date, studentIds = [] }: { routeId: string, date: string, studentIds: string[] }) => {
  const [stats, setStats] = useState({ available: 0, unavailable: 0, noResponse: studentIds.length });

  useEffect(() => {
    if (!routeId || !date || studentIds.length === 0) return;
    
    const q = query(
      collection(db, COLLECTIONS.AVAILABILITY),
      where("routeId", "==", routeId),
      where("date", "==", date)
    );
    
    const unsub = onSnapshot(q, (snap) => {
      let available = 0;
      let unavailable = 0;
      
      snap.docs.forEach(doc => {
        const data = doc.data();
        if (studentIds.includes(data.userId)) {
          if (data.isAvailable === true) available++;
          else if (data.isAvailable === false) unavailable++;
        }
      });
      
      setStats({
        available,
        unavailable,
        noResponse: studentIds.length - available - unavailable
      });
    });
    
    return () => unsub();
  }, [routeId, date, studentIds.length]);

  return (
    <View style={styles.statsRow}>
      <View style={styles.statColumn}>
        <Text style={[styles.statLabel, { color: '#16A34A' }]}>AVAILABLE</Text>
        <Text style={[styles.statValue, { color: '#16A34A' }]}>{stats.available}</Text>
      </View>
      <View style={styles.statColumn}>
        <Text style={[styles.statLabel, { color: '#DC2626' }]}>UNAVAILABLE</Text>
        <Text style={[styles.statValue, { color: '#DC2626' }]}>{stats.unavailable}</Text>
      </View>
      <View style={styles.statColumn}>
        <Text style={[styles.statLabel, { color: '#6B7280' }]}>NO RESPONSE</Text>
        <Text style={[styles.statValue, { color: '#6B7280' }]}>{stats.noResponse}</Text>
      </View>
    </View>
  );
};



export const RideHistoryScreen: React.FC = () => {
  const { currentUser } = useAuth();
  const [records, setRecords] = useState<RideRecord[]>([]);
  const [myRoutes, setMyRoutes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeFilter, setActiveFilter] = useState<RideFilter>("all");

  useEffect(() => {
    if (!currentUser?.uid) return;

    let isMounted = true;

    const fetchRoute = async () => {
      try {
        const routeQuery = query(
          collection(db, COLLECTIONS.ROUTES),
          where("studentIds", "array-contains", currentUser.uid)
        );
        const routeSnap = await getDocs(routeQuery);

        if (!isMounted) return;

        if (routeSnap.empty) {
          setMyRoutes([]);
          setLoading(false);
          return;
        }

        const routesData = routeSnap.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        }));
        setMyRoutes(routesData);
      } catch (error) {
        if (isMounted) {
          setMyRoutes([]);
          setLoading(false);
        }
      }
    };

    fetchRoute();

    return () => {
      isMounted = false;
    };
  }, [currentUser?.uid]);

  useEffect(() => {
    if (myRoutes.length === 0 || !currentUser?.uid) return;

    let unsubscribeRideFns: (() => void)[] = [];
    const auth = getAuth();
    
    const routeIds = myRoutes.map(r => r.id);
    const chunkArray = (arr: string[], size: number) =>
      Array.from({ length: Math.ceil(arr.length / size) }, (v, i) =>
        arr.slice(i * size, i * size + size)
      );
    
    const routeIdChunks = chunkArray(routeIds, 10);
    let allRidesMap = new Map();

    routeIdChunks.forEach(chunk => {
      const q = query(
        collection(db, COLLECTIONS.RIDES),
        where("routeId", "in", chunk)
      );

      const unsub = onSnapshot(
        q,
        (snap) => {
          if (!auth.currentUser) return;
          
          snap.docChanges().forEach((change) => {
            const ride = change.doc.data() as Ride;
            if (change.type === "removed") {
              allRidesMap.delete(change.doc.id);
            } else if (isRideVisibleToStudent(ride, currentUser.uid)) {
              allRidesMap.set(change.doc.id, { ...ride, rideId: change.doc.id });
            } else {
              allRidesMap.delete(change.doc.id);
            }
          });

          const data = Array.from(allRidesMap.values()).sort(
            (left, right) => getRideTimestamp(right) - getRideTimestamp(left)
          );

          const thirtyDaysAgo = new Date();
          thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
          const thresholdDateString = thirtyDaysAgo.toISOString().split('T')[0];

          const recentRides = data.filter((ride) => {
            const rideDateKey = getPakistanDateKey(ride.date || ride.departureTime || ride.createdAt);
            if (!rideDateKey) return true;
            return rideDateKey >= thresholdDateString;
          });

          setRecords(recentRides);
          setLoading(false);
        },
        (error: any) => {
          if (error.code === "permission-denied") return;
          console.error("Ride history error:", error);
          setLoading(false);
        }
      );
      unsubscribeRideFns.push(unsub);
    });

    return () => {
      unsubscribeRideFns.forEach(unsub => unsub());
    };
  }, [myRoutes.map(r => r.id).join(","), currentUser?.uid]);

  const filteredRecords = useMemo(() => {
    const todayKey = getPakistanTodayString();

    return records.filter((ride) => {
      const rideDateKey = getPakistanDateKey(
        ride.date || ride.departureTime || ride.createdAt,
      );

      if (activeFilter === "today") {
        return rideDateKey === todayKey;
      }

      if (activeFilter === "past") {
        return rideDateKey
          ? rideDateKey < todayKey
          : ride.status === "completed";
      }

      return true;
    });
  }, [activeFilter, records]);

  const todayCount = useMemo(
    () =>
      records.filter((ride) => {
        const rideDateKey = getPakistanDateKey(
          ride.date || ride.departureTime || ride.createdAt,
        );
        return rideDateKey === getPakistanTodayString();
      }).length,
    [records],
  );

  const pastCount = useMemo(
    () =>
      records.filter((ride) => {
        const rideDateKey = getPakistanDateKey(
          ride.date || ride.departureTime || ride.createdAt,
        );
        return rideDateKey
          ? rideDateKey < getPakistanTodayString()
          : ride.status === "completed";
      }).length,
    [records],
  );

  const upcomingCount = Math.max(records.length - todayCount - pastCount, 0);

  const totalRides = records.length;


  const renderItem = ({ item }: { item: RideRecord }) => {
    const dateLabel = getRideDateLabel(item);
    const rideDateKey = getPakistanDateKey(item.date || item.departureTime || item.createdAt);
    const todayKey = getPakistanTodayString();
    const isStrictlyPast = rideDateKey && rideDateKey < todayKey;

    let displayStatus: string = (item.status || "").toLowerCase().trim();
    if (isStrictlyPast) {
      if (displayStatus === "active" || displayStatus === "scheduled") {
        displayStatus = "cancelled";
      }
    }

    const cardColor = 
      displayStatus === "completed" ? "#4CAF50" :
      displayStatus === "active" ? "#16A34A" :
      displayStatus === "scheduled" ? "#2196F3" :
      displayStatus.includes("cancel") ? "#DC2626" :
      "#DC2626";

    return (
      <Card style={styles.card}>
        <View
          style={[
            styles.cardAccent,
            {
              backgroundColor: cardColor,
            },
          ]}
        />
        <Card.Content style={styles.cardContent}>
          <View style={styles.cardHeader}>
            <View style={styles.headerCopy}>
              <Text style={styles.routeText} numberOfLines={1}>
                {item.routeName || (myRoutes.find(r => r.id === item.routeId)?.routeName) || "Unknown Route"}
              </Text>
              {item.source === "earlyRideSharing" && (
                <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4, marginBottom: 2 }}>
                  <MaterialCommunityIcons name="lightning-bolt" size={14} color="#16A34A" />
                  <Text style={{ fontSize: 12, color: "#16A34A", fontWeight: "bold", marginLeft: 2 }}>
                    Early Ride Sharing
                  </Text>
                </View>
              )}
              <Text style={styles.dateText}>{dateLabel}</Text>
              <Text style={styles.timeText}>{getRideTimeDisplay(item)}</Text>
            </View>
            <View style={{ alignItems: "flex-end", gap: 10 }}>
              <StatusBadge status={displayStatus} size="sm" />
            </View>
          </View>

          <View style={styles.infoGrid}>
            <View style={styles.infoPill}>
              <MaterialCommunityIcons
                name="account-tie"
                size={16}
                color={COLORS.primary}
              />
              <Text style={styles.infoText} numberOfLines={1}>
                {item.driverName || "Driver not set"}
              </Text>
            </View>
          </View>
          <RidePassengerStats 
            routeId={item.routeId || ""} 
            date={getPakistanDateKey(item.date || item.departureTime || item.createdAt) || ""} 
            studentIds={item.studentIds || []} 
          />
        </Card.Content>
      </Card>
    );
  };

  if (loading) {
    return <LoadingSpinner />;
  }

  return (
    <View style={styles.container}>
      <View style={styles.heroCard}>
        <View>
          <Text style={styles.heroLabel}>Ride History</Text>
          <Text style={styles.heroTitle}>
            {myRoutes.length > 1 ? "My Routes" : myRoutes.length === 1 ? myRoutes[0].routeName : "No Route"}
          </Text>
          <Text style={styles.heroSubtitle}>
            Real ride documents for your assigned route.
          </Text>
        </View>

        <View style={styles.heroStatsRow}>
          <View style={styles.heroStatPill}>
            <Text style={styles.heroStatValue}>{totalRides}</Text>
            <Text style={styles.heroStatLabel}>Total</Text>
          </View>
          <View style={styles.heroStatPill}>
            <Text style={styles.heroStatValue}>{todayCount}</Text>
            <Text style={styles.heroStatLabel}>Today</Text>
          </View>
          <View style={styles.heroStatPill}>
            <Text style={styles.heroStatValue}>{pastCount}</Text>
            <Text style={styles.heroStatLabel}>Past</Text>
          </View>
        </View>
      </View>

      <View style={styles.filterRow}>
        <View style={{ flexDirection: 'row', gap: 10, flex: 1 }}>
          {(["all", "today", "past"] as RideFilter[]).map((filter) => {
            const label =
              filter === "all" ? "All" : filter === "today" ? "Today" : "Past";
            const active = activeFilter === filter;
            return (
              <TouchableOpacity
                key={filter}
                style={[styles.filterChip, active && styles.filterChipActive]}
                onPress={() => setActiveFilter(filter)}
                activeOpacity={0.85}
              >
                <Text
                  style={[styles.filterText, active && styles.filterTextActive]}
                >
                  {label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <FlatList
        data={filteredRecords}
        keyExtractor={(item) => item.rideId}
        renderItem={renderItem}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          <EmptyState
            iconName="history"
            title="No rides for this filter"
            subtitle="Try switching to another filter or wait for the next ride to be created."
          />
        }
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  heroCard: {
    margin: SPACING.md,
    marginBottom: SPACING.sm,
    borderRadius: 22,
    padding: SPACING.lg,
    backgroundColor: COLORS.primary,
    overflow: "hidden",
  },
  heroLabel: {
    color: "rgba(255,255,255,0.72)",
    fontSize: 12,
    textTransform: "uppercase",
    letterSpacing: 1.2,
    fontWeight: "700",
  },
  heroTitle: {
    color: "white",
    fontSize: FONTS.xxl,
    fontWeight: "800",
    marginTop: 4,
  },
  heroSubtitle: {
    color: "rgba(255,255,255,0.85)",
    fontSize: FONTS.sm,
    marginTop: 6,
    maxWidth: "92%",
  },
  heroStatsRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 16,
  },
  heroStatPill: {
    flex: 1,
    backgroundColor: "rgba(255,255,255,0.14)",
    borderRadius: 16,
    paddingVertical: 10,
    alignItems: "center",
  },
  heroStatValue: {
    color: "white",
    fontSize: 20,
    fontWeight: "800",
  },
  heroStatLabel: {
    color: "rgba(255,255,255,0.78)",
    fontSize: 11,
    marginTop: 2,
    fontWeight: "600",
  },
  filterRow: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: SPACING.md,
    paddingBottom: 8,
  },
  filterChip: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: "#E5E7EB",
    alignItems: "center",
  },
  filterChipActive: {
    backgroundColor: COLORS.text,
  },
  filterText: {
    fontSize: 13,
    fontWeight: "700",
    color: COLORS.textSecondary,
  },
  filterTextActive: {
    color: "white",
  },

  listContent: {
    padding: SPACING.md,
    paddingTop: 6,
    paddingBottom: SPACING.xl,
  },
  card: {
    marginBottom: SPACING.md,
    borderRadius: 20,
    backgroundColor: COLORS.surface,
    elevation: 3,
    overflow: "hidden",
  },
  cardAccent: {
    height: 5,
    width: "100%",
  },
  cardContent: {
    paddingTop: 14,
  },
  cardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
  },
  headerCopy: {
    flex: 1,
    paddingRight: 8,
  },
  routeText: {
    fontSize: FONTS.lg,
    fontWeight: "800",
    color: COLORS.text,
  },
  dateText: {
    fontSize: FONTS.sm,
    color: COLORS.primary,
    fontWeight: "700",
    marginTop: 4,
  },
  timeText: {
    fontSize: 12,
    color: COLORS.textSecondary,
    marginTop: 2,
  },
  infoGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginTop: 16,
  },
  infoPill: {
    width: "48%",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#F9FAFB",
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  infoText: {
    flex: 1,
    fontSize: 12,
    color: COLORS.text,
    fontWeight: "600",
  },
  statsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 14,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: "#EEF2F7",
  },
  statColumn: {
    alignItems: "center",
  },
  statLabel: {
    fontSize: 10,
    fontWeight: "700",
  },
  statValue: {
    fontSize: 14,
    fontWeight: "800",
    marginTop: 2,
  },
  emptyContainer: { alignItems: "center", paddingTop: 80 },
  emptyTitle: {
    fontSize: FONTS.xl,
    fontWeight: "bold",
    color: COLORS.textSecondary,
    marginTop: 12,
  },
  emptySubtitle: {
    color: COLORS.textSecondary,
    fontSize: FONTS.md,
    marginTop: 4,
    textAlign: "center",
    paddingHorizontal: SPACING.lg,
  },
});

export default RideHistoryScreen;
