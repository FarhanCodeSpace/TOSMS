import React, { useState, useEffect } from "react";
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Image,
  Platform,
  Keyboard,
  Pressable,
  KeyboardAvoidingView,
} from "react-native";
import { Text, TextInput } from "react-native-paper";
import * as ImagePicker from "expo-image-picker";
import { db } from "@config/firebase";
import { COLLECTIONS } from "@config/firebaseCollections";
import { doc, updateDoc } from "firebase/firestore";
import { uploadFileToStorage } from "@utils/imageUtils";
import { useAuth } from "@hooks/useAuth";
import { COLORS, SPACING, FONTS } from "@constants/theme";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { StackScreenProps } from "@react-navigation/stack";
import { StudentProfileStackParamList } from "@navigation/types";
import AvatarComponent from "@components/common/Avatar";

type EditProfileScreenProps = StackScreenProps<
  StudentProfileStackParamList,
  "EditProfile"
>;

export const EditProfileScreen: React.FC<EditProfileScreenProps> = ({
  navigation,
}) => {
  const { currentUser, updateUser } = useAuth();

  const [fullName, setFullName] = useState(currentUser?.fullName || "");
  const [phone, setPhone] = useState(currentUser?.phone || "");
  const [gender, setGender] = useState<"male" | "female" | null>(
    currentUser?.gender || null,
  );
  const [newImageUri, setNewImageUri] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const handlePickImage = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== "granted") {
      Alert.alert(
        "Permission Denied",
        "Allow access to your photos to update your profile picture.",
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });
    if (!result.canceled && result.assets[0]) {
      setNewImageUri(result.assets[0].uri);
    }
  };

  const handleSave = async () => {
    if (!currentUser?.uid) return;
    if (isSaving) return;

    setIsSaving(true);
    try {
      let profileImageUrl = currentUser.profileImageUrl;

      if (newImageUri) {
        const storagePath = `profileImages/${currentUser.uid}`;
        profileImageUrl = await uploadFileToStorage(newImageUri, storagePath);
      }

      const updatedData: any = {
        fullName,
        phone,
        profileImageUrl,
        ...(gender ? { gender } : {}),
      };
      await updateDoc(doc(db, COLLECTIONS.USERS, currentUser.uid), updatedData);
      updateUser(updatedData);
      Alert.alert("Success", "Profile updated successfully!");
      navigation.goBack();
    } catch {
      Alert.alert("Error", "Failed to update profile. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  const avatarSource = newImageUri || currentUser?.profileImageUrl;

  return (
    <Pressable
      style={styles.container}
      onPress={Keyboard.dismiss}
      accessible={false}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* ── Floating Back Button ── */}
          <TouchableOpacity
            style={styles.backButton}
            onPress={() => navigation.goBack()}
          >
            <MaterialCommunityIcons
              name="chevron-left"
              size={28}
              color={COLORS.text}
            />
          </TouchableOpacity>

          {/* Avatar Picker */}
          <View style={styles.avatarSection}>
            <TouchableOpacity onPress={handlePickImage}>
              <AvatarComponent
                imageUrl={avatarSource || undefined}
                name={currentUser?.fullName || ""}
                size={100}
                onPress={handlePickImage}
              />
              <View style={styles.editBadge}>
                <MaterialCommunityIcons name="camera" size={14} color="white" />
              </View>
            </TouchableOpacity>
            <Text style={styles.changePhotoText}>Tap to change photo</Text>
          </View>

          {/* Form Fields */}
          <TextInput
            label="Full Name"
            value={fullName}
            onChangeText={setFullName}
            mode="outlined"
            style={styles.input}
            outlineColor={COLORS.primary}
            activeOutlineColor={COLORS.primary}
          />

          <TextInput
            label="Phone Number"
            value={phone}
            onChangeText={setPhone}
            mode="outlined"
            style={styles.input}
            keyboardType="phone-pad"
            outlineColor={COLORS.primary}
            activeOutlineColor={COLORS.primary}
          />

          <Text style={styles.fieldLabel}>Gender</Text>
          <View style={styles.genderRow}>
            <TouchableOpacity
              style={[
                styles.genderButton,
                gender === "male"
                  ? styles.genderButtonActive
                  : styles.genderButtonInactive,
              ]}
              onPress={() => setGender("male")}
            >
              <MaterialCommunityIcons
                name="gender-male"
                size={20}
                color={gender === "male" ? "#FFFFFF" : COLORS.primary}
              />
              <Text
                style={[
                  styles.genderText,
                  gender === "male"
                    ? styles.genderTextActive
                    : styles.genderTextInactive,
                ]}
              >
                Male
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.genderButton,
                gender === "female"
                  ? styles.genderButtonActive
                  : styles.genderButtonInactive,
              ]}
              onPress={() => setGender("female")}
            >
              <MaterialCommunityIcons
                name="gender-female"
                size={20}
                color={gender === "female" ? "#FFFFFF" : COLORS.primary}
              />
              <Text
                style={[
                  styles.genderText,
                  gender === "female"
                    ? styles.genderTextActive
                    : styles.genderTextInactive,
                ]}
              >
                Female
              </Text>
            </TouchableOpacity>
          </View>

          <TextInput
            label="Email"
            value={currentUser?.email || ""}
            mode="outlined"
            style={styles.input}
            disabled
            outlineColor={COLORS.primary}
          />

          <TouchableOpacity
            style={[styles.saveBtn, isSaving && styles.saveBtnDisabled]}
            onPress={handleSave}
            disabled={isSaving}
            activeOpacity={0.85}
          >
            {isSaving ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.saveBtnText}>Save Changes</Text>
            )}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  content: { padding: SPACING.md, paddingTop: 60, paddingBottom: 10 },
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
  avatarSection: {
    alignItems: "center",
    marginBottom: SPACING.xl,
    marginTop: SPACING.xs,
  },
  avatar: { width: 100, height: 100, borderRadius: 50 },
  avatarFallback: {
    width: 100,
    height: 100,
    borderRadius: 50,
    backgroundColor: COLORS.primary,
    justifyContent: "center",
    alignItems: "center",
  },
  avatarInitials: { color: "white", fontSize: 32, fontWeight: "bold" },
  editBadge: {
    position: "absolute",
    bottom: 0,
    right: 0,
    backgroundColor: COLORS.accent,
    borderRadius: 14,
    width: 28,
    height: 28,
    justifyContent: "center",
    alignItems: "center",
  },
  editBadgeText: { fontSize: 14 },
  changePhotoText: {
    color: COLORS.textSecondary,
    fontSize: FONTS.sm,
    marginTop: SPACING.sm,
  },
  input: { marginBottom: SPACING.md, backgroundColor: COLORS.surface },
  fieldLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.textSecondary,
    marginBottom: 8,
  },
  genderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: SPACING.md,
  },
  genderButton: {
    flex: 0.48,
    height: 48,
    borderRadius: 8,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
  },
  genderButtonActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  genderButtonInactive: {
    backgroundColor: "transparent",
    borderColor: COLORS.primary,
  },
  genderText: {
    fontSize: 15,
    fontWeight: "600",
  },
  genderTextActive: {
    color: "#FFFFFF",
  },
  genderTextInactive: {
    color: COLORS.primary,
  },
  saveBtn: {
    minHeight: 48,
    borderRadius: 8,
    marginTop: SPACING.sm,
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  saveBtnDisabled: { opacity: 0.7 },
  saveBtnText: { color: "white", fontWeight: "700" },
});

export default EditProfileScreen;
