import React, { useState } from "react";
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
  KeyboardAvoidingView,
} from "react-native";
import { Text, TextInput } from "react-native-paper";
import * as ImagePicker from "expo-image-picker";
import { db } from "@config/firebase";
import { COLLECTIONS } from "@config/firebaseCollections";
import { doc, updateDoc } from "firebase/firestore";
import { getAuth, updatePassword, EmailAuthProvider, reauthenticateWithCredential } from "firebase/auth";
import { uploadFileToStorage } from "@utils/imageUtils";
import { useAuth } from "@hooks/useAuth";
import { COLORS, SPACING, FONTS } from "@constants/theme";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { StackScreenProps } from "@react-navigation/stack";
import { DriverProfileStackParamList } from "@navigation/types";
import AvatarComponent from "@components/common/Avatar";
import { formatPhoneNumber } from "@utils/formatters";

type DriverEditProfileScreenProps = StackScreenProps<
  DriverProfileStackParamList,
  "DriverEditProfile"
>;

export const DriverEditProfileScreen: React.FC<DriverEditProfileScreenProps> = ({
  navigation,
}) => {
  const { currentUser, updateUser } = useAuth();

  const [fullName, setFullName] = useState(currentUser?.fullName || "");
  const [phone, setPhone] = useState(formatPhoneNumber(currentUser?.phone || ""));
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [newImageUri, setNewImageUri] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const isPasswordAttempt = oldPassword.length > 0 || newPassword.length > 0 || confirmPassword.length > 0;
  const isPasswordIncomplete = isPasswordAttempt && (!oldPassword || !newPassword || !confirmPassword);
  const saveDisabled = isSaving || isPasswordIncomplete;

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
      if (isPasswordAttempt) {
        if (newPassword !== confirmPassword) {
          Alert.alert("Error", "New passwords do not match.");
          setIsSaving(false);
          return;
        }
        const auth = getAuth();
        const user = auth.currentUser;
        if (user && user.email) {
          try {
            const credential = EmailAuthProvider.credential(user.email, oldPassword);
            await reauthenticateWithCredential(user, credential);
            await updatePassword(user, newPassword);
          } catch (error: any) {
            Alert.alert("Password Update Failed", error.message);
            setIsSaving(false);
            return;
          }
        }
      }

      let profileImageUrl = currentUser.profileImageUrl;

      if (newImageUri) {
        const storagePath = `profileImages/${currentUser.uid}`;
        profileImageUrl = await uploadFileToStorage(newImageUri, storagePath);
      }

      const updatedData: any = {
        fullName,
        phone,
        profileImageUrl,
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
            onChangeText={(text) => setPhone(formatPhoneNumber(text))}
            mode="outlined"
            style={styles.input}
            keyboardType="phone-pad"
            maxLength={15}
            outlineColor={COLORS.primary}
            activeOutlineColor={COLORS.primary}
          />

          <TextInput
            label="Email"
            value={currentUser?.email || ""}
            mode="outlined"
            style={styles.input}
            disabled
            outlineColor={COLORS.primary}
          />

          <TextInput
            label="Old Password"
            value={oldPassword}
            onChangeText={setOldPassword}
            mode="outlined"
            style={styles.input}
            secureTextEntry={true}
            outlineColor={COLORS.primary}
            activeOutlineColor={COLORS.primary}
          />

          <TextInput
            label="New Password"
            value={newPassword}
            onChangeText={setNewPassword}
            mode="outlined"
            style={styles.input}
            secureTextEntry={true}
            outlineColor={COLORS.primary}
            activeOutlineColor={COLORS.primary}
          />

          <TextInput
            label="Confirm New Password"
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            mode="outlined"
            style={styles.input}
            secureTextEntry={true}
            outlineColor={COLORS.primary}
            activeOutlineColor={COLORS.primary}
          />

          <TouchableOpacity
            style={[styles.saveBtn, saveDisabled && styles.saveBtnDisabled]}
            onPress={handleSave}
            disabled={saveDisabled}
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

  avatarSection: {
    alignItems: "center",
    marginBottom: SPACING.xl,
    marginTop: SPACING.xs,
  },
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
  changePhotoText: {
    color: COLORS.textSecondary,
    fontSize: FONTS.sm,
    marginTop: SPACING.sm,
  },
  input: { marginBottom: SPACING.md, backgroundColor: COLORS.surface },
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

export default DriverEditProfileScreen;
