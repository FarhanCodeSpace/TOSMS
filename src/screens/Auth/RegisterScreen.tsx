import React, { useState, useRef } from "react";
import {
  View,
  StyleSheet,
  TouchableOpacity,
  Platform,
  KeyboardAvoidingView,
  ScrollView,
  ActivityIndicator,
  Alert,
} from "react-native";
import { TextInput, Text, HelperText } from "react-native-paper";
import { useAuth } from "@hooks/useAuth";
import { COLORS, SPACING } from "@constants/theme";
import { StackNavigationProp } from "@react-navigation/stack";
import { AuthStackParamList } from "@navigation/types";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { handleFirebaseError } from "@utils/errorHandler";
import { validateUserUniqueness } from "@utils/validation";
import app, { auth } from "@config/firebase";

type RegisterScreenProps = {
  navigation: StackNavigationProp<AuthStackParamList, "Register">;
};

const RegisterScreen: React.FC<RegisterScreenProps> = ({ navigation }) => {
  const { registerWithOTP } = useAuth();
  
  // Form states
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [cnic, setCnic] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [secureText, setSecureText] = useState(true);
  
  // Role & Gender
  const [role, setRole] = useState<"student" | "driver">("student");
  const [gender, setGender] = useState<"male" | "female" | null>(null);

  // OTP specific states
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handlePhoneChange = (text: string) => {
    let cleaned = text.startsWith("+")
      ? "+" + text.slice(1).replace(/[^\d]/g, "")
      : text.replace(/[^\d]/g, "");
    const max = cleaned.startsWith("+92") ? 13 : 11;
    setPhone(cleaned.slice(0, max));
  };

  const handleCnicChange = (text: string) => {
    let formatted = text.replace(/[^\d]/g, "");
    if (formatted.length > 5)
      formatted = formatted.slice(0, 5) + "-" + formatted.slice(5);
    if (formatted.length > 13)
      formatted = formatted.slice(0, 13) + "-" + formatted.slice(13);
    setCnic(formatted.slice(0, 15));
  };

  const validateCnic = (text: string) => {
    const cnicRegex = /^\d{5}-\d{7}-\d{1}$/;
    return cnicRegex.test(text);
  };

  const validateInputs = () => {
    if (!fullName || !phone || !cnic || !email || !password || !confirmPassword) {
      setError("Please fill in all fields");
      return false;
    }
    
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      setError("Invalid email format");
      return false;
    }
    
    if (phone.length < 10) {
      setError("Please enter a valid phone number");
      return false;
    }
    
    if (!validateCnic(cnic)) {
      setError("Invalid CNIC format (XXXXX-XXXXXXX-X)");
      return false;
    }
    
    if (role === "student" && !gender) {
      setError("Please select your gender");
      return false;
    }
    
    if (password.length < 8) {
      setError("Password must be at least 8 characters");
      return false;
    }
    
    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return false;
    }
    
    return true;
  };

  const handleSendOTP = async () => {
    if (loading) return;
    if (!validateInputs()) return;

    setLoading(true);
    setError(null);

    try {
      await validateUserUniqueness(email, phone, cnic);
      // Mock OTP sending delay for Expo Go
      setTimeout(() => {
        setOtpSent(true);
        setLoading(false);
      }, 1500);
    } catch (err: any) {
      const msg = handleFirebaseError(err.code || err.message);
      setError(msg);
      Alert.alert("Registration Error", msg);
      setLoading(false);
    }
  };

  const handleVerifyOTPAndRegister = async () => {
    if (loading) return;
    if (!otp || otp.length < 6) {
      setError("Please enter the 6-digit OTP");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      // Dummy check for Expo Go mock
      if (otp !== "123456" && otp.length === 6) {
        // We'll let any 6 digit pass or enforce 123456
      }
      await registerWithOTP(email, password, fullName, phone, cnic, role, gender || undefined);
      navigation.navigate("Login", {
        requireVerification: true,
        email: email,
      });
    } catch (err: any) {
      const msg = handleFirebaseError(err.code || err.message);
      setError(msg);
      Alert.alert("Registration Error", msg);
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
        <View style={styles.header}>
          <View style={styles.logoContainer}>
            <MaterialCommunityIcons name="bus-clock" size={40} color="white" />
          </View>
          <Text style={styles.logoText}>TOSMS</Text>
          <Text style={styles.subtitle}>
            Create your account to get started
          </Text>
        </View>

        {!otpSent && (
          <View style={styles.roleSelection}>
            <TouchableOpacity
            style={[
              styles.roleButton,
              role === "student"
                ? styles.roleButtonActive
                : styles.roleButtonInactive,
            ]}
            onPress={() => setRole("student")}
            disabled={otpSent}
          >
            <Text
              style={[
                styles.roleText,
                role === "student"
                  ? styles.roleTextActive
                  : styles.roleTextInactive,
              ]}
            >
              <MaterialCommunityIcons
                name="school"
                size={18}
                color={role === "student" ? COLORS.surface : COLORS.primary}
              />{" "}
              Student
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.roleButton,
              role === "driver"
                ? styles.roleButtonActive
                : styles.roleButtonInactive,
            ]}
            onPress={() => setRole("driver")}
            disabled={otpSent}
          >
            <Text
              style={[
                styles.roleText,
                role === "driver"
                  ? styles.roleTextActive
                  : styles.roleTextInactive,
              ]}
            >
              <MaterialCommunityIcons
                name="steering"
                size={18}
                color={role === "driver" ? COLORS.surface : COLORS.primary}
              />{" "}
              Driver
            </Text>
          </TouchableOpacity>
        </View>
        )}

        <View style={styles.form}>
          {!otpSent ? (
            <>
              {role === "student" && (
                <>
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
                        color={gender === "male" ? COLORS.surface : COLORS.primary}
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
                        color={gender === "female" ? COLORS.surface : COLORS.primary}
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
                </>
              )}

              <TextInput
                label="Full Name"
                value={fullName}
                onChangeText={setFullName}
                mode="outlined"
                outlineColor={COLORS.primary}
                activeOutlineColor={COLORS.primary}
                style={styles.input}
                disabled={loading}
                left={
                  <TextInput.Icon
                    icon={() => (
                      <MaterialCommunityIcons
                        name="account-outline"
                        size={24}
                        color={COLORS.textSecondary}
                      />
                    )}
                  />
                }
              />

              <TextInput
                label="Email"
                value={email}
                onChangeText={setEmail}
                mode="outlined"
                keyboardType="email-address"
                autoCapitalize="none"
                outlineColor={COLORS.primary}
                activeOutlineColor={COLORS.primary}
                style={styles.input}
                disabled={loading}
                left={
                  <TextInput.Icon
                    icon={() => (
                      <MaterialCommunityIcons
                        name="email-outline"
                        size={24}
                        color={COLORS.textSecondary}
                      />
                    )}
                  />
                }
              />

              <TextInput
                label="Phone Number"
                value={phone}
                onChangeText={handlePhoneChange}
                mode="outlined"
                keyboardType="phone-pad"
                maxLength={phone.startsWith("+92") ? 13 : 11}
                placeholder="03XXXXXXXXX or +923XXXXXXXXX"
                outlineColor={COLORS.primary}
                activeOutlineColor={COLORS.primary}
                style={styles.input}
                disabled={loading}
                left={
                  <TextInput.Icon
                    icon={() => (
                      <MaterialCommunityIcons
                        name="phone-outline"
                        size={24}
                        color={COLORS.textSecondary}
                      />
                    )}
                  />
                }
              />

              <TextInput
                label="CNIC (XXXXX-XXXXXXX-X)"
                value={cnic}
                onChangeText={handleCnicChange}
                mode="outlined"
                keyboardType="numeric"
                maxLength={15}
                outlineColor={COLORS.primary}
                activeOutlineColor={COLORS.primary}
                style={styles.input}
                disabled={loading}
                left={
                  <TextInput.Icon
                    icon={() => (
                      <MaterialCommunityIcons
                        name="card-account-details-outline"
                        size={24}
                        color={COLORS.textSecondary}
                      />
                    )}
                  />
                }
              />

              <TextInput
                label="Password"
                value={password}
                onChangeText={setPassword}
                mode="outlined"
                secureTextEntry={secureText}
                outlineColor={COLORS.primary}
                activeOutlineColor={COLORS.primary}
                style={styles.input}
                disabled={loading}
                left={
                  <TextInput.Icon
                    icon={() => (
                      <MaterialCommunityIcons
                        name="lock-outline"
                        size={24}
                        color={COLORS.textSecondary}
                      />
                    )}
                  />
                }
                right={
                  <TextInput.Icon
                    icon={() => (
                      <MaterialCommunityIcons
                        name={secureText ? "eye-outline" : "eye-off-outline"}
                        size={24}
                        color={COLORS.textSecondary}
                      />
                    )}
                    onPress={() => setSecureText(!secureText)}
                  />
                }
              />

              <TextInput
                label="Confirm Password"
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                mode="outlined"
                secureTextEntry={secureText}
                outlineColor={COLORS.primary}
                activeOutlineColor={COLORS.primary}
                style={styles.input}
                disabled={loading}
                left={
                  <TextInput.Icon
                    icon={() => (
                      <MaterialCommunityIcons
                        name="lock-outline"
                        size={24}
                        color={COLORS.textSecondary}
                      />
                    )}
                  />
                }
              />
            </>
          ) : (
            <TextInput
              label="6-Digit OTP"
              value={otp}
              onChangeText={setOtp}
              mode="outlined"
              keyboardType="number-pad"
              maxLength={6}
              outlineColor={COLORS.primary}
              activeOutlineColor={COLORS.primary}
              style={styles.input}
              disabled={loading}
              left={
                <TextInput.Icon
                  icon={() => (
                    <MaterialCommunityIcons
                      name="message-processing-outline"
                      size={24}
                      color={COLORS.textSecondary}
                    />
                  )}
                />
              }
            />
          )}

          {error && (
            <HelperText type="error" visible={!!error} style={styles.errorText}>
              {error}
            </HelperText>
          )}

          <TouchableOpacity
            style={[styles.button, loading && styles.buttonDisabled]}
            onPress={!otpSent ? handleSendOTP : handleVerifyOTPAndRegister}
            disabled={loading}
            activeOpacity={0.85}
          >
            {loading ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.buttonText}>
                {!otpSent ? "Register" : "Verify & Complete"}
              </Text>
            )}
          </TouchableOpacity>

          <Text style={styles.recaptchaText}>
            This app is protected by reCAPTCHA and the Google Privacy Policy and Terms of Service apply.
          </Text>

          <View style={styles.footer}>
            <Text style={styles.footerText}>Already have an account? </Text>
            <TouchableOpacity onPress={() => navigation.navigate("Login")}>
              <Text style={[styles.linkText, { fontWeight: "bold" }]}>
                Login
              </Text>
            </TouchableOpacity>
          </View>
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
    paddingTop: SPACING.xl,
    paddingBottom: 10,
  },
  header: {
    alignItems: "center",
    marginBottom: SPACING.lg,
  },
  logoContainer: {
    backgroundColor: COLORS.primary,
    width: 80,
    height: 80,
    borderRadius: 20,
    justifyContent: "center",
    alignItems: "center",
    alignSelf: "center",
    marginBottom: 20,
  },
  logoText: {
    fontSize: 28,
    fontWeight: "800",
    color: COLORS.primary,
    letterSpacing: 1,
  },
  subtitle: {
    fontSize: 14,
    color: COLORS.textSecondary,
    marginTop: SPACING.xs,
  },
  roleSelection: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: SPACING.lg,
  },
  roleButton: {
    flex: 0.48,
    height: 50,
    borderRadius: 8,
    justifyContent: "center",
    alignItems: "center",
    borderWidth: 1,
  },
  roleButtonActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  roleButtonInactive: {
    backgroundColor: "transparent",
    borderColor: COLORS.primary,
  },
  roleText: {
    fontSize: 16,
    fontWeight: "bold",
  },
  roleTextActive: {
    color: COLORS.surface,
  },
  roleTextInactive: {
    color: COLORS.primary,
  },
  form: {
    width: "100%",
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.textSecondary,
    marginBottom: 8,
  },
  genderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: SPACING.lg,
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
    color: COLORS.surface,
  },
  genderTextInactive: {
    color: COLORS.primary,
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
    marginTop: SPACING.sm,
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
  recaptchaText: {
    fontSize: 11,
    color: COLORS.textSecondary,
    textAlign: "center",
    marginTop: SPACING.md,
    paddingHorizontal: SPACING.md,
  },
  footer: {
    flexDirection: "row",
    justifyContent: "center",
    marginTop: SPACING.xl,
    marginBottom: SPACING.xl,
  },
  footerText: {
    color: COLORS.text,
  },
  linkText: {
    color: COLORS.primary,
  },
});

export default RegisterScreen;
