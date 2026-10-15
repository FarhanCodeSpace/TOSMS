import React, { useMemo, useRef } from 'react';
import { StyleSheet, View, Text, TouchableOpacity, Linking, Platform } from 'react-native';
import { WebView } from 'react-native-webview';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { COLORS } from '@constants/theme';

export interface WebMapStop {
  stopName?: string;
  order?: number;
  coordinates?: { latitude: number; longitude: number };
  latitude?: number;
  longitude?: number;
}

export interface InteractiveWebMapProps {
  initialRegion?: {
    latitude: number;
    longitude: number;
    latitudeDelta?: number;
    longitudeDelta?: number;
  };
  driverLocation?: { latitude: number; longitude: number } | null;
  studentLocation?: { latitude: number; longitude: number } | null;
  stops?: WebMapStop[];
  polylineCoordinates?: Array<{ latitude: number; longitude: number }>;
  style?: any;
  onMapClick?: (lat: number, lng: number) => void;
  onToggleNative?: () => void;
  showDevControls?: boolean;
  compact?: boolean;
}

export const InteractiveWebMap: React.FC<InteractiveWebMapProps> = ({
  initialRegion,
  driverLocation,
  studentLocation,
  stops = [],
  polylineCoordinates = [],
  style,
  onMapClick,
  onToggleNative,
  showDevControls = true,
  compact = false,
}) => {
  const webViewRef = useRef<WebView>(null);

  // Normalize stops
  const normalizedStops = useMemo(() => {
    return stops
      .map((s, index) => {
        const lat = s.coordinates?.latitude ?? s.latitude;
        const lng = s.coordinates?.longitude ?? s.longitude;
        if (lat == null || lng == null) return null;
        return {
          lat,
          lng,
          name: s.stopName || `Stop ${index + 1}`,
          order: s.order ?? index + 1,
        };
      })
      .filter((s): s is { lat: number; lng: number; name: string; order: number } => Boolean(s));
  }, [stops]);

  // Center coordinate
  const centerLat = driverLocation?.latitude ?? initialRegion?.latitude ?? (normalizedStops[0]?.lat || 33.6844);
  const centerLng = driverLocation?.longitude ?? initialRegion?.longitude ?? (normalizedStops[0]?.lng || 73.0479);

  // Handle opening Google Maps app externally
  const handleOpenGoogleMaps = () => {
    let url = '';
    if (normalizedStops.length > 0 && driverLocation) {
      const dest = normalizedStops[normalizedStops.length - 1];
      url = `https://www.google.com/maps/dir/?api=1&origin=${driverLocation.latitude},${driverLocation.longitude}&destination=${dest.lat},${dest.lng}&travelmode=driving`;
    } else {
      url = `https://www.google.com/maps/search/?api=1&query=${centerLat},${centerLng}`;
    }

    Linking.canOpenURL(url)
      .then((supported) => {
        if (supported) {
          Linking.openURL(url);
        } else {
          Linking.openURL(`https://www.google.com/maps?q=${centerLat},${centerLng}`);
        }
      })
      .catch(() => {
        Linking.openURL(`https://www.google.com/maps?q=${centerLat},${centerLng}`);
      });
  };

  // Generate HTML for Leaflet + OpenStreetMap
  const htmlContent = useMemo(() => {
    const stopsJson = JSON.stringify(normalizedStops);
    const polylineJson = JSON.stringify(
      polylineCoordinates.map((p) => [p.latitude, p.longitude])
    );
    const driverJson = JSON.stringify(driverLocation || null);
    const studentJson = JSON.stringify(studentLocation || null);

    return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    * { box-sizing: border-box; }
    html, body, #map {
      height: 100%;
      width: 100%;
      margin: 0;
      padding: 0;
      background: #eef2f5;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .driver-icon {
      background: #1A3C5E;
      color: white;
      border-radius: 50%;
      width: 36px;
      height: 36px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 18px;
      border: 3px solid white;
      box-shadow: 0 3px 8px rgba(0,0,0,0.35);
      animation: pulse 2s infinite;
    }
    @keyframes pulse {
      0% { box-shadow: 0 0 0 0 rgba(26, 60, 94, 0.6); }
      70% { box-shadow: 0 0 0 10px rgba(26, 60, 94, 0); }
      100% { box-shadow: 0 0 0 0 rgba(26, 60, 94, 0); }
    }
    .stop-icon {
      background: #E63946;
      color: white;
      border-radius: 50%;
      width: 28px;
      height: 28px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 12px;
      font-weight: bold;
      border: 2px solid white;
      box-shadow: 0 2px 6px rgba(0,0,0,0.3);
    }
    .student-icon {
      background: #2A9D8F;
      color: white;
      border-radius: 50%;
      width: 30px;
      height: 30px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 14px;
      border: 2px solid white;
      box-shadow: 0 2px 6px rgba(0,0,0,0.3);
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    var center = [${centerLat}, ${centerLng}];
    var map = L.map('map', {
      zoomControl: true,
      attributionControl: false
    }).setView(center, 14);

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19
    }).addTo(map);

    var stops = ${stopsJson};
    var polylineCoords = ${polylineJson};
    var driverLoc = ${driverJson};
    var studentLoc = ${studentJson};
    var bounds = [];

    // Render Stops
    stops.forEach(function(s) {
      var icon = L.divIcon({
        className: 'custom-div-icon',
        html: '<div class="stop-icon">' + s.order + '</div>',
        iconSize: [28, 28],
        iconAnchor: [14, 14]
      });
      L.marker([s.lat, s.lng], { icon: icon })
        .bindPopup('<b>' + s.name + '</b><br>Stop #' + s.order)
        .addTo(map);
      bounds.push([s.lat, s.lng]);
    });

    // Render Polyline
    if (polylineCoords.length > 1) {
      L.polyline(polylineCoords, {
        color: '#1A3C5E',
        weight: 5,
        opacity: 0.85,
        lineJoin: 'round'
      }).addTo(map);
      polylineCoords.forEach(function(c) { bounds.push(c); });
    } else if (stops.length > 1) {
      var autoCoords = stops.map(function(s) { return [s.lat, s.lng]; });
      L.polyline(autoCoords, {
        color: '#1A3C5E',
        weight: 5,
        opacity: 0.85,
        dashArray: '8, 8'
      }).addTo(map);
    }

    // Render Driver
    if (driverLoc && driverLoc.latitude && driverLoc.longitude) {
      var driverIcon = L.divIcon({
        className: 'custom-div-icon',
        html: '<div class="driver-icon">🚌</div>',
        iconSize: [36, 36],
        iconAnchor: [18, 18]
      });
      L.marker([driverLoc.latitude, driverLoc.longitude], { icon: driverIcon, zIndexOffset: 1000 })
        .bindPopup('<b>Driver Live Location</b>')
        .addTo(map);
      bounds.push([driverLoc.latitude, driverLoc.longitude]);
    }

    // Render Student
    if (studentLoc && studentLoc.latitude && studentLoc.longitude) {
      var studentIcon = L.divIcon({
        className: 'custom-div-icon',
        html: '<div class="student-icon">🚶</div>',
        iconSize: [30, 30],
        iconAnchor: [15, 15]
      });
      L.marker([studentLoc.latitude, studentLoc.longitude], { icon: studentIcon, zIndexOffset: 900 })
        .bindPopup('<b>Your Location</b>')
        .addTo(map);
      bounds.push([studentLoc.latitude, studentLoc.longitude]);
    }

    // Auto-fit bounds if we have points
    if (bounds.length > 1) {
      try {
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
      } catch (e) {}
    }

    // Click handler for coordinate picking
    map.on('click', function(e) {
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'click',
          latitude: e.latlng.lat,
          longitude: e.latlng.lng
        }));
      }
    });
  </script>
