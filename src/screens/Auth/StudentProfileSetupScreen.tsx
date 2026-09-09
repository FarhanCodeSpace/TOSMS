import React, { useState, useEffect } from "react";
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  Platform,
  KeyboardAvoidingView,
  ActivityIndicator,
} from "react-native";
import { TextInput, Text, HelperText } from "react-native-paper";
import * as ImagePicker from "expo-image-picker";
import { doc, setDoc } from "firebase/firestore";
import { db } from "@config/firebase";
import { COLLECTIONS } from "@config/firebaseCollections";
import { useAuth } from "@hooks/useAuth";
import { uploadFileToStorage } from "@utils/imageUtils";
import { COLORS, SPACING } from "@constants/theme";
import { StackNavigationProp } from "@react-navigation/stack";
import { AuthStackParamList } from "@navigation/types";
import { handleFirebaseError } from "@utils/errorHandler";

const StudentProfileSetupScreen: React.FC = () => {
  const { currentUser, updateUser } = useAuth();
  const [profileImage, setProfileImage] = useState<string | null>(null);
  const [cnicFront, setCnicFront] = useState<string | null>(null);
  const [cnicBack, setCnicBack] = useState<string | null>(null);
  const [university, setUniversity] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasChanges = 
    profileImage !== (currentUser?.profileImageUrl || null) ||
    cnicFront !== (currentUser?.cnicFrontUrl || null) ||
    cnicBack !== (currentUser?.cnicBackUrl || null) ||
    university.trim() !== (currentUser?.university || "");

  useEffect(() => {
    if (currentUser) {
      if (currentUser.profileImageUrl) setProfileImage(currentUser.profileImageUrl);
      if (currentUser.cnicFrontUrl) setCnicFront(currentUser.cnicFrontUrl);
      if (currentUser.cnicBackUrl) setCnicBack(currentUser.cnicBackUrl);
      if (currentUser.university) setUniversity(currentUser.university);
    }
  }, [currentUser]);

  const handleImagePick = async (setImage: (uri: string) => void) => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== "granted") {
      alert("Sorry, we need camera roll permissions to make this work!");
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.5,
    });

    if (!result.canceled) {
      setImage(result.assets[0].uri);
    }
  };

  const handleSubmit = async () => {
    if (loading) return;

    if (!profileImage) {
      setError("Please select a profile photo");
      return;
    }
    if (!cnicFront || !cnicBack) {
      setError("Please upload both front and back images of your CNIC");
      return;
    }
    if (!university.trim()) {
      setError("University name is required");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      let profileImageUrl: string | null = currentUser?.profileImageUrl || null;
      let cnicFrontUrl: string | undefined = currentUser?.cnicFrontUrl || undefined;
      let cnicBackUrl: string | undefined = currentUser?.cnicBackUrl || undefined;

      if (profileImage && profileImage !== currentUser?.profileImageUrl) {
        const storagePath = `profileImages/${currentUser?.uid}`;
        profileImageUrl = await uploadFileToStorage(profileImage, storagePath);
      }
      if (cnicFront && cnicFront !== currentUser?.cnicFrontUrl) {
        const frontPath = `cnicImages/${currentUser?.uid}_front`;
        cnicFrontUrl = await uploadFileToStorage(cnicFront, frontPath);
      }
      if (cnicBack && cnicBack !== currentUser?.cnicBackUrl) {
        const backPath = `cnicImages/${currentUser?.uid}_back`;
        cnicBackUrl = await uploadFileToStorage(cnicBack, backPath);
      }

      const studentData = {
        profileImageUrl,
        ...(cnicFrontUrl ? { cnicFrontUrl } : {}),
        ...(cnicBackUrl ? { cnicBackUrl } : {}),
        university: university.trim(),
        profileComplete: true,
        status: "pending" as const,
        approved: false,
        rejectionReason: "",
      };

      if (currentUser?.uid) {
        await setDoc(doc(db, COLLECTIONS.USERS, currentUser.uid), studentData, {
          merge: true,
        });
        updateUser(studentData);
        // Will be routed automatically by RootNavigator because profileComplete is now true
      }
    } catch (err: any) {
      setError(handleFirebaseError(err.code) || "Failed to update profile.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      style={{ flex: 1, backgroundColor: COLORS.background }}
    >
      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.title}>Complete Your Profile</Text>
        <Text style={styles.subtitle}>
          Fill in your details to get started
        </Text>

        <View style={styles.imagePickersRow}>
          <View style={styles.imagePickerContainer}>
            <Text style={styles.imageLabel}>Profile Photo</Text>
            <TouchableOpacity onPress={() => handleImagePick(setProfileImage)} style={styles.imagePicker}>
              {profileImage ? (
                <Image source={{ uri: profileImage }} style={styles.profileImage} />
              ) : (
                <View style={styles.imagePlaceholder}>
                  <Text style={styles.imagePlaceholderText}>Add Photo</Text>
                </View>
              )}
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.imagePickersRow}>
          <View style={styles.imagePickerContainer}>
            <Text style={styles.imageLabel}>CNIC Front</Text>
            <TouchableOpacity onPress={() => handleImagePick(setCnicFront)} style={styles.imagePickerRectangle}>
              {cnicFront ? (
                <Image source={{ uri: cnicFront }} style={styles.profileImage} />
              ) : (
                <View style={styles.imagePlaceholder}>
                  <Text style={styles.imagePlaceholderText}>Add Front</Text>
                </View>
              )}
            </TouchableOpacity>
          </View>

          <View style={styles.imagePickerContainer}>
            <Text style={styles.imageLabel}>CNIC Back</Text>
            <TouchableOpacity onPress={() => handleImagePick(setCnicBack)} style={styles.imagePickerRectangle}>
              {cnicBack ? (
                <Image source={{ uri: cnicBack }} style={styles.profileImage} />
              ) : (
                <View style={styles.imagePlaceholder}>
                  <Text style={styles.imagePlaceholderText}>Add Back</Text>
                </View>
              )}
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.form}>
          <TextInput
            label="University Name"
            value={university}
            onChangeText={setUniversity}
            mode="outlined"
            autoCapitalize="words"
            outlineColor={COLORS.primary}
            activeOutlineColor={COLORS.primary}
            style={styles.input}
            disabled={loading}
          />

          {error && (
            <HelperText type="error" visible={!!error} style={styles.errorText}>
              {error}
            </HelperText>
          )}

          <TouchableOpacity
            style={[styles.button, (loading || !hasChanges) && styles.buttonDisabled]}
            onPress={handleSubmit}
            disabled={loading || !hasChanges}
            activeOpacity={0.85}
          >
            {loading ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.buttonText}>Submit Profile</Text>
            )}
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    backgroundColor: COLORS.background,
    padding: SPACING.lg,
    paddingBottom: 10,
    alignItems: "center",
    paddingTop: SPACING.xl,
  },
  title: {
    fontSize: 24,
    fontWeight: "bold",
    color: COLORS.primary,
  },
  subtitle: {
    fontSize: 14,
    color: COLORS.textSecondary,
    marginBottom: SPACING.xl,
  },
  imagePickersRow: {
    flexDirection: "row",
    justifyContent: "space-around",
    width: "100%",
    marginBottom: SPACING.md,
  },
  imagePickerContainer: {
    alignItems: "center",
  },
  imageLabel: {
    fontSize: 14,
    color: COLORS.textSecondary,
    marginBottom: SPACING.sm,
    fontWeight: "bold",
  },
  imagePicker: {
    width: 100,
    height: 100,
    borderRadius: 50,
    backgroundColor: COLORS.surface,
    justifyContent: "center",
    alignItems: "center",
    borderWidth: 1,
    borderColor: COLORS.primary,
    overflow: "hidden",
  },
  imagePickerRectangle: {
    width: 140,
    height: 90,
    borderRadius: 8,
    backgroundColor: COLORS.surface,
    justifyContent: "center",
    alignItems: "center",
    borderWidth: 1,
    borderColor: COLORS.primary,
    overflow: "hidden",
  },
  profileImage: {
    width: "100%",
    height: "100%",
  },
  imagePlaceholder: {
    justifyContent: "center",
    alignItems: "center",
  },
  imagePlaceholderText: {
    color: COLORS.primary,
    fontWeight: "bold",
    fontSize: 12,
  },
  form: {
    width: "100%",
  },
  input: {
    marginBottom: SPACING.md,
    backgroundColor: COLORS.surface,
  },
  errorText: {
    textAlign: "center",
    marginBottom: SPACING.sm,
  },
  button: {
    minHeight: 48,
    backgroundColor: COLORS.primary,
    borderRadius: 8,
    marginTop: SPACING.lg,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonDisabled: {
    opacity: 0.7,
  },
  buttonText: {
    color: COLORS.onPrimary,
    fontWeight: "700",
  },
});

export default StudentProfileSetupScreen;
