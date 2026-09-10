import React, { useState, useEffect } from "react";
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Platform,
  Keyboard,
  Pressable,
} from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-aware-scroll-view";
import { Text, TextInput, Button, Switch } from "react-native-paper";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { db } from "@config/firebase";
import { COLLECTIONS } from "@config/firebaseCollections";
import {
  collection,
  query,
  where,
  doc,
  onSnapshot,
  setDoc,
  serverTimestamp,
} from "firebase/firestore";
import { useAuth } from "@hooks/useAuth";
import { COLORS, SPACING } from "@constants/theme";
import {
  getPakistanTomorrowString,
  formatPakistanDate,
} from "@utils/dateHelpers";
import { StackNavigationProp } from "@react-navigation/stack";
import { DriverHomeStackParamList } from "@navigation/types";

type DriverAvailabilityScreenProps = {
  navigation: StackNavigationProp<DriverHomeStackParamList, "DriverHome">;
};

const DriverAvailabilityScreen: React.FC<DriverAvailabilityScreenProps> = ({
  navigation,
}) => {
  const { currentUser } = useAuth();

  const [isAvailable, setIsAvailable] = useState<boolean | null>(null);
  const [vehicleAvailable, setVehicleAvailable] = useState<boolean>(true);
  const [reason, setReason] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const tomorrowString = getPakistanTomorrowString();
  const tomorrowDisplay = formatPakistanDate(tomorrowString);

  useEffect(() => {
    if (!currentUser?.uid) return;

    setIsLoading(true);

    const docId = currentUser.uid + "_" + tomorrowString;
    const unsubscribe = onSnapshot(
      doc(db, COLLECTIONS.AVAILABILITY, docId),
      (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.data();
          setIsAvailable(data.isAvailable);
          setVehicleAvailable(data.vehicleAvailable ?? true);
          setReason(data.note || "");
        } else {
          setIsAvailable(null);
          setVehicleAvailable(true);
          setReason("");
        }
        setIsLoading(false);
      },
      (e) => {
        console.error("Error fetching availability:", e);
        setIsLoading(false);
      },
    );

    return () => unsubscribe();
  }, [currentUser?.uid]);

  const handleConfirm = async () => {
    if (isSaving) return;

    if (isAvailable === null) {
      Alert.alert(
        "Selection Required",
        "Please select whether you are available or not.",
      );
      return;
    }

    if (!currentUser?.uid) return;

    setIsSaving(true);
    try {
      const docId = currentUser.uid + "_" + tomorrowString;
      const docRef = doc(db, COLLECTIONS.AVAILABILITY, docId);

      await setDoc(docRef, {
        availabilityId: docId,
        userId: currentUser.uid,
        userName: currentUser.fullName,
        routeId: currentUser.routeId || "",
        date: tomorrowString,
        isAvailable: isAvailable,
        vehicleAvailable: isAvailable ? vehicleAvailable : false,
        note: reason,
        markedAt: serverTimestamp(),
        role: "driver",
      });

      Alert.alert("Success", "Availability marked successfully!", [
        { text: "OK", onPress: () => navigation.goBack() },
      ]);
    } catch (e) {
      console.error("Error saving availability:", e);
      Alert.alert("Error", "Failed to save availability. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={COLORS.primary} />
      </View>
    );
  }

  return (
    <Pressable
      style={styles.container}
      onPress={Keyboard.dismiss}
      accessible={false}
    >
      <View style={styles.bannerContainer}>
        <MaterialCommunityIcons name="calendar-clock" size={28} color="#ffffff" />
        <View style={styles.bannerTextContainer}>
          <Text style={styles.bannerSubtitle}>Tomorrow's Availability</Text>
          <Text style={styles.bannerDate}>{tomorrowDisplay}</Text>
        </View>
      </View>

      <KeyboardAwareScrollView
        enableOnAndroid={true}
        extraHeight={120}
        extraScrollHeight={0}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        viewIsInsideTabBar={true}
        enableAutomaticScroll={true}
      >

        <Text style={styles.sectionTitle}>Are you available for routes?</Text>

        {/* ── Selection Cards ── */}
        <View style={styles.selectionContainer}>
          <TouchableOpacity
            style={[
              styles.choiceCard,
              isAvailable === true && styles.choiceCardSelectedAvailable,
            ]}
            onPress={() => setIsAvailable((prev: any) => prev === true ? null : true)}
          >
            <MaterialCommunityIcons
              name={
                isAvailable === true ? "check-circle" : "check-circle-outline"
              }
              size={32}
              color={isAvailable === true ? "#16A34A" : COLORS.textSecondary}
            />
            <View style={styles.choiceTextContainer}>
              <Text
                style={[
                  styles.choiceText,
                  isAvailable === true && styles.choiceTextSelectedAvailable,
                ]}
              >
                Available
              </Text>
              <Text style={styles.choiceSub}>
                I will be using transport tomorrow
              </Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.choiceCard,
              isAvailable === false && styles.choiceCardSelectedUnavailable,
            ]}
            onPress={() => setIsAvailable((prev: any) => prev === false ? null : false)}
          >
            <MaterialCommunityIcons
              name={
                isAvailable === false ? "close-circle" : "close-circle-outline"
              }
              size={32}
              color={isAvailable === false ? "#DC2626" : COLORS.textSecondary}
            />
            <View style={styles.choiceTextContainer}>
              <Text
                style={[
                  styles.choiceText,
                  isAvailable === false && styles.choiceTextSelectedUnavailable,
                ]}
              >
                Not Available
              </Text>
              <Text style={styles.choiceSub}>
                I won't need transport tomorrow
              </Text>
            </View>
          </TouchableOpacity>
        </View>

        {/* ── Vehicle Toggle ── */}
        <View style={styles.optionBox}>
          <View style={styles.optionInfo}>
            <MaterialCommunityIcons
              name="bus"
              size={24}
              color={COLORS.primary}
            />
            <Text style={styles.optionLabel}>Vehicle Serviceable?</Text>
          </View>
          <Switch
            value={vehicleAvailable}
            onValueChange={setVehicleAvailable}
            color={COLORS.primary}
            disabled={isAvailable === false}
          />
        </View>

        {isAvailable === false && (
          <View style={styles.alertBox}>
            <MaterialCommunityIcons
              name="information-outline"
              size={20}
              color="#92400E"
            />
            <Text style={styles.alertText}>
              Admin will assign a backup driver for your route tomorrow.
            </Text>
          </View>
        )}

        <View style={styles.inputContainer}>
          <Text style={styles.inputLabel}>Reason or Note (Optional)</Text>
          <TextInput
            mode="outlined"
            placeholder="e.g. Vehicle maintenance, family emergency"
            value={reason}
            onChangeText={setReason}
            multiline
            numberOfLines={4}
            style={styles.textInput}
            outlineColor="#E5E7EB"
            activeOutlineColor={COLORS.primary}
          />
        </View>

        {/* ── Action Button ── */}
        <View style={styles.footer}>
          <TouchableOpacity
            style={[styles.confirmBtn, isSaving && styles.confirmBtnDisabled]}
            onPress={handleConfirm}
            disabled={isSaving || isAvailable === null}
            activeOpacity={0.85}
          >
            {isSaving ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.confirmBtnText}>Confirm Availability</Text>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAwareScrollView>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F9FAFB",
  },
  bannerContainer: {
    backgroundColor: '#1e3a5f',
    paddingBottom: 20,
    paddingTop: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  bannerTextContainer: {
    marginLeft: 15,
    flexDirection: 'column',
  },
  bannerSubtitle: {
    color: '#ffffff',
    fontSize: 14,
  },
  bannerDate: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: 'bold',
    marginTop: -2,
  },
  scrollContent: {
    padding: 20,
    paddingTop: 10,
    paddingBottom: 10,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "white",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 20,
    elevation: 2,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  dateCard: {
    backgroundColor: "#1A3C5E",
    borderRadius: 16,
    padding: 24,
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 24,
    elevation: 4,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
  },
  dateTextContainer: {
    marginLeft: 16,
  },
  dateLabel: {
    color: "white",
    fontSize: 14,
    opacity: 0.8,
  },
  dateValue: {
    color: "white",
    fontSize: 18,
    fontWeight: "700",
    marginTop: 2,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: "#374151",
    marginBottom: 16,
    paddingLeft: 4,
  },
  selectionContainer: {
    flexDirection: 'column',
    marginBottom: 20,
  },
  choiceCard: {
    width: '100%',
    marginBottom: 15,
    backgroundColor: "white",
    borderRadius: 16,
    padding: 20,
    flexDirection: 'row',
    alignItems: "center",
    borderWidth: 2,
    borderColor: "#F3F4F6",
    elevation: 2,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
  },
  choiceCardSelectedAvailable: {
    borderColor: "#16A34A",
    backgroundColor: "#F0FFF4",
  },
  choiceCardSelectedUnavailable: {
    borderColor: "#DC2626",
    backgroundColor: "#FFF5F5",
  },
  choiceTextContainer: {
    marginLeft: 15,
    flex: 1,
  },
  choiceText: {
    fontSize: 16,
    fontWeight: "600",
    color: "#374151",
  },
  choiceSub: {
    fontSize: 12,
    color: "#6B7280",
    marginTop: 2,
  },
  choiceTextSelectedAvailable: {
    color: "#16A34A",
    fontWeight: "700",
  },
  choiceTextSelectedUnavailable: {
    color: "#DC2626",
    fontWeight: "700",
  },
  optionBox: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "white",
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: "#F3F4F6",
  },
  optionInfo: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  optionLabel: {
    fontSize: 15,
    fontWeight: "500",
    color: "#1F2937",
  },
  alertBox: {
    flexDirection: "row",
    backgroundColor: "#FFFBEB",
    padding: 12,
    borderRadius: 12,
    alignItems: "center",
    gap: 10,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: "#FEF3C7",
  },
  alertText: {
    fontSize: 13,
    color: "#92400E",
    flex: 1,
  },
  inputContainer: {
    marginTop: 4,
  },
  inputLabel: {
    fontSize: 15,
    fontWeight: "500",
    color: "#1F2937",
    marginBottom: 10,
    paddingLeft: 4,
  },
  textInput: {
    backgroundColor: "white",
  },
  footer: {
    backgroundColor: "transparent",
    marginTop: 24,
    marginBottom: 20,
  },
  confirmBtn: {
    minHeight: 48,
    backgroundColor: COLORS.primary,
    borderRadius: 12,
    marginBottom: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  confirmBtnContent: {
    alignItems: "center",
    justifyContent: "center",
  },
  confirmBtnDisabled: {
    opacity: 0.7,
  },
  confirmBtnText: {
    color: "white",
    fontWeight: "700",
  },
});

export default DriverAvailabilityScreen;