</body>
</html>
    `;
  }, [centerLat, centerLng, normalizedStops, polylineCoordinates, driverLocation, studentLocation]);

  return (
    <View style={[styles.container, style]}>
      <WebView
        ref={webViewRef}
        originWhitelist={['*']}
        source={{ html: htmlContent }}
        style={styles.webView}
        javaScriptEnabled={true}
        domStorageEnabled={true}
        onMessage={(event) => {
          try {
            const data = JSON.parse(event.nativeEvent.data);
            if (data.type === 'click' && onMapClick) {
              onMapClick(data.latitude, data.longitude);
            }
          } catch (e) {}
        }}
      />

      {/* Development Controls Overlay */}
      {showDevControls && __DEV__ && (
        <View style={[styles.devControlsContainer, compact && styles.devControlsCompact]}>
          <View style={styles.badgeRow}>
            <View style={[styles.devBadge, compact && { paddingVertical: 2, paddingHorizontal: 6 }]}>
              <Text style={[styles.devBadgeText, compact && { fontSize: 9 }]}>DEV Web Map</Text>
            </View>

            {onToggleNative && (
              <TouchableOpacity
                style={[styles.toggleButton, compact && { paddingVertical: 2, paddingHorizontal: 6 }]}
                onPress={onToggleNative}
                activeOpacity={0.8}
              >
                <MaterialCommunityIcons name="swap-horizontal" size={compact ? 12 : 14} color="#1A3C5E" />
                <Text style={[styles.toggleButtonText, compact && { fontSize: 9 }]}>Native</Text>
              </TouchableOpacity>
            )}

            {compact ? (
              <TouchableOpacity
                style={[styles.googleMapsButton, { paddingVertical: 3, paddingHorizontal: 6 }]}
                onPress={handleOpenGoogleMaps}
                activeOpacity={0.85}
              >
                <MaterialCommunityIcons name="google-maps" size={13} color="white" />
                <Text style={[styles.googleMapsButtonText, { fontSize: 9 }]}>Maps</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {!compact && (
            <TouchableOpacity
              style={styles.googleMapsButton}
              onPress={handleOpenGoogleMaps}
              activeOpacity={0.85}
            >
              <MaterialCommunityIcons name="google-maps" size={16} color="white" />
              <Text style={styles.googleMapsButtonText}>Open in Google Maps App</Text>
            </TouchableOpacity>
          )}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    position: 'relative',
    backgroundColor: '#E5E3DF',
  },
  webView: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  devControlsContainer: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 44 : 12,
    right: 12,
    alignItems: 'flex-end',
    gap: 6,
    zIndex: 9999,
  },
  devControlsCompact: {
    top: 8,
    right: 8,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  devBadge: {
    backgroundColor: 'rgba(26, 60, 94, 0.9)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    elevation: 3,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
  },
  devBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: 'bold',
  },
  toggleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#1A3C5E',
    gap: 4,
    elevation: 3,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
  },
  toggleButtonText: {
    color: '#1A3C5E',
    fontSize: 10,
    fontWeight: '600',
  },
  googleMapsButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1A73E8',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    gap: 6,
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
  },
  googleMapsButtonText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
  },
});
