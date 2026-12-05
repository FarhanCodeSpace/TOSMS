import Constants from 'expo-constants';
import { Linking } from 'react-native';

export const isExpoGo = Constants.executionEnvironment === 'storeClient';

/**
 * Opens turn-by-turn navigation in the Google Maps app (a plain URL — no API key).
 * In-app maps use the free InteractiveWebMap (Leaflet + OpenStreetMap).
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

