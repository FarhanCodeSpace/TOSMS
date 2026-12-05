// @ts-ignore - expo-device types may not resolve in all environments
import * as Device from "expo-device";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { doc, updateDoc } from "firebase/firestore";
import { db } from "../config/firebase";
import { COLLECTIONS } from "../config/firebaseCollections";

// Lazy-load notifications to avoid crashes on unsupported environments
let Notifications: any = null;
try {
  Notifications = require("expo-notifications");
} catch (e) {
  console.warn("Failed to load expo-notifications:", e);
}

/**
 * Returns true if the app is running inside Expo Go.
 * Works across SDK versions by checking multiple indicators.
 */
function isRunningInExpoGo(): boolean {
  // executionEnvironment === 'storeClient' covers both Expo Go and dev-client.
  // appOwnership === 'expo' is the legacy Expo Go marker (deprecated but still present).
  if (
    Constants.executionEnvironment === "storeClient" ||
    (Constants as any).appOwnership === "expo"
  ) {
    return true;
  }
  // Fallback: check the manifest for the Expo Go host
  try {
    const manifest = (Constants as any).manifest || (Constants as any).expoGoConfig;
    if (manifest?.hostUri?.includes("exp.host") || manifest?.packagerOpts) {
      return true;
    }
  } catch (_) {}
  return false;
}

/**
 * Helper to check if push notifications are supported in the current environment.
 * Remote push notifications were removed from Expo Go on Android starting SDK 53.
 */
export function arePushNotificationsSupported(): boolean {
  if (!Notifications) return false;

  // Expo Go on Android does NOT support remote push notifications from SDK 53+
  if (Platform.OS === "android" && isRunningInExpoGo()) {
    return false;
  }

  // Verify the critical native functions actually exist (guards against undefined-is-not-a-function)
  try {
    if (
      typeof Notifications.getPermissionsAsync !== "function" ||
      typeof Notifications.getExpoPushTokenAsync !== "function"
    ) {
      return false;
    }
  } catch (e) {
    return false;
  }

  return true;
}

/**
 * Register the device for push notifications and save the token to Firestore.
 */
export async function registerForPushNotifications(
  uid: string,
): Promise<string | undefined> {
  // Check if supported
  if (!arePushNotificationsSupported()) {
    console.warn(
      "Push notifications are not supported in Expo Go on Android (SDK 53+). Please use a Development Build.",
    );
    return;
  }

  if (!Device.isDevice) {
    console.warn("Must use physical device for Push Notifications");
    return;
  }

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;

  if (existingStatus !== "granted") {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== "granted") {
    console.warn("Failed to get push token for push notification!");
    return;
  }

  const projectId = Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) {
    console.warn("EAS project ID not found in Constants.expoConfig");
    return;
  }

  try {
    const token = (await Notifications.getExpoPushTokenAsync({ projectId }))
      .data;

    // Save token to Firestore
    const userRef = doc(db, COLLECTIONS.USERS, uid);
    await updateDoc(userRef, {
      expoPushToken: token,
    });

    if (Platform.OS === "android") {
      Notifications.setNotificationChannelAsync("default", {
        name: "default",
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: "#FF231F7C",
      });
    }

    return token;
  } catch (error) {
    console.error("Error registering for push notifications:", error);
    return;
  }
}

/**
 * Set up listeners for notification events.
 */
export function setupNotificationListeners(
  navigationRef: any,
  setNotification: (notification: any) => void,
) {
  // Check if supported
  if (!arePushNotificationsSupported()) {
    return () => {};
  }

  // Listener for when a notification is received while the app is foregrounded
  const notificationListener = Notifications.addNotificationReceivedListener(
    (notification: any) => {
      setNotification(notification);
    },
  );

  // Listener for when a user interacts with a notification
  const responseListener =
    Notifications.addNotificationResponseReceivedListener((response: any) => {
      const data = response.notification.request.content.data;
      const type = data?.type;

      if (!type) return;

      switch (type) {
        case "availability_reminder":
          if (data.role === "driver") {
            navigationRef.navigate("DriverHome", { screen: "DriverAvailability" });
          } else {
            navigationRef.navigate("StudentHome", { screen: "StudentAvailability" });
          }
          break;
        case "fee_reminder":
          navigationRef.navigate("StudentHome", { screen: "FeePayment" });
          break;
        case "route_assigned":
          if (data.role === "driver") {
            navigationRef.navigate("MyRouteTab");
          } else {
            navigationRef.navigate("MyRouteTab");
          }
          break;
        case "ride_started":
          navigationRef.navigate("RidesTab", { 
            screen: "TrackRide", 
            params: { rideId: data.rideId } 
          });
          break;
        case "early_ride_request":
          // Driver: open Home where the Early Ride Requests section is visible.
          if (data.role === "driver") {
            navigationRef.navigate("DriverHome");
          }
          break;
        case "payment_verified":
          navigationRef.navigate("StudentHome", { screen: "PaymentHistory" });
          break;
        default:
          console.warn("Unknown notification type:", type);
      }
    });

  return () => {
    Notifications.removeNotificationSubscription(notificationListener);
    Notifications.removeNotificationSubscription(responseListener);
  };
}
