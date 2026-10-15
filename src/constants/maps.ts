import Constants from 'expo-constants';
import { Linking } from 'react-native';
import { PROVIDER_GOOGLE } from 'react-native-maps';

export const isExpoGo = Constants.executionEnvironment === 'storeClient';

/**
 * In native builds (expo run:android / EAS Build), use PROVIDER_GOOGLE with your API key.
 * In Expo Go, PROVIDER_DEFAULT (undefined) is used.
 */
export const MAP_PROVIDER = isExpoGo ? undefined : PROVIDER_GOOGLE;

/**
 * In development inside Expo Go, native Google Maps shows a blank/white box on Android
 * because Google Maps SDK requires a registered API key in AndroidManifest.xml.
 * SHOULD_USE_DEV_WEB_MAP enables the interactive OpenStreetMap fallback in development.
 * In PRODUCTION (!__DEV__ or native builds), this is ALWAYS FALSE.
 */
export const SHOULD_USE_DEV_WEB_MAP = __DEV__ && isExpoGo;

/**
 * Helper to launch the official Google Maps app externally
 */
export const openInGoogleMaps = (params: {
  latitude: number;
  longitude: number;
  destinationLatitude?: number;
  destinationLongitude?: number;
}) => {
  const { latitude, longitude, destinationLatitude, destinationLongitude } = params;
  let url = '';
  if (destinationLatitude && destinationLongitude) {
    url = `https://www.google.com/maps/dir/?api=1&origin=${latitude},${longitude}&destination=${destinationLatitude},${destinationLongitude}&travelmode=driving`;
  } else {
    url = `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`;
  }

  Linking.canOpenURL(url)
    .then((supported) => {
      if (supported) {
        Linking.openURL(url);
      } else {
        Linking.openURL(`https://www.google.com/maps?q=${latitude},${longitude}`);
      }
    })
    .catch(() => {
      Linking.openURL(`https://www.google.com/maps?q=${latitude},${longitude}`);
    });
};

