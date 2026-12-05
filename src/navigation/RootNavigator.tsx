import React, { useEffect, useState } from "react";
import { View, ActivityIndicator, StyleSheet } from "react-native";
import { useAuth } from "@hooks/useAuth";
import { AuthNavigator } from "./AuthNavigator";
import { StudentNavigator } from "./StudentNavigator";
import { DriverNavigator } from "./DriverNavigator";
import { DriverProfileSetupScreen, StudentProfileSetupScreen } from "@screens/Auth";
import { PendingApprovalScreen } from "@screens/Shared";
import { COLORS } from "@constants/theme";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "@config/firebase";
import InAppNotificationBanner from "../components/common/InAppNotificationBanner";
import { SosLayer } from "../components/common/SosLayer";
import { navigationRef } from "./navigationRef";

export const RootNavigator = () => {
  const { currentUser, isLoading, isAuthenticated } = useAuth();
  const [notification, setNotification] = useState<any>(null);

  useEffect(() => {
    let cleanup: (() => void) | undefined;

    try {
      if (isAuthenticated && currentUser?.uid) {
        const notifService = require("../services/notificationService");
        if (
          typeof notifService?.arePushNotificationsSupported === "function" &&
          notifService.arePushNotificationsSupported()
        ) {
          Promise.resolve(
            notifService.registerForPushNotifications(currentUser.uid)
          ).catch(() => {});

          const listenerCleanup = notifService.setupNotificationListeners?.(
            navigationRef,
            (notif: any) => setNotification(notif)
          );
          if (typeof listenerCleanup === "function") {
            cleanup = listenerCleanup;
          }
        }
      }
    } catch {
      // Safely skip notification setup if unsupported in Expo Go
    }

    return () => {
      if (typeof cleanup === "function") {
        cleanup();
      }
    };
  }, [isAuthenticated, currentUser?.uid]);

  // Handle global auth state changes
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      if (!firebaseUser) {
        // User logged out - navigation will automatically switch to AuthNavigator
        // because isAuthenticated is false in context
        // This ensures a clean reset of navigation state
      }
    });
    return () => unsubscribe();
  }, []);

  if (isLoading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={COLORS.primary} />
      </View>
    );
  }

  const renderContent = () => {
    if (!isAuthenticated || !currentUser) {
      return <AuthNavigator key="auth" />;
    }

    if (currentUser.role === "driver") {
      if (!currentUser.profileComplete) {
        return <DriverProfileSetupScreen key="driver-setup" />;
      }
      if (!currentUser.approved) {
        return <PendingApprovalScreen key="driver-pending" />;
      }
      if (currentUser.approved === true && (currentUser.status === "active" || currentUser.status === "approved")) {
        return <DriverNavigator key="driver-approved" />;
      }
      return <PendingApprovalScreen key="driver-fallback-pending" />;
    }

    if (currentUser.role === "student") {
      if (!currentUser.profileComplete) {
        return <StudentProfileSetupScreen key="student-setup" />;
      }
      if (!currentUser.approved) {
        return <PendingApprovalScreen key="student-pending" />;
      }
      return <StudentNavigator key="student-approved" />;
    }

    // Default fallback
    return <AuthNavigator key="fallback" />;
  };

  // SOS is available once the user is inside the main app (approved, profile done).
  const showSos =
    isAuthenticated &&
    !!currentUser?.profileComplete &&
    currentUser?.approved === true &&
    (currentUser.role === "student" || currentUser.role === "driver");

  return (
    <>
      {renderContent()}
      {showSos && <SosLayer />}
      <InAppNotificationBanner
        notification={notification}
        onDismiss={() => setNotification(null)}
      />
    </>
  );
};

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: COLORS.background,
  },
});